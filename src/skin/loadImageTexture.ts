// 39e 段 2：data URI（皮肤贴图）→ Pixi 纹理。与 `modes/osu/skinTextureBridge.ts` 的 `decodeImage` 同一条路径（原因写在那里：Pixi 的字符串形式 `Texture.from(url)`
// 只查缓存，data URI 又没有可靠的扩展名交给 Assets 的加载器分派），差别是这里不按逻辑名缓存、不裁切：字形表由 `loadLegacyGlyphTable` 一次性装好，裁切也在那里做。
// 加载出的纹理 resolution 是 1，所以 `texture.width` 就是原生像素宽（字形的显示宽 = 它 / ScaleAdjust）。

import { Texture } from 'pixi.js'

export function loadImageTexture(url: string): Promise<Texture> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(Texture.from(img))
    img.onerror = () => reject(new Error(`loadImageTexture: failed to decode "${url.slice(0, 32)}..."`))
    img.src = url
  })
}
