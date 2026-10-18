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

/** `baseScrollPxPerMs` 是第一个物件的滚动速度（渲染器的基准）；任一速度不是正数时退回 `timeRangeMs`。 */
export function taikoObjectPreemptMs(timeRangeMs: number, baseScrollPxPerMs: number, objectScrollPxPerMs: number): number {
  if (!(objectScrollPxPerMs > 0) || !(baseScrollPxPerMs > 0)) return timeRangeMs
  // 同速时精确返回 `timeRangeMs`：`(t·b)/b` 在浮点里不总等于 `t`（如 `2000·0.35/0.35 = 2000.0000000000002`），
  // 而绝大多数物件与基准同速，这样它们的出现时刻与 22h-2 之前逐位相同。
  if (objectScrollPxPerMs === baseScrollPxPerMs) return timeRangeMs
  return (timeRangeMs * baseScrollPxPerMs) / objectScrollPxPerMs
}
