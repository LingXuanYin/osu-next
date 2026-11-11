// 39e 段 1：皮肤自带的位图字体（命中圈数字、分数、连击）的纯函数：前缀与字距、字形名、排版。
//
// 只做查找与排版，不碰 DOM、不碰 Pixi：字形尺寸由调用方注入（lookup）。
// 括号里的 R 编号指向 .scratch/rebuild/lane-reports-2026-10-01/39e-evidence/seg1b/rules.txt 里逐条核过的官方 file:line。
//
// 排版照官方 TextBuilder 的逐字符步骤（TextBuilder.cs:128-200）：
//   - 逐 UTF-16 码元（foreach char，:116）；
//   - 取不到字形：回落 "{prefix}-?"；还没有就跳过——不占位、不推进、不加字距（:133-134、:354-357）；
//   - 字距 = -overlap，只在行内已有字形时加（LegacySpriteText.cs:55、TextBuilder.cs:145-151）；legacy 字形的 kerning 恒为 0；
//   - 定宽（仅 FixedWidth 为真）：格宽 = 参考字形 '5' 的显示宽（缺失为 0，:333），排除表 , . % x PP 保持自然宽（LegacySpriteText.cs:29-31），
//     字形在格内居中（TextBuilderGlyph.cs:16-17）；
//   - 整行宽 = 各字形推进后位置的最大值（:197-200），整行高 = 各字形显示高的最大值（:191）。

import type { LegacySkinFontsConfig } from './ini/legacySkinDecoder.ts'

/** 皮肤字体：命中圈数字、分数、连击，以及 39i 加的按键计数数字 ScoreEntry（`LegacyKeyCounter.cs:77`）。 */
export type LegacyFontKind = 'hitCircle' | 'score' | 'combo' | 'scoreEntry'

/** 字体前缀，缺省照官方 GetFontPrefix（LegacySkinExtensions.cs:147-154）。连击缺省也是 "score"（:151，字面如此）；ScoreEntry 恒为 "scoreentry"（:144-145）。 */
export function legacyFontPrefix(kind: LegacyFontKind, fonts: Partial<LegacySkinFontsConfig>): string {
  switch (kind) {
    case 'scoreEntry':
      return 'scoreentry' // :144-145
    case 'hitCircle':
      return fonts.hitCirclePrefix ?? 'default' // :153-154
    case 'score':
      return fonts.scorePrefix ?? 'score' // :147-148
    case 'combo':
      return fonts.comboPrefix ?? 'score' // :150-151
  }
}

/** 字距（Overlap）缺省照官方 GetFontOverlap（LegacySkinExtensions.cs:173-180）。正数拉近，负数拉开（:161-164）。 */
export function legacyFontOverlap(kind: LegacyFontKind, fonts: Partial<LegacySkinFontsConfig>): number {
  switch (kind) {
    case 'scoreEntry':
      return 1 // :170-171
    case 'hitCircle':
      return fonts.hitCircleOverlap ?? -2 // :179-180
    case 'score':
      return fonts.scoreOverlap ?? 0 // :173-174
    case 'combo':
      return fonts.comboOverlap ?? 0 // :176-177
  }
}

const OBJECT_RADIUS = 64 // OsuHitObject.cs:22
const OBJECT_DIMENSIONS = OBJECT_RADIUS * 2 // OsuHitObject.cs:27
const HITCIRCLE_TEXT_SCALE = 0.8 // OsuLegacySkinTransformer.cs:259

/**
 * 字形的显示上限（字体局部坐标，乘字体的 Scale 之前）。只有命中圈有：OBJECT_DIMENSIONS × 2 / 0.8 = 320
 * （OsuLegacySkinTransformer.cs:264）。它乘上 0.8 之后是 256，即 2 倍圈直径（圈身坐标）。分数与连击不设上限（LegacyScoreCounter.cs:27-32）。
 */
export function legacyFontMaxDisplaySize(kind: LegacyFontKind): number | undefined {
  return kind === 'hitCircle' ? (OBJECT_DIMENSIONS * 2) / HITCIRCLE_TEXT_SCALE : undefined
}

/** PP 后缀字符（U+EBD9，私用区；LegacySpriteText.cs:20）。用码点构造，不直接写进源码。 */
export const PP_SUFFIX_CHAR = String.fromCharCode(0xebd9)

const FIXED_WIDTH_REFERENCE = '5' // LegacySpriteText.cs:29
const FALLBACK_CHARACTER = '?' // SpriteText.cs:547（缺省 '?'；LegacySpriteText 不覆盖）
const FIXED_WIDTH_EXCLUDE: readonly string[] = [',', '.', '%', 'x', PP_SUFFIX_CHAR] // LegacySpriteText.cs:31

/** 字符到贴图名的后半段（LegacySpriteText.cs:111-130）：`,` comma、`.` dot、`%` percent、PP 后缀 pp，其余原样。 */
export function legacyGlyphLookupName(ch: string): string {
  switch (ch) {
    case ',':
      return 'comma'
    case '.':
      return 'dot'
    case '%':
      return 'percent'
    case PP_SUFFIX_CHAR:
      return 'pp'
    default:
      return ch
  }
}

