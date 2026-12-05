// 皮肤纹理 → Pixi Texture 的桥接层，catch 自己的一份（与 `src/modes/osu/skinTextureBridge.ts`、
// `src/modes/mania/skinTextureBridge.ts`、`src/modes/taiko/skinTextureBridge.ts` 逐字同构，但故意
// 各自独立复制而非跨目录 import——同样的理由：文件所有权隔离，避免并发写冲突，也让每个模式拥有
// 自己的缓存生命周期；几份小文件的重复优于跨模式引入一个隐性依赖）。见 osu 那份文件头注释解释
// "为什么不能直接 `Texture.from(url)`" 与 "为什么用已解码的 `HTMLImageElement` 而不是字符串 data URI"。
//
// catch 特有的两点，调用方必须知情：
// 1) 这里的元素名是官方 legacy 皮肤的真实 lookup key——39c 修复轮 2 起扩到四果实（`fruit-pear`/
//    `fruit-grapes`/`fruit-apple`/`fruit-orange`）、香蕉（`fruit-bananas`）、水滴（`fruit-drop`）
//    各自的底色 + `-overlay` 叠层、接盘三态（`fruit-catcher-idle`/`-fail`/`-kiai`）与旧式接盘
//    （`fruit-ryuuta`）——见 `CatchPlayfieldRenderer.ts` 类头注释第 1-5 条，即皮肤目录里
//    `fruit-*` 那套贴图名，不是自造名字。
// 2) catch 的默认皮肤（`defaultSkin` 的 catalogue）目前**不提供**这些贴图条目。"不给 catch 加
//    catalogue 覆盖"是本票已知的范围裁定——因为 `src/skin/**` 不在本票的文件所有权内。
//    因此在没有导入外部 `.osk` 时，`getSkinTexture` 会**始终 reject**，这是预期行为而不是缺陷。
//    ⇒ 调用方（`CatchPlayfieldRenderer.ts`）必须对每个纹理请求做 try/catch，失败时那个元素回落到
//    Argon 外观（果实/水滴/香蕉经 `catchArgonRig.ts`，19f-b 起；接盘与残影经 `argonCatcherView.ts`，
//    19f-a 起），**不得假设纹理一定能拿到**。
// 3) **39c 修复轮 3 新增，修复轮 4 更正**：接盘四个元素名（idle/fail/kiai/ryuuta）额外支持
//    `@2x` 缩放读取（`getSkinTextureScale`）与帧序列动画（`getSkinCatcherVisual`，官方
//    `fruit-catcher-idle-0`/`-1`/... 这套命名，`LegacySkinExtensions.GetTextures`，
//    `CatchPlayfieldRenderer.ts` 类头注释第 5 条）。**帧序列动画只在接盘元素上使用**——果实/
//    香蕉/水滴没有官方帧序列。但 `@2x` 缩放读取（`getSkinTextureScale`）修复轮 3 的这句判断是
//    错的：果实/香蕉/水滴导入贴图后的显示尺寸并不是恒等于 `OBJECT_RADIUS*CS缩放`（那只是
//    19f-b 之前**没有导入贴图时**的 `Graphics` 回落半径，该绘制已删除，见 `kindRadius` 头注释；
//    现在无皮肤时画 Argon 外观，尺寸见 `argonPieces.ts`）——修复轮 4 起，导入贴图
//    路径改按贴图自己的原生显示尺寸画（`texturedKindSize`，核实报告第 3 轮复核第 2 条推翻了
//    修复轮 3 把贴图强行拉伸进固定盒子的做法），这条路径同样需要 `getSkinTextureScale` 做
//    @2x 折算，只是不需要 `getSkinCatcherVisual` 那套帧序列探测。

import type { Texture } from 'pixi.js'
import { skinTextureFromImage } from '../../skin/loadImageTexture.ts'
import { currentSkin, onSkinChanged, registerSkinSwapParticipant } from '../../skin/currentSkin.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import { retireTextureSet, TextureOwner, type DisposableTextureSet, type LazyTextureSet, type OwnedTextureScope } from '../shared/textureSetRetirement.ts'

function decodeImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`catch skinTextureBridge: failed to decode texture data URI for "${url.slice(0, 32)}..."`))
    img.src = url
  })
}

