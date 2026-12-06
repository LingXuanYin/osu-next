// 17f：osu 滑条各部件（tick、折返箭头、滑条尾、滑条球）的出现 / 命中 / 漏接时间线与朝向。纯函数，不碰 Pixi、不碰 DOM；
// 渲染器只把这里算出的值写进节点。逐帧路径用 `*Into(out, …)` 写进复用的对象，不分配。
//
// 官方出处（`pinned-b11b274d`，`osu.Game.Rulesets.Osu/`）：
//   tick `Objects/DrawableSliderTick.cs:56-87`、`Objects/SliderTick.cs:18-32`（出现时刻见 `osuHdTick.ts`）
//   折返 / 尾的出现 `Objects/SliderEndCircle.cs:24-39`、`Objects/Drawables/DrawableOsuHitObject.cs:155-174`
//   折返 `DrawableSliderRepeat.cs:84-120`、尾 `DrawableSliderTail.cs:86-112`、朝向 `DrawableSliderRepeat.cs:122-170`
//   折返箭头（Argon）`Skinning/Argon/ArgonReverseArrow.cs:72-102`
//   滑条球（Argon）`Skinning/Argon/ArgonSliderBall.cs:77-95`、方向 `Objects/Drawables/DrawableSliderBall.cs:58-76`
// 近似（写进报告）：`HitStateUpdateTime` 官方是 `Result.TimeAbsolute`（判定时刻），滑条球的结束用滑条 `endTime`。

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { HIT_ANIMATIONS_OFF_FADE_MS, tweenValue } from './osuFeedbackCurves.ts'
import { osuSliderTickPreemptMs } from './osuHdTick.ts'
import type { SmoothPathColourAt } from '../../engine/smoothPath.ts'

/** `Interpolation.ValueAt(time, start, end, startTime, endTime, easing)`：不夹取（缓动本身对越界输入外推）。 */
function valueAt(time: number, from: number, to: number, startMs: number, endMs: number, easing: Easing): number {
  if (startMs === endMs) return to
  return from + (to - from) * applyEasing(easing, (time - startMs) / (endMs - startMs))
}

// ---------------------------------------------------------------------------------------------
// tick
// ---------------------------------------------------------------------------------------------

/** tick 出现的时刻 = `StartTime − TimePreempt`（tick 自己的 `TimePreempt`，见 `osuSliderTickPreemptMs`）。 */
export function sliderTickAppearMs(tickTimeMs: number, sliderStartMs: number, spanDurationMs: number, spanCount: number, sliderPreemptMs: number): number {
  return tickTimeMs - osuSliderTickPreemptMs(tickTimeMs, sliderStartMs, spanDurationMs, spanCount, sliderPreemptMs)
}

export interface SliderTickPose {
  alpha: number
  scale: number
}

const TICK_FADE_IN_MS = 150
const TICK_POP_MS = 600
const TICK_HIT_MS = 150
/** 判定之后 tick 还在场的时长（淡出 150 ms，命中的同时放大）：渲染器据此决定何时不再画。 */
export const SLIDER_TICK_JUDGED_MS = TICK_HIT_MS

/**
 * tick 的整体透明度与缩放（`DrawableSliderTick.cs:75-92`）。
 * 出现：`FadeOut().FadeIn(150)`、`ScaleTo(0.5).ScaleTo(1, 600, OutElasticHalf)`；
 * 判定后：`FadeOut(150, OutQuint)`（自判定时刻的值起）；命中再 `ScaleTo(Scale × 1.5, 150, Out)`（自判定时刻的缩放起，Out 缓动），漏接缩放照旧走完弹出。
 */
export function sliderTickPoseInto(out: SliderTickPose, tMs: number, appearMs: number, judgedAtMs: number | null, hit: boolean): void {
  if (tMs < appearMs) {
    out.alpha = 0
    out.scale = 0.5
    return
  }
  const alphaAt = (at: number): number => tweenValue(0, 1, appearMs, TICK_FADE_IN_MS, Easing.None, at)
  const scaleAt = (at: number): number => tweenValue(0.5, 1, appearMs, TICK_POP_MS, Easing.OutElasticHalf, at)
  if (judgedAtMs === null || tMs < judgedAtMs) {
    out.alpha = alphaAt(tMs)
    out.scale = scaleAt(tMs)
    return
  }
  out.alpha = tweenValue(alphaAt(judgedAtMs), 0, judgedAtMs, TICK_HIT_MS, Easing.OutQuint, tMs)
  if (hit) {
    const s0 = scaleAt(judgedAtMs)
    out.scale = tweenValue(s0, s0 * 1.5, judgedAtMs, TICK_HIT_MS, Easing.Out, tMs)
  } else {
    out.scale = scaleAt(tMs)
  }
}

