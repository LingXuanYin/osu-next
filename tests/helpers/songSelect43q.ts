// 43q：选歌页背景的端到端夹具与读法。
//
// 夹具全部现场合成：每个谱面集带（或不带）一张四象限纯色 PNG（左上、右上、左下、右下四种颜色），颜色表写在这里，期望值手算，不 import 产品的 `src/screens/background/*`。
// 复用的现有工具：`tests/helpers/songSelect43m.ts` 的 `openLibrary`（导入并等匹配数）、`pointerPoints`/`official`（选歌页各区的落点）、`tests/helpers/songSelect43o.ts` 的 `setPanel`，
// `tests/helpers/pngTools.ts` 的 `buildPng`/`decodePng`。
import { zipSync } from 'fflate'
import type { Locator, Page } from '@playwright/test'
import { buildPng, decodePng } from './pngTools'
import { toneWav } from './menu05b'
import type { OszFile } from './songSelect43m'

export type Rgb = readonly [number, number, number]
/** 左上、右上、左下、右下。 */
export type Quadrants = readonly [Rgb, Rgb, Rgb, Rgb]

export interface BgSet {
  readonly key: string
  readonly setId: number
  readonly title: string
  /** 背景文件名与四象限颜色；`null` = 这个谱面集没有背景图。 */
  readonly bg: { readonly file: string; readonly colours: Quadrants } | null
}

export const SET_A: BgSet = {
  key: 'A',
  setId: 877001,
  title: '43q A',
  bg: { file: 'a-bg.png', colours: [[220, 40, 40], [40, 200, 60], [50, 70, 230], [230, 210, 40]] },
}
export const SET_B: BgSet = {
  key: 'B',
  setId: 877002,
  title: '43q B',
  bg: { file: 'b-bg.png', colours: [[20, 200, 200], [200, 40, 200], [240, 140, 30], [240, 240, 240]] },
}
export const SET_C: BgSet = { key: 'C', setId: 877003, title: '43q C', bg: null }

export const BG_W = 640
export const BG_H = 360

export function quadrantPng(colours: Quadrants): Buffer {
  return buildPng(BG_W, BG_H, (x, y) => {
    const c = colours[(y < BG_H / 2 ? 0 : 2) + (x < BG_W / 2 ? 0 : 1)]!
    return [c[0], c[1], c[2], 255]
  })
}

function osuText(set: BgSet): string {
  const objects: string[] = []
  for (let i = 0; i < 12; i++) objects.push(`${100 + (i % 5) * 40},192,${1000 + i * 400},1,0,0:0:0:0:`)
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: 0

[Events]
${set.bg ? `0,0,"${set.bg.file}",0,0` : '// no background'}

[Metadata]
Title:${set.title}
TitleUnicode:${set.title}
Artist:43q Artist
ArtistUnicode:43q Artist
Creator:Cr-${set.key}
Version:${set.key}-Normal
Tags:
BeatmapID:0
BeatmapSetID:${set.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,600,4,2,0,50,1,0

[HitObjects]
${objects.join('\n')}
`
}

export function bgOsz(set: BgSet): OszFile {
  const files: Record<string, Uint8Array> = {
    'audio.wav': toneWav(1),
    [`${set.key}.osu`]: new TextEncoder().encode(osuText(set)),
  }
  if (set.bg) files[set.bg.file] = quadrantPng(set.bg.colours)
  return { name: `43q-${set.key}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

/** 背景文件的字节数：计 blob URL 时用它认出「图片的 blob」，不依赖产品自己的计数。 */
export function bgByteLength(set: BgSet): number {
  return set.bg ? quadrantPng(set.bg.colours).length : 0
}

// ---- 页面读法 ----------------------------------------------------------------------------------------------

export interface BgLayerReading {
  key: string
  state: 'in' | 'out'
  alpha: number
}

export interface BgReading {
  mode: 'image' | 'fallback' | 'none'
  key: string | null
  targetKey: string | null
  layers: BgLayerReading[]
  liveUrls: number
  createdUrls: number
  swaps: number
  blurPx: number
  brightness: string
}

/** 选歌页背景的只读钩子（`window.__owSongSelectBackground`）。 */
export function readBackground(page: Page): Promise<BgReading> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __owSongSelectBackground?: () => unknown }).__owSongSelectBackground
    if (!hook) throw new Error('没有 __owSongSelectBackground 钩子')
    return hook() as never
  })
}

/** 等到背景稳定显示 `file` 这张图：只有一层、不透明度 1。 */
export async function waitForSettledImage(page: Page, file: string, timeout = 15_000): Promise<void> {
  await page.waitForFunction(
    (name) => {
      const s = (window as unknown as { __owSongSelectBackground?: () => BgReading }).__owSongSelectBackground?.()
      return !!s && s.mode === 'image' && (s.key ?? '').endsWith(`|${name}`) && s.layers.length === 1 && s.layers[0]!.alpha === 1
    },
    file,
    { timeout },
  )
}

