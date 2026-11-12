// 36c 2a：没有背景图时的兜底渐变纹理（浏览器专用：用 2D canvas 画一次径向渐变，再交给 Pixi）。
// 几何与颜色来自 `layout.ts`（与旧 `BackgroundLayer.svelte` 的 CSS 渐变同源），这里只负责光栅化。

import { Texture } from 'pixi.js'
import { FALLBACK_INNER_RGB, FALLBACK_OUTER_RGB, fallbackGradientGeometry } from './layout.ts'

export function createFallbackGradientTexture(pixelWidth: number, pixelHeight: number): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(pixelWidth))
  canvas.height = Math.max(1, Math.round(pixelHeight))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('createFallbackGradientTexture: 2D canvas is unavailable')
  const g = fallbackGradientGeometry(canvas.width, canvas.height)
  const gradient = ctx.createRadialGradient(g.cx, g.cy, 0, g.cx, g.cy, g.radius)
  gradient.addColorStop(0, `rgb(${FALLBACK_INNER_RGB.join(',')})`)
  gradient.addColorStop(1, `rgb(${FALLBACK_OUTER_RGB.join(',')})`)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  return Texture.from(canvas)
}