// ---------------------------------------------------------------------------------------------
// 折返与滑条尾（`SliderEndCircle`）
// ---------------------------------------------------------------------------------------------

/**
 * 折返 / 尾出现的时刻 = `StartTime − TimePreempt`（`SliderEndCircle.cs:24-39`）：
 * 第一个（`RepeatIndex == 0`）`TimePreempt = P + (StartTime − 滑条起点)`，随滑条出现（滑条起点 − P）；
 * 其后（`RepeatIndex > 0`）`TimePreempt = 2 × 一段时长`，在同一端上一个物件被判定的那一刻出现。
 */
export function sliderEndCircleAppearMs(repeatIndex: number, startTimeMs: number, sliderStartMs: number, sliderPreemptMs: number, spanDurationMs: number): number {
  if (repeatIndex > 0) return startTimeMs - spanDurationMs * 2
  return sliderStartMs - sliderPreemptMs
}

export interface RepeatArrowTimeline {
  /** `sliderEndCircleAppearMs`。 */
  appearMs: number
  repeatIndex: number
  spanDurationMs: number
  sliderPreemptMs: number
  /** 滑条蛇形生长是否开启：开启时第一个折返先延后 P / 3 再淡入。 */
  snakingIn: boolean
  judgedAtMs: number | null
  hit: boolean
}

export interface RepeatArrowPose {
  /** 整个折返物件的透明度（淡入 × 判定后的淡出）。 */
  alpha: number
  /** 整个箭头的缩放（命中时 1 → 1.5）。 */
  scale: number
  /** 主体（胶囊加图标）的待命循环缩放。 */
  mainScale: number
  /** 边饰沿箭头方向的位移（osu!px，待命循环，≤ 0）。 */
  edgeX: number
}

const ARROW_FADE_IN_MS = 150
const ARROW_HIT_MAX_MS = 300
const LOOP_TOTAL_MS = 300
const LOOP_OUT_MS = 35
const LOOP_IN_MS = 250
const LOOP_MOVE_DISTANCE = -12
const LOOP_SCALE = 1.3

/** 折返箭头（Argon）的逐帧姿态：`ApplyRepeatFadeIn`、`DrawableSliderRepeat` 命中 / 漏接淡出、`ArgonReverseArrow.Update` 的待命循环与命中放大。 */
export function repeatArrowPoseInto(out: RepeatArrowPose, tMs: number, o: RepeatArrowTimeline): void {
  const fadeMs = o.repeatIndex > 0 ? Math.min(o.spanDurationMs, ARROW_FADE_IN_MS) : ARROW_FADE_IN_MS
  const delayMs = o.snakingIn && o.repeatIndex === 0 ? o.sliderPreemptMs / 3 : 0
  let alpha = tweenValue(0, 1, o.appearMs + delayMs, fadeMs, Easing.None, tMs)
  const animMs = Math.min(ARROW_HIT_MAX_MS, o.spanDurationMs)
  const judged = o.judgedAtMs
  const hitNow = o.hit && judged !== null && tMs >= judged
  if (judged !== null && tMs >= judged) alpha *= tweenValue(1, 0, judged, animMs, o.hit ? Easing.Out : Easing.None, tMs)
  out.alpha = alpha
  // 命中之后不再循环（官方「When hit, don't animate further」）：循环量停在命中那一刻。
  const phase = (((hitNow ? judged! : tMs) - o.appearMs) % LOOP_TOTAL_MS)
  if (phase < LOOP_OUT_MS) {
    out.mainScale = valueAt(phase, 1, LOOP_SCALE, 0, LOOP_OUT_MS, Easing.Out)
    out.edgeX = valueAt(phase, 0, LOOP_MOVE_DISTANCE, 0, LOOP_OUT_MS, Easing.Out)
  } else {
    out.mainScale = valueAt(phase, LOOP_SCALE, 1, LOOP_OUT_MS, LOOP_OUT_MS + LOOP_IN_MS, Easing.Out)
    out.edgeX = valueAt(phase, LOOP_MOVE_DISTANCE, 0, LOOP_OUT_MS, LOOP_OUT_MS + LOOP_IN_MS, Easing.Out)
  }
  out.scale = hitNow ? valueAt(tMs, 1, 1.5, judged!, judged! + animMs, Easing.Out) : 1
}

