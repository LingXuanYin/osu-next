// #198 档 2：皮肤贴图的原生像素尺寸（DOM 里摆旧皮肤结算页要它：显示尺寸 = 原生像素 / ScaleAdjust）。
// 同一个 `data:` URI 只解一次；解不出来的贴图按「皮肤里没有」处理，由调用方回退本仓的组件（先 `console.error` 带上贴图名）。

export interface ImageSize {
  readonly width: number
  readonly height: number
}

const cache = new Map<string, Promise<ImageSize | null>>()

export function skinImageSize(url: string, name: string): Promise<ImageSize | null> {
  let pending = cache.get(url)
  if (pending === undefined) {
    pending = new Promise<ImageSize | null>((resolve) => {
      const img = new Image()
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = (event) => {
        console.error(`Skin image "${name}" could not be decoded; the results screen falls back to the built-in look for it.`, event)
        resolve(null)
      }
      img.src = url
    })
    cache.set(url, pending)
  }
  return pending
}
