// 皮肤纹理 → Pixi Texture 的桥接层——mania 自己的一份，逻辑与 `src/modes/osu/skinTextureBridge.ts`
// 完全相同（该文件本身不含任何 osu! 专属逻辑，纯粹是"皮肤逻辑名 → Pixi Texture"的通用缓存），
// 这里独立复制一份而不是直接 import 那一份：20 号票文件所有权只覆盖 `src/modes/mania/`，
// 不跨目录依赖另一张正在被别的 agent 并发修改的文件树（CLAUDE.md"子 agent 之间必须文件所有权
// 互不重叠"的姊妹做法——读别人的文件没问题，但不建立会在合并时打架的运行期依赖）。
// 两份桥接层各自维护自己的缓存 Map，互不共享状态，符合"皮肤纹理是共享只读缓存"这条不变量
// （缓存的是同一份 `defaultSkin` 单例产出的 data URI 字符串结果，内容一致，只是缓存副本各自持有）。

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
    img.onerror = () => reject(new Error(`skinTextureBridge: failed to decode texture data URI for "${url.slice(0, 32)}..."`))
    img.src = url
  })
}

export function getSkinTexture(elementName: string): Promise<Texture> {
  const cached = cache.get(elementName)
  if (cached) return cached

  const url = currentSkin.getTextureUrl(elementName)
  if (!url) {
    const failed = Promise.reject(new Error(`skinTextureBridge: default skin has no texture for "${elementName}"`))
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

/** 同步取一份已确认加载完毕的纹理——只应该在调用方已经 `await` 过对应的 `getSkinTexture()` 之后
 *  调用（渲染器构造阶段预加载，渲染帧内新建可视对象时用这个同步入口）。 */
export function getSkinTextureSync(elementName: string): Texture {
  const texture = resolved.get(elementName)
  if (!texture) {
    throw new Error(`skinTextureBridge: "${elementName}" was not preloaded — call and await getSkinTexture() first`)
  }
  return texture
}
