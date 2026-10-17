// catch 下落模型的纯函数与常量（19f-a，从 `CatchPlayfieldRenderer.ts:102-113` 抽出，不 import pixi）。
//
// **下落时长只有一个出处**：`CATCH_FALL_DURATION_MS`（DEBTS D197 → 19h：现在写死 600 ms，官方是 AR 决定的
// TimeRange，`DrawableCatchRuleset.cs:32,44`）。所有以「在屏时长」为基准的视觉（香蕉光晕窗口、水滴自旋、
// 香蕉缩放旋转、Miss 继续下落）都把 `fallMs` 当参数传进来、默认取这个常量；19h 改出处时一起生效。
//
// **19f 裁定 B**：Miss 物件照官方继续下落——`ConstantScrollAlgorithm.cs:21-22`
// `PositionAt = (time - currentTime) / timeRange * scrollLength`，不封顶；`ScrollingHitObjectContainer.cs:189-193`
// 每帧对所有存活物件重算位置。所以这里没有 `judged` 钳位，进度只有下限 0、没有上限 1。

/** 官方 playfield 坐标系下落起点（`CatchPlayfieldAdjustmentContainer` 的 stable_fruit_start_position 换算，沿用旧值）。 */
export const SPAWN_Y = -100
/** 接盘线（`stable_catcher_y_position`，沿用旧值）。 */
export const CATCHER_LINE_Y = 340

/** D197 / 19h：下落时长（ms）的唯一出处。 */
export const CATCH_FALL_DURATION_MS = 600

/** 某个物件实际的下落时长：开局不足 `fallMs` 的物件按 `objectTimeMs` 本身算（与旧 `fallPositionY` 逐字同式）。 */
export function catchFallDurationMs(objectTimeMs: number, fallMs: number = CATCH_FALL_DURATION_MS): number {
  return Math.max(1, objectTimeMs - Math.max(0, objectTimeMs - fallMs))
}

/** 物件开始出现（进入画面）的谱面时间。 */
export function catchFallAppearAtMs(objectTimeMs: number, fallMs: number = CATCH_FALL_DURATION_MS): number {
  return objectTimeMs - catchFallDurationMs(objectTimeMs, fallMs)
}

/** 下落进度：0 = 起点，1 = 接盘线，**大于 1 = 已越过接盘线继续下落**；下限 0，不封顶。 */
export function catchFallProgress(objectTimeMs: number, trackTimeMs: number, fallMs: number = CATCH_FALL_DURATION_MS): number {
  const duration = catchFallDurationMs(objectTimeMs, fallMs)
  return Math.max(0, 1 - (objectTimeMs - trackTimeMs) / duration)
}

/** 物件中心的 playfield Y（osu!px）。没有任何 `judged` 钳位。 */
export function catchFallY(objectTimeMs: number, trackTimeMs: number, fallMs: number = CATCH_FALL_DURATION_MS): number {
  return SPAWN_Y + (CATCHER_LINE_Y - SPAWN_Y) * catchFallProgress(objectTimeMs, trackTimeMs, fallMs)
}
