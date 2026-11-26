// 349：故事板 / 背景纹理的解码路径像素对照（ImageBitmap 路径 vs 旧 <img> 路径）。
//
// 夹具在页内生成（OffscreenCanvas），经 `window.__owTextureReadback` 进入同一个页面里的 Pixi 渲染器：
//   - alpha.png：半透明渐变（预乘的错误在半透明边缘最显眼）；
//   - opaque.jpg：无透明通道；
//   - p3.png：display-p3 画布导出（若带色彩配置，色彩空间转换的选项才分得出来；`hasIccp` 记下有没有）；
//   - icon.svg：SVG。`createImageBitmap` 不接受 SVG，这一类留在 <img> 路径（运行期的内置皮肤层就是 SVG）。
// 反例：`premultiplyAlpha: 'none'` 却声明为已预乘，必须与旧路径分得出来，否则「逐字节一致」不成立。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'

test.use({ trace: 'off', video: 'off', screenshot: 'off' })

interface Fixture {
  name: string
  mime: string
  b64: string
}

interface Compare {
  mismatch: number
  maxDelta: number
  n: number
}

interface Result {
  name: string
  productionResource: string
  productionVsElement: Compare
  controlWrongPremultiply: Compare | null
  controlColorSpaceNone: Compare | null
  afterUnloadVsFirst: Compare
  bitmapDecodes: boolean
}

test('349 ImageBitmap 路径与旧 <img> 路径的像素逐字节一致；反例分得出来；SVG 留在 <img> 路径', async ({ page }) => {
  test.setTimeout(120000)
  await page.goto('/')
  const made = await page.evaluate(async () => {
    const toB64 = async (blob: Blob): Promise<string> => {
      const buf = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      return btoa(bin)
    }
    const W = 64
    const H = 64
    // 半透明渐变：颜色随位置变，alpha 从 0 连续走到 255。
    const a = new OffscreenCanvas(W, H)
    const ag = a.getContext('2d')!
    const img = ag.createImageData(W, H)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4
        img.data[i] = (x * 37) & 255
        img.data[i + 1] = (y * 53) & 255
        img.data[i + 2] = ((x + y) * 29) & 255
        img.data[i + 3] = Math.round(((x + y) / (W + H - 2)) * 255)
      }
    }
    ag.putImageData(img, 0, 0)
    const alphaBlob = await a.convertToBlob({ type: 'image/png' })
    // 无透明通道的 JPEG。
    const j = new OffscreenCanvas(W, H)
    const jg = j.getContext('2d')!
    const grad = jg.createLinearGradient(0, 0, W, H)
    grad.addColorStop(0, 'rgb(20,140,230)')
    grad.addColorStop(1, 'rgb(240,90,30)')
    jg.fillStyle = grad
    jg.fillRect(0, 0, W, H)
    const jpegBlob = await j.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
    // display-p3 画布导出的 PNG（半透明的饱和色）。
    const p = new OffscreenCanvas(W, H)
    const pg = p.getContext('2d', { colorSpace: 'display-p3' } as CanvasRenderingContext2DSettings) as OffscreenCanvasRenderingContext2D
    pg.fillStyle = 'color(display-p3 1 0.1 0.05 / 0.6)'
    pg.fillRect(0, 0, W / 2, H)
    pg.fillStyle = 'color(display-p3 0.1 0.9 0.2 / 0.4)'
    pg.fillRect(W / 2, 0, W / 2, H)
    const p3Blob = await p.convertToBlob({ type: 'image/png' })
    const p3Bytes = new Uint8Array(await p3Blob.arrayBuffer())
    const hasIccp = new TextDecoder('latin1').decode(p3Bytes).includes('iCCP')
    // SVG（内置皮肤层的形式）。
    const svgBlob = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="rgba(255,40,40,0.5)"/></svg>'], { type: 'image/svg+xml' })
    return {
      hasIccp,
      fixtures: [
        { name: 'alpha.png', mime: 'image/png', b64: await toB64(alphaBlob) },
        { name: 'opaque.jpg', mime: 'image/jpeg', b64: await toB64(jpegBlob) },
        { name: 'p3.png', mime: 'image/png', b64: await toB64(p3Blob) },
        { name: 'icon.svg', mime: 'image/svg+xml', b64: await toB64(svgBlob) },
      ] as Fixture[],
    }
  })
  const results = (await page.evaluate((fx) => (window as unknown as { __owTextureReadback: (f: Fixture[]) => Promise<Result[]> }).__owTextureReadback(fx), made.fixtures)) as Result[]

  const dir = process.env.OW_ARTIFACT_DIR
  if (dir) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, '349-pixels.json'), JSON.stringify({ hasIccp: made.hasIccp, results }, null, 2))
  }

  const byName = new Map(results.map((r) => [r.name, r]))
  for (const name of ['alpha.png', 'opaque.jpg', 'p3.png']) {
    const r = byName.get(name)!
    expect(r.productionResource, `${name}：当前路径应当是 ImageBitmap`).toBe('ImageBitmap')
    expect(r.productionVsElement, `${name}：当前路径与旧路径逐字节一致`).toMatchObject({ mismatch: 0 })
    expect(r.afterUnloadVsFirst, `${name}：unload 之后重传，像素不变（来源留着）`).toMatchObject({ mismatch: 0 })
  }
  // 反例：预乘用错必须分得出来，否则上面的「一致」不算证据。
  expect(byName.get('alpha.png')!.controlWrongPremultiply?.mismatch ?? 0, '反例（预乘用错）必须与旧路径不一致').toBeGreaterThan(0)
  // SVG：createImageBitmap 不接受，当前路径走 <img>，像素与旧路径一致。
  const svg = byName.get('icon.svg')!
  expect(svg.bitmapDecodes, 'createImageBitmap 不接受 SVG（所以 SVG 留在 <img> 路径）').toBe(false)
  expect(svg.productionResource, 'SVG 走 <img> 路径').toBe('HTMLImageElement')
  expect(svg.productionVsElement, 'SVG：与旧路径一致').toMatchObject({ mismatch: 0 })
  // p3.png 带 iCCP：色彩转换的反例（不做色彩转换）必须与旧路径分得出来，否则色彩空间这一项没有被验证。
  expect(made.hasIccp, 'p3.png 的 PNG 带 iCCP 色彩配置（否则色彩转换的反例测不出东西）').toBe(true)
  expect(byName.get('p3.png')!.controlColorSpaceNone?.mismatch ?? 0, '反例（colorSpaceConversion none）在 p3.png 上必须与旧路径不一致').toBeGreaterThan(0)
})
