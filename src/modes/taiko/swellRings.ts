// 18g（D245）：摇铃的扩张环、目标环，以及判定后本体的淡出。纯函数，不碰 Pixi，单测直接调；渲染器（`TaikoPlayfieldRenderer.ts` 的 `renderSwell`）只读这里的结果。
//
// 出处（`pinned-b11b274d`；Argon 摇铃 `ArgonSwell : DefaultSwell`，只换中心圆，环与时序全部继承 `DefaultSwell`）：
//   - 常数：`DefaultSwell.cs:23-26`（边框 1.4 / 1，目标尺度 5，扩张环内层 alpha 0.65）；
//   - 扩张环：`:131-137` 每次命中 `Alpha += clamp(completion / 16, 0.1, 0.6)`；`:145-149` 每帧阻尼——尺度趋向 `1 + min(4, 4 · completion · 1.3)`（半衰期 35），alpha 趋向 `completion / 16`（半衰期 250）；
//   - 目标环：`:159-166` 以 `swell.StartTime`（到达判定位置）为绝对时刻，`Delay(100).ScaleTo(5, 400, OutQuint)`；
//   - 判定后本体：`:169-175` 以 `HitStateUpdateTime`（`DrawableHitObject.cs:688`，判定的那一刻）为绝对时刻，`bodyContainer.FadeOut(300, OutQuad)`、`ScaleTo(1.4, 300)`（默认 `Easing.None`，线性），中心圆同时淡出。
//   - `completion = numHits / RequiredHits`（`:135`、`:143`），`numHits` 来自 `DrawableSwell.cs:126-128`（每次按键后数已命中的 tick）。
// 阻尼用 `clockInterpolation.ts` 的 `dampContinuously`（逐字对应 `Interpolation.DampContinuously`，framework `Interpolation.cs:47-51`），不另写一份。

import { dampContinuously } from '../../engine/clockInterpolation.ts'
import { applyEasing } from '../../storyboard/easing.ts'

/** 缓动序号（`storyboard/easing.ts` 数组下标，与 framework `Easing` 枚举一致）：None = 0、OutQuad = 4、OutQuint = 13。 */
const EASING_NONE = 0
const EASING_OUT_QUAD = 4
const EASING_OUT_QUINT = 13

/** `DefaultSwell.cs:25` `target_ring_scale`。 */
export const SWELL_TARGET_RING_SCALE = 5
/** `DefaultSwell.cs:164` `ring_appear_offset = 100`：目标环在 `StartTime` 之后这么久才开始放大。 */
export const SWELL_TARGET_RING_DELAY_MS = 100
/** `DefaultSwell.cs:166`：目标环放大的时长（OutQuint）。 */
export const SWELL_TARGET_RING_DURATION_MS = 400
/** `DefaultSwell.cs:23`：目标环粗边框的宽（局部单位，1 单位 = barHeight / `TAIKO_PLAYFIELD_BASE_HEIGHT` px）。颜色 `YellowDark` 不透明度 0.25（`:119`）。 */
export const SWELL_TARGET_RING_THICK_BORDER = 1.4
/** `DefaultSwell.cs:24`：目标环细边框的宽（局部单位），颜色白色（`:93`）。 */
export const SWELL_TARGET_RING_THIN_BORDER = 1
/** `DefaultSwell.cs:119` `colours.YellowDark.Opacity(0.25f)`：粗边框的不透明度。 */
export const SWELL_TARGET_RING_THICK_ALPHA = 0.25
/** `DefaultSwell.cs:148`、`:136` 与 `:149` 的阻尼半衰期与 alpha 上限（`:136` 的 `0.6`）。 */
export const SWELL_EXPANDING_SCALE_HALF_LIFE_MS = 35
export const SWELL_EXPANDING_ALPHA_HALF_LIFE_MS = 250
/** `DefaultSwell.cs:26` `inner_ring_alpha = 0.65`：扩张环的内层方块的 alpha（与容器 alpha 相乘）。 */
export const SWELL_EXPANDING_INNER_ALPHA = 0.65
/** `DefaultSwell.cs:171`、`:174`：判定后本体的淡出 / 放大时长与放大倍率。 */
export const SWELL_BODY_FADE_MS = 300
export const SWELL_BODY_FADE_SCALE = 1.4
/** `DefaultSwell.cs:145-146`：中心圆旋转的阻尼半衰期（毫秒），目标 `completion × Duration / 8`（度）。 */
export const SWELL_CENTRE_ROTATION_HALF_LIFE_MS = 500
export const SWELL_CENTRE_ROTATION_DIVISOR = 8

/** 扩张环的目标尺度（`DefaultSwell.cs:147-148`）：`1 + min(4, 4 · completion · 1.3)`。`completion ≥ 1 / 1.3` 时封顶到 `SWELL_TARGET_RING_SCALE`。 */
export function swellExpandingTargetScale(completion: number): number {
  return 1 + Math.min(SWELL_TARGET_RING_SCALE - 1, (SWELL_TARGET_RING_SCALE - 1) * completion * 1.3)
}

