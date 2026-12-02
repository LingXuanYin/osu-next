// #17 PR-2：评级字形，运行期生成的纯 ASCII SVG。
//
// 官方 V2 的评级图是 `DefaultClassicSkin` 的贴图（`ArgonScoreRankDisplay.cs:175`），属于 osu-resources，不能用；这里照结构自绘：
// 字母是粗笔画的中心线路径（圆头、圆角），按 Argon 的斜切（`OsuGame.SHEAR` = 0.2）向右倾斜；每个字母五层：
//   烘进图里的柔光（SVG 自己的高斯模糊，画成位图一次，之后只动 `opacity` / `transform`）→ 深色描边 → 竖直渐变的字身（顶亮底暗）→ 斜上方一道细高光。
// SS 是两个 S 错位叠放（后一个偏右上、压暗一档），不是两个并排的字。
// 颜色来自评级令牌（`--rank-*`，`app.css`），组件读一次计算值传进来；令牌是 `hsl(H S% L%)`，这里只在它上面加减明度，不引入新的色相。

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

const hsl = (c: Hsl): string => `hsl(${round(c.h)}, ${round(c.s)}%, ${round(c.l)}%)`
const round = (n: number): number => Math.round(n * 10) / 10

export interface GlyphPalette {
  /** 本色（评级令牌）。 */
  readonly base: string
  /** 字身渐变的顶端（更亮）与底端（更暗）。 */
  readonly top: string
  readonly bottom: string
  /** 描边（最暗）。 */
  readonly edge: string
}

export function glyphPalette(base: string): GlyphPalette {
  const c = parseHsl(base)
  if (!c) return { base, top: base, bottom: base, edge: 'rgb(16, 16, 20)' }
  return {
    base,
    top: hsl({ h: c.h, s: c.s, l: Math.min(c.l + 26, 95) }),
    bottom: hsl({ h: c.h, s: Math.min(c.s + 6, 100), l: Math.max(c.l - 14, 10) }),
    edge: hsl({ h: c.h, s: c.s * 0.6, l: 11 }),
  }
}

/** 笔画粗细（字高 100 的坐标系）。 */
const STROKE = 22
/** 描边比笔画每边宽出多少。 */
const EDGE = 4
/** 四周给柔光留的边距。 */
const MARGIN = 20
/** 斜切（`OsuGame.SHEAR.X`）：顶端相对底端右移 0.2 × 字高。 */
const SHEAR = 0.2
const HEIGHT = 100

interface Letter {
  readonly d: string
  /** 前进宽（含左右各 15 的笔画与描边余量）。 */
  readonly advance: number
}

// 中心线路径：x 从 15 起，y 在 11..89 之间（笔画半宽 11）。
const LETTERS: Readonly<Record<string, Letter>> = {
  S: {
    d: 'M65 24C60 15 51 11 41 11C27 11 17 19 17 30C17 42 27 46 41 50C55 54 66 58 66 70C66 82 55 89 41 89C30 89 20 85 15 76',
    advance: 81,
  },
  A: { d: 'M15 89L47 11L79 89M29 63L65 63', advance: 94 },
  B: { d: 'M17 89L17 11L42 11C56 11 62 19 62 30C62 41 54 49 42 49L17 49M42 49C58 49 66 58 66 69C66 81 58 89 44 89L17 89', advance: 81 },
  C: { d: 'M68 25C62 15 52 11 43 11C26 11 15 27 15 50C15 73 26 89 43 89C52 89 62 85 68 75', advance: 83 },
  D: { d: 'M17 11L17 89L37 89C57 89 68 73 68 50C68 27 57 11 37 11Z', advance: 83 },
  F: { d: 'M62 11L17 11L17 89M17 48L54 48', advance: 77 },
}

/** SS 的两个 S：后一个向右上错开。 */
const SS_DX = 48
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

const strokeAttrs = 'fill="none" stroke-linecap="round" stroke-linejoin="round"'

function letterGroup(ch: string, x: number, y: number, back: boolean): string {
  const { d } = LETTERS[ch] ?? LETTERS.F!
  const layers = [
    `<path d="${d}" ${strokeAttrs} stroke="url(#gb)" stroke-width="${STROKE + 18}" opacity="0.5" filter="url(#bl)"/>`,
    `<path d="${d}" ${strokeAttrs} stroke="url(#ge)" stroke-width="${STROKE + 2 * EDGE}"/>`,
    `<path d="${d}" ${strokeAttrs} stroke="url(#gf)" stroke-width="${STROKE}"/>`,
    back ? `<path d="${d}" ${strokeAttrs} stroke="rgb(0, 0, 0)" stroke-opacity="0.28" stroke-width="${STROKE}"/>` : '',
    `<path data-layer="highlight" d="${d}" ${strokeAttrs} stroke="url(#gh)" stroke-width="5" transform="translate(-2.5 -3.5)"/>`,
  ]
  return `<g data-letter="${ch}" transform="translate(${x} ${y})">${layers.join('')}</g>`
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
    `<linearGradient id="gf" gradientUnits="userSpaceOnUse" x1="0" y1="11" x2="0" y2="89"><stop offset="0" stop-color="${palette.top}"/><stop offset="0.48" stop-color="${palette.base}"/><stop offset="1" stop-color="${palette.bottom}"/></linearGradient>` +
    `<linearGradient id="ge" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100"><stop offset="0" stop-color="${palette.edge}"/><stop offset="1" stop-color="${palette.edge}"/></linearGradient>` +
    `<linearGradient id="gb" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100"><stop offset="0" stop-color="${palette.top}"/><stop offset="1" stop-color="${palette.base}"/></linearGradient>` +
    '<linearGradient id="gh" gradientUnits="userSpaceOnUse" x1="0" y1="8" x2="0" y2="62"><stop offset="0" stop-color="rgb(255, 255, 255)" stop-opacity="0.9"/><stop offset="1" stop-color="rgb(255, 255, 255)" stop-opacity="0"/></linearGradient>' +
    '<filter id="bl" filterUnits="userSpaceOnUse" x="-30" y="-30" width="170" height="160"><feGaussianBlur stdDeviation="7"/></filter>' +
    '</defs>'
  const letters = double ? letterGroup('S', SS_DX, 0, true) + letterGroup('S', 0, SS_DY, false) : letterGroup(ch, 0, 0, false)
  // 斜切：x' = x − 0.2·y + 0.2·字高，顶端右移、底端不动。
  const shear = `<g transform="translate(${MARGIN} ${MARGIN}) matrix(1 0 ${-SHEAR} 1 ${SHEAR * inkHeight} 0)">${letters}</g>`
  return { width, height, body: defs + shear }
}
