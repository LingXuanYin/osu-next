// 22h-2（D207）：taiko 物件「从进场边缘走到判定线」的时长，即该物件的 preempt。
//
// 官方：每个物件的存活起点按**它自己的**滚动速度算（`ScrollingHitObjectContainer` 按物件的 StartTime 处的 multiplier 换算
// 显示起点），HD 又从物件进场那一刻开始淡出（`TaikoModHidden.cs:25,51`，`start = S − preempt`，`preempt = TimeRange / multiplier`）。
//
// **18h（D258）：渲染的屏上标度是官方的绝对标度，不再对第一个物件归一化。** 官方屏上位置
// `PositionAt = (time − currentTime) / timeRange × Multiplier × scrollLength`（`OverlappingScrollAlgorithm.cs:36-37`），
// `Multiplier_i` 是该物件时刻的绝对值（`MultiplierControlPoint.cs:24`，taiko 的 `BaseBeatLength` = 1000）。
// 本仓的 `scrollPxPerMs_i = Multiplier_i × TAIKO_BASE_SCROLL_PX_PER_MS`（= `Multiplier_i / 10`，`convert.ts` 里的标度常数），
// 所以 `Multiplier_i = scrollPxPerMs_i / TAIKO_BASE_SCROLL_PX_PER_MS`。
// 物件的 HD 淡出起点与出场时刻因此都是官方的：
//   `preempt_i = timeRangeMs / Multiplier_i`（`TaikoModHidden.cs:51`，逐字对应）。
// 旧式（D207–D258）是 `timeRangeMs × base / s_i`，`base` 取第一个物件的滚速：第一个物件恒走完轨道用 `timeRangeMs`，与它的 SV 无关，
// 常见谱面（SV 1、SM 1.4、180 BPM）的屏上速度因此慢约 4 倍（票面「现象」）。两式只差 `base` 这一个因子，其余不变。
//
// **18d（D225）：`preempt` 只是「HD 淡出起点」与「物件中心走完轨道」的时长，不是「物件第一次在场」的时刻。**
// 官方 `ScrollingHitObjectContainer.cs:208-235` 用保守包围盒 `new RectangleF().Inflate(100)` 的外沿作出场余量：
// 物件中心离轨道起点还有 100 个 playfield 局部单位时就已在场，从画外滑进来（taiko 没有覆写 `GetConservativeBoundingBox`，
// 三种物件——音符、鼓卷、摇铃——都吃这 100）。折成时间用的是 taiko 实际选的滚动算法
// `OverlappingScrollAlgorithm.GetDisplayStartTime`（`DrawableTaikoRuleset.cs:53` `VisualisationMethod = Overlapping`；票面写的
// `ConstantScrollAlgorithm` 只在 Constant Speed mod 下才用，同形状但少除一个 multiplier）：
//   `visibleDuration = (scrollLength + offset)·timeRange / multiplier / scrollLength`，`appearAt = S − visibleDuration`，
// 即 `appearAt = S − preempt_i·(1 + offset/scrollLength)`——余量折成的时间也随该物件自己的滚速缩放。
// 本仓里 `offset/scrollLength = taikoEntryMarginPx / (画布宽 − hitTargetX)`。
// 两件事必须分开（票面「HD 的淡出起点不变」）：`taikoObjectAppearLeadMs` 只管「在不在场」，`taikoObjectPreemptMs` 只管 HD 的淡出起点。

import { TAIKO_BASE_SCROLL_PX_PER_MS } from './convert.ts'

/**
 * 物件的 preempt（ms）：`timeRangeMs / Multiplier_i`（官方 `TaikoModHidden.cs:51`）。
 * `objectScrollPxPerMs` 是物件时刻的本仓滚速（`scrollPxPerMs`，绝对标度，见 `convert.ts` 的 `TAIKO_BASE_SCROLL_PX_PER_MS`）。
 * 滚速不是正数（0、负、NaN）时退回 `timeRangeMs`（等于 Multiplier 1 的物件，与 D207 之前的判定语义一致，不产生 NaN / Infinity）。
 */
export function taikoObjectPreemptMs(timeRangeMs: number, objectScrollPxPerMs: number): number {
  if (!(objectScrollPxPerMs > 0)) return timeRangeMs
  return timeRangeMs / (objectScrollPxPerMs / TAIKO_BASE_SCROLL_PX_PER_MS)
}

/** `TaikoPlayfield.BASE_HEIGHT`（`TaikoPlayfield.cs:30`）：playfield 局部单位高。 */
export const TAIKO_PLAYFIELD_BASE_HEIGHT = 200

/** `ScrollingHitObjectContainer.cs:208` 的保守包围盒 `new RectangleF().Inflate(100)`：出场余量的 100 局部单位。 */
export const TAIKO_ENTRY_MARGIN_UNITS = 100

/**
 * 出场余量在本仓像素里的长度：100 局部单位 ×（`barHeight / 200`）= `barHeight / 2`。
 *
 * 推导：`TaikoPlayfieldAdjustmentContainer.cs:58-59` 把高 200 单位的 playfield 缩放到 `barHeight` 像素，
 * 即 1 局部单位 = `barHeight / 200` px（`layout.ts` 头注释的同一条）。
 */
export function taikoEntryMarginPx(barHeight: number): number {
  return (barHeight * TAIKO_ENTRY_MARGIN_UNITS) / TAIKO_PLAYFIELD_BASE_HEIGHT
}

/**
 * 18d（D225）：物件「第一次在场」比物件时刻 S 早多少毫秒，即 `appearAt = S − 这个值`。
 *
 * `entryRatio = taikoEntryMarginPx / trackWidthPx`（出场余量占轨道宽的比例）；不是有限正数时按 0 处理
 * （等于 18d 之前的语义，不产生 NaN / Infinity）。写成 `preempt + preempt·ratio` 而不是 `preempt·(1 + ratio)`：
 * ratio 为 0 时与 `preempt` 逐位相同。
 */
export function taikoObjectAppearLeadMs(timeRangeMs: number, objectScrollPxPerMs: number, entryRatio: number): number {
  const preempt = taikoObjectPreemptMs(timeRangeMs, objectScrollPxPerMs)
  const ratio = Number.isFinite(entryRatio) && entryRatio > 0 ? entryRatio : 0
  return preempt + preempt * ratio
}
