// 37c：`UseSkinSprites` 的皮肤一侧。把游玩的皮肤链（`ComposedSkin`：谱面皮肤层 → 玩家皮肤 → 内置默认，见 `spriteFrames.ts` 规则表）接成故事板需要的两个问题：
// 这张图有没有（`has`，计划帧时问），以及它的字节与 ScaleAdjust（`texture`，纹理缓存解码时取）。
//
// 皮肤给的是 `data:` URI（`SkinSource.getTextureUrl` 的契约：同步、可直接当 `<img>` 的 src）；故事板纹理缓存走「字节 → 解码」，所以这里解回字节。
// 素材名来自用户的 .osb / .osu，是系统边界：皮肤层按名字查表，遇到和 `Object.prototype` 同名的（`constructor` 之类）会抛，这里一律当「皮肤没有」。

import type { SkinSource } from '../skin/types.ts'
import type { SkinSpriteLookup } from './spriteFrames.ts'

export interface SkinSpriteTexture {
  readonly bytes: Uint8Array
  /** 官方 `Texture.ScaleAdjust`：`@2x` 命中为 2，显示尺寸 = 像素尺寸 / ScaleAdjust（`Texture.cs:39,44`）。 */
  readonly scaleAdjust: number
}

export interface SkinSpriteSource extends SkinSpriteLookup {
  texture(name: string): SkinSpriteTexture | undefined
}

const DATA_URI = /^data:[^;,]*;base64,/

export function createSkinSpriteSource(skin: Pick<SkinSource, 'getTextureUrl' | 'getTextureScale'>): SkinSpriteSource {
  const urlOf = (name: string): string | null => {
    try {
      return skin.getTextureUrl(name)
    } catch {
      return null
    }
  }
  return {
    has: (name) => urlOf(name) !== null,
    texture(name) {
      const url = urlOf(name)
      if (url === null || !DATA_URI.test(url)) return undefined
      const binary = atob(url.slice(url.indexOf(',') + 1))
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      let scaleAdjust: number | undefined
      try {
        scaleAdjust = skin.getTextureScale?.(name)
      } catch {
        scaleAdjust = undefined
      }
      return { bytes, scaleAdjust: scaleAdjust ?? 1 }
    },
  }
}
