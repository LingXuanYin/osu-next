// 官方 LegacySkinExtensions.cs 的 WithMaximumSize：贴图任一方向的显示尺寸（原生像素 / ScaleAdjust）
// 超过上限时，按原生像素坐标系做居中裁切（Texture.Crop），不是缩放；两个方向各自独立判断。
// 全仓唯一实现：osu（`src/modes/osu/skinTextureBridge.ts`）、taiko（`src/modes/taiko/skinTextureBridge.ts`）
// 与 catch（`src/modes/catch/CatchPlayfieldRenderer.ts` 的 `create()`，上限 160）都 import 这一份。
// 历史（DEBTS D37，19e 合并）：39d 新增本文件时，catch 渲染器里已有一份逐字节相同、上限硬编码为 160 的
// 本地副本（39c `9b9b93b`），当时因文件所有权分属两张票而未合并；19e 删掉 catch 副本、改为调用这里，
// 等价性由 `legacyTextureSize.test.mts` 以旧 catch 函数体作 oracle 对拍钉住。

import { Texture, Rectangle } from 'pixi.js'

/**
 * 把纹理裁到「显示尺寸（原生像素 / textureScale）宽不超过 maxDisplaySize、高不超过 maxDisplayHeight（缺省同宽）」——超出的方向按官方
 * WithMaximumSize 语义在原生像素坐标系里居中裁切（Texture.Crop），保留同一份 source（不重新
 * 解码/上传），只在纹理加载时调用一次，不在每帧渲染里调用。
 */
export function cropTextureToMaxDisplaySize(texture: Texture, textureScale: number, maxDisplaySize: number, maxDisplayHeight: number = maxDisplaySize): Texture {
  const displayWidth = texture.width / textureScale
  const displayHeight = texture.height / textureScale
  if (displayWidth <= maxDisplaySize && displayHeight <= maxDisplayHeight) return texture
  const newWidth = Math.min(texture.width, maxDisplaySize * textureScale)
  const newHeight = Math.min(texture.height, maxDisplayHeight * textureScale)
  return new Texture({
    source: texture.source,
    frame: new Rectangle(texture.width / 2 - newWidth / 2, texture.height / 2 - newHeight / 2, newWidth, newHeight),
  })
}

/** 纹理的显示尺寸（原生像素 / textureScale，即已经按 @2x 折算过的尺寸）。 */
export function legacyDisplaySize(texture: Pick<Texture, 'width' | 'height'>, textureScale: number): { width: number; height: number } {
  return { width: texture.width / textureScale, height: texture.height / textureScale }
}
