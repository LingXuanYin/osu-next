// 100 号票：休息段覆盖层（官方 `BreakOverlay`）的数值模型。纯函数，不碰 DOM 与时钟，不 import 渲染器 / ruleset。
// 官方出处（`pinned-b11b274d`）：`osu.Game/Screens/Play/BreakOverlay.cs`、`Break/BreakArrows.cs`、`Break/RemainingTimeCounter.cs`、
// `BreakTracker.cs:26-36`（收窄）、`:54-68`（CurrentPeriod）、`osu.Game/Beatmaps/Timing/BreakPeriod.cs:26,51`（≥650 ms 才有效）。
//
// 时钟：官方 `BreakOverlay` 的 `Clock = DrawableRuleset.FrameStableClock`（`Player.cs:502-507`），所以所有变换都挂在谱面时间上，
// 暂停时覆盖层的动画一起停；宿主传 `trackTimeMs`（谱面时间）。官方每个变换都是 `BeginAbsoluteSequence(b.Start)` 起算的绝对时间段，
// 并且 `RemoveCompletedTransforms => false`（`:34`）：变换一旦写出就留着，所以当前谱面时间的显示只取决于「最近一次进入的 period」，
// 不取决于现在还在不在 period 里——period 结束（收窄终点）之后的 325 ms 淡出与箭头滑出仍在走。`displayPeriodAt` 对应这一点。
//
// period：`BreakTracker.Breaks` 把每个有效休息段收窄成 `Period(StartTime, EndTime − BREAK_FADE_DURATION)`，`Duration` 是收窄后的时长。
// 区间判据复用 `localPlayingState.ts` 的 `isBreakTimeAt`（同一个常量与闭区间），这里只负责「展示用」的那一份 period 列表。
//
// 变换时间表（t0 = period.start，D = period.duration，F = 325）：
//   fadeContainer：t0 起 FadeIn(F，线性)；t0 + D 起 FadeOut(F，线性)（`:152`、`:170`）。
//   箭头：t0 起 MoveToX(终点，F，OutQuint)；t0 + D 起 MoveToX(屏外，F，OutQuint)（`BreakArrows.cs:90-106`）。
//   剩余时间条外框：t0 起 ResizeWidthTo(0.3，F，OutQuint)，`.Delay(D).ResizeWidthTo(0)`：`Delay` 只推移序列的当前时间（`TransformSequence.cs:387-391`，
//     从 t0 起算，不是从上一段结束起算），所以 0 的瞬时变换落在 t0 + D（`:155-158`）。
//   倒计时：t0 起 CountTo(D + F) 然后 CountTo(0，D + F)（线性）；X 从 −50 到 0（F，OutQuint）（`:160-163`）。
//   信息块：X 从 +50 到 0（F，OutQuint）（`:165-166`）。
// 两个休息段挨得很近、前一个的淡出还没走完时，官方后一个的 FadeIn 从当时的 alpha 起；这里直接用后一个的时间表（休息段间隔通常远大于 650 ms，不处理）。

import { outQuint } from '../../design/officialEasing.ts'
import { dampContinuously } from '../../engine/clockInterpolation.ts'
import { BREAK_FADE_DURATION_MS, MIN_BREAK_DURATION_MS, type BreakPeriodLike } from '../localPlayingState.ts'

/** 官方 `BreakOverlay.remaining_time_container_max_size`（`:29`）。 */
export const REMAINING_TIME_MAX_WIDTH = 0.3
/** 官方 `Interpolation.DampContinuously(…, 40, …)`（`:137`）的半衰参数。 */
export const BREAK_DAMP_HALF_LIFE_MS = 40
/** 倒计时与信息块的滑入距离（`:162`、`:165`，官方单位）。 */
export const COUNTER_SLIDE_DISTANCE = 50

/** 官方 `BreakArrows` 的常量（`:14-22`）：相对屏宽的偏移。 */
export const GLOW_ICON_OFFSCREEN_OFFSET = 0.6
export const GLOW_ICON_FINAL_OFFSET = 0.22
export const BLURRED_ICON_OFFSCREEN_OFFSET = 0.7
export const BLURRED_ICON_FINAL_OFFSET = 0.38

// 中央阴影（`BreakOverlay.cs:58-81`）：80×4 的 CircularContainer（CornerRadius = 2）带 EdgeEffect（Radius 260、Roundness 12、色 Gray(0.2) α0.8）。
// 框架逐步代入（`CompositeDrawable.DrawNode.cs:115-146`、`sh_Masking.h:63-124`）：遮罩矩形外扩 260 → 600×524；
// CornerRadius = 2 + 260 + 12 = 274；BlendRange = 260；AlphaExponent = 2。着色器每轴取 |x| − 300 + 274 = |x| − 26 与 |y| − 262 + 274 = |y| + 12，
// 后者恒正，所以恒走「缩小矩形之外」那支：dist = hypot(max(0, |x| − 26), |y| + 12) / 260，alpha = min(274 / 260 − dist, 1)²。
export const SHADOW_COLOUR_ALPHA = 0.8
export const SHADOW_HALF_WIDTH = 300
export const SHADOW_HALF_HEIGHT = 262
const SHADOW_CORNER_RADIUS = 2 + 260 + 12
const SHADOW_BLEND_RANGE = 260

/** 阴影在相对容器中心的 (x, y)（官方单位）处的 alpha 因子（0..1，尚未乘色的 0.8 与淡入淡出）。遮罩矩形之外为 0。 */
export function shadowAlphaAt(x: number, y: number): number {
  const ax = Math.abs(x)
  const ay = Math.abs(y)
  if (ax >= SHADOW_HALF_WIDTH || ay >= SHADOW_HALF_HEIGHT) return 0
  const dist = Math.hypot(Math.max(0, ax - 26), ay + 12) / SHADOW_BLEND_RANGE
  const factor = Math.min(SHADOW_CORNER_RADIUS / SHADOW_BLEND_RANGE - dist, 1)
  return factor <= 0 ? 0 : factor * factor
}