/** 48u：一套按某一份合成皮肤解出来的纹理（见 osu 那份 `OsuSkinTextures`）：果实等单张图与接盘的帧组各自按逻辑名缓存。 */
export class CatchSkinTextures implements DisposableTextureSet, LazyTextureSet {
  readonly skin: ComposedSkin
  /** 175：这一套创建的全部纹理（含接盘的帧组），换掉之后由 `dispose` 销毁。 */
  readonly #owner = new TextureOwner()
  readonly #cache = new Map<string, Promise<Texture>>()
  readonly #resolved = new Map<string, Texture>()
  /** 接盘专用：`elementName` → 该元素的可用帧 + 命中的 `@2x` 缩放，见 `getSkinCatcherVisual`。 */
  readonly #catcherVisuals = new Map<string, Promise<CatcherVisual | null>>()

  constructor(skin: ComposedSkin) {
    this.skin = skin
  }

  get(elementName: string): Promise<Texture> {
    const cached = this.#cache.get(elementName)
    if (cached) return cached

    const url = this.skin.getTextureUrl(elementName)
    if (!url) {
      const failed = Promise.reject(new Error(`catch skinTextureBridge: default skin has no texture for "${elementName}"`))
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
      throw new Error(`catch skinTextureBridge: "${elementName}" was not preloaded — call and await getSkinTexture() first`)
    }
    return texture
  }

  /** 见模块函数 `getSkinTextureScale`（问的是这一套自己的皮肤）。 */
  scale(elementName: string): number {
    return this.skin.getTextureScale(elementName) ?? 1
  }

