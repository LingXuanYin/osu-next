// 起播时刻（16c）：官方 `MasterGameplayClockContainer.findEarliestStartTime` 的三项取最小，
// 以及各模式的 `GameplayStartTime`（`gameplayStartTimeMs`）。
//
// 纯模块：不 import 任何渲染器、ruleset、Svelte 文件，可以直接 `node --test`。
// 规则表与逐条出处见 `.scratch/rebuild/lane-reports-2026-10-01/16c-evidence/phase1-design.md` ①
// （参照树 `pinned-b11b274d`）。`GameplayStartTime` 全仓只有这一份：`visibilityWiring.ts` 的
// `gameplayStartTimeMsFor` 引用这里。

import type { RulesetId } from '../../beatmap/types.ts'

/** 官方 `GameplayStartTime` 里 osu! 之外的固定提前量（`DrawableRuleset.cs:64`）。 */
export const DEFAULT_GAMEPLAY_LEAD_MS = 2000
/** osu! 的提前量下限（`DrawableOsuRuleset.cs:87` 的 `Math.Max(2000, …)`）。 */
export const OSU_GAMEPLAY_LEAD_FLOOR_MS = 2000

/**
 * 官方 `GameplayStartTime`。`firstObjectMs` 为 null 表示谱面没有物件，官方两处都回落到 0。
 * `osuPreemptMs` 只有 osu! 读（第一个物件的 `TimePreempt`，由改后的 AR 给出）。
 * `firstObjectMs` 取转换、加 mods 之后的第一个物件（官方 `DrawableRuleset.Objects` 的口径）。
 */
export function gameplayStartTimeMs(mode: RulesetId, firstObjectMs: number | null, osuPreemptMs: number): number {
  if (firstObjectMs === null) return 0
  if (mode === 'osu') return firstObjectMs - Math.max(OSU_GAMEPLAY_LEAD_FLOOR_MS, osuPreemptMs)
  return firstObjectMs - DEFAULT_GAMEPLAY_LEAD_MS
}

/** `findEarliestStartTimeMs` 的输入。 */
export interface EarliestStartTimeInput {
  /** 本模式的 `GameplayStartTime`（`gameplayStartTimeMs` 的结果，用转换、加 mods 之后的第一个物件算）。 */
  readonly gameplayStartTimeMs: number
  /**
   * 生谱面第一个物件的时刻：`beatmap.hitObjects[0].time`，未转换、未烤 mods。
   * 官方这一项用 `working.Beatmap`（`MasterGameplayClockContainer.cs:72,95`），与上面 `GameplayStartTime` 用的不是同一份。
   * 空谱面为 null。
   */
  readonly firstObjectMs: number | null
  /** 谱面的 `AudioLeadIn`（毫秒）。官方只在 `> 0` 时参与。 */
  readonly audioLeadInMs: number
  /** `Storyboard.earliestEventTime`；没有故事板元素为 null。 */
  readonly storyboardEarliestMs: number | null
}

/**
 * 官方 `findEarliestStartTime`（`MasterGameplayClockContainer.cs:79-100`）：三项取最小。
 * - 第一项 `min(0, GameplayStartTime)`，无条件（`:85`）；
 * - 第二项故事板最早事件，只在故事板有元素时参与（`:89-91`）；
 * - 第三项 `第一个物件 − AudioLeadIn`，只在 `AudioLeadIn > 0` 时参与（`:95-97`）。
 * 空谱面（`firstObjectMs` 为 null）时第三项不参与、不抛错。官方在 `Player.cs:608-612` 已经拦住空谱面，正常不会走到这里。
 */
export function findEarliestStartTimeMs(input: EarliestStartTimeInput): number {
  let time = Math.min(0, input.gameplayStartTimeMs)
  if (input.storyboardEarliestMs !== null) time = Math.min(time, input.storyboardEarliestMs)
  if (input.audioLeadInMs > 0 && input.firstObjectMs !== null) time = Math.min(time, input.firstObjectMs - input.audioLeadInMs)
  return time
}
