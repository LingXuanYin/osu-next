// 36c 2a：故事板素材的纹理缓存。
//
// 官方是整份故事板在 `DrawableStoryboard` 加载阶段（`LoadComponent`）整体预载纹理；旧 DOM 版则靠
// `<img>` 由浏览器惰性解码。这里两种都支持：`request(path)` 惰性（精灵第一次在场且纹理未就绪时调用），
// `prefetch(paths)` 预载（加载期调用，带并发上限）。`get(path)` 永远同步返回，没就绪就返回 `null`——
// 渲染循环里绝不 `await`（与 `skinTextureBridge.getSkinTextureSync` 同一原则，只是这里「没就绪」是常态而非编码错误）。
//
// 349：解码完成不等于就绪。解码完的纹理排进上传队列（`uploads`），上传（渲染循环每帧的 `pump`，官方预算）之后才算就绪：
// `get` 只在上传之后给出纹理，渲染绝不在绘制的那一刻同步上传。不给 `uploads` 时（单测）解码完即就绪。
//
// 路径解析与旧 `StoryboardView.urlFor` 相同：先原样，再补 `.png` / `.jpg` / `.jpeg`
// （官方 `Storyboard.GetStoragePathFromStoryboardPath` 对无扩展名路径同样猜扩展名，`Storyboard.cs:112-125`）。
//
// 释放：`dispose()` 销毁所有已解码纹理；还在解码的，等它回来立刻销毁。缓存本身**不**被任何精灵拥有，
// 精灵回池时不碰纹理引用（项目记忆 feedback-object-pool-geometry-lifecycle），所以必须先销毁精灵再 `dispose()` 缓存。
//
// 内存：每个纹理的解码字节数（宽 × 高 × 4）累加进 `decodedBytes`，只统计、不驱逐。
// 素材很大的谱面会占显存（官方同样整体常驻）；是否需要预算与驱逐由 2b 的性能与显存实测决定。

import type { Texture, TextureSource } from 'pixi.js'
import { guessImageMime, type ImageTextureHandle } from '../backdrop/imageTexture.ts'
import { trackResource } from '../backdrop/resourceCounts.ts'
import { TextureUploadQueue } from '../backdrop/textureUploadQueue.ts'
import { SKIN_KEY_PREFIX } from '../../storyboard/spriteFrames.ts'
import type { SkinSpriteTexture } from '../../storyboard/skinSpriteSource.ts'

export const IMAGE_EXTENSION_CANDIDATES: readonly string[] = ['', '.png', '.jpg', '.jpeg']

export type TextureStatus = 'idle' | 'loading' | 'ready' | 'missing'

export interface StoryboardTextureCacheOptions {
  /** 按归档内路径取字节（与旧版 `resolveAsset` 同义）。 */
  resolveAsset: (name: string) => Uint8Array | undefined
  /** 字节 → 纹理句柄。默认是浏览器的 `decodeImageTexture`；单测注入假实现。 */
  decode: (bytes: Uint8Array, mime: string) => Promise<ImageTextureHandle>
  /** `prefetch` 同时在解码的数量上限。 */
  maxConcurrent?: number
  /** 37c：来自皮肤的帧（键以 `SKIN_KEY_PREFIX` 开头）去哪取字节与 ScaleAdjust（`UseSkinSprites`，`spriteFrames.ts`）。不给就没有皮肤键可取（一律缺失）。 */
  skin?: { texture(name: string): SkinSpriteTexture | undefined }
  /** 349：上传队列。解码完的纹理排进去，上传之后才算就绪（`get` 才给出纹理）。不给时解码完即就绪（单测与无 GPU 环境）。 */
  uploads?: TextureUploadQueue
}

/** 不给上传队列时用的直通队列（没有上传口，`enqueue` 立即落定）。 */
const NO_GPU_UPLOADS = new TextureUploadQueue(null)

interface Entry {
  status: TextureStatus
  handle: ImageTextureHandle | null
  bytes: number
  /** 官方 `Texture.ScaleAdjust`：皮肤里 `@2x` 的图为 2，其余为 1。显示尺寸 = 像素尺寸 / scaleAdjust。 */
  scaleAdjust: number
  /** 解码中的承诺；`request` 先发起、`prefetch` 后到时靠它等同一次解码，而不是提前返回。 */
  pending: Promise<void> | null
  /** 349：解码完、还在上传队列里排着的纹理源（`dispose` 时要取消它）。 */
  queued: TextureSource | null
}

export interface TextureCacheStats {
  ready: number
  loading: number
  missing: number
  decodedBytes: number
  /** 自创建以来发起过的解码次数（每个路径至多一次）。 */
  decodeStarted: number
}

export class StoryboardTextureCache {
  readonly #resolveAsset: (name: string) => Uint8Array | undefined
  readonly #decode: (bytes: Uint8Array, mime: string) => Promise<ImageTextureHandle>
  readonly #maxConcurrent: number
  readonly #skin: StoryboardTextureCacheOptions['skin']
  readonly #uploads: TextureUploadQueue
  readonly #entries = new Map<string, Entry>()
  #decodedBytes = 0
  #decodeStarted = 0
  #disposed = false

  constructor(options: StoryboardTextureCacheOptions) {
    this.#resolveAsset = options.resolveAsset
    this.#decode = options.decode
    this.#maxConcurrent = Math.max(1, options.maxConcurrent ?? 4)
    this.#skin = options.skin
    this.#uploads = options.uploads ?? NO_GPU_UPLOADS
  }

