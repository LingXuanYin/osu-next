// 175：各模式纹理桥换套时销毁旧套的共用件（四个模式的 `skinTextureBridge.ts` 各自一份 `*SkinTextures` 类，换皮肤 / 换层时整套换掉；这里只放它们共用的两件事）。
//
// 官方纹理归 `Skin` 所有，`Skin.Dispose` 释放纹理仓（`Skin.cs:350-361`）；`SkinManager` 换当前皮肤只触发 `SourceChanged`（`SkinManager.cs:123-132`），
// 旧 `Skin` 没有谁引用之后才被终结器释放（`Skin.cs:335-339`）——不会在换的那一刻释放。本站照此：新一套已经被渲染器提交、并且至少过了一个渲染帧之后，才销毁旧套。
// 不改 `acquirePixiApp` 归还时对渲染器托管纹理的整体卸载（141），那仍是兜底。

import type { Texture } from 'pixi.js'
import { decodeImageElement, skinTextureFromImage } from '../../skin/loadImageTexture.ts'

/** 换套之后等几个渲染帧再销毁旧套。提交发生在两帧之间（微任务里），渲染器的提交在同一个同步段里把显示对象换成新套；
 *  之后至少要有一帧用新套画完，旧纹理才确定不再被任何显示对象引用：第一个回调可能排在那一帧的渲染之前，所以数两帧。 */
const FRAMES_BEFORE_DISPOSE = 2

function afterFrames(count: number, run: () => void): void {
  const raf = (globalThis as { requestAnimationFrame?: (callback: () => void) => number }).requestAnimationFrame
  // 没有帧时钟（Node 里的无渲染环境）：没有显示对象在引用，下一个宏任务销毁即可。
  if (typeof raf !== 'function') {
    setTimeout(run, 0)
    return
  }
  raf(() => (count <= 1 ? run() : afterFrames(count - 1, run)))
}

/** 一套纹理的销毁句柄：桥的 `*SkinTextures` 类实现它。 */
export interface DisposableTextureSet {
  dispose(): void
}

/** 旧的一套不再是「在用 / 预载中」之后调用：渲染过帧之后销毁。 */
export function retireTextureSet(set: DisposableTextureSet): void {
  afterFrames(FRAMES_BEFORE_DISPOSE, () => set.dispose())
}

/** 179：一套纹理的「创建并登记」能力：懒取件（字体、转盘、光标……）经它解码，解出来的纹理归这一套，随它退役。 */
export interface OwnedTextureScope {
  /** 解码一张图成纹理（拥有 source），登记在这一套名下。 */
  loadImage(url: string): Promise<Texture>
  /** 登记一张裁切出来的纹理（借用 source）。已经登记过的（没被裁、还是原图）原样返回，不重复登记。 */
  trackCrop<T extends Texture>(texture: T): T
}

/** 179：纹理桥里一套纹理的懒取接口。同一个 `key` 在这一套里只加载一次（同一个 Promise）；失败不缓存，下一次重取。 */
export interface LazyTextureSet {
  lazy<T>(key: string, load: (scope: OwnedTextureScope) => Promise<T>): Promise<T>
}

/**
 * 一套纹理自己创建的全部 `Texture`（含裁切出来的、灰阶转换出来的、帧组里的），销毁时一起放掉。
 * 裁切纹理共用原图的 source，所以登记时标明谁拥有 source。销毁之后才解出来的纹理不登记也不销毁：
 * 发起解码的调用方还拿着它（销毁会让它的下一次绘制抛错），渲染器归还时 141 的整体卸载会放掉 GPU 那一份。
 */
export class TextureOwner implements OwnedTextureScope {
  readonly #owned: Array<{ texture: Texture; ownsSource: boolean }> = []
  readonly #tracked = new Set<Texture>()
  readonly #slots = new Map<string, Promise<unknown>>()
  #disposed = false

  get disposed(): boolean {
    return this.#disposed
  }

  /** 登记并原样返回（同一张纹理只登记一次）。 */
  track<T extends Texture>(texture: T, ownsSource = true): T {
    if (!this.#disposed && !this.#tracked.has(texture)) {
      this.#tracked.add(texture)
      this.#owned.push({ texture, ownsSource })
    }
    return texture
  }

  trackCrop<T extends Texture>(texture: T): T {
    return this.track(texture, false)
  }

  readonly loadImage = async (url: string): Promise<Texture> => this.track(skinTextureFromImage(await decodeImageElement(url)))

  /** 这一套名下的懒取：同一个 `key` 只加载一次，失败不缓存。 */
  once<T>(key: string, load: () => Promise<T>): Promise<T> {
    const cached = this.#slots.get(key)
    if (cached) return cached as Promise<T>
    const loading = load()
    this.#slots.set(key, loading)
    loading.catch(() => {
      if (this.#slots.get(key) === loading) this.#slots.delete(key)
    })
    return loading
  }

  destroyAll(): void {
    this.#disposed = true
    // 先销毁只借用 source 的（裁切纹理），再销毁拥有 source 的。
    for (const { texture, ownsSource } of this.#owned) if (!ownsSource && !texture.destroyed) texture.destroy(false)
    for (const { texture, ownsSource } of this.#owned) if (ownsSource && !texture.destroyed) texture.destroy(true)
    this.#owned.length = 0
    this.#tracked.clear()
    this.#slots.clear()
  }
}
