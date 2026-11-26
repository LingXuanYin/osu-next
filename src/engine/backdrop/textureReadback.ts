// 349：故事板 / 背景纹理的像素对照（只给 e2e 用，经 `window.__owTextureReadback` 调用，见 `PixiApp.ts`）。
//
// 同一份字节走两条路径，各画成同尺寸的一个精灵，用 Pixi 的 `extract.pixels` 回读，逐字节比较：
//   - 旧路径：`new Image()` + `Texture.from(img)`（Pixi 默认的 `premultiply-alpha-on-upload`，即上传时由浏览器预乘）；
//   - 当前路径：`decodeImageTexture`。
// 反例臂故意用错的组合，证明这套夹具分得出差异（分不出的话，「一致」就没有说服力）。
// `unload()` 之后再回读一次：验证留着的解码来源能重建 GPU 上的纹理（上下文丢失、`purgeTextures` 之后的重传）。

import { ImageSource, Sprite, Texture, type Renderer } from 'pixi.js'
import { decodeImageTexture } from './imageTexture.ts'

export interface PixelCompare {
  /** 逐字节不一致的个数（RGBA 四个字节各算一个）。 */
  mismatch: number
  /** 最大的单字节差。 */
  maxDelta: number
  /** 比较的字节数。 */
  n: number
}

export interface ReadbackFixture {
  name: string
  mime: string
  /** 字节的 base64。 */
  b64: string
}

export interface ReadbackResult {
  name: string
  /** 当前路径（`decodeImageTexture`）的纹理源持有的资源类型：`ImageBitmap` 或 `HTMLImageElement`。 */
  productionResource: string
  /** 当前路径 vs 旧路径。 */
  productionVsElement: PixelCompare
  /** 反例：预乘标志用错（`premultiplyAlpha: 'none'` 却声明为已预乘）。应当与旧路径不一致。`createImageBitmap` 不能解码时为 null。 */
  controlWrongPremultiply: PixelCompare | null
  /** 反例：`colorSpaceConversion: 'none'`（与浏览器默认的色彩转换不同）。夹具没有色彩配置时可能分不出来，这时结果如实报告。`createImageBitmap` 不能解码时为 null。 */
  controlColorSpaceNone: PixelCompare | null
  /** 当前路径的纹理 `unload()` 之后重新回读，与第一次回读比较（应当一致：来源还在，能重传）。 */
  afterUnloadVsFirst: PixelCompare
  /** `createImageBitmap` 能否解码这份字节（SVG 应当不能；`decodeImageTexture` 对 SVG 走 `<img>` 路径）。 */
  bitmapDecodes: boolean
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function blobOf(bytes: Uint8Array, mime: string): Blob {
  return new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime })
}

function compare(a: Uint8Array, b: Uint8Array): PixelCompare {
  let mismatch = 0
  let maxDelta = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a[i]! - b[i]!)
    if (d !== 0) mismatch++
    if (d > maxDelta) maxDelta = d
  }
  return { mismatch: mismatch + Math.abs(a.length - b.length), maxDelta, n }
}

async function readback(renderer: Renderer, texture: Texture): Promise<Uint8Array> {
  const sprite = new Sprite(texture)
  const { pixels } = renderer.extract.pixels({ target: sprite })
  sprite.destroy()
  return new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)
}

async function elementTexture(bytes: Uint8Array, mime: string): Promise<Texture> {
  const url = URL.createObjectURL(blobOf(bytes, mime))
  const img = new Image()
  img.src = url
  try {
    await img.decode()
    return Texture.from(img)
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function bitmapTexture(bytes: Uint8Array, mime: string, options: ImageBitmapOptions, alphaMode: 'premultiplied-alpha' | 'premultiply-alpha-on-upload'): Promise<Texture> {
  const bitmap = await createImageBitmap(blobOf(bytes, mime), options)
  return new Texture({ source: new ImageSource({ resource: bitmap, alphaMode }) })
}

export async function compareDecodePaths(renderer: Renderer, fixtures: ReadbackFixture[]): Promise<ReadbackResult[]> {
  const out: ReadbackResult[] = []
  for (const f of fixtures) {
    const bytes = b64ToBytes(f.b64)
    const element = await elementTexture(bytes, f.mime)
    const elementPixels = await readback(renderer, element)
    element.destroy(true)

    const handle = await decodeImageTexture(bytes, f.mime)
    const productionResource = (handle.texture.source.resource as { constructor?: { name?: string } } | null)?.constructor?.name ?? 'unknown'
    const first = await readback(renderer, handle.texture)
    handle.texture.source.unload()
    const again = await readback(renderer, handle.texture)
    handle.dispose()

    let bitmapDecodes = true
    try {
      ;(await createImageBitmap(blobOf(bytes, f.mime))).close()
    } catch {
      bitmapDecodes = false // createImageBitmap 不接受 SVG：这一类没有位图路径可以对照，反例也就不适用
    }

    let controlWrongPremultiply: PixelCompare | null = null
    let controlColorSpaceNone: PixelCompare | null = null
    if (bitmapDecodes) {
      const wrong = await bitmapTexture(bytes, f.mime, { premultiplyAlpha: 'none' }, 'premultiplied-alpha')
      controlWrongPremultiply = compare(await readback(renderer, wrong), elementPixels)
      wrong.destroy(true)
      const noConv = await bitmapTexture(bytes, f.mime, { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' }, 'premultiplied-alpha')
      controlColorSpaceNone = compare(await readback(renderer, noConv), elementPixels)
      noConv.destroy(true)
    }

    out.push({
      name: f.name,
      productionResource,
      productionVsElement: compare(first, elementPixels),
      controlWrongPremultiply,
      controlColorSpaceNone,
      afterUnloadVsFirst: compare(again, first),
      bitmapDecodes,
    })
  }
  return out
}