/** 等到背景稳定显示兜底渐变：没有任何图层。 */
export async function waitForSettledFallback(page: Page, timeout = 15_000): Promise<void> {
  await page.waitForFunction(
    () => {
      const s = (window as unknown as { __owSongSelectBackground?: () => BgReading }).__owSongSelectBackground?.()
      return !!s && s.mode === 'fallback' && s.layers.length === 0
    },
    undefined,
    { timeout },
  )
}

/**
 * 在 `window` 上记录 blob URL 的创建与撤销（`addInitScript`，导航前装）。只记大小等于 `sizes` 之一的 blob（= 背景图片），
 * 所以音频、点唱机等别处的 blob URL 不混进来；读数独立于组件自己的计数。
 */
export async function installBlobTracker(page: Page, sizes: readonly number[]): Promise<void> {
  await page.addInitScript((imageSizes: number[]) => {
    const live = new Map<string, number>()
    const w = window as unknown as { __owImageBlobs: { live: () => number; created: () => number; revokedBeforeUse: string[] } }
    let created = 0
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = create(obj)
      if (obj instanceof Blob && imageSizes.includes(obj.size)) {
        live.set(url, obj.size)
        created += 1
      }
      return url
    }
    URL.revokeObjectURL = (url: string) => {
      live.delete(url)
      revoke(url)
    }
    w.__owImageBlobs = { live: () => live.size, created: () => created, revokedBeforeUse: [] }
  }, [...sizes])
}

export function liveImageBlobs(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owImageBlobs: { live: () => number } }).__owImageBlobs.live())
}

/**
 * 读「只有这一层」的屏幕像素：页面上除 `layerSelector` 那一层以外的一切元素都 `visibility: hidden`（工具栏、通知、选歌页的列与页脚、过渡屏的内容……），
 * 再截图，取四个象限中心（W/4, H/4）（3W/4, H/4）（W/4, 3H/4）（3W/4, 3H/4）的像素，最后撤掉样式。
 * 这样读到的是背景层自己渲染出来的颜色，不受压在它上面的界面影响；「界面有没有把背景整块盖住」另由视觉循环与 `visibleShare` 看。
 */
export async function layerQuadrantPixels(page: Page, layerSelector: string): Promise<Array<[number, number, number]>> {
  const style = await page.addStyleTag({
    content: `body * { visibility: hidden !important } body ${layerSelector}, body ${layerSelector} * { visibility: visible !important }`,
  })
  try {
    const { width, height } = page.viewportSize()!
    const png = await screenshotPixels(page)
    return [
      [width / 4, height / 4],
      [(3 * width) / 4, height / 4],
      [width / 4, (3 * height) / 4],
      [(3 * width) / 4, (3 * height) / 4],
    ].map(([x, y]) => png.getPixel(Math.round(x!), Math.round(y!)).slice(0, 3) as [number, number, number])
  } finally {
    await style.evaluate((el) => (el as Element).remove())
  }
}

export async function screenshotPixels(page: Page): Promise<ReturnType<typeof decodePng>> {
  return decodePng(await page.screenshot())
}

/** 兜底渐变在 (x, y) 处的期望 RGB（乘 `brightness`）：圆心 (50%, 40%)、`farthest-corner` 的圆，内 (38,37,44) → 外 (14,14,17)，sRGB 线性插值。 */
export function fallbackExpected(x: number, y: number, W: number, H: number, brightness: number): [number, number, number] {
  const cx = W * 0.5
  const cy = H * 0.4
  const radius = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy))
  const t = Math.min(1, Math.hypot(x - cx, y - cy) / radius)
  const inner = [38, 37, 44]
  const outer = [14, 14, 17]
  return [0, 1, 2].map((i) => (inner[i]! + (outer[i]! - inner[i]!) * t) * brightness) as [number, number, number]
}

export function within(actual: readonly number[], expected: readonly number[], tolerance: number): boolean {
  return actual.every((v, i) => Math.abs(v - expected[i]!) <= tolerance)
}

/** 读 `<img>` 解码后的象限颜色（把它画进画布）：读的是实际的图片资源，不是页面像素。 */
export async function imageQuadrants(img: Locator): Promise<{ width: number; height: number; colours: Rgb[] }> {
  return img.evaluate(async (el) => {
    const image = el as HTMLImageElement
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const at = (fx: number, fy: number): [number, number, number] => {
      const d = ctx.getImageData(Math.floor(canvas.width * fx), Math.floor(canvas.height * fy), 1, 1).data
      return [d[0]!, d[1]!, d[2]!]
    }
    return { width: canvas.width, height: canvas.height, colours: [at(0.25, 0.25), at(0.75, 0.25), at(0.25, 0.75), at(0.75, 0.75)] }
  })
}
