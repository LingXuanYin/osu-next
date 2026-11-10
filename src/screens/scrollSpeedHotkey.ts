// 20b：游玩中调 mania 滚动速度的热键（F3 降、F4 升）的两个纯判断：这一刻允不允许调、这次按键是升还是降。
//
// 官方（pinned-b11b274d）：
//   - `osu.Game/Rulesets/UI/Scrolling/DrawableScrollingRuleset.cs:75`：`AllowScrollSpeedAdjustment = UserScrollSpeedAdjustment && player?.AllowCriticalSettingsAdjustment != false`；
//     `:215-227` `OnPressed`：`IncreaseScrollSpeed` → `AdjustScrollSpeed(1)`，`DecreaseScrollSpeed` → `AdjustScrollSpeed(-1)`，允许时才调，两个动作都返回 true（吃掉按键）；
//     只有 mania 允许玩家改（`DrawableTaikoRuleset.cs:44`、`DrawableCatchRuleset.cs:26` 把 `UserScrollSpeedAdjustment` 关掉）。
//   - `osu.Game/Screens/Play/Player.cs:123`：基类 `AllowCriticalSettingsAdjustment { get; } = true`；回放播放器 `ReplayPlayer : Player` 沿用，所以回放与 autoplay 随时可调。
//   - `osu.Game/Screens/Play/SubmittingPlayer.cs:174-189`：单人游玩（`SoloPlayer : SubmittingPlayer`）里为假的两种情况：
//     不在休息时间、且游玩时间距 `GameplayStartTime` 超过 10000 ms（「与 stable 一致，防止玩家做太怪的事」）；`GameplayClockContainer.IsPaused`。
//   - 缺省键位：`osu.Game/Input/Bindings/GlobalActionContainer.cs:177-178`（F3 = `DecreaseScrollSpeed`，F4 = `IncreaseScrollSpeed`），本仓在 `keybinds.ts` 的 inGame 分类。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalShortcutOverrides, type PhysicalKey } from '../settings/keybinds.ts'

export interface CriticalSettingsInput {
  /** 观看回放或 autoplay（官方 `ReplayPlayer`）。 */
  readonly watching: boolean
  /** 暂停中（含恢复确认门：时钟还没真的走起来）。 */
  readonly paused: boolean
  /** 官方 `IsBreakTime`（`BreakTracker.cs:54-68`），本仓 `localPlayingState.ts` 的 `isBreakTimeFor`。 */
  readonly isBreakTime: boolean
  readonly currentTimeMs: number
  readonly gameplayStartTimeMs: number
}

/** 官方 `AllowCriticalSettingsAdjustment`：回放恒真；单人游玩见文件头。 */
export function allowCriticalSettingsAdjustment(input: CriticalSettingsInput): boolean {
  if (input.watching) return true
  if (!input.isBreakTime && input.currentTimeMs - input.gameplayStartTimeMs > 10000) return false
  if (input.paused) return false
  return true
}

/**
 * 这次按键是不是调滚动速度的动作：命中提高返回 +1，命中降低返回 −1，都不是返回 null。
 * 绑定按当前覆盖现取（改键即时生效）；修饰键精确相等（`GlobalActionContainer.cs:22` 的 `KeyCombinationMatchingMode.Modifiers`）。
 * `pressedKeys` 含触发键本身（与 `slotMatchesExactModifiers` 的约定一致）。
 */
export function scrollSpeedAmountFor(triggerKey: PhysicalKey, pressedKeys: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides): 1 | -1 | null {
  const bindings = resolveGlobalBindings('inGame', overrides)
  const hit = (action: 'increaseScrollSpeed' | 'decreaseScrollSpeed'): boolean =>
    bindings.get(action)?.some((slot) => slotMatchesExactModifiers(slot, pressedKeys, triggerKey)) ?? false
  if (hit('increaseScrollSpeed')) return 1
  if (hit('decreaseScrollSpeed')) return -1
  return null
}