/** 扩张环 alpha 的阻尼目标（`DefaultSwell.cs:149`）：`completion / 16`。 */
export function swellExpandingAlphaTarget(completion: number): number {
  return completion / 16
}

/** 每次命中加给扩张环 alpha 的量（`DefaultSwell.cs:136`）：`clamp(completion / 16, 0.1, 0.6)`。`completion` 取命中之后的 `numHits / RequiredHits`。 */
export function swellHitAlphaBump(completion: number): number {
  return Math.min(0.6, Math.max(0.1, completion / 16))
}

/** 扩张环一帧的状态：尺度与 alpha（官方 `expandingRing.Scale.X` 与 `expandingRing.Alpha`）。 */
export interface SwellExpandingState {
  readonly scale: number
  readonly alpha: number
}

/**
 * 扩张环的每帧阻尼（`DefaultSwell.cs:145-149` 的 `Update`）。`deltaMs` 是游玩时间的帧间增量（暂停时为 0，阻尼不走）。
 * `dampContinuously` 在 `deltaMs = 0` 时返回 `current`，所以暂停时状态原样保留。
 * `deltaMs < 0`（回退 / seek 到更早的时刻）没有可以延续的阻尼，直接到目标——官方的 `Math.Abs(Time.Elapsed)` 只服务于正向推进。
 */
export function advanceSwellExpanding(state: SwellExpandingState, completion: number, deltaMs: number): SwellExpandingState {
  if (deltaMs < 0) return { scale: swellExpandingTargetScale(completion), alpha: swellExpandingAlphaTarget(completion) }
  return {
    scale: dampContinuously(state.scale, swellExpandingTargetScale(completion), SWELL_EXPANDING_SCALE_HALF_LIFE_MS, deltaMs),
    alpha: dampContinuously(state.alpha, swellExpandingAlphaTarget(completion), SWELL_EXPANDING_ALPHA_HALF_LIFE_MS, deltaMs),
  }
}

/**
 * 目标环的尺度，`elapsedMs` = 当前游玩时刻 − `StartTime`（到达判定位置的时刻）。
 * `DefaultSwell.cs:164-166`：前 100 ms 保持 1，之后 400 ms 内以 OutQuint 放大到 5，之后恒为 5。
 */
export function swellTargetRingScale(elapsedMs: number): number {
  const p = clamp01((elapsedMs - SWELL_TARGET_RING_DELAY_MS) / SWELL_TARGET_RING_DURATION_MS)
  return 1 + (SWELL_TARGET_RING_SCALE - 1) * applyEasing(EASING_OUT_QUINT, p)
}

/**
 * 判定后本体的 alpha 与尺度（`DefaultSwell.cs:169-175`），`elapsedMs` = 当前游玩时刻 − 判定时刻（`HitStateUpdateTime`）。
 * alpha：`FadeOut(300, OutQuad)`，即 `1 − OutQuad(p)`；尺度：`ScaleTo(1.4, 300)`，默认缓动 `None`，即线性。
 */
export function swellBodyJudgementFade(elapsedMs: number): { readonly alpha: number; readonly scale: number } {
  const p = clamp01(elapsedMs / SWELL_BODY_FADE_MS)
  return {
    alpha: 1 - applyEasing(EASING_OUT_QUAD, p),
    scale: 1 + (SWELL_BODY_FADE_SCALE - 1) * applyEasing(EASING_NONE, p),
  }
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
}

/**
 * 18g（D245）：摇铃中心圆（`ArgonSwellCirclePiece` 的星号所在的那一层）的旋转目标，单位是度（osu 的 `Drawable.Rotation` 以度计）。
 * `DefaultSwell.cs:145-146`：`completion × Duration / 8`，`Duration` 是这根摇铃自己的时长（毫秒，`endTime − time`）。
 */
export function swellCentreRotationTargetDeg(completion: number, durationMs: number): number {
  return (completion * durationMs) / SWELL_CENTRE_ROTATION_DIVISOR
}

/**
 * 中心圆旋转的每帧阻尼（`DefaultSwell.cs:145-146`）：`DampContinuously(当前角度, 目标, 500, |Time.Elapsed|)`。
 * `deltaMs` 是游玩时间的帧间增量（暂停时为 0，角度原样保留）。`deltaMs < 0`（回退 / seek）直接到目标，与扩张环同一条规则。
 */
export function advanceSwellCentreRotation(currentDeg: number, completion: number, durationMs: number, deltaMs: number): number {
  const target = swellCentreRotationTargetDeg(completion, durationMs)
  if (deltaMs < 0) return target
  return dampContinuously(currentDeg, target, SWELL_CENTRE_ROTATION_HALF_LIFE_MS, deltaMs)
}

