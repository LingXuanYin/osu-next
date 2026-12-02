// 结算页准确率圈与评级字母的入场时间线（46g，DEBTS D287、D290）。
//
// 纯函数：给定评级、准确率、经过的毫秒数，算出圈、分级圈、准确率圈、徽章、评级字母各层的状态。
// 时间零点 = 官方 `AccuracyCircle.LoadComplete`（组件挂载）。注释里的 `:行号` 指
// `osu.Game/Screens/Ranking/Expanded/Accuracy/` 下的文件（pinned-b11b274d）。
// 截断准确率不在这里写死：调用方按该局模式把 `AccuracyCutoffs` 传进来（46g 裁定 2，catch 与基类各一份）。
// 缓动一律走 `src/storyboard/easing.ts`，名字照官方 `Easing` 枚举（`Easing.OutQuint` 等）。

import { Easing, applyEasing } from '../storyboard/easing.ts'
import { ScoreRank, adjustRankForSilverMods } from '../scoring/rank.ts'
import type { AccuracyCutoffs } from '../scoring/scoreProcessor.ts'
import { clamp01 } from '../scoring/mathUtils.ts'

// ---- AccuracyCircle.cs 常数 ----

/** 整个圈从 0 放大到 1 的时长（`:39`、`:216`，OutQuint）。 */
export const APPEAR_DURATION = 200
/** 准确率圈开始填充的时刻（`:44`）。 */
export const ACCURACY_TRANSFORM_DELAY = 450
/** 准确率圈填到目标值的时长（`:49`，缓动 OutPow10，`:89`、`:269`）。 */
export const ACCURACY_TRANSFORM_DURATION = 3000
/** 评级字母出现：相对准确率填充开始再过的时间（`:54`，= 3000 / 2）。 */
export const TEXT_APPEAR_DELAY = ACCURACY_TRANSFORM_DURATION / 2
/** 分级圈开始展开（`:59`）。 */
export const RANK_CIRCLE_TRANSFORM_DELAY = 150
/** 分级圈展开的时长（`:64`，缓动同 OutPow10，`:230-231`）。 */
export const RANK_CIRCLE_TRANSFORM_DURATION = 800
/** 分级圈的内半径比例（`:69`）。 */
export const RANK_CIRCLE_RADIUS = 0.05
/** 准确率圈的内半径比例（`:74`）。 */
export const ACCURACY_CIRCLE_RADIUS = 0.2
/** SS 段在准确率上的宽度（`:79`，画成 1%）。 */
export const VIRTUAL_SS_PERCENTAGE = 0.01
/** 分级段之间的缝（`:84`，2 / 360）。 */
export const GRADE_SPACING_PERCENTAGE = 2 / 360
/** 准确率圈比分级圈「多填」的视觉偏移（`:264`）。 */
export const VISUAL_ALIGNMENT_OFFSET = 0.001
/** 失败的 S：淡入时长（`:339`）与拉回时长（`:354`、`:357`）。 */
export const FAILED_S_ADJUST_DURATION = 200
export const FAILED_S_PULL_BACK_DURATION = 70

// ---- RankBadge.cs / RankText.cs 常数 ----

/** 徽章淡入（`RankBadge.cs:91`）与光晕层淡出（`RankBadge.cs:92`，In）。 */
export const BADGE_FADE_IN = 50
export const BADGE_OVERLAY_FADE_OUT = 500
/** 评级字母：下落段（`RankText.cs:106-108`，200 ms OutBounce）；D 及以下的歪斜（`:110-115`，700 ms 后，150 ms In）。 */
export const RANK_TEXT_BOUNCE_DURATION = 200
export const RANK_TEXT_TILT_DELAY = 700
export const RANK_TEXT_TILT_DURATION = 150
/** S 及以上字母从 1.05 缩回 1（`RankText.cs:123-124`，3000 ms OutQuint）。 */
export const RANK_TEXT_SCALE_DURATION = 3000
/** 闪光层：X 及以上 3000 ms 线性（`:126-128`）；其余 1200 ms OutQuint（`:133`）；X 光晕 800 ms OutQuint（`:129`）。 */
export const FLASH_DURATION_X = 3000
export const FLASH_DURATION_OTHER = 1200
export const SUPER_FLASH_DURATION = 800

