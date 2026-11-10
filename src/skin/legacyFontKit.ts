// 39e 段 2：皮肤自带的位图字体的装配件——把皮肤链、字体层（legacyFont.ts）与字形贴图的取法（legacyGlyphTexture.ts）接成一块，
// 给各挂载点用（osu 命中圈数字、catch 接盘区连击数、taiko 摇铃剩余次数，以及之后的 39i HUD、39f 转盘读数）。
//
// 一次游玩会话里在渲染器 `create()` 里装一次（渲染帧里不 await）：
//   1. 门：`providesLegacyFont(kind)`，逐层判断的官方 HasFont。没有哪一层提供时返回 null，调用方画内置外观；
//   2. 前缀与字距：皮肤链取（`getFontsConfig`），没声明用官方缺省；
//   3. 字形表：0-9、符号、回落字符 `{前缀}-?` 经皮肤链的 `getTextureUrl` 取，@2x 按 ScaleAdjust 折算，命中圈按 320 上限裁切。
// 排版（回落、字距、定宽）照 `layoutLegacyText`。

import type { Texture } from 'pixi.js'
import type { SkinSource } from './types.ts'
import type { LegacySkinFontsConfig } from './ini/legacySkinDecoder.ts'
import {
  layoutLegacyText,
  legacyFontMaxDisplaySize,
  legacyFontOverlap,
  legacyFontPrefix,
  legacyGlyphTextureNames,
  type LegacyFontKind,
  type LegacyTextLayout,
} from './legacyFont.ts'
import { loadLegacyGlyphTable, type LegacyGlyphTexture } from './legacyGlyphTexture.ts'

/** 装配字体要问皮肤的四件事（`ComposedSkin` 全都有）。 */
export type LegacyFontSkin = Pick<SkinSource, 'getTextureUrl' | 'getTextureScale'> & {
  getFontsConfig(): Partial<LegacySkinFontsConfig>
  providesLegacyFont(kind: LegacyFontKind): boolean
}

export interface LegacyFontKit {
  readonly kind: LegacyFontKind
  readonly prefix: string
  /** 字距（Overlap）：正数拉近，负数拉开。 */
  readonly overlap: number
  /** 贴图名 → 字形；皮肤没有的记 null。 */
  readonly glyphs: ReadonlyMap<string, LegacyGlyphTexture | null>
}

export interface LegacyFontKitDeps {
  /** 把 URL 加载成纹理（浏览器里是 `loadImageTexture`，单测用假实现）。 */
  readonly loadTexture: (url: string) => Promise<Texture>
}

/** 装一份字体。没有哪一层提供它（HasFont 为假）时返回 null。 */
export async function loadLegacyFontKit(skin: LegacyFontSkin, kind: LegacyFontKind, deps: LegacyFontKitDeps): Promise<LegacyFontKit | null> {
  if (!skin.providesLegacyFont(kind)) return null
  const fonts = skin.getFontsConfig()
  const prefix = legacyFontPrefix(kind, fonts)
  const overlap = legacyFontOverlap(kind, fonts)
  const glyphs = await loadLegacyGlyphTable(skin, legacyGlyphTextureNames(prefix), legacyFontMaxDisplaySize(kind), deps)
  return { kind, prefix, overlap, glyphs }
}

/** 用装好的字形表排一行字。`fixedWidth` 是挂载点的属性（分数、准确率定宽；命中圈、连击、转盘读数、摇铃不定宽），不跟字体走。 */
export function layoutLegacyKitText(kit: LegacyFontKit, text: string, fixedWidth: boolean): LegacyTextLayout {
  return layoutLegacyText(text, {
    prefix: kit.prefix,
    overlap: kit.overlap,
    fixedWidth,
    lookup: (name) => kit.glyphs.get(name) ?? null,
  })
}