/** 贴图名 "{prefix}-{lookup}"（LegacySpriteText.cs:93-95）。 */
export function legacyGlyphTextureName(prefix: string, ch: string): string {
  return `${prefix}-${legacyGlyphLookupName(ch)}`
}

/** 预加载一张字形表时要查的全部贴图名：0-9、排版会用到的符号、回落字符 "{prefix}-?"。 */
export function legacyGlyphTextureNames(prefix: string): string[] {
  const chars = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '.', '%', 'x', PP_SUFFIX_CHAR, FALLBACK_CHARACTER]
  return chars.map((ch) => legacyGlyphTextureName(prefix, ch))
}

/** 字形的显示尺寸：原生像素 / ScaleAdjust，上限裁切之后（R18、R19）。 */
export interface LegacyGlyphSize {
  readonly width: number
  readonly height: number
}

/** 按贴图名取字形的显示尺寸；皮肤没有这张贴图时返回 null。 */
export type LegacyGlyphSizeLookup = (textureName: string) => LegacyGlyphSize | null

export interface LegacyTextLayoutOptions {
  /** 字体前缀（legacyFontPrefix 的结果）。 */
  readonly prefix: string
  /** 字距（legacyFontOverlap 的结果）。排版时用 Spacing = -overlap。 */
  readonly overlap: number
  /** 是否定宽：分数、准确率为 true；连击、命中圈、转盘、摇铃为 false（R12）。 */
  readonly fixedWidth: boolean
  readonly lookup: LegacyGlyphSizeLookup
}

export interface LegacyPlacedGlyph {
  /** 原文中的字符。 */
  readonly ch: string
  /** 实际用上的贴图名（可能是回落的 "{prefix}-?"）。 */
  readonly textureName: string
  /** 字形左边的 x，已含字距与定宽居中的偏移。 */
  readonly x: number
  /** 字形自身的显示宽高。 */
  readonly width: number
  readonly height: number
}

export interface LegacyTextLayout {
  /** 放下的字形，按原文顺序；被跳过的字符不在其中。 */
  readonly glyphs: readonly LegacyPlacedGlyph[]
  /** 整行宽（R22）。没有字形时为 0。 */
  readonly width: number
  /** 整行高（R22）。没有字形时为 0。 */
  readonly height: number
}

interface ResolvedGlyph {
  readonly textureName: string
  readonly size: LegacyGlyphSize
}

/** 取字形：先查自己的贴图，没有就查 "{prefix}-?"，还没有返回 null（R7、R8）。 */
function resolveGlyph(ch: string, prefix: string, lookup: LegacyGlyphSizeLookup): ResolvedGlyph | null {
  const own = legacyGlyphTextureName(prefix, ch)
  const ownSize = lookup(own)
  if (ownSize !== null) return { textureName: own, size: ownSize }
  const fallback = legacyGlyphTextureName(prefix, FALLBACK_CHARACTER)
  const fallbackSize = lookup(fallback)
  if (fallbackSize !== null) return { textureName: fallback, size: fallbackSize }
  return null
}

/** 排版一行文字（官方 TextBuilder.AddCharacter 的逐字符步骤）。 */
export function layoutLegacyText(text: string, opts: LegacyTextLayoutOptions): LegacyTextLayout {
  const spacing = -opts.overlap // LegacySpriteText.cs:55
  // 格宽：参考字形 '5' 的显示宽，经同一条回落链查；查不到为 0（TextBuilder.cs:333）
  const cell = resolveGlyph(FIXED_WIDTH_REFERENCE, opts.prefix, opts.lookup)?.size.width ?? 0

  const glyphs: LegacyPlacedGlyph[] = []
  let cursor = 0 // currentPos.X
  let width = 0 // Bounds.X（:96 起于 0，:200 取最大值）
  let height = 0 // currentLineHeight（:191）

  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i)
    const resolved = resolveGlyph(ch, opts.prefix, opts.lookup)
    if (resolved === null) continue // TextBuilder.cs:133-134：跳过，不占位、不推进、不加字距

    const fixed = opts.fixedWidth && !FIXED_WIDTH_EXCLUDE.includes(ch) // TextBuilder.cs:346
    if (glyphs.length > 0) cursor += spacing // TextBuilder.cs:145-151：行内已有字形才加

    const { textureName, size } = resolved
    const xOffset = fixed ? (cell - size.width) / 2 : 0 // TextBuilderGlyph.cs:16
    glyphs.push({ ch, textureName, x: cursor + xOffset, width: size.width, height: size.height })

    cursor += fixed ? cell : size.width // TextBuilderGlyph.cs:17（XAdvance）
    width = Math.max(width, cursor) // TextBuilder.cs:200
    height = Math.max(height, size.height) // TextBuilder.cs:191
  }
  return { glyphs, width, height }
}
