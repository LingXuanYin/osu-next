// 皮肤纹理 → Pixi Texture 的桥接层——mania 自己的一份，逻辑与 `src/modes/osu/skinTextureBridge.ts`
// 完全相同（该文件本身不含任何 osu! 专属逻辑，纯粹是"皮肤逻辑名 → Pixi Texture"的通用缓存），
// 这里独立复制一份而不是直接 import 那一份：20 号票文件所有权只覆盖 `src/modes/mania/`，
// 不跨目录依赖另一张正在被别的 agent 并发修改的文件树（CLAUDE.md"子 agent 之间必须文件所有权
// 互不重叠"的姊妹做法——读别人的文件没问题，但不建立会在合并时打架的运行期依赖）。
// 两份桥接层各自维护自己的缓存 Map，互不共享状态，符合"皮肤纹理是共享只读缓存"这条不变量
// （缓存的是同一份 `defaultSkin` 单例产出的 data URI 字符串结果，内容一致，只是缓存副本各自持有）。

import type { Texture } from 'pixi.js'
import { skinTextureFromImage } from '../../skin/loadImageTexture.ts'
import { currentSkin, onSkinChanged, registerSkinSwapParticipant } from '../../skin/currentSkin.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import { retireTextureSet, TextureOwner, type DisposableTextureSet } from '../shared/textureSetRetirement.ts'

/** 48u：一套按某一份合成皮肤解出来的纹理（见 osu 那份 `OsuSkinTextures`）：单张图与判定贴图的帧组各自按逻辑名缓存。 */
export class ManiaSkinTextures implements DisposableTextureSet {
  readonly skin: ComposedSkin
  /** 175：这一套创建的全部纹理（含判定贴图的帧组），换掉之后由 `dispose` 销毁。 */
  readonly #owner = new TextureOwner()
  readonly #cache = new Map<string, Promise<Texture>>()
  readonly #resolved = new Map<string, Texture>()
  /** 20h 段 3：判定贴图的帧组（见 `ensureSkinFrameVisual`）。`null` = 皮肤里没有这一档的图。 */
  readonly #frameResolved = new Map<string, SkinFrameVisual | null>()
  readonly #framePending = new Map<string, Promise<void>>()

  constructor(skin: ComposedSkin) {
    this.skin = skin
  }

