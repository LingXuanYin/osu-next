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
// #123 起经 `skinTextureFromImage`（`src/skin/loadImageTexture.ts`）调用，同一条路径，只多带三线性 mipmap 的采样参数（理由与官方依据写在那里）。
//
// 按逻辑名一次性缓存 Promise<Texture>——同一局游玩里 `hitcircle`/`approachcircle` 等纹理只会真正
// 解码一次，多次 `getSkinTexture(name)` 拿到的是同一个 Texture 引用（"皮肤纹理是共享只读缓存项"
// 这条不变量在这一层就成立，不需要调用方自己再去重）。

import type { Texture } from 'pixi.js'
import { skinTextureFromImage } from '../../skin/loadImageTexture.ts'
import { currentSkin, onSkinChanged, registerSkinSwapParticipant } from '../../skin/currentSkin.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import { cropTextureToMaxDisplaySize } from '../../skin/legacyTextureSize.ts'
import { retireTextureSet, TextureOwner, type DisposableTextureSet, type LazyTextureSet, type OwnedTextureScope } from '../shared/textureSetRetirement.ts'

/** 官方 `WithMaximumSize`/`GetAnimation(maxSize:...)` 的上限，逐元素对齐——**不是一律 256**（39d
 *  修复轮 3 修正的回归：之前误把跟随圈裁到 256、把从不裁切的转盘贴图也裁到 256，外圈裁掉后中心
 *  被几何公式拉伸铺满，是可见的视觉损坏，见 `.tmp/39d-verify-r1.md` 第二节）。
 *  - `hitcircle`/`hitcircleoverlay`/`approachcircle`/`reversearrow`/`sliderstartcircle(+overlay)`/
 *    `sliderendcircle(+overlay)`：`OsuHitObject.OBJECT_DIMENSIONS*2=256`
 *    （`LegacyMainCirclePiece.cs:54,80,87,98`、`LegacyApproachCircle.cs:27`、
 *    `LegacyReverseArrow.cs:51`——滑条头/尾复用 `LegacyMainCirclePiece`，同一个 256）。
 *  - `sliderball`/`sliderfollowcircle`：`OsuLegacySkinTransformer.MAX_FOLLOW_CIRCLE_AREA_SIZE
 *    = OBJECT_DIMENSIONS*3=384`（`OsuLegacySkinTransformer.cs:38,167`——两者共用同一个上限常量，
 *    `LegacySliderBall.cs:39,45,48` 与 `SliderFollowCircle` case 各自调用同一个 `MAX_FOLLOW_CIRCLE_AREA_SIZE`）。
 *  - `spinner-*`（旧版转盘的各层贴图，39f，按官方文件名取）：**完全不裁**（`LegacyNewStyleSpinner.cs:50-89`、`LegacyOldStyleSpinner.cs:40-79`、
 *    `LegacySpinner.cs:73-105` 全部是裸 `GetTexture(...)`，从未调用 `WithMaximumSize`）。 */
function maxDisplaySizeFor(elementName: string): number {
  switch (elementName) {
    case 'sliderball':
    case 'sliderfollowcircle':
      return 384
    default:
      return elementName.startsWith('spinner-') ? Infinity : 256
  }
}

function decodeImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`skinTextureBridge: failed to decode texture data URI for "${url.slice(0, 32)}..."`))
    img.src = url
  })
}

/**
 * 48u：一套按某一份合成皮肤（`currentSkin`，或游玩中换层时目标开关下的快照 `ComposedSkin.snapshot`）解出来的纹理。
 * 按逻辑名缓存 Promise 与已解完的纹理；模块里同一时刻只有一套「在用」（`live`），换层预载时另起一套，提交时整套换上。
 */
export class OsuSkinTextures implements DisposableTextureSet, LazyTextureSet {
  readonly skin: ComposedSkin
  /** 175：这一套创建的全部纹理，换掉之后由 `dispose` 销毁。 */
  readonly #owner = new TextureOwner()
  readonly #cache = new Map<string, Promise<Texture>>()
  /** 已经 resolve 完毕的纹理，供确定"这份纹理一定已经加载好"的调用方同步取值（比如渲染循环里
   *  `acquire()` 新建可视对象——渲染帧本身是同步的，不能在那里 `await`）。 */
  readonly #resolved = new Map<string, Texture>()

  constructor(skin: ComposedSkin) {
    this.skin = skin
  }