export interface SliderTailPieceTimeline {
  appearMs: number
  /** `HitObject.TimeFadeIn`（第一个尾）；之后的尾为 0（出现即全显）。 */
  fadeInMs: number
  /** 第一个尾在蛇形生长开启时延后 P / 3。 */
  delayMs: number
  judgedAtMs: number | null
  hit: boolean
  /** 设置「打击动画」（缺省 true）。关时命中后 60 ms `Easing.Out` 淡出，取代 800 ms 后消失（`DrawableSliderTail.cs:108-117`，e643ee3；#10 A4）。 */
  hitAnimations?: boolean
}

/**
 * 滑条尾的圆片（只有导入皮肤画它，`DrawableSliderTail.cs:86-112`）的透明度：`ApplyRepeatFadeIn` 的淡入 × 判定后
 * 漏接 `FadeOut(100)`（线性）/ 命中 `Delay(800).FadeOut()`（800 ms 后瞬间消失）。
 */
export function sliderTailPieceAlpha(tMs: number, o: SliderTailPieceTimeline): number {
  const fadeIn = tweenValue(0, 1, o.appearMs + o.delayMs, o.fadeInMs, Easing.None, tMs)
  const judged = o.judgedAtMs
  if (judged === null || tMs < judged) return fadeIn
  if (o.hit && o.hitAnimations === false) return fadeIn * tweenValue(1, 0, judged, HIT_ANIMATIONS_OFF_FADE_MS, Easing.Out, tMs)
  return fadeIn * (o.hit ? tweenValue(1, 0, judged + 800, 0, Easing.None, tMs) : tweenValue(1, 0, judged, 100, Easing.None, tMs))
}

// ---------------------------------------------------------------------------------------------
// 折返箭头的朝向
// ---------------------------------------------------------------------------------------------

export interface PathPoint {
  readonly x: number
  readonly y: number
}

/** `Precision.AlmostEquals(Vector2, Vector2)`：按分量，容差 `FLOAT_EPSILON = 1e-3`。 */
function almostEquals(a: PathPoint, b: PathPoint): boolean {
  return Math.abs(a.x - b.x) <= 1e-3 && Math.abs(a.y - b.y) <= 1e-3
}

/**
 * 折返箭头在路径上的朝向（弧度，osu!px 坐标系，y 向下，0 = +x）。偶数序号（`RepeatIndex % 2 == 0`）在尾端，奇数在头端；
 * 从折返点出发沿路径找第一个不重合的点，朝向它（`DrawableSliderRepeat.cs:122-170`）。不足两个点时返回 null（官方此时不改朝向）。
 * `count` 只用前 `count` 个点：325 起蛇形时传的是子路径（官方查的是 `CurrentCurve`，即蛇形当前的折线）。
 * 找不到不重合的点时官方的朝向向量是 `Vector2.Zero`，这里照样。
 */
export function repeatArrowAngleRad(points: readonly PathPoint[], repeatIndex: number, count = points.length): number | null {
  if (count < 2) return null
  const atEnd = repeatIndex % 2 === 0
  const pos = atEnd ? points[count - 1]! : points[0]!
  const direction = atEnd ? -1 : 1
  let aimX = 0
  let aimY = 0
  for (let i = atEnd ? count - 1 : 0; i >= 0 && i < count; i += direction) {
    const p = points[i]!
    if (almostEquals(p, pos)) continue
    aimX = p.x
    aimY = p.y
    break
  }
  return Math.atan2(aimY - pos.y, aimX - pos.x)
}

// ---------------------------------------------------------------------------------------------
// 滑条球（Argon）
// ---------------------------------------------------------------------------------------------

