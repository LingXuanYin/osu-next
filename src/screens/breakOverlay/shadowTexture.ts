// 100 第三轮：中央阴影的纹理（官方 `BreakOverlay.cs:58-81` 的 EdgeEffect）。alpha 的数值在 `breakOverlayModel.ts` 的 `shadowAlphaAt`（逐点复现框架着色器），
// 这里把它按每官方单位 0.5 像素采样成一张 300×262 的灰色（rgb 51 = `Gray(0.2)`）半透明图，缩放铺满 600×524 单位的外接框，由浏览器双线性放大。
// 渐变（`radial-gradient`）表达不了官方那种「平台 + 圆角矩形等距线」的形状，所以用位图；图是运行期生成的 PNG data URI，不进仓库（素材边界）。
// 只生成一次。
// 248：画布用 `willReadFrequently: true`（留在 CPU 的软件画布）。默认的 GPU 画布在 `toDataURL` 时要同步等 GPU 回读，约 51 ms（243 的 CPU profile）；
// 这张图只写一次、读一次，GPU 没有任何用处。输出的像素不变。

import { SHADOW_COLOUR_ALPHA, SHADOW_HALF_HEIGHT, SHADOW_HALF_WIDTH, shadowAlphaAt } from './breakOverlayModel.ts'

const PIXELS_PER_UNIT = 0.5
let cached: string | null = null

/** 阴影位图的 data URI；没有 canvas（极端环境）时返回空串，调用方回落到无阴影。 */
export function breakShadowTextureUrl(): string {
  if (cached !== null) return cached
  const width = Math.round(SHADOW_HALF_WIDTH * 2 * PIXELS_PER_UNIT)
  const height = Math.round(SHADOW_HALF_HEIGHT * 2 * PIXELS_PER_UNIT)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    cached = ''
    return cached
  }
  const image = ctx.createImageData(width, height)
  for (let py = 0; py < height; py++) {
    // 像素中心对应的官方单位坐标（相对中心）。
    const y = (py + 0.5) / PIXELS_PER_UNIT - SHADOW_HALF_HEIGHT
    for (let px = 0; px < width; px++) {
      const x = (px + 0.5) / PIXELS_PER_UNIT - SHADOW_HALF_WIDTH
      const o = (py * width + px) * 4
      image.data[o] = 51
      image.data[o + 1] = 51
      image.data[o + 2] = 51
      image.data[o + 3] = Math.round(shadowAlphaAt(x, y) * SHADOW_COLOUR_ALPHA * 255)
    }
  }
  ctx.putImageData(image, 0, 0)
  cached = `url(${canvas.toDataURL('image/png')})`
  return cached
}
