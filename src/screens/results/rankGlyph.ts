// #17 PR-3：评级字形，运行期生成的纯 ASCII SVG（PR-2 画的是圆头粗笔画 + 黑描边 + 果冻高光，和斜切面板、Saira 的方正数字不是一套语言，这一版重画）。
//
// 官方 V2 的评级图是 `DefaultClassicSkin` 的贴图（`ArgonScoreRankDisplay.cs:175`），属于 osu-resources，不能用；这里照结构自绘：
// 字母是折线中心线（直角与 45 度倒角、平头、尖角连接），笔画粗 16（字高 100），与 Saira 的方正字形同一个脾气；按 Argon 的斜切（`OsuGame.SHEAR` = 0.2）向右倾斜。
// 每个字母四层，没有黑描边，也没有高光斑：
//   柔光（SVG 自己的高斯模糊，画成位图一次，之后只动 `opacity` / `transform`，很淡）→ 一道细亮边（比字身亮的描边，只露出笔画两侧各 1.6）→ 金属渐变字身（顶亮、中线处明暗一折、底暗）→（SS 的后一个 S）压暗一层。
// 字身与亮边都裁在字高 0..100 之内，所以斜向笔画的脚与尖角是平的。
// SS 是两个 S 错位叠放（后一个偏右上、压暗一档），不是两个并排的字。
// 颜色来自评级令牌（`--rank-*`，`app.css`），组件读一次计算值传进来；令牌是 `hsl(H S% L%)`，这里只在它上面加减明度，不引入新的色相。
// 底板上的可读性：字身三个色标对评级盘底板（`--ov-background4`，结算页主题 `hsl(38 10% 20%)`）都不低于 3:1（`PLATE_CONTRAST_MIN`）；
// 令牌本身压得很暗的 F（官方 `#3f3f3f`，对底板只有约 1:1，徽章等处共用这个令牌，不改它）在这里整体抬亮，仍是低饱和的灰，读得出、不抢戏。

import { ScoreRank } from '../../scoring/rank.ts'

export interface Hsl {
  readonly h: number
  readonly s: number
  readonly l: number
}

/** 读 `hsl(H S% L%)` 或 `hsl(H, S%, L%)`；读不了返回 null。 */
export function parseHsl(colour: string): Hsl | null {
  const m = /^\s*hsl\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%\s*\)\s*$/.exec(colour)
  if (!m) return null
  return { h: Number(m[1]), s: Number(m[2]), l: Number(m[3]) }
}

/** sRGB（0..1）→ `Hsl`。 */
function rgbToHsl(r: number, g: number, b: number): Hsl {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l: l * 100 }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: h * 60, s: s * 100, l: l * 100 }
}

/**
 * 读评级色：`hsl()`、`#rgb` / `#rrggbb`、`rgb()`（逗号或空格写法，百分比与 0..255 都行）。读不了返回 null。
 * 令牌在 `app.css` 里写的是 `hsl()`，但组件读的是 `getComputedStyle` 的值，浏览器给回来的是 `#rrggbb`（实测 `--rank-f` 读到 `#3f3f3f`），所以三种写法都要认。
 * （PR-2 只认 `hsl()`，线上读到的全是十六进制，字形的渐变与明暗一直没生效。）
 */
export function parseColour(colour: string): Hsl | null {
  const fromHsl = parseHsl(colour)
  if (fromHsl) return fromHsl
  const hex = /^\s*#([0-9a-f]{3}|[0-9a-f]{6})\s*$/i.exec(colour)
  if (hex) {
    const digits = hex[1]!.length === 3 ? [...hex[1]!].map((ch) => ch + ch).join('') : hex[1]!
    return rgbToHsl(parseInt(digits.slice(0, 2), 16) / 255, parseInt(digits.slice(2, 4), 16) / 255, parseInt(digits.slice(4, 6), 16) / 255)
  }
  const rgb = /^\s*rgba?\(\s*([\d.]+)(%?)[\s,]+([\d.]+)(%?)[\s,]+([\d.]+)(%?)\s*(?:[,/]\s*[\d.]+%?\s*)?\)\s*$/.exec(colour)
  if (rgb) {
    const channel = (v: string, pct: string): number => Math.min(1, Number(v) / (pct ? 100 : 255))
    return rgbToHsl(channel(rgb[1]!, rgb[2]!), channel(rgb[3]!, rgb[4]!), channel(rgb[5]!, rgb[6]!))
  }
  return null
}

const hsl = (c: Hsl): string => `hsl(${round(c.h)}, ${round(c.s)}%, ${round(c.l)}%)`
const round = (n: number): number => Math.round(n * 10) / 10

