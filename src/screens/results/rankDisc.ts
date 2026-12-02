// #17 PR-2：右侧 D 形评级盘（官方 V2 `osu.Game/Screens/RankingV2/Argon/ArgonScoreRankDisplay.cs`，`latest-20261126`）的揭晓状态，
// 与分级环的分段（`GradedCirclesV2.cs`）。纯函数，组件每帧读结算页的时钟算一次。
//
// 时刻：官方 V2 的动画组是串行的（`Skinning/IAnimatableSkinnable.cs:79-91`），评级在组 2 起步后 3000 ms 才落下（`ArgonScoreRankDisplay.cs:291`），
// 整页要 4 s 以上。本仓保留 PR-1 已经上线的揭晓时刻表（分数 450 起滚、评级在 `TEXT_APPEAR_AT` = 1950 落下、声音时刻同 V1 `AccuracyCircle`），
// V2 的光、叠加副本与红闪都挂在这个时刻上。这是有意偏离（PR 正文登记）。
// 缓动走 `src/storyboard/easing.ts`（名字照官方 `Easing` 枚举）。

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import type { AccuracyCutoffs } from '../../scoring/scoreProcessor.ts'
import { clamp01 } from '../../scoring/mathUtils.ts'
import { TEXT_APPEAR_AT, VIRTUAL_SS_PERCENTAGE } from '../resultsAccuracyTimeline.ts'

/** 评级落下的时刻（PR-1 的时刻表，见头注释）。 */
export const RANK_REVEAL_AT = TEXT_APPEAR_AT
/** 静止时光层的峰值不透明度（`:170-173` 的横向渐变 0 → 0.3）。 */
export const GLOW_REST_ALPHA = 0.3
/** 揭晓时光层闪到的峰值（`:296-299`，`FlashColour` 0 → 0.7 的渐变）与回落时长（OutSine）。 */
export const GLOW_FLASH_ALPHA = 0.7
export const GLOW_FLASH_DURATION = 1000
/** 叠加副本：`FadeOutFromOne(500, OutQuint)` + `ScaleTo(1.2, 500, OutQuint)`（`:301-302`）。 */
export const ADDITIVE_DURATION = 500
export const ADDITIVE_SCALE_TO = 1.2
/** C 及以下：字形与光 `FadeIn(300, OutQuint)`（`:306-307`）。 */
export const LOW_RANK_FADE_DURATION = 300
/** 够 S 只因 miss 得 A：`FlashColour(Red, 2000, Out)`（`:343-346`）。 */
export const RED_FLASH_DURATION = 2000

export interface RankDiscState {
  /** 评级字形的不透明度。 */
  readonly glyphAlpha: number
  /** 加色叠加副本的不透明度与缩放。 */
  readonly additiveAlpha: number
  readonly additiveScale: number
  /** 右半边评级色光的峰值不透明度（渐变右端；左端恒为 0）。 */
  readonly glowAlpha: number
  /** 红闪的强度（1 = 全红，0 = 原色）：字形与光同时闪。 */
  readonly redAlpha: number
}

const HIDDEN: RankDiscState = { glyphAlpha: 0, additiveAlpha: 0, additiveScale: 1, glowAlpha: 0, redAlpha: 0 }

/**
 * `elapsed`（结算页挂载后的毫秒）时评级盘各层的状态。`failedS`：准确率够 S、评级却是 A（官方 `getTargetAccuracy` 里的 `isFailedSDueToMisses`，`:181`）。
 * `elapsed = Infinity` 即终态（不播时间线，官方 `FinishAnimating`）。
 */
