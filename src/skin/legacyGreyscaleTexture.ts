// 39j：把一张已解码的图转成灰阶纹理（官方 `LegacyTextureLoaderStore` 的载入时转换，见 `legacyGreyscale.ts`）。
// 浏览器里走画布取像素 → 纯函数转灰阶 → 预乘 → `BufferImageSource`；调用方只在 `getTextureGreyscale(名字)` 为真时才进来，其余贴图走 `skinTextureFromImage`。
// #123：与其余皮肤贴图同样三线性 mipmap（`SKIN_TEXTURE_SAMPLING`）；数据已预乘，盒滤波生成的 mip 是正确的平均。

import { BufferImageSource, Texture } from 'pixi.js'
import { greyscaleRgbaInPlace, premultiplyRgbaInPlace } from './legacyGreyscale.ts'
import { SKIN_TEXTURE_SAMPLING } from './loadImageTexture.ts'

export function greyscaleTextureFromImage(img: HTMLImageElement): Texture {
  const width = img.naturalWidth || img.width
  const height = img.naturalHeight || img.height
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  context.drawImage(img, 0, 0)
  const pixels = context.getImageData(0, 0, width, height).data
  greyscaleRgbaInPlace(pixels)
  premultiplyRgbaInPlace(pixels)
  return new Texture({ source: new BufferImageSource({ resource: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), width, height, alphaMode: 'premultiplied-alpha', ...SKIN_TEXTURE_SAMPLING }) })
}
