// 179：皮肤自带位图字体（命中圈数字、连击数、转盘读数）的字形纹理归所属皮肤的那一套（官方纹理都归 `Skin` 的纹理仓，`Skin.Dispose` 统一释放，`Skin.cs:350-361`）。
// 同一套里同一种字体只解一次（每局不重复解码），字形纹理（含 `loadLegacyGlyphTable` 按上限裁出来的那份）登记在这一套名下，随它过帧后退役（175）。

import type { LegacyFontKind } from '../../skin/legacyFont.ts'
import { loadLegacyFontKit, type LegacyFontKit, type LegacyFontSkin } from '../../skin/legacyFontKit.ts'
import type { LazyTextureSet } from './textureSetRetirement.ts'

/** 取 `skin` 的 `kind` 字体，归 `textures`（`skinTexturesFor(skin)`）这一套。皮肤不带这种字体时为 null。 */
export function loadOwnedFontKit(textures: LazyTextureSet, skin: LegacyFontSkin, kind: LegacyFontKind): Promise<LegacyFontKit | null> {
  return textures.lazy(`font:${kind}`, async (scope) => {
    const kit = await loadLegacyFontKit(skin, kind, { loadTexture: scope.loadImage })
    if (kit) for (const glyph of kit.glyphs.values()) if (glyph) scope.trackCrop(glyph.texture)
    return kit
  })
}
