// 17q（Refs #17，方案 1.6）：统计网格判定标题小牌的字号收缩。
//
// 官方：标题 12 号、SemiBold、全大写、居中，不截断（`StatisticDisplay.cs:60-65`，官方 Torus 字形窄，`SPINNER BONUS` 这类名字放得下）。
// 有意偏离：本仓不能用 Torus（素材版权，见 `docs/asset-rules.md`），Poppins 更宽，`SPINNER BONUS` 要 84 放进 80 的小牌而被裁。
// 做法：先收紧字距（`HEADER_LETTER_SPACING_EM`），仍放不下就把字号按比例缩小，最小 `HEADER_MIN_UNITS`；到了下限也不截断、不换行。
// 量宽与 `FixedWidthText` 同一口径：不查字形表，直接取浏览器排出来的前进宽（`FixedWidthText.svelte` 头注释），这里取标题文字元素的实际宽；
// 字号和字距都按 em 算，所以宽度与字号成正比，可以从任意字号下的读数折回 12 号。
export const HEADER_BASE_UNITS = 12
export const HEADER_MIN_UNITS = 10
export const HEADER_LETTER_SPACING_EM = -0.02

/**
 * 标题字号（官方单位，调用方乘 `--u`）：在 [`HEADER_MIN_UNITS`, `HEADER_BASE_UNITS`] 内，取刚好放进 `availableWidth` 的最大值。
 * `measuredWidth` 是文字在 `measuredUnits` 号下的实际宽（可以是缩过之后的字号，函数折回 12 号再算，重复量不抖动）。
 * 任何一个量不到（0、负数、非有限数）都返回 12：宁可不动字号，也不给出 NaN 或 0。
 */
export function fitHeaderFontUnits(m: { measuredWidth: number; measuredUnits: number; availableWidth: number }): number {
  const { measuredWidth, measuredUnits, availableWidth } = m
  const usable = (n: number): boolean => Number.isFinite(n) && n > 0
  if (!usable(measuredWidth) || !usable(measuredUnits) || !usable(availableWidth)) return HEADER_BASE_UNITS
  const widthAtBase = (measuredWidth * HEADER_BASE_UNITS) / measuredUnits
  if (widthAtBase <= availableWidth) return HEADER_BASE_UNITS
  return Math.max(HEADER_MIN_UNITS, (HEADER_BASE_UNITS * availableWidth) / widthAtBase)
}
