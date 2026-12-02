// 结算页数字滚动揭晓（#17 PR-1，推翻 Q31「总分滚动揭晓动画不做」）：时刻表与取值的纯函数。
//
// 官方（`latest-20261126`，`osu.Game/Screens/Ranking/Expanded/`）：
//   - 总分 `TotalScoreCounter.cs:25-27`：滚动 3000 ms（= `AccuracyCircle.ACCURACY_TRANSFORM_DURATION`）、OutPow10；
//   - 判定计数、最大连击 `Statistics/StatisticCounter.cs:15-17`：同上；
//   - 准确率 `Statistics/AccuracyStatistic.cs:47-48`：一半时长（1500 ms）、OutQuad（注释：`FormatAccuracy` 不进位，OutPow10 会在末尾停在差 0.01% 处很久）；
//   - 起点 `ExpandedPanelMiddleContent.cs:246-263`：分数 450 ms 起（`ACCURACY_TRANSFORM_DELAY`）；第 i 项统计 `Appear()` 在 450 + 200 i（`counter.Current.Value = …` 开始滚）；
//     不带 flair 时 `FinishTransforms(true)`：直接是终值（本仓的 `playTimeline` 为假，对应 `elapsed = Infinity`）。
//   - 整数取值：框架 `Interpolation.ValueAt`（`Interpolation.cs:316-323`）对 int/long 取 `Math.Round`。
// 缓动走 `src/storyboard/easing.ts`（名字照官方 `Easing` 枚举）。时钟是 `Results.svelte` 已有的那一个，这里只有「时刻 → 数值」。

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { ACCURACY_TRANSFORM_DELAY, ACCURACY_TRANSFORM_DURATION, STAT_APPEAR_INTERVAL } from '../resultsAccuracyTimeline.ts'

/** 分数与计数的滚动时长（`TotalScoreCounter.cs:25`、`StatisticCounter.cs:15`）。 */
export const ROLL_DURATION = ACCURACY_TRANSFORM_DURATION
/** 准确率的滚动时长（`AccuracyStatistic.cs:47`）。 */
export const ACCURACY_ROLL_DURATION = ACCURACY_TRANSFORM_DURATION / 2
/** 分数开始滚的时刻（`ExpandedPanelMiddleContent.cs:246-249`）。 */
export const SCORE_ROLL_START = ACCURACY_TRANSFORM_DELAY
/** 相邻两项统计的起滚间隔（`ExpandedPanelMiddleContent.cs:257`，`delay += 200`）。 */
export const STAT_ROLL_INTERVAL = STAT_APPEAR_INTERVAL

/** 判定明细之前占的统计序号：0 准确率、1 最大连击、2 空着（官方 pp 的位置，本仓不做 pp）；判定明细第 `k` 行的序号是 `3 + k`。 */
export const STAT_SLOTS_BEFORE_BREAKDOWN = 3

/** 第 `index` 项统计开始滚的时刻（序号同 `statOpacityAt`：0 准确率、1 最大连击、2 空着、3 起判定明细）。 */
export function statRollStart(index: number): number {
  return ACCURACY_TRANSFORM_DELAY + STAT_ROLL_INTERVAL * index
}

export interface RollSpec {
  /** 终值（滚动从 0 起，官方计数器的 `DisplayedCount` 初值）。 */
  readonly target: number
  readonly startMs: number
  readonly durationMs: number
  readonly easing: Easing
}

/** `elapsed` 毫秒时显示的值（实数）：起点之前 0，终点之后恰好是 `target`；`Infinity` 即终值。 */
export function rollingValueAt(elapsed: number, spec: RollSpec): number {
  if (Number.isNaN(elapsed)) return 0 // 时钟读数坏了：按没开始算，不把 NaN 显示到页面上
  if (elapsed >= spec.startMs + spec.durationMs) return spec.target
  if (elapsed <= spec.startMs) return 0
  return spec.target * applyEasing(spec.easing, (elapsed - spec.startMs) / spec.durationMs)
}

/** 整数计数器（分数、判定数、连击）：`rollingValueAt` 再取 `Math.round`（框架对 int/long 的插值）。 */
export function rollingCountAt(elapsed: number, spec: RollSpec): number {
  return Math.round(rollingValueAt(elapsed, spec))
}

/** 分数的滚动参数。 */
export function scoreRoll(target: number): RollSpec {
  return { target, startMs: SCORE_ROLL_START, durationMs: ROLL_DURATION, easing: Easing.OutPow10 }
}

/** 第 `index` 项计数统计（最大连击、判定数）的滚动参数。 */
export function statCountRoll(index: number, target: number): RollSpec {
  return { target, startMs: statRollStart(index), durationMs: ROLL_DURATION, easing: Easing.OutPow10 }
}

/** 准确率（0..1）的滚动参数（统计第 0 项）。 */
export function accuracyRoll(target: number): RollSpec {
  return { target, startMs: statRollStart(0), durationMs: ACCURACY_ROLL_DURATION, easing: Easing.OutQuad }
}

/**
 * 滚完的时刻：分数 450 + 3000，最后一项统计（序号 `statCount - 1`）450 + 200 (n − 1) + 3000。
 * 统计项多（判定明细行多）时晚于圈的时间线（4950 ms），结算页的时钟要走到这里，否则靠后的计数会停在半路。
 * `statCount` 是统计项总数（含官方 pp 位置空着的那一项，序号 2）。
 */
export function rollingEndMs(statCount: number): number {
  const last = Math.max(0, statCount - 1)
  return Math.max(SCORE_ROLL_START, statRollStart(last)) + ROLL_DURATION
}