  /** 已就绪的纹理；没发起、在解码、找不到素材时都是 `null`。 */
  get(path: string): Texture | null {
    return this.#entries.get(path)?.handle?.texture ?? null // 只有就绪的条目才有 handle
  }

  /** 官方 `Texture.ScaleAdjust`（皮肤里 `@2x` 的图为 2，其余与没有这条目时都是 1）。渲染按 1 / scaleAdjust 缩小，显示尺寸才对。 */
  scaleAdjust(path: string): number {
    return this.#entries.get(path)?.scaleAdjust ?? 1
  }

  status(path: string): TextureStatus {
    return this.#entries.get(path)?.status ?? 'idle'
  }

  /** 幂等：同一路径只会发起一次解码（含「找不到素材」这个结果）。 */
  request(path: string): void {
    if (this.#disposed) return
    void this.#load(path) // `#load` 对已发起的路径是幂等的
  }

  /**
   * 预载一批路径，并发不超过上限；全部落定（就绪或确认缺失）后返回，包括别处已经 `request` 发起、仍在途的那些。
   * 单个解码失败只记为缺失，不让整批失败。重复路径与已发起的路径靠 `#load` 的幂等守卫去重。
   */
  async prefetch(paths: Iterable<string>): Promise<void> {
    const queue = [...paths]
    const workers: Promise<void>[] = []
    const next = async (): Promise<void> => {
      while (!this.#disposed) {
        const path = queue.shift()
        if (path === undefined) return
        await this.#load(path)
      }
    }
    for (let i = 0; i < Math.min(this.#maxConcurrent, queue.length); i++) workers.push(next())
    await Promise.all(workers)
  }

  stats(): TextureCacheStats {
    let ready = 0
    let loading = 0
    let missing = 0
    for (const e of this.#entries.values()) {
      if (e.status === 'ready') ready++
      else if (e.status === 'loading') loading++
      else if (e.status === 'missing') missing++
    }
    return { ready, loading, missing, decodedBytes: this.#decodedBytes, decodeStarted: this.#decodeStarted }
  }

  dispose(): void {
    this.#disposed = true // 幂等：条目清空后重复调用什么也不做
    for (const e of this.#entries.values()) {
      // 排在上传队列里的：取消上传；它的解码结果由 `#run` 收到「未上传」之后当场销毁。
      if (e.queued) this.#uploads.cancel(e.queued)
      e.queued = null
      if (e.handle) trackResource('imageTextures', -1)
      e.handle?.dispose()
      e.handle = null
    }
    this.#entries.clear()
    this.#decodedBytes = 0
  }

  #load(path: string): Promise<void> {
    const existing = this.#entries.get(path)
    if (existing) return existing.pending ?? Promise.resolve()
    const entry: Entry = { status: 'loading', handle: null, bytes: 0, scaleAdjust: 1, pending: null, queued: null }
    this.#entries.set(path, entry)
    entry.pending = this.#run(path, entry)
    return entry.pending
  }

  async #run(path: string, entry: Entry): Promise<void> {
    let found: { bytes: Uint8Array; name: string; mime: string } | null = null
    if (path.startsWith(SKIN_KEY_PREFIX)) {
      // 37c：皮肤里的帧（`UseSkinSprites`）。皮肤的名字不带扩展名、不补扩展名猜；MIME 用皮肤 data URI 自带的类型（108：缓存键 `skin:hitcircle` 没有扩展名，按键猜得到 image/png，内置层的 SVG 就解不开）。
      const texture = this.#skin?.texture(path.slice(SKIN_KEY_PREFIX.length))
      if (texture) {
        found = { bytes: texture.bytes, name: path, mime: texture.mime }
        entry.scaleAdjust = texture.scaleAdjust
      }
    } else {
      for (const ext of IMAGE_EXTENSION_CANDIDATES) {
        const bytes = this.#resolveAsset(path + ext)
        if (bytes) {
          found = { bytes, name: path + ext, mime: guessImageMime(path + ext) }
          break
        }
      }
    }
    if (!found) {
      entry.status = 'missing'
      return
    }
    this.#decodeStarted++
    try {
      const handle = await this.#decode(found.bytes, found.mime)
      if (this.#disposed) {
        handle.dispose()
        return
      }
      // 349：解码只是排进上传队列；上传（渲染循环里的 `pump`）之后才就绪。队列被取消或清空（销毁）时，这份解码结果当场销毁。
      entry.queued = handle.texture.source
      const uploaded = await this.#uploads.enqueue(handle.texture.source)
      entry.queued = null
      if (!uploaded || this.#disposed) {
        handle.dispose()
        return
      }
      entry.handle = handle
      trackResource('imageTextures', 1)
      entry.bytes = handle.texture.width * handle.texture.height * 4
      entry.status = 'ready'
      this.#decodedBytes += entry.bytes
    } catch (err) {
      // 解码失败（损坏的图片）：记为缺失，精灵不画。不吞异常——留一条可查的告警，后续不再重试（同一份字节重试结果相同）。
      console.warn(`[StoryboardTextureCache] Decode failed, treated as missing: ${found.name}`, err)
      entry.status = 'missing'
    }
  }
}