  /** 见模块函数 `getSkinTexture`。 */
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
      const rawTexture = this.#owner.track(skinTextureFromImage(img))
      // 39d 修复轮 2：裁切只对**真的从导入皮肤解析到**的贴图生效（`getSkinTextureScale` 返回定义值）
      // ——默认皮肤（`DefaultSkin`）的 SVG 贴图按 `RASTER_SCALE=3`（`src/skin/svg/primitives.ts`）
      // 光栅化成比 authored 逻辑尺寸大 3 倍的原生像素，纯粹是内部提高清晰度的实现细节，不是官方
      // legacy 皮肤概念里的 `@2x` scale；早期版本对 `scale=undefined` 落到 `?? 1` 后无差别裁切，
      // 把默认命中圈（128 logical × 3 = 384 原生像素）按 256 上限硬裁掉外圈——圆形贴图裁掉外圈之后
      // 中心剩下的方形区域刚好落在纯色填充范围内，肉眼看起来像"直角方块"，taiko 默认鼓点（
      // 128×3=384 裁到 160，裁掉的比例更狠）比 osu（裁到 256）更明显。云端 A/B 实测确认：纯 HEAD
      // 是正常圆形，本文件这处改动落地后变成方块，见 `.tmp/39d-fix-r2.md`。
      const scale = this.scale(elementName)
      const texture = scale === undefined ? rawTexture : cropTextureToMaxDisplaySize(rawTexture, scale, maxDisplaySizeFor(elementName))
      if (texture !== rawTexture) this.#owner.track(texture, false)
      // 销毁之后才解完的（发起方还拿着它）不再记进这一套。
      if (!this.#owner.disposed) this.#resolved.set(elementName, texture)
      return texture
    })
    this.#cache.set(elementName, promise)
    return promise
  }

  /** 见模块函数 `getSkinTextureSync`。 */
  getSync(elementName: string): Texture {
    const texture = this.#resolved.get(elementName)
    if (!texture) {
      throw new Error(`skinTextureBridge: "${elementName}" was not preloaded — call and await getSkinTexture() first`)
    }
    return texture
  }

  /** 见模块函数 `getSkinTextureScale`（问的是这一套自己的皮肤）。 */
  scale(elementName: string): number | undefined {
    return this.skin.getTextureScale(elementName)
  }

  /** 179：属于这一套、但不是按逻辑名单张取的部件（命中圈数字字体、旧版转盘、光标、旧版反馈部件）的懒取：同一个 `key` 在这一套里只加载一次，解出的纹理登记在这一套名下，随它退役。 */
  lazy<T>(key: string, load: (scope: OwnedTextureScope) => Promise<T>): Promise<T> {
    return this.#owner.once(key, () => load(this.#owner))
  }

  /** 175：销毁这一套创建的全部纹理（含源图）。只在这一套已被换下、且渲染过帧之后调用（`retireTextureSet`）。 */
  dispose(): void {
    this.#owner.destroyAll()
    this.#resolved.clear()
  }

  /** 这一套请求过的逻辑名（含解析不到的）：换层时新的一套照这张单子预载。 */
  names(): string[] {
    return [...this.#cache.keys()]
  }
}

/** 在用的那一套。39b 号票：皮肤切换后按 elementName 缓存的纹理必须失效，否则要刷新页面才能看到新皮肤的纹理——换一套新的。 */
let live = new OsuSkinTextures(currentSkin)
/** 换层预载中的那一套（按快照；同一时刻至多一轮换层）。 */
const stagedSets = new Map<ComposedSkin, OsuSkinTextures>()

/** 175：换上新的一套，被换下的旧套在渲染过帧之后销毁（官方旧 `Skin` 也是没人引用之后才释放，`Skin.cs:335-361`）。 */
function replaceLive(next: OsuSkinTextures): void {
  const previous = live
  live = next
  if (previous !== next) retireTextureSet(previous)
}

onSkinChanged(() => {
  replaceLive(new OsuSkinTextures(currentSkin))
})

/** 48u：按某一份合成皮肤取纹理的那一套：`currentSkin` 是在用的那一套，换层的快照是预载中的那一套（渲染器按它装新部件）。 */
export function skinTexturesFor(skin: ComposedSkin): OsuSkinTextures {
  if (skin === currentSkin || skin === live.skin) return live
  let set = stagedSets.get(skin)
  if (!set) {
    set = new OsuSkinTextures(skin)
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

// 48u：两段式换层的纹理那一层（先于消费纹理的渲染器提交，`order` 0）：在用的那一套请求过的名字，全部按目标开关预载一遍；提交时整套换上，
// 所以提交之后的第一帧同步取任何一个此前取过的名字都不抛错，取到的是新开关下的图。
registerSkinSwapParticipant(
  {
    async prepare(skin) {
      const set = skinTexturesFor(skin)
      await Promise.all(live.names().map((name) => set.get(name).then(noop, noop)))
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

/**
 * 按皮肤逻辑名取一份 Pixi `Texture`，找不到该元素时抛错（调用方在本票范围内只请求已知一定存在
 * 于 `TEXTURE_CATALOGUE` 的 osu! 元素名，找不到就是编码错误，不是"皮肤没提供"的正常路径——
 * 后者是 `getTextureUrl` 返回 `null` 的语义，本函数不吞掉这种情况，直接暴露给调用方决定怎么办）。
 */
export function getSkinTexture(elementName: string): Promise<Texture> {
  return live.get(elementName)
}

/**
 * 同步取一份"已经确认加载完毕"的纹理——只应该在调用方已经 `await` 过对应的 `getSkinTexture()`
 * 之后才调用（例如渲染循环里的 `acquire()`：渲染器构造阶段已经 `await Promise.all([...])`
 * 预加载过全部需要的纹理，帧内新建可视对象时用这个同步入口，不在渲染帧里 `await` 任何东西）。
 * 提前调用（纹理还没 resolve）是编码错误，直接抛错而不是返回占位纹理。
 */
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
