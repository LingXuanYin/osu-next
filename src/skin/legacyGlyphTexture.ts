// 39e 段 1：字形贴图的取法（皮肤自带的位图字体）。
//
// 按贴图名经皮肤的 getTextureUrl 取（SkinSource 的约定：没有就是 null）；@2x 照 getTextureScale（LegacySkin.cs:568-579，ScaleAdjust）；
// 上限按字体传入，用 cropTextureToMaxDisplaySize 裁（官方 WithMaximumSize，LegacySkinExtensions.cs:112-133；LegacySpriteText.cs:101-102）。
// 字形不走 getSkinTexture：osu 的 skinTextureBridge 按元素名套上限（缺省 256），对字形不对（命中圈 320，分数与连击不限）。
// 加载经注入的 loadTexture：浏览器里由调用方给 Pixi 的加载函数，node 单测用假实现。

import type { Texture } from 'pixi.js'
import type { SkinSource } from './types.ts'
import { cropTextureToMaxDisplaySize, legacyDisplaySize } from './legacyTextureSize.ts'

export interface LegacyGlyphTexture {
  readonly textureName: string
  readonly url: string
  /** ScaleAdjust：@2x 命中时为 2，否则 1（getTextureScale 查不到时按 1）。 */
  readonly scale: number
  /** 裁切之后的纹理；没超上限时就是加载出来的那一张。 */
  readonly texture: Texture
  /** 显示宽高 = 裁切后的原生像素 / scale。 */
  readonly width: number
  readonly height: number
}

export interface LegacyGlyphTextureDeps {
  /** 把 URL 加载成纹理。浏览器里由调用方注入；单测用假实现。 */
  readonly loadTexture: (url: string) => Promise<Texture>
}

type GlyphSkin = Pick<SkinSource, 'getTextureUrl' | 'getTextureScale'>

/** 取一张字形贴图。皮肤没有这个名字时返回 null（这是正常结果，不是错误）。 */
export async function loadLegacyGlyphTexture(
  skin: GlyphSkin,
  textureName: string,
  maxDisplaySize: number | undefined,
  deps: LegacyGlyphTextureDeps,
): Promise<LegacyGlyphTexture | null> {
  const url = skin.getTextureUrl(textureName)
  if (url === null) return null
  const scale = skin.getTextureScale?.(textureName) ?? 1
  const loaded = await deps.loadTexture(url)
  const texture = maxDisplaySize === undefined ? loaded : cropTextureToMaxDisplaySize(loaded, scale, maxDisplaySize)
  const size = legacyDisplaySize(texture, scale)
  return { textureName, url, scale, texture, width: size.width, height: size.height }
}

/**
 * 预加载一张字形表：每个名字查一次，皮肤没有的记 null。渲染期只读这张表、不 await（OsuPlayfieldRenderer.ts:182-183 的约定）。
 * 逐个顺序加载，保证 loadTexture 的调用顺序与名字顺序一致。
 */
export async function loadLegacyGlyphTable(
  skin: GlyphSkin,
  textureNames: readonly string[],
  maxDisplaySize: number | undefined,
  deps: LegacyGlyphTextureDeps,
): Promise<Map<string, LegacyGlyphTexture | null>> {
  const table = new Map<string, LegacyGlyphTexture | null>()
  for (const name of textureNames) {
    table.set(name, await loadLegacyGlyphTexture(skin, name, maxDisplaySize, deps))
  }
  return table
}
