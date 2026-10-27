// 结算页准确率圈与评级字母的入场时间线（46g，DEBTS D287、D290）。
//
// 纯函数：给定评级、准确率、经过的毫秒数，算出圈、分级圈、准确率圈、徽章、评级字母各层的状态。
// 时间零点 = 官方 `AccuracyCircle.LoadComplete`（组件挂载）。注释里的 `:行号` 指
// `osu.Game/Screens/Ranking/Expanded/Accuracy/` 下的文件（pinned-b11b274d），
// 截断阈值指 `osu.Game/Rulesets/Scoring/ScoreProcessor.cs:34-39`。
// 缓动一律走 `src/storyboard/easing.ts`，数组下标即官方 `Easing` 序号（下面的 EASE_* 常量）。

import { applyEasing } from '../storyboard/easing.ts'
import { ScoreRank, adjustRankForSilverMods } from '../scoring/rank.ts'

/** 官方 `Easing` 序号（`osu.Framework/Graphics/Easing.cs`）。 */
const EASE_LINEAR = 0
const EASE_OUT = 1
const EASE_IN = 2
const EASE_OUT_QUINT = 13
const EASE_OUT_BOUNCE = 33
const EASE_OUT_POW10 = 35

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

// ---- ScoreProcessor.cs:34-39 的截断准确率 ----

const CUTOFF_X = 1
const CUTOFF_S = 0.95
const CUTOFF_A = 0.9
const CUTOFF_B = 0.8
const CUTOFF_C = 0.7
const CUTOFF_D = 0

/** 官方 `ScoreProcessor.AccuracyCutoffFromRank`（`ScoreProcessor.cs:579-606`）。F 不在官方表里，这里给 0。 */
export function accuracyCutoff(rank: ScoreRank): number {
  switch (rank) {
    case ScoreRank.X:
    case ScoreRank.XH:
      return CUTOFF_X
    case ScoreRank.S:
    case ScoreRank.SH:
      return CUTOFF_S
    case ScoreRank.A:
      return CUTOFF_A
    case ScoreRank.B:
      return CUTOFF_B
    case ScoreRank.C:
      return CUTOFF_C
    default:
      return CUTOFF_D
  }
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
}

/** `applyEasing(easing, (elapsed - start) / duration)`，越界钳到 [0, 1]。 */
function easeAt(easing: number, elapsed: number, start: number, duration: number): number {
  return applyEasing(easing, clamp01((elapsed - start) / duration))
}

/**
 * 官方 `AccuracyCircle.inverseEasing`（`:409-426`）：给定缓动与目标值，反解出缓动的自变量。
 * 与官方逐行一致；多出一道迭代上限，只为防止 `targetValue` 超出缓动值域时死循环（正常输入到不了）。
 * `targetValue` 为 NaN 时循环一次都不进，返回 0（和官方一样）。
 */
