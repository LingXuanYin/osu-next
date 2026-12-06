// #159 mania 触屏：触摸区的划分与竖屏铺满屏宽的列宽。纯函数，不 import Pixi、不碰 DOM。
//
// 官方依据（参照树 tag latest-20261126，只读）：
//   - `osu.Game.Rulesets.Mania/UI/ManiaTouchInputArea.cs`：
//       整块区 `RelativeSizeAxes = Both`、`Height = 0.5f`、锚在下沿居中（:49-53）——全宽、占下半屏；
//       一行 GridContainer，所有舞台的列依次各一格、格宽等分，格与格之间夹一条 `Spacing` 宽的空隙（:62-87），`Spacing` 缺省 10（:27-32）；
//       每格的命中区向左右各外扩 `Spacing / 2`（:156-158），所以空隙也算在两侧的格里，整条宽度没有死区；
//       每格是圆角 10 的白底，alpha 0.15（:139-150）。
//   - 长度单位是游玩屏的逻辑单位：屏幕栈按 1024 × 768 参考画布取短边缩放（`DrawSizePreservingFillContainer`），一个单位 = min(宽 / 1024, 高 / 768) 个 CSS 像素。
//   - 竖屏铺满屏宽是 #159 的新增（官方竖屏用 `ManiaPlayfieldAdjustmentContainer` 放大 1.25 倍、太宽时留 10% 边，列宽仍照皮肤）：
//     缩放仍取官方那一支（`playfieldFit.ts`），判定线位置与滚动长度不变；只把每列宽改成「内容框宽等分」，舞台正好铺满屏宽，
//     列与下面等分的触摸格对齐。只在挂了触屏层、竖屏、单舞台时生效。

/** 触摸区占游玩屏高度的比例（`ManiaTouchInputArea.cs:53`）。 */
export const MANIA_TOUCH_AREA_HEIGHT_FRACTION = 0.5
/** 格间空隙，逻辑单位（`ManiaTouchInputArea.cs:27` 的缺省 10）。 */
export const MANIA_TOUCH_SPACING_UNITS = 10
/** 格的圆角，逻辑单位（`ManiaTouchInputArea.cs:142`）。 */
export const MANIA_TOUCH_CORNER_RADIUS_UNITS = 10
/** 格底色的不透明度（`ManiaTouchInputArea.cs:147`）。 */
export const MANIA_TOUCH_RECEPTOR_ALPHA = 0.15
/** 按下时叠加高光的不透明度（`ManiaTouchInputArea.cs:178`，加法混合）。 */
export const MANIA_TOUCH_HIGHLIGHT_ALPHA = 0.1

/** 游玩屏一个逻辑单位折合多少 CSS 像素：1024 × 768 参考画布取短边。 */
export function uiUnitPx(width: number, height: number): number {
  return Math.min(width / 1024, height / 768)
}

/** 一格在触摸区里的横向位置（CSS 像素，相对触摸区左沿）。 */
export interface TouchReceptorRect {
  readonly left: number
  readonly width: number
}

/** 等分的格距：n 格加 n − 1 条空隙正好铺满宽度，所以一格加一条空隙 = (宽 + 空隙) / n。 */
function pitch(width: number, columns: number, spacingPx: number): number {
  return (width + spacingPx) / columns
}

/** 每一格画在哪（显示用，不含外扩）。 */
export function touchReceptorRects(width: number, columns: number, spacingPx: number): TouchReceptorRect[] {
  if (columns <= 0 || width <= 0) return []
  const p = pitch(width, columns, spacingPx)
  const cell = Math.max(0, p - spacingPx)
  return Array.from({ length: columns }, (_, i) => ({ left: i * p, width: cell }))
}

/**
 * 触摸区内一点落在哪一列（全局列号，跨舞台连续编号）。命中区是每格向两侧外扩半条空隙，正好把整条宽度切成首尾相接的段；
 * 点在触摸区外（含左右两端之外）返回 `null`。
 */
export function touchColumnAt(x: number, y: number, width: number, height: number, columns: number, spacingPx: number): number | null {
  if (columns <= 0 || width <= 0 || height <= 0) return null
  if (x < 0 || x > width || y < 0 || y > height) return null
  const p = pitch(width, columns, spacingPx)
  const index = Math.floor((x + spacingPx / 2) / p)
  return Math.min(columns - 1, Math.max(0, index))
}

/** 一列左右的列距（逻辑单位），同 `columns.ts` 的 `ColumnMarginLogical`。 */
export interface ColumnMargin {
  readonly left: number
  readonly right: number
}

/**
 * 竖屏触屏时铺满屏宽的列宽（逻辑单位）：内容框宽减去全部列距后等分，向下取整到整数单位（纹理按列宽缓存，取整免得每个小数宽各烘一份）。
 * 不适用时（没挂触屏层、横屏或正方形、双舞台）返回 `null`，调用方照旧用皮肤的列宽。
 * 横竖的判据与官方竖屏那一支相同：宽高比严格小于 1 且只有一个舞台（`ManiaPlayfieldAdjustmentContainer.cs:42`）。
 */
export function portraitTouchColumnWidths(args: {
  readonly touchLayout: boolean
  readonly canvasWidth: number
  readonly canvasHeight: number
  readonly stageCount: 1 | 2
  readonly frameWidth: number
  readonly margins: readonly ColumnMargin[]
}): number[] | null {
  if (!args.touchLayout || args.stageCount !== 1) return null
  if (!(args.canvasWidth / args.canvasHeight < 1)) return null
  const columns = args.margins.length
  if (columns === 0) return null
  const marginTotal = args.margins.reduce((sum, m) => sum + m.left + m.right, 0)
  const width = Math.floor((args.frameWidth - marginTotal) / columns)
  if (!(width > 0)) return null
  return new Array<number>(columns).fill(width)
}
