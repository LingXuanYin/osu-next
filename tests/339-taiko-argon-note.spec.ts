// 339：内置 taiko 打击音符的 Argon 贴图（`taikoArgonDon` / `taikoArgonKat`）的像素读回。
//
// 期望值全部手写（官方 `pinned-b11b274d`，出处见 `src/skin/svg/taikoArgonNote.test.mts`）。读回在页内用 2D canvas 做：
// 把贴图的 data URI 交给 `Image` 栅格化（与游戏里用的是同一份 SVG），再 `getImageData`。不经 WebGL，也不经 tint。
//
// 容差：canvas 读回是 8 位整数，渐变采样 ±2 级；环的边界取第一个跨过阈值的像素，±1.5 px；图标按 R、G、B、α 都 ≥ 200 取白色包围盒，±2 px。
import { expect, test } from '@playwright/test'
import * as taikoTextures from '../src/skin/svg/taikoTextures.ts'
import { TAIKO_GLYPHS } from '../src/skin/svg/taikoTextures.ts'

const builders = taikoTextures as unknown as Record<string, (() => string) | undefined>

/** 逻辑尺寸（viewBox）与栅格尺寸（`svgDataUri` 的 `RASTER_SCALE` = 3）。 */
const SIZE = 64
const RASTER = 192
/** 图标方框 = ICON_SIZE × 直径（`ArgonCirclePiece.cs:20`），墨迹等比适配，横向 × 0.8（`ArgonCentreCirclePiece.cs:23-31`）。 */
const ICON_BOX_RASTER = (20 / 70) * RASTER

const CASES = [
  { name: 'taikoArgonDon', top: [241, 0, 0], bottom: [167, 0, 0] },
  { name: 'taikoArgonKat', top: [0, 161, 241], bottom: [0, 111, 167] },
] as const

function expectNear(actual: readonly number[], expected: readonly number[], tol: number, label: string): void {
  expected.forEach((want, i) => {
    expect(Math.abs((actual[i] ?? NaN) - want), `${label}[${i}]：期望 ${want}，实际 ${actual[i]}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
  })
}

for (const c of CASES) {
  test(`339 ${c.name}：中心列竖直渐变顶 / 底、中线渐变（不透明外缘环）、环厚比例 5:15、图标高宽（192 px 栅格）`, async ({ page }) => {
    const make = builders[c.name]
    expect(typeof make, `${c.name} 应导出为生成器函数`).toBe('function')
    const uri = make!()
    await page.setContent('<!doctype html><html><body></body></html>')
    const got = await page.evaluate(async (dataUri: string) => {
      const img = new Image()
      img.src = dataUri
      await img.decode()
      const n = img.naturalWidth
      const canvas = document.createElement('canvas')
      canvas.width = n
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(img, 0, 0)
      const data = ctx.getImageData(0, 0, n, canvas.height).data
      const px = (x: number, y: number): number[] => {
        const i = (y * n + x) * 4
        return [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!]
      }
      // 中线上从左缘向内，第一个 α 低于阈值的像素。
      const firstBelow = (y: number, thr: number): number => {
        for (let x = 0; x < n; x++) if (px(x, y)[3]! < thr) return x
        return -1
      }
      // 白色（R、G、B、α 都 ≥ 200）的包围盒：图标。
      let minX = n
      let minY = n
      let maxX = -1
      let maxY = -1
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const p = px(x, y)
          if (p[0]! >= 200 && p[1]! >= 200 && p[2]! >= 200 && p[3]! >= 200) {
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
        }
      }
      return {
        n,
        top: px(96, 3), // 外缘环（不透明），离上缘 3 px
        rimMid: px(2, 96), // 外缘环（不透明），中线上离左缘 2 px
        bottom: px(96, 188), // 外缘环（不透明），离下缘 3 px
        midBand: px(30, 96), // 半透明环（accent × 0.5 叠在黑底上）
        interior: px(80, 96), // 只有黑底（α 190）
        edgeOpaque: firstBelow(96, 240), // 不透明环 → 半透明环
        edgeMid: firstBelow(96, 206), // 半透明环 → 黑底
        icon: { minX, minY, maxX, maxY },
      }
    }, uri)

    // 1. 贴图是 192 px 栅格。
    expect(got.n, '栅格边长').toBe(RASTER)

    // 2. 竖直渐变：第 y 行的颜色 = 顶 + (底 − 顶) × (y + 0.5) / 直径（objectBoundingBox 跨整个直径）。
    const at = (yPx: number) => c.top.map((v, i) => v + (c.bottom[i]! - v) * ((yPx + 0.5) / RASTER))
    expectNear(got.top.slice(0, 3), at(3), 2, '顶部（y = 3）')
    expectNear(got.rimMid.slice(0, 3), at(96), 2, '中线（y = 96，即竖直渐变的中点）')
    expectNear(got.bottom.slice(0, 3), at(188), 2, '底部（y = 188）')
    // 外缘环完全不透明（accent 原色）。
    expectNear([got.top[3]!, got.rimMid[3]!, got.bottom[3]!], [255, 255, 255], 1, '外缘环 α')

    // 3. 环厚：外环 20/70、内环 5/70（从外缘向内）。不透明段 = 5/70 直径，半透明段到 20/70 直径。
    const opaqueEdge = (5 / 70) * RASTER
    const midEdge = (20 / 70) * RASTER
    expect(Math.abs(got.edgeOpaque - opaqueEdge), `不透明段宽：期望 ${opaqueEdge}，实际 ${got.edgeOpaque}`).toBeLessThanOrEqual(1.5)
    expect(Math.abs(got.edgeMid - midEdge), `半透明段到黑底的边界：期望 ${midEdge}，实际 ${got.edgeMid}`).toBeLessThanOrEqual(1.5)
    // 半透明环：accent × 0.5 叠在黑底（α 190 / 255）上 → 合成 α = 0.5 + 0.745 × 0.5 = 0.8725 → 222；黑底 α = 190。
    const midAlpha = (0.5 + (190 / 255) * 0.5) * 255
    expectNear([got.midBand[3]!], [midAlpha], 2, '半透明环 α')
    expectNear([got.interior[3]!], [190], 2, '黑底 α')

    // 4. 图标：横向 0.8 压缩，纵向 = ICON_SIZE × 直径，居中。
    const g = TAIKO_GLYPHS['taiko-glyph-chevron']
    const inkW = g.maxX - g.minX
    const inkH = g.maxY - g.minY
    const s = Math.min(ICON_BOX_RASTER / inkW, ICON_BOX_RASTER / inkH)
    const iconH = got.icon.maxY - got.icon.minY + 1
    const iconW = got.icon.maxX - got.icon.minX + 1
    expect(Math.abs(iconH - ICON_BOX_RASTER), `图标高：期望 ${ICON_BOX_RASTER}，实际 ${iconH}`).toBeLessThanOrEqual(2)
    expect(Math.abs(iconW - inkW * s * 0.8), `图标宽：期望 ${inkW * s * 0.8}，实际 ${iconW}`).toBeLessThanOrEqual(2)
    const cx = (got.icon.minX + got.icon.maxX + 1) / 2
    const cy = (got.icon.minY + got.icon.maxY + 1) / 2
    expect(Math.abs(cx - RASTER / 2), `图标中心 x：期望 ${RASTER / 2}，实际 ${cx}`).toBeLessThanOrEqual(1.5)
    expect(Math.abs(cy - RASTER / 2), `图标中心 y：期望 ${RASTER / 2}，实际 ${cy}`).toBeLessThanOrEqual(1.5)
  })
}
