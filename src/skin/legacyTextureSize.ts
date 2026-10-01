// 官方 LegacySkinExtensions.cs 的 WithMaximumSize：贴图任一方向的显示尺寸（原生像素 / ScaleAdjust）
// 超过上限时，按原生像素坐标系做居中裁切（Texture.Crop），不是缩放；两个方向各自独立判断。
// 与 src/modes/catch/CatchPlayfieldRenderer.ts 的 cropTextureToMaxDisplaySize 逻辑相同，独立复制
// （catch 那份属于另一张票的文件所有权，不能在这里 import，重复实现已知，见 39d 报告）。

import { Texture, Rectangle } from 'pixi.js'

/**
 * 把纹理裁到「显示尺寸（原生像素 / textureScale）不超过 maxDisplaySize」——超出的方向按官方
 * WithMaximumSize 语义在原生像素坐标系里居中裁切（Texture.Crop），保留同一份 source（不重新
 * 解码/上传），只在纹理加载时调用一次，不在每帧渲染里调用。
 */
export function cropTextureToMaxDisplaySize(texture: Texture, textureScale: number, maxDisplaySize: number): Texture {
  const displayWidth = texture.width / textureScale
  const displayHeight = texture.height / textureScale
  if (displayWidth <= maxDisplaySize && displayHeight <= maxDisplaySize) return texture
  const maxNative = maxDisplaySize * textureScale
  const newWidth = Math.min(texture.width, maxNative)
  const newHeight = Math.min(texture.height, maxNative)
  return new Texture({
    source: texture.source,
    frame: new Rectangle(texture.width / 2 - newWidth / 2, texture.height / 2 - newHeight / 2, newWidth, newHeight),
  })
}

/** 纹理的显示尺寸（原生像素 / textureScale，即已经按 @2x 折算过的尺寸）。 */
export function legacyDisplaySize(texture: Texture, textureScale: number): { width: number; height: number } {
  return { width: texture.width / textureScale, height: texture.height / textureScale }
}
