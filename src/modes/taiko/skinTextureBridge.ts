// 皮肤纹理 → Pixi Texture 的桥接层，taiko 自己的一份（与 `src/modes/osu/skinTextureBridge.ts`
// 逐字同构，但故意不共享——那个文件属于 osu! 模式所有，本票不允许触碰 `src/modes/osu/`；两份
// 小文件的重复优于跨模式引入一个隐性依赖）。见那个文件头注释解释"为什么不能直接 `Texture.from(url)`"
// 与"为什么用已解码的 `HTMLImageElement` 而不是字符串 data URI"。

import { Texture } from 'pixi.js'
import { currentSkin, onSkinChanged } from '../../skin/currentSkin.ts'

const cache = new Map<string, Promise<Texture>>()
const resolved = new Map<string, Texture>()

// 39b 号票——皮肤切换后按 elementName 缓存的纹理必须失效，否则要刷新页面才能看到新皮肤的纹理。
onSkinChanged(() => {
  cache.clear()
  resolved.clear()
})

function decodeImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`taiko skinTextureBridge: failed to decode texture data URI for "${url.slice(0, 32)}..."`))
    img.src = url
  })
}

export function getSkinTexture(elementName: string): Promise<Texture> {
  const cached = cache.get(elementName)
  if (cached) return cached

  const url = currentSkin.getTextureUrl(elementName)
  if (!url) {
    const failed = Promise.reject(new Error(`taiko skinTextureBridge: default skin has no texture for "${elementName}"`))
    cache.set(elementName, failed)
    return failed
  }

  const promise = decodeImage(url).then((img) => {
    const texture = Texture.from(img)
    resolved.set(elementName, texture)
    return texture
  })
  cache.set(elementName, promise)
  return promise
}

/** 同步取一份已确认加载完毕的纹理——只应该在 `await getSkinTexture()` 之后调用，见
 *  `src/modes/osu/skinTextureBridge.ts` 同名函数的头注释。 */
export function getSkinTextureSync(elementName: string): Texture {
  const texture = resolved.get(elementName)
  if (!texture) {
    throw new Error(`taiko skinTextureBridge: "${elementName}" was not preloaded — call and await getSkinTexture() first`)
  }
  return texture
}
