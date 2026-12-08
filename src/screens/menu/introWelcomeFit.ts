// 开屏欢迎语的「宽度放得下」系数。
//
// 官方欢迎语（`IntroTriangles.cs:139-145`，Light 42、Spacing 5 起、Anchor/Origin 居中）画在 `ScalingContainer` 里，1024x768 的屏幕单位等比缩放到窗口，
// 文字最宽时（字距涨到 1450 ms 淡出前的最后一帧，约 10 个单位）也只占屏宽的一半多，所以官方在任何窗口里都是一行、居中、不出界。
// 本仓竖屏手机的屏幕单位按长边算（`screenUnits.ts` 的 `targetDrawSize`：390x844 时一个单位 0.824 px），同样的单位数在窄屏里比视口还宽。
// 这里在屏幕单位之上再取一次 min：文字的单位 = min(屏幕单位, 视口宽 x 占比 / 文字最宽时的单位数)。桌面与横屏里前者更小，系数恒为 1，版式不变。

/** 文字最宽时，左右两缘之间最多占视口宽的这么多（两侧各留 5%）。 */
export const WELCOME_MAX_VIEWPORT_FRACTION = 0.9

/**
 * 欢迎语相对屏幕单位的缩放系数，取值 (0, 1]。
 * @param unitPx 屏幕单位（px / 官方屏幕单位）
 * @param viewportW 视口宽（px）
 * @param inkWidthUnits 文字最宽时的笔画宽（屏幕单位，不含末字之后那一份字距）
 */
export function welcomeFitScale(unitPx: number, viewportW: number, inkWidthUnits: number): number {
  if (!(unitPx > 0) || !(viewportW > 0) || !(inkWidthUnits > 0)) return 1
  return Math.min(1, (WELCOME_MAX_VIEWPORT_FRACTION * viewportW) / (unitPx * inkWidthUnits))
}
