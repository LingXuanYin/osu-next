// 342：一条判定线画成什么（设备像素坐标里的圆角矩形）。组件只调它，再 `roundRect`。
import type { LineLook } from './hitErrorLineCurves.ts'

export interface LineRect {
  /** 左上角与宽高（设备像素）。 */
  x: number
  y: number
  w: number
  h: number
  /** 圆角半径（设备像素）。 */
  r: number
  /** 绘制时绕线中心的横向缩放（1 = 不缩放）。 */
  sx: number
}

/**
 * `fullW`、`thickness`、`cx`、`cy` 是 CSS 像素（满宽、线粗、线中心），`kx`、`ky` 是位图像素 / CSS 像素。
 */
export function lineRect(look: LineLook, fullW: number, thickness: number, kx: number, ky: number, cx: number, cy: number): LineRect {
  // 横向缩放写法（改前）：按满宽画，绕中心横向缩放 scaleX 倍，圆角跟着压扁。
  const w = fullW * kx
  const h = thickness * ky
  return { x: cx * kx - w / 2, y: cy * ky - h / 2, w, h, r: h / 2, sx: look.scaleX }
}