/** 官方 `Period`（`BreakTracker` 收窄后的区间）。 */
export interface BreakDisplayPeriod {
  readonly start: number
  readonly end: number
  readonly duration: number
}

/** 一帧的展示读数。 */
export interface BreakOverlayState {
  /** `fadeContainer` 的不透明度，0..1。 */
  readonly fadeAlpha: number
  /** 箭头的水平偏移（相对屏宽，取正值；左边的箭头取负、右边的取正）。 */
  readonly arrowOffsets: { readonly glow: number; readonly blurred: number }
  /** 剩余时间条外框宽度（相对屏宽）。 */
  readonly barAdjustWidth: number
  /** 倒计时数字（`ceil(count / 1000)`）。 */
  readonly counterValue: number
  /** 倒计时的 X 位移（官方单位）。 */
  readonly counterX: number
  /** 信息块的 X 位移（官方单位）。 */
  readonly infoX: number
}

/** `BreakTracker.Breaks` 的 setter（`:30-36`）：只取 `HasEffect` 的休息段，收窄终点。 */
export function breakPeriodsOf(breaks: readonly BreakPeriodLike[]): BreakDisplayPeriod[] {
  const periods: BreakDisplayPeriod[] = []
  for (const b of breaks) {
    if (b.endTime - b.startTime < MIN_BREAK_DURATION_MS) continue // `BreakPeriod.HasEffect`
    const end = b.endTime - BREAK_FADE_DURATION_MS
    periods.push({ start: b.startTime, end, duration: end - b.startTime })
  }
  return periods
}

/** 当前谱面时间在展示上归属的 period：开始时刻不晚于当前时间的最后一个；还没到第一个为 `null`。 */
export function displayPeriodAt(periods: readonly BreakDisplayPeriod[], trackTimeMs: number): BreakDisplayPeriod | null {
  let found: BreakDisplayPeriod | null = null
  for (const p of periods) {
    if (p.start <= trackTimeMs && (found === null || p.start >= found.start)) found = p
  }
  return found
}

function progress(elapsedMs: number): number {
  return Math.min(1, Math.max(0, elapsedMs / BREAK_FADE_DURATION_MS))
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** 整个覆盖层此刻的读数（谱面时间的纯函数）。`period` 为 `null` 时全部处于隐藏态。 */
export function stateAt(period: BreakDisplayPeriod | null, trackTimeMs: number): BreakOverlayState {
  if (period === null || trackTimeMs < period.start) {
    return {
      fadeAlpha: 0,
      arrowOffsets: { glow: GLOW_ICON_OFFSCREEN_OFFSET, blurred: BLURRED_ICON_OFFSCREEN_OFFSET },
      barAdjustWidth: 0,
      counterValue: 0,
      counterX: -COUNTER_SLIDE_DISTANCE,
      infoX: COUNTER_SLIDE_DISTANCE,
    }
  }
  const sinceStart = trackTimeMs - period.start
  const sinceHide = trackTimeMs - (period.start + period.duration)
  const hiding = sinceHide >= 0

  const fadeAlpha = hiding ? clamp01(1 - sinceHide / BREAK_FADE_DURATION_MS) : clamp01(sinceStart / BREAK_FADE_DURATION_MS)

  // 箭头：显示段 Start..Start+F，隐藏段 Start+D..Start+D+F；同一个 OutQuint。
  const showK = outQuint(progress(sinceStart))
  const hideK = hiding ? outQuint(progress(sinceHide)) : 0
  const arrow = (offscreen: number, final: number): number => {
    const shown = offscreen + (final - offscreen) * showK
    return hiding ? final + (offscreen - final) * hideK : shown
  }

  const total = period.duration + BREAK_FADE_DURATION_MS
  const count = Math.max(0, total - sinceStart)

  const slide = 1 - outQuint(progress(sinceStart))

  return {
    fadeAlpha,
    arrowOffsets: {
      glow: arrow(GLOW_ICON_OFFSCREEN_OFFSET, GLOW_ICON_FINAL_OFFSET),
      blurred: arrow(BLURRED_ICON_OFFSCREEN_OFFSET, BLURRED_ICON_FINAL_OFFSET),
    },
    barAdjustWidth: hiding ? 0 : REMAINING_TIME_MAX_WIDTH * showK,
    counterValue: Math.ceil(count / 1000),
    counterX: -COUNTER_SLIDE_DISTANCE * slide,
    infoX: COUNTER_SLIDE_DISTANCE * slide,
  }
}

/** 官方 `remainingTimeForCurrentPeriod`（`:130-131`）：只在 `CurrentPeriod` 里（收窄后的闭区间）有值，其余为 0。 */
export function remainingFractionAt(period: BreakDisplayPeriod | null, trackTimeMs: number): number {
  if (period === null || trackTimeMs < period.start || trackTimeMs > period.end) return 0
  return Math.max(0, (period.end - trackTimeMs - BREAK_FADE_DURATION_MS) / period.duration)
}

/** 官方 `Update` 里的 `remainingTimeBox.Width = DampContinuously(width, target, 40, |Time.Elapsed|)`（`:137`）。 */
export function stepRemainingBar(current: number, target: number, elapsedMs: number): number {
  return dampContinuously(current, target, BREAK_DAMP_HALF_LIFE_MS, Math.abs(elapsedMs))
}
