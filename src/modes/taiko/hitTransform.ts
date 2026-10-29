// 18b 块 B1（设计 notes-05 §2 块 B1；票面 D298、裁定 1、裁定 3）：判定之后音符的 alpha、缩放与 y，以及 Argon 的命中白闪。
//
// 纯函数：只算数，不 import Pixi，不读皮肤。时间全是谱面毫秒；起算时刻是判定时刻（见 `hitTransformAnchorMs`）。
//
// 官方出处（`pinned-b11b274d`；命中动画开关与随倍速照 `fetched-fc819e0`，裁定 1）：
//   - `osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableHit.cs`（pinned）:169-171 漏判 FadeOut(100)；:173-194 命中。
//     fetched-fc819e0 同一方法：:171-173 漏判 FadeOut(hitAnimations ? 100 : 60)；:175-184 开关关（FadeOut()、
//     LifetimeEnd = HitStateUpdateTime + 30，:220 SECOND_HIT_WINDOW = 30）；:187-205 开关开，
//     :189-190 gravity_time = 300、gravity_travel_height = 200，:197 length = gravity_time × (rateAdjusted ? 1 : rate)，
//     :199 ScaleTo(0.8, 2·length, OutQuad)，:201-203 MoveToY(−200, length, Out).Then().MoveToY(400, 2·length, In)，:205 FadeOut(800)。
//   - 时间起点：`DrawableHitObject.cs:688` HitStateUpdateTime = Result.TimeAbsolute（判定时刻），不是物件时刻 S。
//   - 命中白闪：`osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonCirclePiece.cs:93-97`，只在 ArmedState.Hit（不在漏判）：
//     FadeTo(0.9).FadeOut(500, OutQuint)，起点 HitStateUpdateTime。它是 Argon 的子层，旧版皮肤不画（调用方决定）。
//   - rate：:184 `Math.Abs(GetTrueGameplayRate() ?? Clock.Rate)`，由调用方传入。
//
// 缓动用本仓 `src/storyboard/easing.ts` 的 `applyEasing`（逐字移植，序号见下面的常量）。

import { applyEasing } from '../../storyboard/easing.ts'

/** 框架 `Easing` 枚举的序号（`osu.Framework/Graphics/Easing.cs` 声明顺序，与 easing.ts 的数组下标一致）。 */
const EASE_NONE = 0
/** `Easing.Out`：t(2−t)，即 OutQuad 形式（easing.ts 下标 1）。 */
const EASE_OUT = 1
/** `Easing.In`：t²，即 InQuad 形式（easing.ts 下标 2）。 */
const EASE_IN = 2
/** `Easing.OutQuad`（easing.ts 下标 4）。 */
const EASE_OUT_QUAD = 4
/** `Easing.OutQuint`（easing.ts 下标 13）。 */
const EASE_OUT_QUINT = 13

/** 漏判淡出时长：命中动画开着时（DrawableHit.cs:170 pinned；fetched-fc819e0:172 三元式的开的一支）。 */
const MISS_FADE_MS = 100
/** 漏判淡出时长：命中动画关掉时（fetched-fc819e0 DrawableHit.cs:172）。 */
const MISS_FADE_NO_ANIMATION_MS = 60
/** gravity_time（DrawableHit.cs:189 fetched，:177 pinned）。 */
const GRAVITY_TIME_MS = 300
/** gravity_travel_height（DrawableHit.cs:190 fetched，:178 pinned）：单位是播放场高的 1/200。 */
const GRAVITY_TRAVEL_UNITS = 200
/** 第二段 MoveToY 的目标是绝对值 `gravity_travel_height * 2`（DrawableHit.cs:203 fetched），不是相对位移。 */
const FALL_TARGET_UNITS = 2 * GRAVITY_TRAVEL_UNITS
/** ScaleTo(0.8f, …)（DrawableHit.cs:199 fetched）。 */
const HIT_SCALE_TARGET = 0.8
/** FadeOut(800)（DrawableHit.cs:205 fetched，:193 pinned）。 */
const HIT_FADE_MS = 800
/** 命中白闪的起始 alpha（ArgonCirclePiece.cs:96）。 */
const WHITE_FLASH_ALPHA = 0.9
/** 命中白闪的淡出时长（ArgonCirclePiece.cs:96）。 */
const WHITE_FLASH_FADE_MS = 500