/** 评级字母出现时刻（相对 `LoadComplete`）：450 + 1500。 */
export const TEXT_APPEAR_AT = ACCURACY_TRANSFORM_DELAY + TEXT_APPEAR_DELAY

/** 组件里最晚结束的变换（X 闪光 1950 + 3000）；超过它之后各层都是终态。 */
export const TIMELINE_END = TEXT_APPEAR_AT + FLASH_DURATION_X

// ---- 截断准确率：由调用方按该局模式传入（`scoreProcessor.ts` 的 `accuracyCutoffsForMode`），这里不写常数 ----

/** 某一档评级的截断（官方 `AccuracyCutoffFromRank`）。F 不在官方表里，落到 `d`（= 0）。 */
export function accuracyCutoff(cutoffs: AccuracyCutoffs, rank: ScoreRank): number {
  switch (rank) {
    case ScoreRank.X:
    case ScoreRank.XH:
      return cutoffs.x
    case ScoreRank.S:
    case ScoreRank.SH:
      return cutoffs.s
    case ScoreRank.A:
      return cutoffs.a
    case ScoreRank.B:
      return cutoffs.b
    case ScoreRank.C:
      return cutoffs.c
    default:
      return cutoffs.d
  }
}

/** `applyEasing(easing, (elapsed - start) / duration)`，越界钳到 [0, 1]。 */
function easeAt(easing: Easing, elapsed: number, start: number, duration: number): number {
  return applyEasing(easing, clamp01((elapsed - start) / duration))
}

/**
 * 官方 `AccuracyCircle.inverseEasing`（`:409-426`）：给定缓动与目标值，反解出缓动的自变量。
 * 与官方逐行一致；多出一道迭代上限，只为防止 `targetValue` 超出缓动值域时死循环（正常输入到不了）。
 * `targetValue` 为 NaN 时循环一次都不进，返回 0（和官方一样）。
 */
export function inverseEasing(easing: Easing, targetValue: number): number {
  let test = 0
  let result = 0
  let count = 2
  while (Math.abs(result - targetValue) > 0.005) {
    const dir = Math.sign(targetValue - result)
    test += (dir * 1) / count
    result = applyEasing(easing, test)
    count++
    if (count > 100_000) break
  }
  return test
}

/**
 * 准确率圈的目标填充值（官方 `:235-267`，三处修正）：
 * 1. 落在分级段之间的缝里（与 S/A/B/C 截断的距离 ≤ 半个缝）时，挪到缝的外侧半个缝处（"就高"）；
 * 2. X / XH 填满到 1；其余封顶在 SS 段之前（`X - VIRTUAL_SS - 半个缝`）；
 * 3. 目标值小于 1 且不小于视觉偏移时，减去 `VISUAL_ALIGNMENT_OFFSET`（`:264-267`）。
 */
export function accuracyFillTarget(accuracy: number, rank: ScoreRank, cutoffs: AccuracyCutoffs): number {
  const half = GRADE_SPACING_PERCENTAGE / 2
  let target = accuracy
  for (const p of [cutoffs.s, cutoffs.a, cutoffs.b, cutoffs.c]) {
    if (Math.abs(p - target) <= half) {
      const tipping = target - p >= 0 ? 1 : -1
      target = p + tipping * half
      break
    }
  }
  if (rank === ScoreRank.X || rank === ScoreRank.XH) {
    target = 1
  } else {
    target = Math.min(cutoffs.x - VIRTUAL_SS_PERCENTAGE - half, target)
  }
  if (target < 1 && target >= VISUAL_ALIGNMENT_OFFSET) {
    target -= VISUAL_ALIGNMENT_OFFSET
  }
  return target
}

export interface BadgeSpec {
  readonly rank: ScoreRank
  /** 徽章对应的截断准确率（`RankBadge.Accuracy`）。 */
  readonly accuracy: number
  /** 徽章在圈上的位置参数，0..1，从正上方起按公式转（`RankBadge.cs:57-60`、`:97-104`）。 */
  readonly position: number
}

