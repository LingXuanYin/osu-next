// 349：纹理上传队列。解码完成的纹理源排在这里，由每帧的 `pump()` 把它们上传到 GPU。
//
// 预算照官方 `osu.Framework/Graphics/Rendering/Renderer.cs:278-295`（`MaxTexturesUploadedPerFrame = 32`、`MaxPixelsUploadedPerFrame = 2 MP`，`:53-54`）：
//   - 这一帧的张数目标 = clamp(开始这一帧时的排队数 / 2, 1, 32)；
//   - 每传完一张：先判张数是否到了目标，再把它的像素累加进去判是否超过 2 MP。超过就停，超出的那一张已经算进去了。
// 所以一帧里至少传 1 张（哪怕单张就超过预算），之后的张数受排队长度与像素预算限制。
//
// 为什么 `enqueue` 返回承诺：纹理只有上传之后才交给渲染（`StoryboardTextureCache.get`、`GameplayScene.setBackground`）。
// 渲染拿到一张还没上传的纹理，会在绘制的那一刻同步上传，那一下不受预算约束，正是要避免的长帧。
// 没有上传口（`sink` 为 null，单测与无 GPU 环境）时，`enqueue` 立即落定，不占队列。

import type { TextureSource } from 'pixi.js'

export const UPLOAD_MAX_TEXTURES_PER_FRAME = 32
export const UPLOAD_MAX_PIXELS_PER_FRAME = 2 * 1024 * 1024

/** 上传口：Pixi 的纹理系统 `initSource(source)`（已经初始化过的源是空操作）。 */
export interface TextureUploadSink {
  initSource(source: TextureSource): void
}

interface QueuedUpload {
  source: TextureSource
  pixels: number
  settle: (uploaded: boolean) => void
}

export class TextureUploadQueue {
  readonly #sink: TextureUploadSink | null
  readonly #items: QueuedUpload[] = []

  constructor(sink: TextureUploadSink | null) {
    this.#sink = sink
  }

  /** 还在排队的张数。 */
  get pending(): number {
    return this.#items.length
  }

  /** 排进队列。承诺在上传完成时落定为 `true`，在 `cancel` / `clear` 时落定为 `false`。 */
  enqueue(source: TextureSource): Promise<boolean> {
    if (!this.#sink) return Promise.resolve(true)
    return new Promise<boolean>((resolve) => {
      this.#items.push({ source, pixels: source.pixelWidth * source.pixelHeight, settle: resolve })
    })
  }

  /** 取消排队中的纹理源：不再上传，它的承诺落定为 `false`。不在队列里的源什么也不做。 */
  cancel(source: TextureSource): void {
    const i = this.#items.findIndex((item) => item.source === source)
    if (i < 0) return
    const [item] = this.#items.splice(i, 1)
    item!.settle(false)
  }

  /** 全部取消（销毁时用）：所有排队项的承诺落定为 `false`。 */
  clear(): void {
    for (const item of this.#items.splice(0)) item.settle(false)
  }

  /** 每帧调用一次：按官方预算上传。返回这一帧上传的张数。 */
  pump(): number {
    const sink = this.#sink
    if (!sink || this.#items.length === 0) return 0
    const target = Math.min(UPLOAD_MAX_TEXTURES_PER_FRAME, Math.max(1, Math.floor(this.#items.length / 2)))
    let uploads = 0
    let pixels = 0
    while (this.#items.length > 0) {
      const item = this.#items.shift()!
      try {
        sink.initSource(item.source)
      } catch (err) {
        item.settle(false)
        throw err
      }
      item.settle(true)
      if (++uploads >= target) break
      if ((pixels += item.pixels) > UPLOAD_MAX_PIXELS_PER_FRAME) break
    }
    return uploads
  }
}
