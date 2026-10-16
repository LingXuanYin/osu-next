// 36c 2a：把归档里的图片字节解码成 Pixi `Texture`（浏览器专用，node 单测里用注入的假实现）。
//
// 走 `HTMLImageElement` 而不是 `createImageBitmap`：本仓四处皮肤贴图桥（`src/modes/*/skinTextureBridge.ts`）
// 都是 `new Image()` 解码后 `Texture.from(img)`，预乘与上传路径已被端到端验证过；
// `ImageBitmap` 在 WebGL 上传时会无视 `UNPACK_PREMULTIPLY_ALPHA_WEBGL`（以创建时的设置为准），
// 与 Pixi 默认的 `premultiply-alpha-on-upload` 是否叠加没有在本仓验证过，所以不换。
//
// blob URL 的撤销推迟到 `dispose()`：旧 `BackgroundLayer.svelte` / `StoryboardView.svelte` 也是在组件销毁时才统一撤销。

import { Texture } from 'pixi.js'

export interface ImageTextureHandle {
  readonly texture: Texture
  /** 销毁纹理（连同它的 TextureSource）并撤销 blob URL。可重复调用。 */
  dispose(): void
}

/** 与旧 `StoryboardView.guessMime` / `backgroundVisuals.guessImageMimeType` 同样只关心 jpeg 与其余。 */
export function guessImageMime(path: string): string {
  const ext = path.slice(path.lastIndexOf('.')).toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.bmp') return 'image/bmp'
  if (ext === '.webp') return 'image/webp'
  return 'image/png'
}

export async function decodeImageTexture(bytes: Uint8Array, mime: string): Promise<ImageTextureHandle> {
  // `Uint8Array.buffer` 的类型是 `ArrayBufferLike`；`Blob` 只收 `ArrayBuffer`（与旧组件同一处拷贝手法）。
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  const url = URL.createObjectURL(new Blob([buffer], { type: mime }))
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } catch (err) {
    URL.revokeObjectURL(url)
    throw err
  }
  const texture = Texture.from(img)
  let disposed = false
  return {
    texture,
    dispose() {
      if (disposed) return
      disposed = true
      texture.destroy(true)
      URL.revokeObjectURL(url)
    },
  }
}
