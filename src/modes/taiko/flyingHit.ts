// 18b 块 B7（票面 D341、裁定 9；设计 notes-05 §2 块 B1 的复用与 §3）：鼓卷 tick 命中时生成的飞出小音符。纯函数。
//
// 官方出处（`pinned-b11b274d`，路径相对 osu.Game.Rulesets.Taiko/；开关照 `fetched-fc819e0`）：
//   - UI/TaikoPlayfield.cs:306-313（pinned）：TaikoDrumRollTickJudgement 且 IsHit 才 addDrumRollHit；:332-333 drumRollHitContainer.Add(new DrawableFlyingHit(tick))。
//     fetched-fc819e0 TaikoPlayfield.cs:338-344：addDrumRollHit 先看 hitAnimations，关着就不生成（裁定 1）。
//   - Objects/Drawables/DrawableFlyingHit.cs:14-22：base(new IgnoreHit { StartTime = tick.StartTime + tick.Result.TimeOffset,
//     IsStrong = tick.IsStrong, Type = tick.JudgementType })；:25-28 LoadComplete → ApplyMaxResult()。IgnoreHit 的 IsHit 为 true
//     （osu.Game/Rulesets/Scoring/HitResult.cs:308-323 的 IsHit 只把 None、IgnoreMiss、Miss、SmallTickMiss、LargeTickMiss、ComboBreak 判为假，default 为真），
//     所以状态是 Hit，走命中曲线（hitTransform.ts）。
//   - Result.TimeOffset = min(RawTime − EndTime, MaximumJudgementOffset)（osu.Game/Rulesets/Judgements/JudgementResult.cs:45），tick 的 MaximumJudgementOffset = HitWindow = TickSpacing / 2
//     （Objects/DrumRollTick.cs:28、:39）；RawTime 是结果被应用的 Time.Current（osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs:739）。
//   - 类型：DrawableDrumRollTick.cs:90 JudgementType = Rim（按的是咔键）否则 Centre（不是 tick 自己的类型）。
//   - 大小：DrawableHit.cs:79 Size = IsStrong ? DEFAULT_STRONG_SIZE : DEFAULT_SIZE；
//     TaikoHitObject.cs:17 DEFAULT_SIZE = 0.475f；TaikoStrongableHitObject.cs:20 STRONG_SCALE = 1/0.65f，:25 DEFAULT_STRONG_SIZE = DEFAULT_SIZE × STRONG_SCALE。
//     （TaikoPlayfieldRenderer.ts:109-117 已有同名常量；渲染器不能被本段 import（它拉 Pixi），这里照抄一份，段 B 统一，见报告。）
//   - 回退：UI/DrumRollHitContainer.cs:16-27 Update 里移除 Time.Current <= flyingHit.HitObject.StartTime 的飞出音符。
//
// 注意：flyingHit 的起点是 tick 的 StartTime + 判定偏移，判定偏移已经夹到 tick 的判定窗口之内。

import type { TaikoHitType } from './convert.ts'
import { hitTransformAt, type HitTransform } from './hitTransform.ts'

/** 飞出音符的大小比例（相对播放场高，与 barHeight 相乘）：DEFAULT_SIZE 或 DEFAULT_SIZE × STRONG_SCALE。 */
export const DEFAULT_SIZE = 0.475
export const STRONG_SCALE = 1 / 0.65
export const DEFAULT_STRONG_SIZE = DEFAULT_SIZE * STRONG_SCALE

export interface FlyingHitSource {
  /** tick 的时刻（谱面毫秒）。 */
  readonly tickTimeMs: number
  /** tick 的真实判定时刻（块 A / 18g 的 judgedAtMs，即那一下按键的时刻）。 */
  readonly tickJudgedAtMs: number
  /** tick 的判定窗口（即 `TickSpacing / 2`，DrumRollTick.cs:28）：判定偏移的上限。 */
  readonly tickHitWindowMs: number
  /** tick 是否强击（`IsStrong`，决定大小）。 */
  readonly isStrong: boolean
  /** 按下的是咚还是咔：决定飞出音符的类型（DrawableDrumRollTick.cs:90）。 */
  readonly pressType: TaikoHitType
}

/** 飞出音符的起始时刻：tick 时刻 + 判定偏移（偏移夹到判定窗口内，JudgementResult.cs:45）。 */
export function flyingHitStartMs(src: FlyingHitSource): number {
  const offset = Math.min(src.tickJudgedAtMs - src.tickTimeMs, src.tickHitWindowMs)
  return src.tickTimeMs + offset
}

/** 飞出音符的类型：与按下的键相同（咚或咔）。 */
export function flyingHitType(src: FlyingHitSource): TaikoHitType {
  return src.pressType
}

/** 飞出音符的直径比例（相对播放场高）：DrawableHit.cs:79 的 IsStrong 分支。 */
export function flyingHitSizeRatio(isStrong: boolean): number {
  return isStrong ? DEFAULT_STRONG_SIZE : DEFAULT_SIZE
}

/**
 * 命中 tick 时是否生成飞出音符：只有命中才生成（TaikoPlayfield.cs:307-312），命中动画关着时不生成（fetched-fc819e0 TaikoPlayfield.cs:340）。
 */
export function flyingHitShouldSpawn(tickIsHit: boolean, hitAnimations: boolean): boolean {
  return tickIsHit && hitAnimations
}

/**
 * 飞出音符是否还在：回退到起始时刻或之前就移除（DrumRollHitContainer.cs:24，`Time.Current <= StartTime` 删除）。
 */
export function flyingHitAlive(trackTimeMs: number, startMs: number): boolean {
  return trackTimeMs > startMs
}

/**
 * 飞出音符的动作：它是一个 Hit 状态的 DrawableHit，走命中曲线（hitTransform.ts），起算时刻是它的起始时刻
 * （它的结果在 LoadComplete 时应用，RawTime = 那一帧的时间，即判定那一刻；见 DrawableHitObject.cs:739）。
 */
export function flyingHitTransformAt(
  src: FlyingHitSource,
  options: { readonly rateAdjusted: boolean; readonly rate: number; readonly trackTimeMs: number },
): HitTransform {
  const start = flyingHitStartMs(src)
  return hitTransformAt({
    isHit: true,
    objectTimeMs: start,
    judgedAtMs: start,
    trackTimeMs: options.trackTimeMs,
    hitAnimations: true,
    rateAdjusted: options.rateAdjusted,
    rate: options.rate,
  })
}
