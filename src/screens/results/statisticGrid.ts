// 46h：结算页成绩面板下部的统计网格（照官方 `ExpandedPanelMiddleContent.cs:192-229` 的三行 `GridContainer`）、
// 最大连击的 PERFECT 标记（`ComboStatistic.cs:33`、`:36-44`）、游玩日期（`ExpandedPanelMiddleContent.cs:235-236`、`PlayedOnText.cs:50`）。
//
// 纯逻辑放在这里，`Results.svelte` 与 `StatisticDisplay.svelte` 只读结果，不在 .svelte 里写判断。
// 时刻常数全部来自 `resultsAccuracyTimeline.ts`（46g 已照官方对过），这里不另起数字。

import { HitResult, affectsCombo } from '../../scoring/hitResult.ts'
import { formatAbsoluteDateTime } from '../../scores/scoreTimeLabel.ts'
import { ACCURACY_TRANSFORM_DURATION, STAT_APPEAR_AT, STAT_APPEAR_INTERVAL } from '../resultsAccuracyTimeline.ts'
import type { DisplayStatistic } from '../resultsBreakdown.ts'
import { t } from '../../i18n/index.ts'
import { ResultsStrings } from '../../i18n/strings/results.ts'
import { clamp01 } from '../../scoring/mathUtils.ts'

/**
 * 判定行按「是否不高于 Perfect」切成第二、三行（官方 `ExpandedPanelMiddleContent.cs:214` 的 `Result <= HitResult.Perfect` 与 `:224` 的 `> Perfect`）。
 * 比的是 `HitResult` 的底层整数（声明顺序，`hitResult.ts:18-39`），不是 `[Order]`（`hitResult.ts:8-11` 的注释）。
 * 两行各自保持输入顺序（输入已是官方 `GetStatisticsForDisplay` 的顺序）。
 */
export function splitStatisticRows<T extends Pick<DisplayStatistic, 'result'>>(rows: readonly T[]): { second: T[]; third: T[] } {
  const second: T[] = []
  const third: T[] = []
  for (const row of rows) {
    if (row.result <= HitResult.Perfect) second.push(row)
    else third.push(row)
  }
  return { second, third }
}

/**
 * 本局可达的最大连击：满数里 `AffectsCombo()` 的判定数之和（官方 `ScoreInfoExtensions.cs:69` 的 `GetMaximumAchievableCombo()`）。
 * 入参是 `ScoreProcessor.maximumResultCounts`（`scoreProcessor.ts:311`，模拟全中后的快照，口径与官方 `MaximumStatistics` 相同）。
 * 不用 `maximumCombo`（`scoreProcessor.ts:313`）：那是模拟里的 highestCombo，同一个量，但不是官方这个方法的定义。
 */
export function maxAchievableCombo(maximumCounts: ReadonlyMap<HitResult, number>): number {
  let total = 0
  for (const [result, count] of maximumCounts) {
    if (affectsCombo(result)) total += count
  }
  return total
}

/**
 * 最大连击是否等于本局可达的最大连击（官方 `ComboStatistic.cs:33` 的 `combo == maxCombo`）。
 * 出现条件只有这一条，没有别的守卫：可达连击为 0、最大连击也为 0（例如只有一个摇铃的 taiko 局）时同样为真。
 */
export function isComboPerfect(highestCombo: number, maximumCounts: ReadonlyMap<HitResult, number>): boolean {
  return highestCombo === maxAchievableCombo(maximumCounts)
}

/**
 * 最大连击的满数（官方 `ComboStatistic(score.MaxCombo, score.GetMaximumAchievableCombo())`，`ExpandedPanelMiddleContent.cs:77`）。
 * 传入官方的是整数、不会为空，`CounterStatistic.cs:56-65` 只在满数为空时才省略「/满数」，所以可达连击为 0 时也返回 0，照样显示「/0」。
 */
