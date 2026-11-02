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
/** 20h 段 3：判定贴图的帧组（见 `ensureSkinFrameVisual`）。`null` = 皮肤里没有这一档的图。 */
const frameVisualResolved = new Map<string, SkinFrameVisual | null>()
const frameVisualPending = new Map<string, Promise<void>>()

// 39b 号票——皮肤切换后按 elementName 缓存的纹理必须失效，否则要刷新页面才能看到新皮肤的纹理。
// 39h 第一阶段：同时递增代数，渲染器的逐列贴图计划用它判断要不要重算。
let generation = 0
onSkinChanged(() => {
  cache.clear()
  resolved.clear()
  frameVisualResolved.clear()
  frameVisualPending.clear()
  generation++
})

/** 皮肤内容代数：每次皮肤切换 +1。逐列贴图计划按它失效重算。 */
export function skinTextureGeneration(): number {
  return generation
}

/** 导入皮肤（或内置默认）里这个元素名有没有可用的图。纯同步查询，不触发解码。 */
export function hasSkinTexture(elementName: string): boolean {
  return currentSkin.getTextureUrl(elementName) !== null
}

/** 已经解码好的纹理，否则 `null`（不抛错，与 `getSkinTextureSync` 不同）。逐列贴图用它判断"这一帧能不能用"。 */
export function tryGetSkinTextureSync(elementName: string): Texture | null {
  return resolved.get(elementName) ?? null
}

/** 催一下这个元素的解码（不等结果）。调用方先用内置图顶着，下一帧 `tryGetSkinTextureSync` 就能拿到。 */
export function ensureSkinTexture(elementName: string): void {
  void getSkinTexture(elementName).catch(() => {})
}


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

/**
 * 39d 号票：这个元素当前是否来自导入的 legacy 皮肤（谱面层/玩家层），而不是内置默认皮肤——
 * currentSkin.getTextureScale?.(elementName) 只在真的从 legacy 层解析到这个元素时才返回
 * 定义值（1 或 2，@2x 倍率），DefaultSkin 完全不实现这个可选方法，天然只在导入皮肤命中时
 * 有定义值。调用方用这个信号分支：有定义值 => 按贴图自身显示尺寸画；undefined => 保留原有的
 * 几何公式（不读贴图尺寸），对应官方"legacy 皮肤才按贴图尺寸画、lazer 默认皮肤走完全不同的
 * 渲染类"这条真实架构区分。
 */
export function getSkinTextureScale(elementName: string): number | undefined {
  return currentSkin.getTextureScale?.(elementName)
}

/** 20h 段 3：一组判定贴图（旧版 `mania-hit*`）。`frames` 有多帧时是循环动画（帧长 50 ms，`ManiaLegacySkinTransformer.cs:198`），
 *  只有一张时是静态图；`scale` 是 `@2x` 倍率（第 0 帧代表整组）。 */
export interface SkinFrameVisual {
  readonly frames: readonly Texture[]
  readonly scale: number
}

/** 帧走 `currentSkin.getAnimationFrameUrls`（`LegacySkinExtensions.cs:92-108` 的 `-0`、`-1`… 连续探测，第一次探测不到就停）；
 *  没有帧再退到单张图（裸名）。两条都没有返回 `null`：导入的皮肤缺这一档，渲染器改用自绘文字（裁定 4）。 */
async function loadSkinFrameVisual(elementName: string): Promise<SkinFrameVisual | null> {
  const frameUrls = currentSkin.getAnimationFrameUrls?.(elementName) ?? []
  if (frameUrls.length > 0) {
    const frames = await Promise.all(frameUrls.map((url) => decodeImage(url).then((img) => Texture.from(img))))
    return { frames, scale: currentSkin.getTextureScale?.(`${elementName}-0`) ?? 1 }
  }
  const url = currentSkin.getTextureUrl(elementName)
  if (!url) return null
  const texture = await decodeImage(url).then((img) => Texture.from(img))
  return { frames: [texture], scale: currentSkin.getTextureScale?.(elementName) ?? 1 }
}

/** 催一下这组判定贴图的解码（不等结果）。渲染器在皮肤配置变了的那一帧调用；之后 `tryGetSkinFrameVisualSync` 才有结果。
 *  结果只写回发起时的那一代皮肤（`onSkinChanged` 之后迟到的解码结果丢弃）。 */
export function ensureSkinFrameVisual(elementName: string): void {
  if (frameVisualResolved.has(elementName) || frameVisualPending.has(elementName)) return
  const gen = generation
  const pending = loadSkinFrameVisual(elementName)
    .then(
      (visual) => {
        if (gen === generation) frameVisualResolved.set(elementName, visual)
      },
      () => {
        if (gen === generation) frameVisualResolved.set(elementName, null)
      },
    )
    .finally(() => {
      if (gen === generation) frameVisualPending.delete(elementName)
    })
  frameVisualPending.set(elementName, pending)
}

/** 同步取一组判定贴图：`undefined` = 还没解码完（调用方先用自绘文字顶着，并催一下）；`null` = 皮肤里没有这一档的图。 */
export function tryGetSkinFrameVisualSync(elementName: string): SkinFrameVisual | null | undefined {
  return frameVisualResolved.get(elementName)
}