/** 六个徽章的位置参数（`AccuracyCircle.cs:177-192`）。silver 时 S / X 徽章分别显示为 SH / XH。 */
export function accuracyBadges(silver: boolean, cutoffs: AccuracyCutoffs): readonly BadgeSpec[] {
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
  const cD = accuracyCutoff(cutoffs, ScoreRank.D)
  const cC = accuracyCutoff(cutoffs, ScoreRank.C)
  const cB = accuracyCutoff(cutoffs, ScoreRank.B)
  const cA = accuracyCutoff(cutoffs, ScoreRank.A)
  const cS = accuracyCutoff(cutoffs, ScoreRank.S)
  const cX = accuracyCutoff(cutoffs, ScoreRank.X)
  return [
    { rank: ScoreRank.D, accuracy: cD, position: lerp(cD, cC, 0.5) },
    { rank: ScoreRank.C, accuracy: cC, position: lerp(cC, cB, 0.5) },
    { rank: ScoreRank.B, accuracy: cB, position: lerp(cB, cA, 0.5) },
    { rank: ScoreRank.A, accuracy: cA, position: lerp(cA, cS, 0.25) },
    {
      rank: adjustRankForSilverMods(ScoreRank.S, silver),
      accuracy: cS,
      position: lerp(cS, cX - VIRTUAL_SS_PERCENTAGE, 0.25),
    },
    { rank: adjustRankForSilverMods(ScoreRank.X, silver), accuracy: cX, position: cX },
  ]
}

/** 准确率圈的填充（0..1）。`failedS` 时在评级字母出现那一刻改拉回到 S 线下方（`:353-354`）。 */
export function accuracyFillAt(elapsed: number, target: number, failedS: boolean, cutoffs: AccuracyCutoffs): number {
  const base = (e: number): number =>
    target * easeAt(Easing.OutPow10, e, ACCURACY_TRANSFORM_DELAY, ACCURACY_TRANSFORM_DURATION)
  if (!failedS || elapsed < TEXT_APPEAR_AT) return base(elapsed)
  const from = base(TEXT_APPEAR_AT)
  const to = cutoffs.s - GRADE_SPACING_PERCENTAGE / 2 - VISUAL_ALIGNMENT_OFFSET
  return from + (to - from) * easeAt(Easing.OutQuint, elapsed, TEXT_APPEAR_AT, FAILED_S_PULL_BACK_DURATION)
}

export interface BadgeState {
  readonly rank: ScoreRank
  readonly position: number
  /** 徽章本体的不透明度（`RankBadge.Appear` 的 `FadeIn(50)`）。 */
  readonly alpha: number
  /** 光晕层的不透明度（`overlay.FadeIn().FadeOut(500, In)`，`RankBadge.cs:92`）。 */
  readonly overlayAlpha: number
  /** 出现的绝对时刻，ms（`AccuracyCircle.cs:299-300`）。 */
  readonly appearAt: number
}

/**
 * 六个徽章各自的状态。只有 `rank <= 本局评级` 的徽章会出现（`:296-297`），F 一个都不出（`:292`）。
 * 出现时刻 = 450 + inverseEasing(OutPow10, min(X - VIRTUAL, 徽章准确率) / 目标值) × 3000（`:299-300`）。
 */
export function badgeStates(
  rank: ScoreRank,
  accuracy: number,
  silver: boolean,
  elapsed: number,
  cutoffs: AccuracyCutoffs,
): BadgeState[] {
  const target = accuracyFillTarget(accuracy, rank, cutoffs)
  return accuracyBadges(silver, cutoffs).map((badge) => {
    const hidden = rank === ScoreRank.F || badge.rank > rank
    if (hidden) {
      return { rank: badge.rank, position: badge.position, alpha: 0, overlayAlpha: 0, appearAt: Infinity }
    }
    const appearAt =
      ACCURACY_TRANSFORM_DELAY +
      inverseEasing(Easing.OutPow10, Math.min(cutoffs.x - VIRTUAL_SS_PERCENTAGE, badge.accuracy) / target) *
        ACCURACY_TRANSFORM_DURATION
    const alpha = elapsed < appearAt ? 0 : clamp01((elapsed - appearAt) / BADGE_FADE_IN)
    const overlayAlpha = elapsed < appearAt ? 1 : 1 - easeAt(Easing.In, elapsed, appearAt, BADGE_OVERLAY_FADE_OUT)
    return { rank: badge.rank, position: badge.position, alpha, overlayAlpha, appearAt }
  })
}

