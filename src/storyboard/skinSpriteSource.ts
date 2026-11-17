// 37c：`UseSkinSprites` 的皮肤一侧。把游玩的皮肤链（`ComposedSkin`：谱面皮肤层 → 玩家皮肤 → 内置默认，见 `spriteFrames.ts` 规则表）接成故事板需要的两个问题：
// 这张图有没有（`has`，计划帧时问），以及它的字节与 ScaleAdjust（`texture`，纹理缓存解码时取）。
//
// 皮肤给的是 `data:` URI（`SkinSource.getTextureUrl` 的契约：同步、可直接当 `<img>` 的 src）；故事板纹理缓存走「字节 → 解码」，所以这里解回字节。
// 素材名来自用户的 .osb / .osu，是系统边界：`SkinSource` 的按名查询对任意名字都不抛（48s：与 `Object.prototype` 同名的名字只是普通的缺图名），这里不再另设兜底。

import type { SkinSource } from '../skin/types.ts'
import type { SkinSpriteLookup } from './spriteFrames.ts'

export interface SkinSpriteTexture {
  readonly bytes: Uint8Array
  /** data URI 自带的 MIME（内置默认层是 `image/svg+xml`，玩家皮肤是 `image/png` 等）；解码用它，不按缓存键猜（108）。 */
  readonly mime: string
  /** 官方 `Texture.ScaleAdjust`：`@2x` 命中为 2，显示尺寸 = 像素尺寸 / ScaleAdjust（`Texture.cs:39,44`）。 */
  readonly scaleAdjust: number
}

export interface SkinSpriteSource extends SkinSpriteLookup {
  texture(name: string): SkinSpriteTexture | undefined
}

const DATA_URI = /^data:([^;,]*);base64,/

export function createSkinSpriteSource(skin: Pick<SkinSource, 'getTextureUrl' | 'getTextureScale'>): SkinSpriteSource {
  return {
    has: (name) => skin.getTextureUrl(name) !== null,
    texture(name) {
      const url = skin.getTextureUrl(name)
      const match = url === null ? null : DATA_URI.exec(url)
      if (url === null || match === null) return undefined
      const binary = atob(url.slice(url.indexOf(',') + 1))
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      return { bytes, mime: match[1] || 'image/png', scaleAdjust: skin.getTextureScale?.(name) ?? 1 }
    },
  }
}
