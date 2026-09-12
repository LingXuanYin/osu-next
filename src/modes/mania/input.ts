// 25b 号票新建：mania 的键盘输入——原先完全没有键盘监听，只能靠 `ManiaPlayfieldRenderer.toModelInput`
// 的鼠标点击降级后备（且只有按下，没有松开，长条尾判永远靠 `advance()` 的自动 miss 兜底）。
// 与 `modes/catch/input.ts` 同一套架构："输入自挂"，由 `registry.ts` 的
// `attachModeSpecificInput('mania', ...)` 挂载，不经过 `src/engine/InputCapture.ts` 的通用管线，
// 也**不监听指针事件**——`ManiaPlayfieldRenderer.toModelInput` 的鼠标点击降级后备仍然生效（非
// 'down' 返回 `null`，见该文件），本文件如果也去监听指针事件，会与它对同一次点击各判一次，
// 判两次列命中。
//
// **单舞台键位**：读 32 号票 `keybinds.ts` 的 `maniaSingleStageDefaults(columns)`（逐字复刻官方
// `VariantMappingGenerator`/`SingleStageVariantGenerator`），走 `resolveRulesetBindings` +
// `SETTINGS_SCHEMA.rulesetKeyBindingOverrides`，可重绑。
//
// **双舞台键位（`ManiaStageSplit.stageCount === 2`）是本文件独有的缺口**：32 号票的
// `keybinds.ts` 只实现了单舞台变体（`RulesetScope.variant` 语义是"单舞台列数"，没有"双舞台"这个
// 维度），改键存储/`resolveRulesetBindings` 都不认识双舞台。本文件因此**不经过 `keybinds.ts`**，
// 直接按官方 `DualStageVariantGenerator`（`git show
// pinned-b11b274d:osu.Game.Rulesets.Mania/DualStageVariantGenerator.cs` 只读核对，逐字抄常量）
// 铺一份**不可重绑**的默认键位：
//   舞台 0：左手 Q/W/E/R（不足则从末尾开始取，同 `VariantMappingGenerator` 算法），
//           右手 I/O/P/BracketLeft，中间特殊键 V。
//   舞台 1：左手 S/D/F/G，右手 J/K/L/Semicolon，中间特殊键 B。
//   （官方 10K-每舞台特殊分支——`singleStageVariant===10` 用 Q/W/E/R/V 与 M/I/O/P/[ 这组不同的
//   数组——在本仓不可达：`maniaStageSplit()` 只在 `totalColumnsFromCS > 10` 时才拆双舞台，
//   `perStageColumns = Math.trunc(total/2)`，CS 上限 18 ⇒ `perStageColumns` 最大 9，永远小于
//   10，因此这个特殊分支的常量数组本文件不搬。）
// ⚠️ **已知缺口**：`perStageColumns >= 8`（16K/17K/18K CS，每侧需要第 4 个右手键）时，右手第 4 个
// 键是 `BracketLeft`（`[`）；`src/settings/inputEvents.ts` 的 `CODE_TO_PHYSICAL` 表**没有登记
// `BracketLeft`**（本文件不拥有 `src/settings/`，不能补）——`physicalKeyFromKeyboardEvent` 对这个
// 物理键恒返回 `null`，这一列在双舞台超宽谱面上无法通过键盘触发。已写入最终报告，需要
// `src/settings/inputEvents.ts` 的所有者补一条 `BracketLeft: 'bracketleft'` 才能收口。
//
// **松开语义**：官方 `ManiaInputManager` 用 `SimultaneousBindingMode.Unique`（`git show
// pinned-b11b274d:osu.Game.Rulesets.Mania/ManiaInputManager.cs` 核对）——与 catch/taiko 同一套，
// 复用 `InputCapture.ts` 导出的 `HeldActionTracker`。mania 每列固定单键（不像 catch 的
// `moveLeft={Z,←}` 那样一个动作绑两个物理键），但仍然过 `HeldActionTracker` 而不是简化成
// `Map<PhysicalKey, column>` 直接查——这样双舞台/单舞台、以及未来任何"一个动作多个物理键"的
// 重绑值都走同一套语义，不需要为"简化版"与"完整版"两条路径分别验证。