export function comboMaxCount(maximumCounts: ReadonlyMap<HitResult, number>): number {
  return maxAchievableCombo(maximumCounts)
}

/**
 * 满数的显示文本：官方 `CounterStatistic.cs:64` 的 `Text = $"/{maxCount}"`，斜杠与数字之间没有空格。
 * 没有满数（`null` 或 `undefined`，官方的 `maxCount == null`）时为 `undefined`，整段不显示。判定项与最大连击共用这一处。
 */
export function maxCountLabel(maxCount: number | null | undefined): string | undefined {
  return maxCount === null || maxCount === undefined ? undefined : `/${maxCount}`
}

/** 最大连击项的序号（与 `resultsAccuracyTimeline.ts` 的 `statOpacityAt` 一致：0 准确率、1 最大连击、2 空着（官方 pp 的位置）、3 起为判定行）。 */
const COMBO_STAT_INDEX = 1

/**
 * PERFECT 标记相对连击项的延迟与淡入（官方 `ComboStatistic.cs:42-43`：`BeginDelayedSequence(ACCURACY_TRANSFORM_DURATION / 2)` 后 `FadeIn(50)`）。
 * 延迟从连击项开始淡入（650 ms）起算，所以标记在 650 + 1500 = 2150 ms 开始淡入。
 */
export const PERFECT_MARK_DELAY = ACCURACY_TRANSFORM_DURATION / 2
export const PERFECT_MARK_FADE_IN = 50
export const PERFECT_MARK_AT = STAT_APPEAR_AT + STAT_APPEAR_INTERVAL * COMBO_STAT_INDEX + PERFECT_MARK_DELAY

/**
 * PERFECT 标记的不透明度。不是 PERFECT 时恒为 0；是时从 `PERFECT_MARK_AT` 起 `PERFECT_MARK_FADE_IN` 内淡入。
 * `elapsed` 为 `Infinity`（不播时间线）时直接是终态 1，与 `statOpacityAt` 的约定相同。
 */
export function perfectMarkOpacityAt(elapsed: number, perfect: boolean): number {
  if (!perfect) return 0
  return clamp01((elapsed - PERFECT_MARK_AT) / PERFECT_MARK_FADE_IN)
}

/**
 * 游玩日期的文字（官方 `PlayedOnText.cs:50` 的「Played on {0}」）。日期部分接 `formatAbsoluteDateTime`（同一个格式，不另写一份）。
 * `playedAt` 缺省、不是有限正数时返回 `null`，整行不显示（官方 `score.Date != default` 的那一支，`ExpandedPanelMiddleContent.cs:235`）。
 */
export function playedOnLabel(playedAt: number | undefined, prefer24Hour = true): string | null {
  if (playedAt === undefined || !Number.isFinite(playedAt) || playedAt <= 0) return null
  return t(ResultsStrings.playedOn, { date: formatAbsoluteDateTime(playedAt, prefer24Hour) })
}

// ---- #17 PR-2：Argon V2 统计格（`osu.Game/Screens/RankingV2/Argon/ArgonScoreStatisticsGrid.cs`，`latest-20261126`） ----

/**
 * 基础判定分成两行（`:157-176`）：不超过 4 个时全进第一行；超过 4 个时第一行取前 `⌊n/2⌋` 个，其余进第二行（mania 的 6 档是 3 + 3）。
 * 输入是 `splitStatisticRows` 的 `second`（不高于 Perfect 的那些，与官方 `IsBasic()` 是同一组），顺序不变。
 */
export function splitBasicRows<T>(basics: readonly T[]): [T[], T[]] {
  const take = basics.length > 4 ? Math.floor(basics.length / 2) : 4
  return [basics.slice(0, take), basics.slice(take)]
}

/** 准确率格描 PERFECT 边的条件：准确率恰好是 1（`:145` 的 `newScore.Accuracy == 1`）。 */
export function isAccuracyPerfect(accuracy: number): boolean {
  return accuracy === 1
}
