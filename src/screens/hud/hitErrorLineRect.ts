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
 * 照官方：线是 `Circle`（`BarHitErrorMeter.cs:454-457`），宽度由 `ResizeWidthTo`（`:480`、`:483`）改 DrawSize，不做横向缩放；
 * `CircularContainer.cs:17`（osu-framework）每帧设圆角半径 = min(宽, 高) / 2，所以两端始终是半圆，比线粗还窄时是竖着的胶囊。
 * `fullW`、`thickness`、`cx`、`cy` 是 CSS 像素（满宽、线粗、线中心），`kx`、`ky` 是位图像素 / CSS 像素。
 */
export function lineRect(look: LineLook, fullW: number, thickness: number, kx: number, ky: number, cx: number, cy: number): LineRect {
  const w = Math.max(0, look.scaleX) * fullW * kx
  const h = thickness * ky
  return { x: cx * kx - w / 2, y: cy * ky - h / 2, w, h, r: Math.min(w, h) / 2, sx: 1 }
}

/**
 * 位图一边的像素数：取 ResizeObserver 的 `devicePixelContentBoxSize`（显示盒实际占的设备像素，位图与屏上设备像素一一对应，浏览器不再重采样），
 * 但只在它与 CSS × dpr 相差不超过 1 像素时采用（取整到设备像素最多差这么多）；不支持（`dev` 为空）或差得更多时退到 round(CSS × dpr)。
 * 差得更多的实测情形：Chromium 的 deviceScaleFactor 仿真下 dpr 是 2，`devicePixelContentBoxSize` 却按 1 报（19.6875 CSS 像素报 20），
 * 照它建位图就只有屏上的一半分辨率。
 */
export function bitmapSide(css: number, dpr: number, dev: number | undefined): number {
  const want = css * dpr
  if (dev !== undefined && dev > 0 && Math.abs(dev - want) <= 1) return dev
  return Math.max(1, Math.round(want))
}