import type { ManiaRuleset, ManiaInputEvent } from './ManiaRuleset.ts'
import type { ManiaStageSplit } from './columns.ts'
import { chord, resolveRulesetBindings, type RulesetScope, type Slot, type RulesetKeyBindingOverrides } from '../../settings/keybinds.ts'
import { physicalKeyFromKeyboardEvent } from '../../settings/inputEvents.ts'
import { getSetting, subscribeSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { correctedTrackTimeMs, HeldActionTracker } from '../../engine/InputCapture.ts'
import type { AudioClock } from '../../engine/AudioClock.ts'

export interface ManiaInputHandle {
  detach(): void
  /** 强制松开当前所有持有中的列（暂停/失焦时用）——长条暂停时若不补发松开，恢复后会一直判定
   *  为"仍在按住"，见 `Gameplay.svelte` `dispatch()` 头注释。 */
  releaseAll(): void
}

/** 官方 `DualStageVariantGenerator` 的舞台 0/1 常量（见文件头注释出处），非 10K-每舞台特殊分支
 *  版本——本仓双舞台场景到不了 `singleStageVariant===10`，见文件头注释。 */
const DUAL_STAGE_0_LEFT = ['q', 'w', 'e', 'r']
const DUAL_STAGE_0_RIGHT = ['i', 'o', 'p', 'bracketleft']
const DUAL_STAGE_0_SPECIAL = 'v'
const DUAL_STAGE_1_LEFT = ['s', 'd', 'f', 'g']
const DUAL_STAGE_1_RIGHT = ['j', 'k', 'l', 'semicolon']
const DUAL_STAGE_1_SPECIAL = 'b'

/** 逐字复刻 `VariantMappingGenerator.GenerateKeyBindingsFor(columns)` 的算法本体（与
 *  `keybinds.ts` 的 `maniaSingleStageDefaults` 同一份算法结构，只是喂给它的左右手/特殊键数组
 *  不同——单舞台与双舞台官方本就用不同的常量数组，不是同一份数据）。返回"本舞台内局部列号 →
 *  物理键"，调用方负责加上舞台偏移换算成全局列号。 */
export function stageKeyLayoutSlots(perStageColumns: number, leftKeys: readonly string[], rightKeys: readonly string[], specialKey: string): string[] {
  const half = Math.floor(perStageColumns / 2)
  const out: string[] = []
  for (let i = leftKeys.length - half; i < leftKeys.length; i++) out.push(leftKeys[i]!)
  if (perStageColumns % 2 === 1) out.push(specialKey)
  for (let i = 0; i < half; i++) out.push(rightKeys[i]!)
  return out
}

/** 全局列号（跨舞台，`ManiaInputEvent.column` 的同一整数空间） → 绑定它的物理键 chord 列表
 *  （单舞台走可重绑的 `resolveRulesetBindings`；双舞台走本文件硬编码的官方默认值，见文件头注释）。 */
export function buildBindings(split: ManiaStageSplit, overrides: RulesetKeyBindingOverrides): Map<string, readonly Slot[]> {
  if (split.stageCount === 1) {
    const scope: RulesetScope = { ruleset: 'mania', variant: split.perStageColumns }
    return resolveRulesetBindings(scope, overrides)
  }

  const out = new Map<string, readonly Slot[]>()
  const stage0Keys = stageKeyLayoutSlots(split.perStageColumns, DUAL_STAGE_0_LEFT, DUAL_STAGE_0_RIGHT, DUAL_STAGE_0_SPECIAL)
  const stage1Keys = stageKeyLayoutSlots(split.perStageColumns, DUAL_STAGE_1_LEFT, DUAL_STAGE_1_RIGHT, DUAL_STAGE_1_SPECIAL)
  stage0Keys.forEach((key, localColumn) => out.set(`key${localColumn}`, [chord(key), null]))
  stage1Keys.forEach((key, localColumn) => out.set(`key${split.perStageColumns + localColumn}`, [chord(key), null]))
  return out
}

const COLUMN_ACTION = /^key(\d+)$/

export function columnFromAction(action: string): number {
  const m = COLUMN_ACTION.exec(action)
  return m ? Number(m[1]) : -1
}

/**
 * 在 `target` 上挂 mania 的键盘监听，按列 press/release，喂给 `ruleset.applyInput()`。
 * `onAction`（可选）在一列**新按下**时额外调用一次（动作 id 是 `key${globalColumn}`），供按键
 * 计数器消费。
 */
export function attachManiaInput(_target: HTMLElement, clock: AudioClock, ruleset: ManiaRuleset, onAction?: (actionId: string) => void): ManiaInputHandle {
  const tracker = new HeldActionTracker()
  let split = ruleset.stageSplit
  let bindings = buildBindings(split, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))

  const unsubscribeOverrides = subscribeSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, (overrides) => {
    bindings = buildBindings(split, overrides)
  })

  /** 谱面加载/重开可能改变列数——每次按键前核对一次 `stageSplit` 有没有变，变了就重建绑定表。
   *  比额外挂一个"谱面切换"事件更简单：这条检查本身很便宜，且 mania 一局内列数不会变，
   *  多做一次比较不是热点。 */
  function refreshSplitIfChanged(): void {
    const current = ruleset.stageSplit
    if (current.perStageColumns === split.perStageColumns && current.stageCount === split.stageCount) return
    split = current
    bindings = buildBindings(split, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))
  }

  function dispatch(column: number, action: ManiaInputEvent['action'], timeStampMs: number): void {
    ruleset.applyInput({ column, action, timeMs: correctedTrackTimeMs(timeStampMs, clock) })
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return
    const key = physicalKeyFromKeyboardEvent(e)
    if (key === null) return
    refreshSplitIfChanged()
    const newlyActive = tracker.press(bindings, key)
    for (const action of newlyActive) {
      const column = columnFromAction(action)
      if (column < 0) continue
      dispatch(column, 'press', e.timeStamp)
      onAction?.(action)
    }
  }

  function onKeyUp(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (key === null) return
    const released = tracker.release(key)
    for (const action of released) {
      const column = columnFromAction(action)
      if (column < 0) continue
      dispatch(column, 'release', e.timeStamp)
    }
  }

  function forceReleaseAll(timeStampMs: number): void {
    const released = tracker.releaseAll()
    for (const action of released) {
      const column = columnFromAction(action)
      if (column < 0) continue
      dispatch(column, 'release', timeStampMs)
    }
  }

  function onBlur(): void {
    forceReleaseAll(performance.now())
  }

  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('blur', onBlur)

  return {
    releaseAll(): void {
      forceReleaseAll(performance.now())
    },
    detach(): void {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
      unsubscribeOverrides()
    },
  }
}
