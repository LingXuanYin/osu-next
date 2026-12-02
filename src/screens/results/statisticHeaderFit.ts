// 17q（Refs #17，方案 1.6）：统计网格判定标题小牌的字号收缩。
//
// 官方：标题 12 号、SemiBold、全大写、居中，不截断（`StatisticDisplay.cs:60-65`，官方 Torus 字形窄，`SPINNER BONUS` 这类名字放得下）。
// 有意偏离：本仓不能用 Torus（素材版权，见 `docs/asset-rules.md`），Manrope 比 Torus 宽，`SPINNER BONUS` 要 84 放进 80 的小牌而被裁。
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

/** 装上字号之后复核的容差（CSS 像素）：读数超出可用宽这么多以内算放得下（浮点与亚像素排版的误差）。 */
export const HEADER_FIT_TOLERANCE_PX = 0.05
/** 复核最多再收几次：每次按实测宽度重算，两三次就收敛；到 `HEADER_MIN_UNITS` 为止。 */
export const HEADER_REFINE_MAX_STEPS = 6

/**
 * 装上 `units` 号之后在这个字号下**实测**的宽度仍然超出可用宽时，给出再小一点的字号；放得下（或已到下限、或读数不可用）原样返回。
 * 宽度对字号并不严格成正比（浏览器在不同字号下对字形前进宽的取整不同，Linux 无亚像素排版时尤其明显），所以第一次按 12 号读数折算的结果要用实测复核，
 * 不能只信线性折算。只会往小收，不会回到更大的字号，避免来回抖动。
 */
export function refineHeaderFontUnits(m: { units: number; measuredWidth: number; availableWidth: number }): number {
  const { units, measuredWidth, availableWidth } = m
  const usable = (n: number): boolean => Number.isFinite(n) && n > 0
  if (!usable(units) || !usable(measuredWidth) || !usable(availableWidth)) return units
  if (units <= HEADER_MIN_UNITS) return units
  if (measuredWidth <= availableWidth + HEADER_FIT_TOLERANCE_PX) return units
  // 略多收一点（千分之二）：按比例折算后实测仍可能差一两个像素的零头，多收一点让下一次读数落到容差内
  return Math.max(HEADER_MIN_UNITS, Math.min(units, ((units * availableWidth) / measuredWidth) * 0.998))
}
