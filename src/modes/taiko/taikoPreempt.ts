// 22h-2（D207）：taiko 物件「从进场边缘走到判定线」的时长，即该物件的 preempt。
//
// 官方：每个物件的存活起点按**它自己的**滚动速度算（`ScrollingHitObjectContainer` 按物件的 StartTime 处的 multiplier 换算
// 显示起点），HD 又从物件进场那一刻开始淡出（`TaikoModHidden.cs:25,51`，`start = S − preempt`，`preempt = TimeRange / multiplier`）。
// 本仓的绘制几何（`TaikoPlayfieldRenderer.renderHit`）是：
//   `x = hitTargetX + (S − t)·s_i·trackWidth/(base·timeRange)`，`trackWidth = 画布宽 − hitTargetX`，
// 物件在 `x = 画布右缘`（轨道起点）时 `S − t = timeRange·base/s_i`。所以
//   `preempt_i = timeRangeMs × baseScrollPxPerMs / s_i`。
// 这是本仓绘制几何上的对应，不是官方公式的逐字翻译（票面裁定第 5 条，标推断）。`s_i = base` 时它等于 `timeRangeMs`。
// 此前渲染器一律用 `timeRangeMs`（D207）：`s_i < base` 的物件走完轨道更慢，到 `S − timeRange` 时还在轨道中段，会凭空出现。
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

/** `baseScrollPxPerMs` 是第一个物件的滚动速度（渲染器的基准）；任一速度不是正数时退回 `timeRangeMs`。 */
export function taikoObjectPreemptMs(timeRangeMs: number, baseScrollPxPerMs: number, objectScrollPxPerMs: number): number {
  if (!(objectScrollPxPerMs > 0) || !(baseScrollPxPerMs > 0)) return timeRangeMs
  // 同速时精确返回 `timeRangeMs`：`(t·b)/b` 在浮点里不总等于 `t`（如 `2000·0.35/0.35 = 2000.0000000000002`），
  // 而绝大多数物件与基准同速，这样它们的出现时刻与 22h-2 之前逐位相同。
  if (objectScrollPxPerMs === baseScrollPxPerMs) return timeRangeMs
  return (timeRangeMs * baseScrollPxPerMs) / objectScrollPxPerMs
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
export function taikoObjectAppearLeadMs(timeRangeMs: number, baseScrollPxPerMs: number, objectScrollPxPerMs: number, entryRatio: number): number {
  const preempt = taikoObjectPreemptMs(timeRangeMs, baseScrollPxPerMs, objectScrollPxPerMs)
  const ratio = Number.isFinite(entryRatio) && entryRatio > 0 ? entryRatio : 0
  return preempt + preempt * ratio
}
