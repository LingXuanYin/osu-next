// 36c 2a：把归档里的图片字节解码成 Pixi `Texture`（浏览器专用，node 单测里用注入的假实现）。
//
// 349：非 SVG 走 `createImageBitmap`，预乘在解码时完成（`premultiplyAlpha: 'premultiply'`），纹理源声明为 `premultiplied-alpha`，
// 所以 Pixi 上传时不再设 `UNPACK_PREMULTIPLY_ALPHA_WEBGL`。旧路径（`new Image()` + `Texture.from(img)`）每次上传都按整张图解码的代价付，
// 同一个 img 第二次上传也一样，`img.decode()` 的结果上传用不上；ImageBitmap 的上传只剩拷贝。两条路径的像素逐字节一致，
// 由 `tests/349-storyboard-bitmap-pixels.spec.ts` 守（含反例，见该文件头）。
// SVG 不走 `createImageBitmap`（它不接受 SVG），仍走 `<img>`；运行期内置皮肤层的贴图就是 SVG。
//
// 解码来源不在上传后关掉：ImageBitmap 留到 `dispose()` 才 `close()`，上下文丢失或 `purgeTextures` 卸载之后重传要靠它。
// 纹理源的 `autoGarbageCollect` 关掉：官方的故事板贴图整份常驻；Pixi 默认 60 秒没用就卸载，之后再画会在游玩中重传。
//
// blob URL 的撤销推迟到 `dispose()`：旧 `BackgroundLayer.svelte` / `StoryboardView.svelte` 也是在组件销毁时才统一撤销。

import { ImageSource, Texture } from 'pixi.js'

export interface ImageTextureHandle {
  readonly texture: Texture
  /** 销毁纹理（连同它的 TextureSource）并释放解码来源。可重复调用。 */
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

/** 字节 → 纹理（ImageBitmap 路径；SVG 走 `<img>`）。 */
export async function decodeImageTexture(bytes: Uint8Array, mime: string): Promise<ImageTextureHandle> {
  if (mime === 'image/svg+xml') return decodeImageTextureViaElement(bytes, mime)
  // `Uint8Array.buffer` 的类型是 `ArrayBufferLike`；`Blob` 只收 `ArrayBuffer`（与旧组件同一处拷贝手法）。
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  const bitmap = await createImageBitmap(new Blob([buffer], { type: mime }), { premultiplyAlpha: 'premultiply' })
  const source = new ImageSource({ resource: bitmap, alphaMode: 'premultiplied-alpha' })
  source.autoGarbageCollect = false
  const texture = new Texture({ source })
  let disposed = false
  return {
    texture,
    dispose() {
      if (disposed) return
      disposed = true
      texture.destroy(true)
      bitmap.close()
    },
  }
}

/** 旧路径：`<img>` 解码，Pixi 默认的 `premultiply-alpha-on-upload`（上传时由浏览器预乘）。SVG 只能走这里。 */
export async function decodeImageTextureViaElement(bytes: Uint8Array, mime: string): Promise<ImageTextureHandle> {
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
  texture.source.autoGarbageCollect = false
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
