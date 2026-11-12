// 面板条带的浏览器端构建（43q 段 3）：解码背景图 → 裁中心条带（宽不变、高 = min(图高, ceil(宽 × 80 / 512))，`panelStripRect`）→ 宽超过上限就等比缩小
// → 编码成 JPEG 的 blob URL。依赖 `createImageBitmap`（带裁切与缩放）与 `OffscreenCanvas`，只在浏览器里跑，由端到端用例验证；纯逻辑（缓存、引用计数）在 `panelBackgroundStrips.ts`。
//
// 官方只取中心条带不缩小（`BeatmapPanelBackgroundTextureLoaderStore.cs:21,59-88`）；本仓为了省内存与编码时间把宽封顶在 `STRIP_MAX_WIDTH`（面板最宽约 700 单位，
// 960 px 在 1× 与 1.5× 缩放下都够，再宽的图等比缩小）。裁切在 `createImageBitmap` 里一步完成，大图解码出的位图在条带取完就 `close()`。

import { panelStripRect } from './songSelectBackground.ts'
import type { StripImage } from './panelBackgroundStrips.ts'

export const STRIP_MAX_WIDTH = 960
const STRIP_JPEG_QUALITY = 0.9

export async function buildStrip(bytes: Uint8Array): Promise<StripImage> {
  const full = await createImageBitmap(new Blob([bytes as BlobPart]))
  try {
    const rect = panelStripRect(full.width, full.height)
    const scale = Math.min(1, STRIP_MAX_WIDTH / rect.width)
    const width = Math.max(1, Math.round(rect.width * scale))
    const height = Math.max(1, Math.round(rect.height * scale))
    const strip = await createImageBitmap(full, rect.x, rect.y, rect.width, rect.height, { resizeWidth: width, resizeHeight: height, resizeQuality: 'medium' })
    try {
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('OffscreenCanvas has no 2d context')
      ctx.drawImage(strip, 0, 0)
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: STRIP_JPEG_QUALITY })
      return { url: URL.createObjectURL(blob), width, height }
    } finally {
      strip.close()
    }
  } finally {
    full.close()
  }
}
