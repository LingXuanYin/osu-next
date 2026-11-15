// 43n / 73 共用：对真实像素量文字的对比度（A/B 截图法）。
//
// 原来写在 `43n-songselect-panel-motion.spec.ts` 的一个用例里（43m TR21b 的做法）：
//   A = 文字可见的截图；B = 同一区域、文字设成 `visibility: hidden` 之后的截图（只剩行底与盖在上面的各层）。
//   字形像素取 |A − B| 大的那一批，逐点算 WCAG 2.x 对比度（A 的像素 vs B 的像素），取最差。
//
// 73 把字形像素的挑法改了，原因是原来的挑法在文字伸到面板右半边时会漏掉最差的那些像素：
//   原挑法 = 整块截图里 |A − B| ≥ 0.8 × 最大值。浅色字压在深底上，|A − B| 随底变亮而变小；悬停层、键盘光标层（Highlight1 横向渐变 0.1 → 0.4）、选中层（星级色 0 → 0.5）
//   都是越往右越亮，所以右侧的字形像素 |A − B| 小，落在 0.8 × 最大值之下，被当成「不是字形」丢掉，而它们恰恰是对比度最低的。
//   新挑法 = 先在「各层都隐藏」的状态下量一对 A0 / B0（底只有行底，|A0 − B0| 不随位置明显变化），用同样的 0.8 × 最大值挑出完全被字形盖住的像素（掩膜）；
//   再在各层照常显示的状态下量 A / B，只在掩膜上算对比度。各层都是加色混合，盖在字形和底上的是同一份加亮，掩膜不受影响。
//   返回里同时带着原挑法在 A / B 上的读数（`legacyRatio`），方便对照两种挑法差多少。
//   0.8 掩膜里含边缘抗锯齿像素（字色与底色的混合，读数偏低）；0.95 核心像素又会漏掉被加色推到饱和的那些。所以 73 断言的是第三种读数 `pureRatio`：
//   用各层隐藏时量到的字的纯色，加上各层在每个字形位置带来的加色，对该位置真实的底色算对比度，逐位置取最差（做法见 `measureGlyphContrast`）。
//   43n 的用例原先用原挑法（`legacyOnly: true`，只截一对）；c-ss4 用新挑法重量它的场景（DPR 1，0.8 掩膜），谱师名在脉动盒 0.45 时读到 4.39，原挑法偏宽松。
//   102 起 43n 也改用 DPR 3 + `pureRatio`（同 73）；`legacyOnly` 留着给只要原挑法读数的对照用。叠层状态的验收看 73 的网格。
import type { Page } from '@playwright/test'
import { decodePng } from './pngTools'

export interface GlyphContrastReading {
  /** 0.8 掩膜内字形像素对比度的最小值（WCAG 2.x 公式；含边缘抗锯齿像素，偏保守）。 */
  ratio: number
  /** 掩膜内的像素数。 */
  glyphs: number
  /** 最差那个像素的位置（页面坐标，CSS px）与它在 A、B 里的 sRGB 值。 */
  worst: { x: number; y: number; text: [number, number, number]; background: [number, number, number] } | null
  /** 掩膜像素的横向范围（页面坐标，CSS px）：证明量到的字形一直到文字的右缘。 */
  glyphLeft: number
  glyphRight: number
  /** 原挑法（整块截图里 |A − B| ≥ 0.8 × 最大值）在 A / B 上的读数与像素数。 */
  legacyRatio: number
  legacyGlyphs: number
  /**
   * 核心像素读数：只取各层隐藏时 |A0 − B0| ≥ 0.95 × 最大值的像素（笔画被字形几乎完全盖住的那些）。0.8 的掩膜里含边缘抗锯齿像素，它们是字色与底色的混合，
   * 对比度比字色本身低；核心像素的颜色更接近「字色（加色层叠上去之后）」，对比度更接近 WCAG 说的字色对底色。DPR 1 时笔画只有一两个像素宽，核心像素很少、仍混着边缘，
   * 要靠它下结论就用 DPR 3。但它会漏掉「覆盖率不到 0.95、被加色推到饱和」的像素（它们看上去就是纯字色），所以 73 不断言它，断言下面的 `pureRatio`；这里留着做对照。
   */
  coreRatio: number
  coreGlyphs: number
  /**
   * 纯字色读数（73 的断言用它）：每个被字形盖住至少一半的像素，用「字的纯色 + 各层在这个位置的加色（夹到 255）」对这个位置真实的底色算对比度，取最小。
   * 不含抗锯齿的混色，也不会因为加色把字形像素推到饱和而漏掉它们（核心像素法会漏）。算法见 `measureGlyphContrast` 里「纯字色法」一段。
   */
  pureRatio: number
  pureGlyphs: number
  /** 最差点：位置（CSS px）、算出的纯字色、那里的底色。 */
  pureWorst: { x: number; y: number; text: [number, number, number]; background: [number, number, number] } | null
  /** 各层隐藏时字的纯色（sRGB 0–255）。 */
  textColour: [number, number, number]
  /** 自检：覆盖率 ≥ 0.95 的像素上，实际截图与「纯字色 + 加色」的差（逐通道取最大，取中位数）。大了说明加色的合成模型与浏览器实际不符。 */
  modelDeviation: number
}