export interface HitTransformInput {
  /** 判定结果是否为命中（Great、Ok 等，即官方 ArmedState.Hit）；漏判为 false（ArmedState.Miss）。 */
  readonly isHit: boolean
  /** 物件时刻 S（谱面毫秒）。只用来说明 D298 不从它起算，见 `hitTransformAnchorMs`。 */
  readonly objectTimeMs: number
  /** 判定时刻（谱面毫秒，TaikoRuleset 块 A 的 judgedAtMs）。 */
  readonly judgedAtMs: number
  /** 当前的谱面时刻（游戏时钟）。 */
  readonly trackTimeMs: number
  /** 设置 `taikoHitAnimations`：关掉时漏判淡出 100 → 60 ms（`DrawableHit.cs:172`），命中直接 `FadeOut()` 不弹跳（`DrawableHit.cs:176-184`，fetched-fc819e0；裁定 1）。 */
  readonly hitAnimations: boolean
  /** 设置 `taikoRateAdjustedHitAnimation`：开着时弹跳时长不随倍速变（裁定 1，UI 上关掉 hitAnimations 时置灰）。 */
  readonly rateAdjusted: boolean
  /** 当前游玩倍速的绝对值（官方 `Math.Abs(GetTrueGameplayRate())`，DrawableHit.cs:184 pinned）。 */
  readonly rate: number
}

export interface HitTransform {
  /** 音符容器的 alpha（0..1）。 */
  readonly alpha: number
  /** 音符容器的缩放（1 为不缩放）。 */
  readonly scale: number
  /** 竖直偏移，单位是播放场高的 1/200（官方 playfield 高 = 200，TaikoPlayfield.cs:30）；屏上 px = offsetUnits × barHeight / 200。负值向上。 */
  readonly offsetUnits: number
  /** Argon 命中白闪的 alpha（子层，最终可见值 = alpha × whiteFlashAlpha）。漏判与旧版皮肤为 0 由调用方决定。 */
  readonly whiteFlashAlpha: number
}

const NEUTRAL: HitTransform = { alpha: 1, scale: 1, offsetUnits: 0, whiteFlashAlpha: 0 }

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

/**
 * D298 的起算时刻：判定时刻（官方 `HitStateUpdateTime = Result.TimeAbsolute`，DrawableHitObject.cs:688）。
 * 旧实现从物件时刻 S 起算；拔线（改回 S）由单测的 `hitTransform.test.mts` 红掉。
 */
export function hitTransformAnchorMs(input: Pick<HitTransformInput, 'objectTimeMs' | 'judgedAtMs'>): number {
  return input.judgedAtMs
}

/**
 * 判定之后音符的变换（D298）。`trackTimeMs` 早于起算时刻时返回中性值（尚未判定，不应被调用）。
 *
 * 漏判（`!isHit`）：alpha = 1 − clamp(τ / 漏判时长)，时长 100（开关开）或 60（开关关），线性（DrawableHit.cs:170-172）。
 * 命中、开关关：alpha = 0（即时），不弹跳、不缩放（fetched DrawableHit.cs:178）。物件多活 30 ms 等第二击，那由调用方的生命期处理。
 * 命中、开关开，L = 300 × (rateAdjusted ? 1 : rate)（:189、:197）：
 *   scale(τ)  = 1 − 0.2 · OutQuad(clamp(τ / 2L))                       （:199）
 *   offset(τ) = τ ≤ L ? −200 · Out(τ / L) : −200 + 600 · In(clamp((τ − L) / 2L))  （:201-203；第二段 MoveToY 的目标是绝对值 +400）
 *   alpha(τ)  = 1 − clamp(τ / 800)                                       （:205）
 * 白闪（Argon，ArgonCirclePiece.cs:96）：whiteFlash(τ) = 0.9 · (1 − OutQuint(clamp(τ / 500)))，只在命中。
 */
export function hitTransformAt(input: HitTransformInput): HitTransform {
  const tau = input.trackTimeMs - hitTransformAnchorMs(input)
  if (tau < 0) return NEUTRAL

  if (!input.isHit) {
    const fadeMs = input.hitAnimations ? MISS_FADE_MS : MISS_FADE_NO_ANIMATION_MS
    return { alpha: 1 - clamp01(tau / fadeMs), scale: 1, offsetUnits: 0, whiteFlashAlpha: 0 }
  }

  if (!input.hitAnimations) {
    return { alpha: 0, scale: 1, offsetUnits: 0, whiteFlashAlpha: 0 }
  }

  const length = GRAVITY_TIME_MS * (input.rateAdjusted ? 1 : input.rate)
  const scale = 1 + (HIT_SCALE_TARGET - 1) * applyEasing(EASE_OUT_QUAD, clamp01(tau / (2 * length)))
  const offsetUnits =
    tau <= length
      ? -GRAVITY_TRAVEL_UNITS * applyEasing(EASE_OUT, tau / length)
      : -GRAVITY_TRAVEL_UNITS + (FALL_TARGET_UNITS + GRAVITY_TRAVEL_UNITS) * applyEasing(EASE_IN, clamp01((tau - length) / (2 * length)))
  const whiteFlashAlpha = WHITE_FLASH_ALPHA * (1 - applyEasing(EASE_OUT_QUINT, clamp01(tau / WHITE_FLASH_FADE_MS)))

  return {
    alpha: 1 - clamp01(tau / HIT_FADE_MS),
    scale,
    offsetUnits,
    whiteFlashAlpha,
  }
}