export function inverseEasing(easing: number, targetValue: number): number {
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
export function accuracyFillTarget(accuracy: number, rank: ScoreRank): number {
  const half = GRADE_SPACING_PERCENTAGE / 2
  let target = accuracy
  for (const p of [CUTOFF_S, CUTOFF_A, CUTOFF_B, CUTOFF_C]) {
    if (Math.abs(p - target) <= half) {
      const tipping = target - p >= 0 ? 1 : -1
      target = p + tipping * half
      break
    }
  }
  if (rank === ScoreRank.X || rank === ScoreRank.XH) {
    target = 1
  } else {
    target = Math.min(CUTOFF_X - VIRTUAL_SS_PERCENTAGE - half, target)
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
export function accuracyBadges(silver: boolean): readonly BadgeSpec[] {
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
  const cD = accuracyCutoff(ScoreRank.D)
  const cC = accuracyCutoff(ScoreRank.C)
  const cB = accuracyCutoff(ScoreRank.B)
  const cA = accuracyCutoff(ScoreRank.A)
  const cS = accuracyCutoff(ScoreRank.S)
  const cX = accuracyCutoff(ScoreRank.X)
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

export interface GradeSegment {
  readonly rank: ScoreRank
  /** 分级圈上这一段的起止（已经去掉两侧各半个缝，`GradedCircle` 构造函数，`GradedCircles.cs:78-79`）。 */
  readonly start: number
  readonly end: number
}

/** 六段分级圈（`GradedCircles.cs:38-61`）：D、C、B、A、S、X（SS 段是 X - VIRTUAL 到 1）。 */
export function gradeSegments(): readonly GradeSegment[] {
  const half = GRADE_SPACING_PERCENTAGE / 2
  const cX = CUTOFF_X
  const cS = CUTOFF_S
  const cA = CUTOFF_A
  const cB = CUTOFF_B
  const cC = CUTOFF_C
  const raw: ReadonlyArray<readonly [ScoreRank, number, number]> = [
    [ScoreRank.D, 0, cC],
    [ScoreRank.C, cC, cB],
    [ScoreRank.B, cB, cA],
    [ScoreRank.A, cA, cS],
    [ScoreRank.S, cS, cX - VIRTUAL_SS_PERCENTAGE],
    [ScoreRank.X, cX - VIRTUAL_SS_PERCENTAGE, 1],
  ]
  return raw.map(([rank, s, e]) => ({ rank, start: s + half, end: e - half }))
}

/** 分级段在全局进度 `progress`（0..1）下已经展开的份额（`GradedCircles.cs:70`：clamp 后减起点）。 */
export function gradeRevealFraction(segment: GradeSegment, progress: number): number {
  return Math.min(Math.max(progress, segment.start), segment.end) - segment.start
}

/** 整个圈的缩放（`AccuracyCircle.cs:216`：0 → 1，200 ms，OutQuint）。 */
export function circleScaleAt(elapsed: number): number {
  return elapsed <= 0 ? 0 : easeAt(EASE_OUT_QUINT, elapsed, 0, APPEAR_DURATION)
}

/** 准确率圈的填充（0..1）。`failedS` 时在评级字母出现那一刻改拉回到 S 线下方（`:353-354`）。 */
export function accuracyFillAt(elapsed: number, target: number, failedS: boolean): number {
  const base = (e: number): number =>
    target * easeAt(EASE_OUT_POW10, e, ACCURACY_TRANSFORM_DELAY, ACCURACY_TRANSFORM_DURATION)
  if (!failedS || elapsed < TEXT_APPEAR_AT) return base(elapsed)
  const from = base(TEXT_APPEAR_AT)
  const to = CUTOFF_S - GRADE_SPACING_PERCENTAGE / 2 - VISUAL_ALIGNMENT_OFFSET
  return from + (to - from) * easeAt(EASE_OUT_QUINT, elapsed, TEXT_APPEAR_AT, FAILED_S_PULL_BACK_DURATION)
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
export function badgeStates(rank: ScoreRank, accuracy: number, silver: boolean, elapsed: number): BadgeState[] {
  const target = accuracyFillTarget(accuracy, rank)
  return accuracyBadges(silver).map((badge) => {
    const hidden = rank === ScoreRank.F || badge.rank > rank
    if (hidden) {
      return { rank: badge.rank, position: badge.position, alpha: 0, overlayAlpha: 0, appearAt: Infinity }
    }
    const appearAt =
      ACCURACY_TRANSFORM_DELAY +
      inverseEasing(EASE_OUT_POW10, Math.min(CUTOFF_X - VIRTUAL_SS_PERCENTAGE, badge.accuracy) / target) *
        ACCURACY_TRANSFORM_DURATION
    const alpha = elapsed < appearAt ? 0 : clamp01((elapsed - appearAt) / BADGE_FADE_IN)
    const overlayAlpha = elapsed < appearAt ? 1 : 1 - easeAt(EASE_IN, elapsed, appearAt, BADGE_OVERLAY_FADE_OUT)
    return { rank: badge.rank, position: badge.position, alpha, overlayAlpha, appearAt }
  })
}

export interface RankTextState {
  /** 字母本体的不透明度。 */
  readonly alpha: number
  /** 竖直位移（px，正数向下）。 */
  readonly offsetY: number
  /** 旋转（度）。 */
  readonly rotation: number
  /** 字母缩放。 */
  readonly scale: number
  /** 同一字母的等级色闪光层不透明度（`flash`，模糊 35、放大 1.8、加法混合）。 */
  readonly flashAlpha: number
  /** X 及以上的白色大光晕不透明度（`superFlash`）。 */
  readonly superFlashAlpha: number
}

/**
 * 评级字母的 `RankText.Appear()`（`RankText.cs:100-135`），elapsed 是相对 `LoadComplete` 的绝对时刻，
 * 字母在 `TEXT_APPEAR_AT` 才开始动。
 * - 低于 A：从上方 20 落下（OutBounce，200 ms）；D 及以下在 700 ms 后再转 5°、下移 3（In，150 ms）；200 ms 淡入（OutQuint）。
 * - A 及以上：字母立即显示（`this.FadeIn()`，无淡入）；S 及以上从 1.05 缩回 1；闪光层淡出（X 及以上线性 3000 ms，其余 OutQuint 1200 ms）；
 *   X 及以上另有白色大光晕，OutQuint 800 ms。
 */
export function rankTextAt(rank: ScoreRank, elapsed: number): RankTextState {
  const r = elapsed - TEXT_APPEAR_AT
  if (r < 0) return { alpha: 0, offsetY: 0, rotation: 0, scale: 1, flashAlpha: 0, superFlashAlpha: 0 }

  if (rank < ScoreRank.A) {
    const bounce = -20 + 20 * applyEasing(EASE_OUT_BOUNCE, clamp01(r / RANK_TEXT_BOUNCE_DURATION))
    const tilted = rank <= ScoreRank.D
    const tilt = tilted ? easeAt(EASE_IN, r, RANK_TEXT_TILT_DELAY, RANK_TEXT_TILT_DURATION) : 0
    return {
      alpha: applyEasing(EASE_OUT_QUINT, clamp01(r / 200)),
      offsetY: bounce + 3 * tilt,
      rotation: 5 * tilt,
      scale: 1,
      flashAlpha: 0,
      superFlashAlpha: 0,
    }
  }

  const scale = rank >= ScoreRank.S ? 1.05 - 0.05 * easeAt(EASE_OUT_QUINT, r, 0, RANK_TEXT_SCALE_DURATION) : 1
  const isX = rank >= ScoreRank.X
  const flashAlpha = isX
    ? 1 - clamp01(r / FLASH_DURATION_X)
    : 1 - easeAt(EASE_OUT_QUINT, r, 0, FLASH_DURATION_OTHER)
  const superFlashAlpha = isX ? 1 - easeAt(EASE_OUT_QUINT, r, 0, SUPER_FLASH_DURATION) : 0
  return { alpha: 1, offsetY: 0, rotation: 0, scale, flashAlpha, superFlashAlpha }
}

export interface FailedSState {
  /** 叠在字母上的 S 的不透明度（`:341-351`）。 */
  readonly alpha: number
  /** 0 = 白色，1 = 红色（`FadeColour(Color4.Red, 800, Easing.Out)`）。 */
  readonly red: number
  /** 旋转（度）：`RotateTo(10, 1000, Out)`。 */
  readonly rotation: number
  /** 竖直位移（px）：`MoveToY(100, 1000, In)`。 */
  readonly offsetY: number
}

/**
 * 准确率够 S、只因 miss 拿到 A 的那一局，叠在字母上的那层 S（`AccuracyCircle.cs:337-357`）。
 * 1750 ms 淡入（200 ms，线性）；1950 ms 起变红、旋转、下落，同时淡出（800 ms，Out）。
 */
export function failedSAt(elapsed: number): FailedSState {
  const inStart = TEXT_APPEAR_AT - FAILED_S_ADJUST_DURATION
  const alphaIn = clamp01((elapsed - inStart) / FAILED_S_ADJUST_DURATION)
  const fall = (e: number): number => easeAt(EASE_OUT, e, TEXT_APPEAR_AT, 1000)
  return {
    alpha: alphaIn * (1 - easeAt(EASE_OUT, elapsed, TEXT_APPEAR_AT, 800)),
    red: easeAt(EASE_OUT, elapsed, TEXT_APPEAR_AT, 800),
    rotation: 10 * fall(elapsed),
    offsetY: 100 * easeAt(EASE_IN, elapsed, TEXT_APPEAR_AT, 1000),
  }
}

export interface AccuracyTimelineInput {
  /** 本局评级（已经过银色升级；失败为 `ScoreRank.F`）。 */
  readonly rank: ScoreRank
  readonly accuracy: number
  /** 本局是否开了 HD / FL（只影响徽章的 SH / XH 显示）。 */
  readonly silver: boolean
}

export interface AccuracyTimelineState {
  readonly circleScale: number
  /** 分级圈的全局展开进度，0..1（每段用 `gradeRevealFraction` 取各自的份额）。 */
  readonly gradeProgress: number
  /** 准确率圈的填充，0..1。 */
  readonly fill: number
  readonly badges: readonly BadgeState[]
  readonly rankText: RankTextState
  /** 只有「准确率够 S、因为 miss 只拿到 A」时才有这一层。 */
  readonly failedS: FailedSState | null
}

/**
 * 时间线在 `elapsed` 毫秒时的全部状态。`elapsed = Infinity` 即终态（不播时间线时用）：
 * 官方 `ExpandedPanelMiddleContent.cs:262-263` 的 `FinishTransforms(true)` 等价于把所有变换直接跳到结束。
 */
export function accuracyTimelineAt(input: AccuracyTimelineInput, elapsed: number): AccuracyTimelineState {
  const { rank, accuracy, silver } = input
  const target = accuracyFillTarget(accuracy, rank)
  // 官方 `isFailedSDueToMisses`（`AccuracyCircle.cs:137`）：准确率够 S、评级却是 A。
  const failedS = rank === ScoreRank.A && accuracy >= CUTOFF_S
  return {
    circleScale: circleScaleAt(elapsed),
    gradeProgress: easeAt(EASE_OUT_POW10, elapsed, RANK_CIRCLE_TRANSFORM_DELAY, RANK_CIRCLE_TRANSFORM_DURATION),
    fill: accuracyFillAt(elapsed, target, failedS),
    badges: badgeStates(rank, accuracy, silver, elapsed),
    rankText: rankTextAt(rank, elapsed),
    failedS: failedS ? failedSAt(elapsed) : null,
  }
}