/** `hsl()` → sRGB（0..1）。 */
function hslToRgb(c: Hsl): readonly [number, number, number] {
  const h = (((c.h % 360) + 360) % 360) / 360
  const s = c.s / 100
  const l = c.l / 100
  if (s === 0) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const channel = (t0: number): number => {
    const t = t0 < 0 ? t0 + 1 : t0 > 1 ? t0 - 1 : t0
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)]
}

/** WCAG 相对亮度。 */
function luminance(c: Hsl): number {
  const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = hslToRgb(c)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG 对比度（1..21）。 */
export function contrastRatio(a: Hsl, b: Hsl): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** 评级盘底板的颜色（结算页主题下的 `--ov-background4`：色相 38、饱和 10%、明度 20%，`app.css`）。 */
export const PLATE_HSL: Hsl = { h: 38, s: 10, l: 20 }
/** 字身三个色标对底板的最低对比度（WCAG 非文字内容的 3:1）。 */
export const PLATE_CONTRAST_MIN = 3

export interface GlyphPalette {
  /** 本色（评级令牌，字身不够亮时抬亮之后的；令牌读不了时原样）。 */
  readonly base: string
  /** 字身渐变：顶端（最亮）、中线下一折（比本色略暗）、底端（最暗）。 */
  readonly top: string
  readonly mid: string
  readonly bottom: string
  /** 细亮边：顶端与底端。 */
  readonly rim: string
  readonly rimBottom: string
}

/**
 * 评级令牌 → 字形配色：本色、往上提亮的顶端、往下压暗的底端。底端和中线一折压不下去的地方（对底板不够 3:1）停在刚好够的明度，
 * 本色比这个底线还暗的（F 的灰）整体抬到底线之上。高饱和、本来就够亮的评级色，本色不被动到。
 * 低饱和的令牌（F 的灰、SH / XH 的银）渐变的跨度收窄，抬亮之后仍是安静的灰，不变成一块亮银。
 */
export function glyphPalette(base: string, plate: Hsl = PLATE_HSL): GlyphPalette {
  const c = parseColour(base)
  if (!c) return { base, top: base, mid: base, bottom: base, rim: base, rimBottom: base }
  const quiet = c.s < 12
  const up = quiet ? 12 : 17
  const down = quiet ? 8 : 14
  // 这个色相与饱和度下，对底板刚好 ≥ 3:1 的最低明度。
  let floorL = 10
  while (floorL < 96 && contrastRatio({ h: c.h, s: Math.min(c.s + 6, 100), l: floorL }, plate) < PLATE_CONTRAST_MIN + 0.1) floorL += 0.5
  const bottomL = Math.max(c.l - down, floorL)
  const midL = Math.max(c.l - down * 0.55, bottomL)
  const baseL = Math.min(Math.max(c.l, midL + (quiet ? 8 : 4)), 96)
  const topL = Math.min(baseL + up, 96)
  return {
    base: hsl({ h: c.h, s: c.s, l: baseL }),
    top: hsl({ h: c.h, s: c.s, l: topL }),
    mid: hsl({ h: c.h, s: Math.min(c.s + 4, 100), l: midL }),
    bottom: hsl({ h: c.h, s: Math.min(c.s + 6, 100), l: bottomL }),
    rim: hsl({ h: c.h, s: c.s * 0.5, l: Math.min(topL + 14, 97) }),
    rimBottom: hsl({ h: c.h, s: c.s * 0.7, l: Math.min(baseL + 6, 90) }),
  }
}

/** 笔画粗细（字高 100 的坐标系）。 */
const STROKE = 16
/** 亮边比笔画每边宽出多少。 */
const RIM = 1.6
/** 四周给柔光留的边距。 */
const MARGIN = 26
/** 斜切（`OsuGame.SHEAR.X`）：顶端相对底端右移 0.2 × 字高。 */
const SHEAR = 0.2
const HEIGHT = 100

interface Letter {
  readonly d: string
  /** 前进宽（字的右缘 + 字间距）。 */
  readonly advance: number
}

// 中心线路径：笔画半宽 8，所以竖直方向的中心线取 8..92（字身 0..100）；斜向笔画与竖笔的脚伸到 100 以外，由裁剪切平。
const LETTERS: Readonly<Record<string, Letter>> = {
  S: {
    d: 'M62 32L62 22L48 8L22 8L8 22L8 34L22 48L46 48L62 62L62 78L48 92L22 92L8 78L8 68',
    advance: 78,
  },
  A: { d: 'M8 106L26 8L54 8L72 106M15 66L65 66', advance: 88 },
  B: { d: 'M8 8L40 8L54 22L54 36L40 50L8 50ZM8 50L44 50L60 64L60 78L46 92L8 92Z', advance: 76 },
  C: { d: 'M64 34L64 22L50 8L22 8L8 22L8 78L22 92L50 92L64 78L64 66', advance: 80 },
  D: { d: 'M8 8L36 8L62 34L62 66L36 92L8 92Z', advance: 78 },
  F: { d: 'M66 8L8 8L8 108M8 50L54 50', advance: 74 },
}

/** SS 的两个 S：后一个向右上错开。 */
const SS_DX = 46
const SS_DY = 14

function letterOf(rank: ScoreRank): string {
  switch (rank) {
    case ScoreRank.X:
    case ScoreRank.XH:
    case ScoreRank.S:
    case ScoreRank.SH:
      return 'S'
    case ScoreRank.A:
      return 'A'
    case ScoreRank.B:
      return 'B'
    case ScoreRank.C:
      return 'C'
    case ScoreRank.D:
      return 'D'
    default:
      return 'F'
  }
}

const strokeAttrs = 'fill="none" stroke-linecap="butt" stroke-linejoin="miter" stroke-miterlimit="6"'

function letterGroup(ch: string, x: number, y: number, back: boolean): string {
  const { d } = LETTERS[ch] ?? LETTERS.F!
  const solid = [
    `<path data-layer="edge" d="${d}" ${strokeAttrs} stroke="url(#ge)" stroke-width="${STROKE + 2 * RIM}"/>`,
    `<path data-layer="body" d="${d}" ${strokeAttrs} stroke="url(#gf)" stroke-width="${STROKE}"/>`,
    back ? `<path data-layer="dim" d="${d}" ${strokeAttrs} stroke="rgb(0, 0, 0)" stroke-opacity="0.34" stroke-width="${STROKE + 2 * RIM}"/>` : '',
  ].join('')
  const glow = `<path data-layer="glow" d="${d}" ${strokeAttrs} stroke="url(#gb)" stroke-width="${STROKE + 10}" opacity="${back ? 0.16 : 0.3}" filter="url(#bl)"/>`
  return `<g data-letter="${ch}" transform="translate(${x} ${y})">${glow}<g clip-path="url(#cl)">${solid}</g></g>`
}

export interface RankGlyph {
  readonly width: number
  readonly height: number
  /** SVG 主体（不含根节点），交给 `svgDataUri(width, height, body)`。 */
  readonly body: string
}

export function rankGlyphSvg(rank: ScoreRank, palette: GlyphPalette): RankGlyph {
  const ch = letterOf(rank)
  const double = rank === ScoreRank.X || rank === ScoreRank.XH
  const advance = (LETTERS[ch] ?? LETTERS.F!).advance + (double ? SS_DX : 0)
  const inkHeight = HEIGHT + (double ? SS_DY : 0)
  const width = advance + SHEAR * inkHeight + 2 * MARGIN
  const height = inkHeight + 2 * MARGIN
  const defs =
    '<defs>' +
    `<linearGradient id="gf" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100"><stop offset="0" stop-color="${palette.top}"/><stop offset="0.46" stop-color="${palette.base}"/><stop offset="0.54" stop-color="${palette.mid}"/><stop offset="1" stop-color="${palette.bottom}"/></linearGradient>` +
    `<linearGradient id="ge" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100"><stop offset="0" stop-color="${palette.rim}"/><stop offset="1" stop-color="${palette.rimBottom}"/></linearGradient>` +
    `<linearGradient id="gb" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100"><stop offset="0" stop-color="${palette.top}"/><stop offset="1" stop-color="${palette.base}"/></linearGradient>` +
    '<clipPath id="cl" clipPathUnits="userSpaceOnUse"><rect x="-30" y="0" width="200" height="100"/></clipPath>' +
    '<filter id="bl" filterUnits="userSpaceOnUse" x="-40" y="-40" width="200" height="180"><feGaussianBlur stdDeviation="6"/></filter>' +
    '</defs>'
  const letters = double ? letterGroup('S', SS_DX, 0, true) + letterGroup('S', 0, SS_DY, false) : letterGroup(ch, 0, 0, false)
  // 斜切：x' = x − 0.2·y + 0.2·字高，顶端右移、底端不动。
  const shear = `<g transform="translate(${MARGIN} ${MARGIN}) matrix(1 0 ${-SHEAR} 1 ${SHEAR * inkHeight} 0)">${letters}</g>`
  return { width, height, body: defs + shear }
}
