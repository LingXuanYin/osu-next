// 接线点：为什么是"给 ruleset 实例本身打补丁",不是"包一层 InputCapture 回调"。
//
// 四个模式喂给 `ruleset.applyInput()` 的调用点不是同一条管线——`src/screens/Gameplay.svelte` 的
// `attachInputCapture` 回调只覆盖 osu!（`renderer.toModelInput()` → `ruleset.applyInput()`）；
// taiko/catch/mania 三个模式各自"输入自挂"（`TaikoPlayfieldRenderer.attachInput()`、
// `src/modes/catch/input.ts` 的 `attachCatchInput`、`src/modes/mania/input.ts` 的
// `attachManiaInput`），由 `src/modes/registry.ts` 的 `attachModeSpecificInput()` 按模式分派、
// 随 `Gameplay.svelte` 的装配/重开/卸载生命周期一起 attach/detach（25b 号票正文第 6/7 条收口，
// 不是"整局只挂一次"，也不是"还没接线"——两者都已经接进 `Gameplay.svelte`，见该文件
// `attachInputsForCurrentRun()`）。如果只在 `Gameplay.svelte` 的 `attachInputCapture` 回调那一层
// 录制,taiko/catch/mania 会静默录不到任何帧——这正是 CLAUDE.md 点名的"看起来对"陷阱之一,
// 也是这份补丁必须打在 `ModeRuleset` 实例本身、而不是包一层某一条管线的回调的根本原因。
//
// 但四条管线最终都拿着**同一个** `ModeRuleset` 实例调用 `.applyInput(...)`——JS 方法查找是
// "调用时刻在这个对象上找",给实例本身赋一个新的 `applyInput` 属性会遮蔽原型上的方法,
// 从此往后**任何持有这个实例引用的调用点**都会打到补丁上,不需要知道补丁的存在,也不需要
// `Gameplay.svelte` 认识任何具体模式类型（`ruleset` 参数类型仍然是 `ModeRuleset` 接口,
// 不需要向下转型）。

import type { ModeRuleset } from '../modes/types.ts'

export interface RulesetInputPatch {
  /** 未被补丁改写过的原始 `applyInput`,已绑定 `this`——`ReplayPlayer` 回放时必须调这个,不能调
   *  `ruleset.applyInput`（那个此刻可能已经被下面两个函数改成了录制/静音版本）。 */
  readonly originalApplyInput: (action: unknown) => void
  /** 撤销补丁,把 `ruleset.applyInput` 还原成实例自身的（原型）版本——`dispose`/重开时应该调用,
   *  避免同一个已释放的 ruleset 残留一个指向外部闭包的补丁方法。 */
  restore(): void
}

function patch(ruleset: ModeRuleset, replacement: (action: unknown) => void): RulesetInputPatch {
  const originalApplyInput = ruleset.applyInput.bind(ruleset)
  ruleset.applyInput = replacement
  return {
    originalApplyInput,
    restore(): void {
      delete (ruleset as { applyInput?: unknown }).applyInput
    },
  }
}

/** 直播录制：`shouldAccept()` 为真时记一帧再转发给原始 `applyInput`；为假时**整条输入直接丢弃**,
 *  既不录也不判。调用方传的是"这一刻允不允许玩"的判据（`playState === 'playing'`）,
 *  用来挡掉暂停中/恢复确认门期间落在画布或键盘上的输入。
 *
 *  ⚠️ **"不录"与"不判"必须是同一个判据,不能只挡录制那一半**——2026-09-12 前这里叫 `shouldRecord`,
 *  只挡录制、照常转发判定,于是暂停期间按下的键在现场被判定、在回放里不存在,同一局重看必然分叉
 *  （更直接的是:那本身就意味着暂停中还能打鼓）。osu! 那条管线看不出问题,因为
 *  `Gameplay.svelte` 在调用点自己就先判了一次 `playState !== 'playing'` 就 return;但
 *  **taiko/catch/mania 的键盘/指针监听各自"输入自挂"（`TaikoPlayfieldRenderer.attachInput()`、
 *  `attachCatchInput`、`attachManiaInput`，由 `registry.ts` 的 `attachModeSpecificInput()` 按模式
 *  分派、随装配/重开/卸载生命周期一起 attach/detach——不是"整局只挂一次"，见本文件头注释 25c 号票
 *  收口），三者的监听函数正文本身都不看 `playState`**——本文件头注释说的"四条管线最终都打到
 *  同一个实例方法上"正是这个闸门唯一正确的位置,把判据放在任何一条具体管线里都会漏掉另外几条。
 *
 *  回放/autoplay 不受影响:`ReplayPlayer` 走的是 `originalApplyInput`,绕开整个包装。 */
export function attachRecordingPatch(ruleset: ModeRuleset, onInput: (action: unknown) => void, shouldAccept: () => boolean): RulesetInputPatch {
  const originalApplyInput = ruleset.applyInput.bind(ruleset)
  ruleset.applyInput = (action: unknown) => {
    if (!shouldAccept()) return
    onInput(action)
    originalApplyInput(action)
  }
  return {
    originalApplyInput,
    restore(): void {
      delete (ruleset as { applyInput?: unknown }).applyInput
    },
  }
}

/** 回放/autoplay 播放：把 `ruleset.applyInput` 静音（吞掉所有真实输入——观战/重看期间画布上的
 *  点击不应该产生任何效果),`ReplayPlayer` 自己持有返回值里的 `originalApplyInput`,直接调用它
 *  来施加回放帧,完全绕开这层静音包装。 */
export function attachPlaybackPatch(ruleset: ModeRuleset): RulesetInputPatch {
  return patch(ruleset, () => {})
}