export function rankDiscAt(rank: ScoreRank, failedS: boolean, elapsed: number): RankDiscState {
  if (Number.isNaN(elapsed)) return HIDDEN
  if (elapsed === Number.POSITIVE_INFINITY) {
    return { glyphAlpha: 1, additiveAlpha: 0, additiveScale: ADDITIVE_SCALE_TO, glowAlpha: GLOW_REST_ALPHA, redAlpha: 0 }
  }
  const r = elapsed - RANK_REVEAL_AT
  if (r < 0) return HIDDEN
  const redAlpha = failedS ? 1 - applyEasing(Easing.Out, clamp01(r / RED_FLASH_DURATION)) : 0
  if (rank > ScoreRank.C) {
    const q = applyEasing(Easing.OutQuint, clamp01(r / ADDITIVE_DURATION))
    const settle = applyEasing(Easing.OutSine, clamp01(r / GLOW_FLASH_DURATION))
    return {
      glyphAlpha: 1,
      additiveAlpha: 1 - q,
      additiveScale: 1 + (ADDITIVE_SCALE_TO - 1) * q,
      glowAlpha: GLOW_FLASH_ALPHA + (GLOW_REST_ALPHA - GLOW_FLASH_ALPHA) * settle,
      redAlpha,
    }
  }
  const q = applyEasing(Easing.OutQuint, clamp01(r / LOW_RANK_FADE_DURATION))
  return { glyphAlpha: q, additiveAlpha: 0, additiveScale: 1, glowAlpha: GLOW_REST_ALPHA * q, redAlpha }
}

export interface RingSegment {
  readonly rank: ScoreRank
  readonly start: number
  readonly end: number
}

/**
 * 分级环的段（`GradedCirclesV2.cs:40-55`），按画的先后排：D 拆成两半，贴着 SS 的那半画在最底下，贴着 C 的那半画在最上面，
 * 所以圆头互相压住的先后是 D < SS < S < A < B < C < D。段与段首尾相接、没有缝（V1 的 2/360 缝在 V2 里去掉了）。
 */
export function gradedRingSegments(cutoffs: AccuracyCutoffs): readonly RingSegment[] {
  const ssStart = cutoffs.x - VIRTUAL_SS_PERCENTAGE
  return [
    { rank: ScoreRank.D, start: 0, end: cutoffs.c / 2 },
    { rank: ScoreRank.X, start: ssStart, end: 1 },
    { rank: ScoreRank.S, start: cutoffs.s, end: ssStart },
    { rank: ScoreRank.A, start: cutoffs.a, end: cutoffs.s },
    { rank: ScoreRank.B, start: cutoffs.b, end: cutoffs.a },
    { rank: ScoreRank.C, start: cutoffs.c, end: cutoffs.b },
    { rank: ScoreRank.D, start: cutoffs.c / 2, end: cutoffs.c },
  ]
}

/** 一段在进度 `progress` 下露出的终点（`GradedCircle.RevealProgress`，`:62-66`：clamp 到段内）；没露出返回 `null`。 */
export function ringSegmentRevealEnd(segment: RingSegment, progress: number): number | null {
  const end = Math.min(Math.max(progress, segment.start), segment.end)
  return end > segment.start ? end : null
}

export interface ResultsMood {
  /** 评级色整屏光的静止不透明度（揭晓时随盘上的光按 `glowAlpha / 0.3` 一起闪）。 */
  readonly wash: number
  /** 压暗层的不透明度（低评级更暗）。 */
  readonly shade: number
}

/**
 * 低分与高分的氛围（本仓补的，官方没有；#17 PR-2）：评级越高，评级色的光越亮、背景越不压；C 及以下背景再压暗一层。
 * 只给两个不透明度，层本身是静态的渐变，组件只改 `opacity`。
 * 整屏光的不透明度 = `wash × glowAlpha / GLOW_REST_ALPHA`，揭晓时 `glowAlpha` 到 `GLOW_FLASH_ALPHA`，所以 `wash` 不超过 0.3 / 0.7，峰值不超过 1（超过会被截断）。
 */
export function resultsMood(rank: ScoreRank): ResultsMood {
  if (rank >= ScoreRank.X) return { wash: 0.42, shade: 0 }
  if (rank >= ScoreRank.S) return { wash: 0.38, shade: 0 }
  if (rank === ScoreRank.A) return { wash: 0.32, shade: 0.04 }
  if (rank === ScoreRank.B) return { wash: 0.27, shade: 0.1 }
  if (rank === ScoreRank.C) return { wash: 0.2, shade: 0.35 }
  if (rank === ScoreRank.D) return { wash: 0.15, shade: 0.5 }
  return { wash: 0.1, shade: 0.6 }
}
