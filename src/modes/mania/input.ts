// 25b 号票新建：mania 的键盘输入——原先完全没有键盘监听，只能靠 `ManiaPlayfieldRenderer.toModelInput`
// 的鼠标点击降级后备（且只有按下，没有松开，长条尾判永远靠 `advance()` 的自动 miss 兜底）。
// 与 `modes/catch/input.ts` 同一套架构："输入自挂"，由 `registry.ts` 的
// `attachModeSpecificInput('mania', ...)` 挂载，不经过 `src/engine/InputCapture.ts` 的通用管线，
// 也**不监听指针事件**——25c 号票核实官方桌面端 mania 完全没有"鼠标点列"这回事
// （`ManiaTouchInputArea` 只处理 `OnTouchDown`/`OnTouchUp`，且这层覆盖默认关闭，见
// `ManiaPlayfieldRenderer.toModelInput` 头注释），`toModelInput` 因此改成恒返回 `null`，本文件
// 也就不需要再为"避免和它各判一次"这件事设计了，但仍然保持不监听指针事件（本来就没有这个输入源）。
//
// **单舞台键位**：读 32 号票 `keybinds.ts` 的 `maniaSingleStageDefaults(columns)`（逐字复刻官方
// `VariantMappingGenerator`/`SingleStageVariantGenerator`），走 `resolveRulesetBindings` +
// `SETTINGS_SCHEMA.rulesetKeyBindingOverrides`，可重绑。
//
// **双舞台键位（`ManiaStageSplit.stageCount === 2`）——25c 号票收口**：25b 号票遗留的缺口是
// `RulesetScope.variant` 当时只表达"单舞台列数"，没有"双舞台"这个维度，`buildBindings` 因此绕开
// `keybinds.ts` 自己铺一份不可重绑的默认键位。`keybinds.ts` 现在复用官方
// `ManiaRuleset.cs` `enum PlayfieldType`（`Single = 0`/`Dual = 1000`）本身的编号：
// `variant = 1000 + 2×每舞台列数`（`maniaDualStageVariant`），与单舞台的 1–10 天然不相交，
// `resolveRulesetBindings` 因此原生支持双舞台，本文件不再需要自己维护一份默认键位表/自己的
// `stageKeyLayoutSlots` 生成逻辑——两个都已经搬进 `keybinds.ts`（`maniaDualStageDefaults`），
// 可重绑、也走同一套 `SETTINGS_SCHEMA.rulesetKeyBindingOverrides` 订阅。
//
// **松开语义**：官方 `ManiaInputManager` 用 `SimultaneousBindingMode.Unique`（`git show
// pinned-b11b274d:osu.Game.Rulesets.Mania/ManiaInputManager.cs` 核对）——与 catch/taiko 同一套，
// 复用 `InputCapture.ts` 导出的 `HeldActionTracker`。mania 每列固定单键（不像 catch 的
// `moveLeft={Z,←}` 那样一个动作绑两个物理键），但仍然过 `HeldActionTracker` 而不是简化成
// `Map<PhysicalKey, column>` 直接查——这样双舞台/单舞台、以及未来任何"一个动作多个物理键"的
// 重绑值都走同一套语义，不需要为"简化版"与"完整版"两条路径分别验证。

import type { ManiaRuleset, ManiaInputEvent } from './ManiaRuleset.ts'
import type { ManiaStageSplit } from './columns.ts'
import { resolveRulesetBindings, maniaDualStageVariant, type RulesetScope, type Slot, type RulesetKeyBindingOverrides } from '../../settings/keybinds.ts'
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

/** 逐字复刻 `VariantMappingGenerator.GenerateKeyBindingsFor(columns)` 的算法本体——**保留导出与
 *  既有单测**：`keybinds.ts` 的 `maniaDualStageDefaults`/`maniaSingleStageDefaults` 现在各自内部
 *  维护同一份算法结构（喂给它的左右手/特殊键数组不同，单舞台与双舞台官方本就用不同的常量数组，
 *  不是同一份数据），这里不再被 `buildBindings` 调用，但作为"这个算法长什么样"的独立可测文档保留。 */
export function stageKeyLayoutSlots(perStageColumns: number, leftKeys: readonly string[], rightKeys: readonly string[], specialKey: string): string[] {
  const half = Math.floor(perStageColumns / 2)
  const out: string[] = []
  for (let i = leftKeys.length - half; i < leftKeys.length; i++) out.push(leftKeys[i]!)
  if (perStageColumns % 2 === 1) out.push(specialKey)
  for (let i = 0; i < half; i++) out.push(rightKeys[i]!)
  return out
}

/** 全局列号（跨舞台，`ManiaInputEvent.column` 的同一整数空间） → 绑定它的物理键 chord 列表——
 *  单舞台/双舞台现在**都**走可重绑的 `resolveRulesetBindings`（见文件头注释 25c 号票收口）。 */
export function buildBindings(split: ManiaStageSplit, overrides: RulesetKeyBindingOverrides): Map<string, readonly Slot[]> {
  const scope: RulesetScope = { ruleset: 'mania', variant: split.stageCount === 2 ? maniaDualStageVariant(split.perStageColumns) : split.perStageColumns }
  return resolveRulesetBindings(scope, overrides)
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
    const released = tracker.release(bindings, key)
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
