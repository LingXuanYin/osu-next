// 皮肤纹理 → Pixi Texture 的桥接层。`src/skin/` 的 `SkinSource.getTextureUrl()` 同步返回一个
// SVG data URI 字符串；Pixi `Texture.from(url)` 对**字符串**参数的实现是 `Cache.get(id)`
// （`node_modules/pixi.js/lib/.../textureFrom.mjs`）——不会自动帮你从任意 URL 现造纹理，必须
// 先经过 `Assets.load()` 或已经缓存过的资源。data URI 又没有可靠的文件扩展名供 Pixi 的资源解析器
// 分派 loader，直接丢给 `Assets.load()` 有被误判/找不到 loader 的风险。
//
// 这里绕开 Assets 系统：手动 `new Image()` 解码 data URI（浏览器原生支持，不需要网络往返），
// 加载完成后把**已解码的 `HTMLImageElement`**（不是字符串）传给 `Texture.from()`——这条路径走的
// 是 `resourceToTexture`，按资源对象自动探测 `ImageSource`，同步返回一个真纹理，且用这个 image
// 对象本身作为缓存键（`skipCache` 默认 false），不会重复解码同一张图。
//
// 按逻辑名一次性缓存 Promise<Texture>——同一局游玩里 `hitcircle`/`approachcircle` 等纹理只会真正
// 解码一次，多次 `getSkinTexture(name)` 拿到的是同一个 Texture 引用（"皮肤纹理是共享只读缓存项"
// 这条不变量在这一层就成立，不需要调用方自己再去重）。

import { Texture } from 'pixi.js'
import { currentSkin, onSkinChanged } from '../../skin/currentSkin.ts'

const cache = new Map<string, Promise<Texture>>()
/** 已经 resolve 完毕的纹理，供确定"这份纹理一定已经加载好"的调用方同步取值（比如渲染循环里
 *  `acquire()` 新建可视对象——渲染帧本身是同步的，不能在那里 `await`）。 */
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

/**
 * 按皮肤逻辑名取一份 Pixi `Texture`，找不到该元素时抛错（调用方在本票范围内只请求已知一定存在
 * 于 `TEXTURE_CATALOGUE` 的 osu! 元素名，找不到就是编码错误，不是"皮肤没提供"的正常路径——
 * 后者是 `getTextureUrl` 返回 `null` 的语义，本函数不吞掉这种情况，直接暴露给调用方决定怎么办）。
 */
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

/**
 * 同步取一份"已经确认加载完毕"的纹理——只应该在调用方已经 `await` 过对应的 `getSkinTexture()`
 * 之后才调用（例如渲染循环里的 `acquire()`：渲染器构造阶段已经 `await Promise.all([...])`
 * 预加载过全部需要的纹理，帧内新建可视对象时用这个同步入口，不在渲染帧里 `await` 任何东西）。
 * 提前调用（纹理还没 resolve）是编码错误，直接抛错而不是返回占位纹理。
 */
export function getSkinTextureSync(elementName: string): Texture {
  const texture = resolved.get(elementName)
  if (!texture) {
    throw new Error(`skinTextureBridge: "${elementName}" was not preloaded — call and await getSkinTexture() first`)
  }
  return texture
}
