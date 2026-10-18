// 22h-2：osu! HD 下滑条 tick 的两个纯量（`src/mods/visibility.ts` 的 `osuHdTickAlpha` 只给淡出分量，进场与 preempt 在这里）。
//
// 官方 tick 有自己的 `TimePreempt`，不是滑条的 P（`SliderTick.cs:18-32`，`pinned-b11b274d`）：
//   `TimePreempt = (StartTime − SpanStartTime)/2 + offset`，首段（`SpanIndex == 0`）`offset = P·0.66f`，其后各段 `offset = 200`。
// HD 的 tick 淡出参数读这个自己的 preempt（`OsuModHidden.cs:175-177`：`d = min(tick.TimePreempt − 150, 1000)`），
// 进场是 `FadeOut().FadeIn(ANIM_DURATION)`，锚在 `StartTime − tick.TimePreempt`（`DrawableSliderTick.cs:74-78`，
// `InitialLifetimeOffset => HitObject.TimePreempt`，`DrawableOsuHitObject.cs:124`）。
// 因为淡出恰在进场完成之后才开始（`d ≤ P − 150`），两段不重叠，进场 alpha 与 `osuHdTickAlpha` 相乘即官方的串接。

import { OSU_SLIDER_TICK_ANIM_MS } from '../../mods/visibility.ts'

/** `SliderTick.cs:27`：首段之后各段的 offset。 */
export const OSU_TICK_REPEAT_SPAN_OFFSET_MS = 200
/** `SliderTick.cs:29` 的 `0.66f`（C# float 字面量，参与运算前提升成 double）。 */
export const OSU_TICK_FIRST_SPAN_PREEMPT_FACTOR = Math.fround(0.66)

/**
 * tick 自己的 `TimePreempt`。`tickTimeMs` 是 tick 的 `StartTime`；`sliderPreemptMs` 是滑条的 P（tick 的 `base.ApplyDefaultsToSelf`
 * 按同一个 AR 给出同一个值）。tick 落在哪一段由 `(T − 滑条起点)/spanDuration` 向下取整得出（tick 恒落在段内，不在段边界上）。
 */
export function osuSliderTickPreemptMs(tickTimeMs: number, sliderStartMs: number, spanDurationMs: number, spanCount: number, sliderPreemptMs: number): number {
  let spanIndex = 0
  if (spanDurationMs > 0 && spanCount > 1) {
    spanIndex = Math.floor((tickTimeMs - sliderStartMs) / spanDurationMs)
    spanIndex = spanIndex < 0 ? 0 : spanIndex > spanCount - 1 ? spanCount - 1 : spanIndex
  }
  const spanStartMs = sliderStartMs + spanIndex * spanDurationMs
  const offset = spanIndex > 0 ? OSU_TICK_REPEAT_SPAN_OFFSET_MS : sliderPreemptMs * OSU_TICK_FIRST_SPAN_PREEMPT_FACTOR
  return (tickTimeMs - spanStartMs) / 2 + offset
}

/** tick 的进场 alpha：自 `T − tickPreempt` 起线性淡入 `ANIM_DURATION`（150 ms）。 */
export function osuSliderTickEntranceAlpha(tMs: number, tickTimeMs: number, tickPreemptMs: number): number {
  const p = (tMs - (tickTimeMs - tickPreemptMs)) / OSU_SLIDER_TICK_ANIM_MS
  return p <= 0 ? 0 : p >= 1 ? 1 : p
}