export interface GlyphContrastOptions {
  /** 只量文字落在这个元素盒子里的那一段（文字被省略号截断时，被截掉的那部分看不见，不量）。 */
  within?: string
  /** 隐藏各层时额外要藏的选择器，默认只有面板的悬停层、选中层、激活闪光层与 `[data-panel-kind]::after`（键盘光标层）。 */
  noLayersCss?: string
  /**
   * 只用原挑法（43n 在 102 之前的做法）：一对截图，字形像素 = 这一对里 |A − B| ≥ 0.8 × 最大值。返回的 `ratio` / `glyphs` 就是它的读数，其余字段无意义。
   * 它在文字伸到面板右半边时会漏掉偏亮的字形像素（见文件头），断言用默认的掩膜法与 `pureRatio`；这个选项现在没有调用方，留给要原挑法读数作对照的场合。
   */
  legacyOnly?: boolean
}

const LAYERS_STYLE_ID = 'ow-glyph-contrast-no-layers'
const LAYERS_OFF_CSS = [
  'html[data-ow-no-layers] .pl-hover, html[data-ow-no-layers] .pl-selection, html[data-ow-no-layers] .pl-flash { visibility: hidden !important }',
  'html[data-ow-no-layers] [data-panel-kind]::after { visibility: hidden !important }',
].join('\n')

const lin = (v: number): number => {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const lum = (c: readonly number[]): number => 0.2126 * lin(c[0]!) + 0.7152 * lin(c[1]!) + 0.0722 * lin(c[2]!)
const contrast = (a: readonly number[], b: readonly number[]): number => {
  const la = lum(a)
  const lb = lum(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

async function frames(page: Page, n = 2): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
        requestAnimationFrame(step)
      }),
    n,
  )
}

/** 打开 / 关闭「各层隐藏」：`<html data-ow-no-layers>`。样式表只在第一次用到时挂上。 */
async function setLayersVisible(page: Page, visible: boolean, extraCss: string): Promise<void> {
  await page.evaluate(
    ({ id, css, show }) => {
      if (!document.getElementById(id)) {
        const style = document.createElement('style')
        style.id = id
        style.textContent = css
        document.head.append(style)
      }
      document.documentElement.toggleAttribute('data-ow-no-layers', !show)
    },
    { id: LAYERS_STYLE_ID, css: LAYERS_OFF_CSS + (extraCss ? `\n${extraCss}` : ''), show: visible },
  )
  await frames(page)
}

type Png = ReturnType<typeof decodePng>

async function shotPair(page: Page, selector: string, clip: { x: number; y: number; width: number; height: number }): Promise<{ withText: Png; withoutText: Png }> {
  const withText = decodePng(await page.screenshot({ clip, animations: 'allow' }))
  await page.evaluate((s) => ((document.querySelector(s) as HTMLElement).style.visibility = 'hidden'), selector)
  const withoutText = decodePng(await page.screenshot({ clip, animations: 'allow' }))
  await page.evaluate((s) => ((document.querySelector(s) as HTMLElement).style.visibility = ''), selector)
  return { withText, withoutText }
}

