// 字节 → `data:` URI 的编码工具。`SkinSource` 契约要求纹理/采样 URL 同步可用（不能是需要额外一次
// 网络/对象 URL 生命周期管理的 `blob:`）——`SamplePlayer.#decodeDataUri`（28 号票）用 `atob()` 直接
// 解 URL 本体，遇到 `blob:` 会抛错被吞掉、静默退化成"这个采样解析不到"，这里必须产出 `data:` URI
// 才能被现有消费方正确处理。

/** 分块 `btoa`——避免 `String.fromCharCode(...bytes)` 对大文件（社区皮肤的高清材质/长采样）在
 *  某些引擎上触发调用栈溢出。8KB 一块是经验值，远低于任何实现的参数个数上限。 */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 8192
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const chunk = bytes.subarray(i, i + CHUNK)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

export function bytesToDataUri(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`
}

/** 按文件扩展名（不含点，小写）猜测图片 MIME——只覆盖 `legacyNames.ts` 的 `IMAGE_EXTENSIONS`。 */
export function imageMimeForExtension(ext: string): string {
  switch (ext) {
    case 'png':
      return 'image/png'
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    default:
      return 'application/octet-stream'
  }
}

/** 按文件扩展名猜测音频 MIME——只覆盖 `sampleResolution.ts` 的 `SAMPLE_EXTENSIONS`（wav/mp3/ogg）。 */
export function audioMimeForExtension(ext: string): string {
  switch (ext) {
    case 'wav':
      return 'audio/wav'
    case 'mp3':
      return 'audio/mpeg'
    case 'ogg':
      return 'audio/ogg'
    default:
      return 'application/octet-stream'
  }
}