export interface AccuracyTimelineInput {
  /** 本局评级（已经过银色升级；失败为 `ScoreRank.F`）。 */
  readonly rank: ScoreRank
  readonly accuracy: number
  /** 本局是否开了 HD / FL（只影响徽章的 SH / XH 显示）。 */
  readonly silver: boolean
  /** 本局模式的截断准确率（`accuracyCutoffsForMode`）。 */
  readonly cutoffs: AccuracyCutoffs
}

export interface AccuracyTimelineState {
  /** 分级环的全局展开进度，0..1（每段露出多少见 `results/rankDisc.ts` 的 `ringSegmentRevealEnd`）。 */
  readonly gradeProgress: number
  /** 准确率环的填充，0..1。 */
  readonly fill: number
}

/**
 * 准确率够 S、评级却是 A（只因 miss，官方 `isFailedSDueToMisses`：V1 `AccuracyCircle.cs:137`、V2 `ArgonScoreRankDisplay.cs:181`）。
 * 失败的局评级是 F，不会落进来。填环的拉回、评级盘的红闪、结算页的氛围都用这一个判定。
 */
export function isFailedSDueToMisses(rank: ScoreRank, accuracy: number, cutoffs: AccuracyCutoffs): boolean {
  return rank === ScoreRank.A && accuracy >= cutoffs.s
}

/**
 * 时间线在 `elapsed` 毫秒时的全部状态。`elapsed = Infinity` 即终态（不播时间线时用）：
 * 官方 `ExpandedPanelMiddleContent.cs:262-263` 的 `FinishTransforms(true)` 等价于把所有变换直接跳到结束。
 */
export function accuracyTimelineAt(input: AccuracyTimelineInput, elapsed: number): AccuracyTimelineState {
  const { rank, accuracy, cutoffs } = input
  const target = accuracyFillTarget(accuracy, rank, cutoffs)
  return {
    gradeProgress: easeAt(Easing.OutPow10, elapsed, RANK_CIRCLE_TRANSFORM_DELAY, RANK_CIRCLE_TRANSFORM_DURATION),
    fill: accuracyFillAt(elapsed, target, isFailedSDueToMisses(rank, accuracy, cutoffs), cutoffs),
  }
}

// ---- 成绩面板的数值淡入（46g 裁定 5：`ExpandedPanelMiddleContent.cs:244-258`、`Statistics/StatisticDisplay.cs:92`） ----
// 只改透明度：文本从第一帧起就是终值（Q31、spec 故事 235）。不播（`elapsed` 为 `Infinity`）时全部是终态。

/** 分数直接显示的时刻（官方 `FadeIn()` 无时长，450 ms 起）。 */
export const SCORE_APPEAR_AT = ACCURACY_TRANSFORM_DELAY

/** 统计项第 0 项（准确率）的出现时刻；之后每隔 `STAT_APPEAR_INTERVAL` 一项。 */
export const STAT_APPEAR_AT = 450
export const STAT_APPEAR_INTERVAL = 200
/** 每项数值的淡入时长（`StatisticDisplay.cs:92` 的 `content.FadeIn(100)`，缓动取框架 `FadeIn` 的默认参数）。 */
export const STAT_FADE_IN = 100

/** 分数的不透明度：450 ms 起为 1（直接显示），之前为 0。 */
export function scoreOpacityAt(elapsed: number): number {
  return elapsed >= SCORE_APPEAR_AT ? 1 : 0
}

/**
 * 统计项 `index` 的数值不透明度。序号：0 准确率、1 最大连击、2 空着（官方 pp 的位置，本仓不做 pp，不放替代项）、
 * 3 起为判定明细的各行。第 i 项从 `450 + 200 × i` ms 起淡入 100 ms。
 */
export function statOpacityAt(index: number, elapsed: number): number {
  return clamp01((elapsed - (STAT_APPEAR_AT + STAT_APPEAR_INTERVAL * index)) / STAT_FADE_IN)
}
