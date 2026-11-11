// 07b：HUD 数字字形（自绘七段数码管）与线框模板。版式规则的出处见 `hudGlyphs.test.mts` 头注释；字形本身（笔画形状、尺寸）是本仓原创，
// 官方的 `argon-counter` 是位图，不可抄（`CLAUDE.md` 素材版权边界）。
//
// 一个字符 = 一格（16 × 26 的 SVG 盒；点是 8 × 26）。数字是 7 个填充的斜角笔画，`x`、`%` 是描边路径。
// 线框层（`WireframeOpacity` 0.25）在组件里画：每一格里先画「全亮」的幽灵，再画本格的字符。

const SEGMENT_PATHS: Readonly<Record<string, string>> = {
  a: 'M3.7 0L12.3 0L13.8 1.5L12.3 3L3.7 3L2.2 1.5Z',
  b: 'M14.5 2.2L16 3.7L16 9.8L14.5 11.3L13 9.8L13 3.7Z',
  c: 'M14.5 14.7L16 16.2L16 22.3L14.5 23.8L13 22.3L13 16.2Z',
  d: 'M3.7 23L12.3 23L13.8 24.5L12.3 26L3.7 26L2.2 24.5Z',
  e: 'M1.5 14.7L3 16.2L3 22.3L1.5 23.8L0 22.3L0 16.2Z',
  f: 'M1.5 2.2L3 3.7L3 9.8L1.5 11.3L0 9.8L0 3.7Z',
  g: 'M3.7 11.5L12.3 11.5L13.8 13L12.3 14.5L3.7 14.5L2.2 13Z',
}

/** 标准七段真值表：每个数字点亮的笔画。 */
const DIGIT_SEGMENTS: Readonly<Record<string, string>> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abdeg',
  '3': 'abcdg',
  '4': 'bcfg',
  '5': 'acdfg',
  '6': 'acdefg',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
}

export const GLYPH = { height: 26, digitWidth: 16, dotWidth: 8 } as const

/** 一个数字点亮的笔画（'a'–'g'）；不是数字返回空串。 */
export function segmentsOf(char: string): string {
  return DIGIT_SEGMENTS[char] ?? ''
}

function pathOfSegments(segments: string): string {
  return [...segments].map((s) => SEGMENT_PATHS[s]).join('')
}

/** 线框层的全亮贴图（官方 `wireframes`：任何字符的线框都是同一张全亮图）。 */
export const WIRE_FULL_PATH = pathOfSegments('abcdefg')
/** 点的线框（官方对 '.' 用 `dot`）。 */
export const DOT_PATH = 'M2.2 24a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0Z'

export interface Glyph {
  /** 填充路径（数字的笔画、点）。 */
  readonly fill: string
  /** 描边路径（`x`、`%`）。 */
  readonly stroke: string
  readonly width: number
}

/** 字符 → 字形。支持 0–9、'.'、'%'、'x'；其余是空格。 */
export function glyphFor(char: string): Glyph {
  if (char in DIGIT_SEGMENTS) return { fill: pathOfSegments(DIGIT_SEGMENTS[char]!), stroke: '', width: GLYPH.digitWidth }
  if (char === '.') return { fill: DOT_PATH, stroke: '', width: GLYPH.dotWidth }
  if (char === 'x') return { fill: '', stroke: 'M3 9L13 21M13 9L3 21', width: GLYPH.digitWidth }
  if (char === '%') return { fill: '', stroke: 'M12.5 3.5L3.5 22.5M2 6.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M9 19.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0', width: GLYPH.digitWidth }
  return { fill: '', stroke: '', width: GLYPH.digitWidth }
}

export interface GlyphCell {
  readonly char: string | null
  readonly wire: 'full' | 'dot' | null
}

/** 文字与线框模板右对齐（官方两层都是 `TopRight` 锚点，`ArgonCounterTextComponent.cs:75-84`）；任何一层更长，另一层在那几格就是空的。 */
export function cellsFor(text: string, template: string): GlyphCell[] {
  const n = Math.max(text.length, template.length)
  const cells: GlyphCell[] = []
  for (let i = 0; i < n; i++) {
    const ti = i - (n - text.length)
    const wi = i - (n - template.length)
    const wireChar = wi >= 0 ? template[wi]! : null
    cells.push({ char: ti >= 0 ? text[ti]! : null, wire: wireChar === null ? null : wireChar === '.' ? 'dot' : 'full' })
  }
  return cells
}

function digitCount(value: number): number {
  return Math.max(1, String(Math.trunc(Math.abs(value))).length)
}

/** `ArgonScoreCounter.cs:61-64`：线框 = max(RequiredDisplayDigits, 位数) 个 '#'。 */
export function scoreTemplate(displayed: number, requiredDigits = 6): string {
  return '#'.repeat(Math.max(requiredDigits, digitCount(displayed)))
}

/** `ArgonComboCounter.cs:81-86`：一位数起算，带 'x' 再加 1，每多一位加 1。 */
export function comboTemplate(displayed: number, showX: boolean): string {
  return '#'.repeat((showX ? 2 : 1) + (digitCount(displayed) - 1))
}

export const ACCURACY_WHOLE_TEMPLATE = '###'
export const ACCURACY_FRACTION_TEMPLATE = '.##'
export const ACCURACY_PERCENT_TEMPLATE = '#'

/** `ArgonAccuracyCounter.cs:56-58`：去掉 '%'，在 '.' 处拆开；小数部分带着 '.'。 */
export function splitAccuracy(text: string): { whole: string; fraction: string } {
  const [whole = '', fraction = ''] = text.replace('%', '').split('.')
  return { whole, fraction: `.${fraction}` }
}