const BALL_FADE_IN_MS = 200
/** 滑条结束之后球还在场的时长（`ArgonSliderBall.cs:81` 的 `FadeOut(duration / 4, OutQuint)`）：渲染器据此延长球的显示窗口。 */
export const ARGON_BALL_FADE_OUT_MS = 50
const BALL_ARROW_OUT_MS = 200
/** `ArgonSliderBall.cs:84` `icon_scale = 0.9f`。 */
const BALL_ARROW_END_SCALE = 0.9

/** 球的透明度：滑条起点起 `FadeInFromZero(200, OutQuint)`；结束时刻起 `FadeOut(50, OutQuint)`（自当时的值）。 */
export function argonBallAlphaAt(tMs: number, startMs: number, endMs: number): number {
  const alphaAt = (at: number): number => tweenValue(0, 1, startMs, BALL_FADE_IN_MS, Easing.OutQuint, at)
  if (tMs < endMs) return alphaAt(tMs)
  return tweenValue(alphaAt(endMs), 0, endMs, ARGON_BALL_FADE_OUT_MS, Easing.OutQuint, tMs)
}

/** 球上方向箭头的缩放（相对默认缩放）：起点起 `ScaleTo(0)` 再 200 ms `OutElasticHalf` 到 1；结束时刻起 200 ms `OutQuint` 缩到 0.9。 */
export function argonBallArrowScaleAt(tMs: number, startMs: number, endMs: number): number {
  const scaleAt = (at: number): number => tweenValue(0, 1, startMs, BALL_FADE_IN_MS, Easing.OutElasticHalf, at)
  if (tMs < endMs) return scaleAt(tMs)
  return tweenValue(scaleAt(endMs), BALL_ARROW_END_SCALE, endMs, BALL_ARROW_OUT_MS, Easing.OutQuint, tMs)
}

/**
 * 球的旋转（度，顺时针为正）：`-90 − atan2(back.x − front.x, back.y − front.y)`；两点距离 < 0.01 时保持上一次（`DrawableSliderBall.cs:62-75`）。
 * `front` 是进度往前 0.1 osu!px 的点，`back` 是往后的点（由调用方取）。
 */
export function argonBallAngleDeg(frontX: number, frontY: number, backX: number, backY: number, previousDeg: number): number {
  const dx = backX - frontX
  const dy = backY - frontY
  if (Math.hypot(dx, dy) < 0.01) return previousDeg
  return -90 - (Math.atan2(dx, dy) * 180) / Math.PI
}

// ---------------------------------------------------------------------------------------------
// 滑条体的配色
// ---------------------------------------------------------------------------------------------

/** Argon 滑条体的不透明度（`OsuArgonSkinTransformer.cs:57` 的 `BodyAlpha`，非 Pro 皮肤 0.98）。 */
const ARGON_BODY_ALPHA = 0.98
/** 边框占比 = `BorderSize × BORDER_PORTION` = `GRADIENT_THICKNESS / path_radius`（`ArgonSliderBody.cs:26-29`）：两常数都按 OBJECT_RADIUS 64 算，结果 0.2。 */
const ARGON_BORDER_THICKNESS = (64 * 2 * 2) / 58
const ARGON_BODY_BORDER_PORTION = (ARGON_BORDER_THICKNESS * 2.5) / ((64 * 2 - ARGON_BORDER_THICKNESS * 4) / 2)

/**
 * Argon 滑条体的路径纹理取色（173；`ArgonSliderBody.DrawableSliderPath.ColourAt`，`ArgonSliderBody.cs:39-47`）：
 * position ≤ 边框占比是 `BorderColour`（连击色，不透明）；之外是 `AccentColour.Darken(4)`（各色道 ÷ 5），不透明度 0.98。
 * 整条体按这张纹理着色（`engine/smoothPath.ts`），边框与内部不再是两笔叠画。
 */
export function argonSliderPathColourAt(c: { r: number; g: number; b: number }): SmoothPathColourAt {
  const border = [c.r / 255, c.g / 255, c.b / 255, 1] as const
  const inner = [c.r / 255 / 5, c.g / 255 / 5, c.b / 255 / 5, ARGON_BODY_ALPHA] as const
  return (position) => (position <= ARGON_BODY_BORDER_PORTION ? border : inner)
}
