// 39e 段 2：data URI（皮肤贴图）→ Pixi 纹理。与 `modes/osu/skinTextureBridge.ts` 的 `decodeImage` 同一条路径（原因写在那里：Pixi 的字符串形式 `Texture.from(url)`
// 只查缓存，data URI 又没有可靠的扩展名交给 Assets 的加载器分派），差别是这里不按逻辑名缓存、不裁切：字形表由 `loadLegacyGlyphTable` 一次性装好，裁切也在那里做。
// 加载出的纹理 resolution 是 1，所以 `texture.width` 就是原生像素宽（字形的显示宽 = 它 / ScaleAdjust）。
//
// 179：这里创建的纹理没有主人：`Texture.from(img)` 把它登记进 Pixi 的全局缓存（以 `img` 为键），不销毁就永远留在里面。所以调用方各有归属——
// 属于某一套皮肤的（字体、转盘、光标、旧版反馈部件、爆炸）经各模式纹理桥那一套的 `lazy` 取，随那一套退役时销毁（`modes/shared/textureSetRetirement.ts`）；
// 只为量尺寸的（HUD 的位图）用 `loadImageSize`，不建纹理；喷泉粒子由它自己的换层逻辑销毁。

import { Texture } from 'pixi.js'

/** 把 data URI 解码成 `HTMLImageElement`（解不开 reject）。 */
export function decodeImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`loadImageTexture: failed to decode "${url.slice(0, 32)}..."`))
    img.src = url
  })
}

export async function loadImageTexture(url: string): Promise<Texture> {
  return Texture.from(await decodeImageElement(url))
}

/** 只量原生像素尺寸（= `loadImageTexture(url)` 出的纹理的 `width` / `height`），不建 Pixi 纹理，没有东西要销毁。 */
export async function loadImageSize(url: string): Promise<{ readonly width: number; readonly height: number }> {
  const img = await decodeImageElement(url)
  return { width: img.naturalWidth || img.width, height: img.naturalHeight || img.height }
}