  get(elementName: string): Promise<Texture> {
    const cached = this.#cache.get(elementName)
    if (cached) return cached

    const url = this.skin.getTextureUrl(elementName)
    if (!url) {
      const failed = Promise.reject(new Error(`skinTextureBridge: default skin has no texture for "${elementName}"`))
      this.#cache.set(elementName, failed)
      return failed
    }

    const promise = decodeImage(url).then((img) => {
      const texture = this.#owner.track(skinTextureFromImage(img))
      // 销毁之后才解完的（发起方还拿着它）不再记进这一套。
      if (!this.#owner.disposed) this.#resolved.set(elementName, texture)
      return texture
    })
    this.#cache.set(elementName, promise)
    return promise
  }

  getSync(elementName: string): Texture {
    const texture = this.#resolved.get(elementName)
    if (!texture) {
      throw new Error(`skinTextureBridge: "${elementName}" was not preloaded — call and await getSkinTexture() first`)
    }
    return texture
  }

  tryGetSync(elementName: string): Texture | null {
    return this.#resolved.get(elementName) ?? null
  }

  /** 催一下这组判定贴图的解码；返回它落定的 Promise（已经落定或在途的直接给那一个）。结果只写回这一套（换掉之后迟到的结果不影响在用的那一套）。 */
  ensureFrameVisual(elementName: string): Promise<void> {
    if (this.#frameResolved.has(elementName)) return Promise.resolve()
    const inFlight = this.#framePending.get(elementName)
    if (inFlight) return inFlight
    const pending = loadSkinFrameVisual(this.skin, elementName, this.#owner)
      .then(
        (visual) => void (!this.#owner.disposed && this.#frameResolved.set(elementName, visual)),
        () => void this.#frameResolved.set(elementName, null),
      )
      .finally(() => this.#framePending.delete(elementName))
    this.#framePending.set(elementName, pending)
    return pending
  }

  tryGetFrameVisualSync(elementName: string): SkinFrameVisual | null | undefined {
    return this.#frameResolved.get(elementName)
  }

  /** 175：销毁这一套创建的全部纹理（含源图）。只在这一套已被换下、且渲染过帧之后调用（`retireTextureSet`）。 */
  dispose(): void {
    this.#owner.destroyAll()
    this.#resolved.clear()
    this.#frameResolved.clear()
  }

  /** 请求过的单张图与帧组的逻辑名：换层时新的一套照单预载。 */
  names(): { textures: string[]; frames: string[] } {
    return { textures: [...this.#cache.keys()], frames: [...this.#frameResolved.keys(), ...this.#framePending.keys()] }
  }
}

/** 在用的那一套。39b 号票——皮肤切换后按 elementName 缓存的纹理必须失效，否则要刷新页面才能看到新皮肤的纹理：换一套新的。 */
let live = new ManiaSkinTextures(currentSkin)
const stagedSets = new Map<ComposedSkin, ManiaSkinTextures>()

// 39h 第一阶段：皮肤一变（含 48u 换层的提交：通知在换上预载好的那一套之前）代数加一，渲染器的逐列贴图计划用它判断要不要重算。
let generation = 0
/** 175：换上新的一套，被换下的旧套在渲染过帧之后销毁（见 osu 那份 `replaceLive`）。 */
function replaceLive(next: ManiaSkinTextures): void {
  const previous = live
  live = next
  if (previous !== next) retireTextureSet(previous)
}

onSkinChanged(() => {
  replaceLive(new ManiaSkinTextures(currentSkin))
  generation++
})

/** 48u：按某一份合成皮肤取纹理的那一套（同 osu 那份 `skinTexturesFor`）。 */
export function skinTexturesFor(skin: ComposedSkin): ManiaSkinTextures {
  if (skin === currentSkin || skin === live.skin) return live
  let set = stagedSets.get(skin)
  if (!set) {
    set = new ManiaSkinTextures(skin)
    stagedSets.set(skin, set)
  }
  return set
}

/** 175：作废的预载（没有上屏）：渲染器的预载也可能拿着它的纹理，所以同样过帧再销毁。 */
function discardStaged(skin: ComposedSkin): void {
  const set = stagedSets.get(skin)
  stagedSets.delete(skin)
  if (set && set !== live) retireTextureSet(set)
}

// 48u：两段式换层的纹理那一层（`order` 0，先于渲染器提交），同 osu 那份；判定贴图的帧组一并预载。
registerSkinSwapParticipant(
  {
    async prepare(skin) {
      const set = skinTexturesFor(skin)
      const { textures, frames } = live.names()
      await Promise.all([...textures.map((name) => set.get(name).then(noop, noop)), ...frames.map((name) => set.ensureFrameVisual(name))])
    },
    commit(skin) {
      const set = skinTexturesFor(skin)
      stagedSets.delete(skin)
      replaceLive(set)
    },
    abort(skin) {
      discardStaged(skin)
    },
  },
  0,
)

function noop(): void {}

/** 皮肤内容代数：每次皮肤切换 +1。逐列贴图计划按它失效重算。 */
export function skinTextureGeneration(): number {
  return generation
}

/** 导入皮肤（或内置默认）里这个元素名有没有可用的图。纯同步查询，不触发解码。 */
export function hasSkinTexture(elementName: string): boolean {
  return currentSkin.getTextureUrl(elementName) !== null
}

/**
 * 音符、长条头尾与长条体的贴图走官方 `GetAnimation(…, animatable: true)`（`LegacyNotePiece.cs:102`、`LegacyBodyPiece.cs:85`）：
 * 先看帧序列的第 0 帧 `name-0`，有就用帧序列，没有才退单张（`LegacySkinExtensions.cs:58-79`）。本仓只画第 0 帧。
 * 返回实际要画的元素名（`name-0` 或 `name`）；两样都没有返回 `null`。按键是 `GetTexture`（`LegacyKeyArea.cs:54,61`），不走这里。
 */
export function animatedSkinTextureName(elementName: string): string | null {
  const firstFrame = `${elementName}-0`
  if (currentSkin.getTextureUrl(firstFrame) !== null) return firstFrame
  return currentSkin.getTextureUrl(elementName) !== null ? elementName : null
}

/** 已经解码好的纹理，否则 `null`（不抛错，与 `getSkinTextureSync` 不同）。逐列贴图用它判断"这一帧能不能用"。 */
export function tryGetSkinTextureSync(elementName: string): Texture | null {
  return live.tryGetSync(elementName)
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
  return live.get(elementName)
}

/** 同步取一份已确认加载完毕的纹理——只应该在调用方已经 `await` 过对应的 `getSkinTexture()` 之后
 *  调用（渲染器构造阶段预加载，渲染帧内新建可视对象时用这个同步入口）。 */
export function getSkinTextureSync(elementName: string): Texture {
  return live.getSync(elementName)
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

/** 帧走 `getAnimationFrameUrls`（`LegacySkinExtensions.cs:92-108` 的 `-0`、`-1`… 连续探测，第一次探测不到就停）；
 *  没有帧再退到单张图（裸名）。两条都没有返回 `null`：导入的皮肤缺这一档，渲染器改用自绘文字（裁定 4）。 */
async function loadSkinFrameVisual(skin: ComposedSkin, elementName: string, owner: TextureOwner): Promise<SkinFrameVisual | null> {
  const frameUrls = skin.getAnimationFrameUrls(elementName)
  if (frameUrls.length > 0) {
    const frames = await Promise.all(frameUrls.map((url) => decodeImage(url).then((img) => owner.track(skinTextureFromImage(img)))))
    return { frames, scale: skin.getTextureScale(`${elementName}-0`) ?? 1 }
  }
  const url = skin.getTextureUrl(elementName)
  if (!url) return null
  const texture = await decodeImage(url).then((img) => owner.track(skinTextureFromImage(img)))
  return { frames: [texture], scale: skin.getTextureScale(elementName) ?? 1 }
}

/** 催一下这组判定贴图的解码（不等结果）。渲染器在皮肤配置变了的那一帧调用；之后 `tryGetSkinFrameVisualSync` 才有结果。
 *  结果只写回发起时在用的那一套（`onSkinChanged` 之后迟到的解码结果不影响新的那一套）。 */
export function ensureSkinFrameVisual(elementName: string): void {
  void live.ensureFrameVisual(elementName)
}

/** 同步取一组判定贴图：`undefined` = 还没解码完（调用方先用自绘文字顶着，并催一下）；`null` = 皮肤里没有这一档的图。 */
export function tryGetSkinFrameVisualSync(elementName: string): SkinFrameVisual | null | undefined {
  return live.tryGetFrameVisualSync(elementName)
}