function diffMap(a: Png, b: Png): { diff: number[]; max: number } {
  const diff: number[] = []
  let max = 0
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const p = a.getPixel(x, y)
      const q = b.getPixel(x, y)
      const d = Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2])
      diff.push(d)
      if (d > max) max = d
    }
  }
  return { diff, max }
}

/**
 * 量 `selector` 这个元素里文字（它的全部内容）的最差对比度。调用前页面要停在要量的状态上（各层的不透明度、悬停、列表位置都稳定）。
 * 量完恢复 `visibility` 与「各层」的显示。
 */
export async function measureGlyphContrast(page: Page, selector: string, options: GlyphContrastOptions = {}): Promise<GlyphContrastReading> {
  const rect = await page.evaluate(
    ({ s, within }) => {
      const el = document.querySelector(s) as HTMLElement
      const range = document.createRange()
      range.selectNodeContents(el)
      const r = range.getBoundingClientRect()
      let left = r.left
      let right = r.right
      let top = r.top
      let bottom = r.bottom
      if (within) {
        const w = (document.querySelector(within) as HTMLElement).getBoundingClientRect()
        left = Math.max(left, w.left)
        right = Math.min(right, w.right)
        top = Math.max(top, w.top)
        bottom = Math.min(bottom, w.bottom)
      }
      return { x: left, y: top, width: right - left, height: bottom - top }
    },
    { s: selector, within: options.within },
  )
  if (!(rect.width > 0 && rect.height > 0)) throw new Error(`measureGlyphContrast：${selector} 没有可量的文字区（${JSON.stringify(rect)}）`)
  const clip = { x: Math.floor(rect.x), y: Math.floor(rect.y), width: Math.ceil(rect.width) + 1, height: Math.ceil(rect.height) + 1 }

  if (options.legacyOnly) {
    // 43n 的做法：只截一对（文字可见 / 文字隐藏），字形像素取这一对里 |A − B| ≥ 0.8 × 最大值的那批。
    const pair = await shotPair(page, selector, clip)
    const { diff, max } = diffMap(pair.withText, pair.withoutText)
    let ratio = Infinity
    let glyphs = 0
    for (let y = 0; y < pair.withText.height; y++) {
      for (let x = 0; x < pair.withText.width; x++) {
        if (diff[y * pair.withText.width + x]! < max * 0.8) continue
        glyphs++
        ratio = Math.min(ratio, contrast(pair.withText.getPixel(x, y), pair.withoutText.getPixel(x, y)))
      }
    }
    return {
      ratio,
      glyphs,
      worst: null,
      glyphLeft: NaN,
      glyphRight: NaN,
      legacyRatio: ratio,
      legacyGlyphs: glyphs,
      coreRatio: NaN,
      coreGlyphs: 0,
      pureRatio: NaN,
      pureGlyphs: 0,
      pureWorst: null,
      textColour: [NaN, NaN, NaN],
      modelDeviation: NaN,
    }
  }

  // 掩膜：各层都隐藏时量一对。
  await setLayersVisible(page, false, options.noLayersCss ?? '')
  const bare = await shotPair(page, selector, clip)
  await setLayersVisible(page, true, options.noLayersCss ?? '')
  const layered = await shotPair(page, selector, clip)

  const w = layered.withText.width
  const h = layered.withText.height
  // 截图的像素是设备像素；位置一律折回 CSS px 报告。
  const scale = await page.evaluate(() => window.devicePixelRatio)
  const bareDiff = diffMap(bare.withText, bare.withoutText)
  const layeredDiff = diffMap(layered.withText, layered.withoutText)

  let ratio = Infinity
  let glyphs = 0
  let worst: GlyphContrastReading['worst'] = null
  let minX = Infinity
  let maxX = -Infinity
  let legacyRatio = Infinity
  let legacyGlyphs = 0
  let coreRatio = Infinity
  let coreGlyphs = 0

  // 纯字色法：把抗锯齿和加色饱和都从读数里拿掉。
  //   T = 各层隐藏时字的纯色（|A0 − B0| ≥ 0.98 × 最大值的那些像素，逐通道取中位数）。
  //   L(x) = 各层带给这个位置的加色 = B_层(x) − B_裸(x)（B 是文字隐藏时的截图，所以不含字）。各层都是 plus-lighter，字坐在底上、各层盖在字和底之上，
  //   所以字在这个位置显示出来的纯色是 T'(x) = min(255, T + L(x))（逐通道），不管这个像素的抗锯齿覆盖率是多少。
  //   对每个至少被字形盖住一半的像素（|A0 − B0| ≥ 0.5 × 最大值）算 contrast(T'(x), B_层(x))，取最小。这就是 WCAG 说的「字色对它身后的底色」，逐位置的最差点。
  //   自检：覆盖率 ≥ 0.95 的像素上，实际截图 A_层 与 T' 的差（逐通道取最大，再取中位数）报在 `modelDeviation`（抗锯齿最多混进 5% 的底，所以不是 0，但应当很小）。
  const textColour: [number, number, number] = [0, 0, 0]
  {
    const solid: number[][] = [[], [], []]
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (bareDiff.max > 0 && bareDiff.diff[y * w + x]! >= bareDiff.max * 0.98) {
          const p = bare.withText.getPixel(x, y)
          for (let k = 0; k < 3; k++) solid[k]!.push(p[k]!)
        }
    for (let k = 0; k < 3; k++) {
      const v = solid[k]!.sort((a, b) => a - b)
      textColour[k] = v.length > 0 ? v[Math.floor(v.length / 2)]! : NaN
    }
  }
  let pureRatio = Infinity
  let pureGlyphs = 0
  let pureWorst: GlyphContrastReading['pureWorst'] = null
  const deviations: number[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!(bareDiff.max > 0 && bareDiff.diff[i]! >= bareDiff.max * 0.5)) continue
      const backgroundLayered = layered.withoutText.getPixel(x, y)
      const backgroundBare = bare.withoutText.getPixel(x, y)
      const pure: [number, number, number] = [0, 1, 2].map((k) => Math.min(255, textColour[k]! + (backgroundLayered[k]! - backgroundBare[k]!))) as [number, number, number]
      pureGlyphs++
      const r = contrast(pure, backgroundLayered)
      if (r < pureRatio) {
        pureRatio = r
        pureWorst = { x: Number((clip.x + x / scale).toFixed(1)), y: Number((clip.y + y / scale).toFixed(1)), text: pure, background: [backgroundLayered[0], backgroundLayered[1], backgroundLayered[2]] }
      }
      if (bareDiff.diff[i]! >= bareDiff.max * 0.95) {
        const actual = layered.withText.getPixel(x, y)
        deviations.push(Math.max(...[0, 1, 2].map((k) => Math.abs(actual[k]! - pure[k]!))))
      }
    }
  }
  deviations.sort((a, b) => a - b)
  const modelDeviation = deviations.length > 0 ? deviations[Math.floor(deviations.length / 2)]! : NaN

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const text = layered.withText.getPixel(x, y)
      const background = layered.withoutText.getPixel(x, y)
      const i = y * w + x
      if (bareDiff.max > 0 && bareDiff.diff[i]! >= bareDiff.max * 0.8) {
        glyphs++
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        const r = contrast(text, background)
        if (r < ratio) {
          ratio = r
          worst = { x: Number((clip.x + x / scale).toFixed(1)), y: Number((clip.y + y / scale).toFixed(1)), text: [text[0], text[1], text[2]], background: [background[0], background[1], background[2]] }
        }
        if (bareDiff.diff[i]! >= bareDiff.max * 0.95) {
          coreGlyphs++
          coreRatio = Math.min(coreRatio, r)
        }
      }
      if (layeredDiff.diff[i]! >= layeredDiff.max * 0.8) {
        legacyGlyphs++
        legacyRatio = Math.min(legacyRatio, contrast(text, background))
      }
    }
  }
  return {
    ratio,
    glyphs,
    worst,
    glyphLeft: clip.x + minX / scale,
    glyphRight: clip.x + (maxX + 1) / scale,
    legacyRatio,
    legacyGlyphs,
    coreRatio,
    coreGlyphs,
    pureRatio,
    pureGlyphs,
    pureWorst,
    textColour,
    modelDeviation,
  }
}