  /** 见模块函数 `getSkinCatcherVisual`。 */
  catcherVisual(elementName: string): Promise<CatcherVisual | null> {
    const cached = this.#catcherVisuals.get(elementName)
    if (cached) return cached

    const promise = (async (): Promise<CatcherVisual | null> => {
      const frameUrls = this.skin.getAnimationFrameUrls(elementName)
      if (frameUrls.length > 0) {
        const frames = await Promise.all(frameUrls.map((url) => decodeImage(url).then((img) => this.#owner.track(skinTextureFromImage(img)))))
        const scale = this.skin.getTextureScale(`${elementName}-0`) ?? 1
        return { frames, scale }
      }
      try {
        const texture = await this.get(elementName)
        return { frames: [texture], scale: this.scale(elementName) }
      } catch {
        return null
      }
    })()
    this.#catcherVisuals.set(elementName, promise)
    return promise
  }

  /** 179：属于这一套、但不是按逻辑名单张取的部件（连击数字体）的懒取：同一个 `key` 在这一套里只加载一次，解出的纹理登记在这一套名下，随它退役。 */
  lazy<T>(key: string, load: (scope: OwnedTextureScope) => Promise<T>): Promise<T> {
    return this.#owner.once(key, () => load(this.#owner))
  }

  /** 175：销毁这一套创建的全部纹理（含源图）。只在这一套已被换下、且渲染过帧之后调用（`retireTextureSet`）。 */
  dispose(): void {
    this.#owner.destroyAll()
    this.#resolved.clear()
  }

  /** 请求过的单张图与接盘的逻辑名：换层时新的一套照单预载。 */
  names(): { textures: string[]; catchers: string[] } {
    return { textures: [...this.#cache.keys()], catchers: [...this.#catcherVisuals.keys()] }
  }
}

/** 在用的那一套。39b 号票——皮肤切换后按 elementName 缓存的纹理必须失效，否则要刷新页面才能看到新皮肤的纹理：换一套新的。 */
let live = new CatchSkinTextures(currentSkin)
const stagedSets = new Map<ComposedSkin, CatchSkinTextures>()

/** 175：换上新的一套，被换下的旧套在渲染过帧之后销毁（见 osu 那份 `replaceLive`）。 */
function replaceLive(next: CatchSkinTextures): void {
  const previous = live
  live = next
  if (previous !== next) retireTextureSet(previous)
}

onSkinChanged(() => {
  replaceLive(new CatchSkinTextures(currentSkin))
})

/** 48u：按某一份合成皮肤取纹理的那一套（同 osu 那份 `skinTexturesFor`）。 */
export function skinTexturesFor(skin: ComposedSkin): CatchSkinTextures {
  if (skin === currentSkin || skin === live.skin) return live
  let set = stagedSets.get(skin)
  if (!set) {
    set = new CatchSkinTextures(skin)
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

// 48u：两段式换层的纹理那一层（`order` 0，先于渲染器提交），同 osu 那份。
registerSkinSwapParticipant(
  {
    async prepare(skin) {
      const set = skinTexturesFor(skin)
      const { textures, catchers } = live.names()
      await Promise.all([...textures.map((name) => set.get(name).then(noop, noop)), ...catchers.map((name) => set.catcherVisual(name).then(noop, noop))])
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

export function getSkinTexture(elementName: string): Promise<Texture> {
  return live.get(elementName)
}

/** 同步取一份已确认加载完毕的纹理——只应该在 `await getSkinTexture()` 之后调用，见
 *  `src/modes/osu/skinTextureBridge.ts` 同名函数的头注释。 */
export function getSkinTextureSync(elementName: string): Texture {
  return live.getSync(elementName)
}

/** catch 模式预加载遍历用的元素名清单（缺哪个元素，那个元素就回落到 Argon 外观），与上面第 1 点的官方 legacy lookup key 一一对应。
 *  39c 修复轮 2：从 4 个扩到 12 个——四果实×(底色+overlay)、香蕉×(底色+overlay)、水滴×(底色+
 *  overlay)。每个元素各自独立 `try/catch`（`CatchPlayfieldRenderer.create()`），查不到的条目
 *  （overlay 尤其常见——很多真实皮肤只有底色没有 overlay）不影响其它条目。
 *  **39c 修复轮 3：接盘四个元素名（下面 `CATCHER_ELEMENT_NAMES`）从这份清单里拆出去**——它们要走
 *  `getSkinCatcherVisual`（帧序列 + @2x），不是这里的单张 `getSkinTexture`，混在一份清单里遍历会
 *  漏掉帧序列/scale 这两件事。 */
export const CATCH_SKIN_ELEMENTS: readonly string[] = [
  'fruit-pear',
  'fruit-pear-overlay',
  'fruit-grapes',
  'fruit-grapes-overlay',
  'fruit-apple',
  'fruit-apple-overlay',
  'fruit-orange',
  'fruit-orange-overlay',
  'fruit-bananas',
  'fruit-bananas-overlay',
  'fruit-drop',
  'fruit-drop-overlay',
] as const

/** 接盘四个元素名——`fruit-catcher-idle`/`-fail`/`-kiai`（`CatcherAnimationState` 三态）与旧式
 *  `fruit-ryuuta`，都要走 `getSkinCatcherVisual`（见类头注释第 3 点）。 */
export const CATCHER_ELEMENT_NAMES: readonly string[] = ['fruit-catcher-idle', 'fruit-catcher-fail', 'fruit-catcher-kiai', 'fruit-ryuuta'] as const

/** `getSkinCatcherVisual` 的返回形状——`frames.length===1` 时是静态贴图（官方 `GetAnimation` 的
 *  `case 1: return new Sprite{...}` 分支），`>1` 时是循环动画（`default` 分支，帧率见
 *  `CatchPlayfieldRenderer.ts` 的 `catcherFrameLengthMs`）。`scale` 是这组帧命中的 `@2x`
 *  `ScaleAdjust`（第 0 帧代表整组，见 `getSkinTextureScale`/`getAnimationFrameUrls` 头注释）。 */
export interface CatcherVisual {
  readonly frames: readonly Texture[]
  readonly scale: number
}

/** 同步读取皮肤某个元素命中的 `@2x` 缩放（`SkinSource.getTextureScale?`）——查不到时（没有调用过
 *  `getSkinTexture`/未导入皮肤/该元素没有贴图）回落 1（"当普通分辨率处理"，不是错误）。 */
export function getSkinTextureScale(elementName: string): number {
  return currentSkin.getTextureScale?.(elementName) ?? 1
}

/** 39c 修复轮 3：接盘专用的贴图解析——先探测帧序列（`fruit-catcher-idle-0`/`-1`/...），有就解码
 *  整组帧；没有帧序列再退到单张静态贴图（既有的 `getSkinTexture` 路径）；两条都没有则返回 `null`
 *  （调用方画 Argon 接盘节点，与既有 `getSkinTexture` reject 时的处理一致）。按 `elementName` 缓存，
 *  `onSkinChanged` 时随其它缓存一起换掉（48u：换层时按目标开关预载好的那一套整套换上）。 */
export function getSkinCatcherVisual(elementName: string): Promise<CatcherVisual | null> {
  return live.catcherVisual(elementName)
}
