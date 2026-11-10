// 39j：旧版皮肤贴图载入时的灰阶转换。官方 `LegacyTextureLoaderStore`（`osu.Game/Skinning/LegacyTextureLoaderStore.cs`，pinned-b11b274d；
// `LegacySkin.cs:62` 用它包住用户皮肤与谱面自带皮肤的纹理载入），这些名字的贴图在载入时转灰阶，之后再被着色。
// 本文件只放纯函数：哪些名字转（`:56-72`）、怎么转（`:78-84`）。画布解码与回写在 taiko 的皮肤贴图桥里。

/** 官方 `grayscale_sprites`（`LegacyTextureLoaderStore.cs:56-62`），小写。 */
const GREYSCALE_SPRITES: readonly string[] = ['taiko-bar-right', 'taikobigcircle', 'taikohitcircle', 'taikohitcircleoverlay']

/**
 * 载入名是否在名单里（`:64-76`）：名字相等、忽略大小写，另认带 `@2x` 的同名（官方注释：这一层的查找会遇到 `@2x` 后缀，所以不能只比相等）。
 * 带帧序号的名字（`taikohitcircleoverlay-0`）与强音符的 `taikobigcircleoverlay` 都不在名单里。
 */
export function shouldConvertToGreyscale(name: string): boolean {
  const lower = name.toLowerCase()
  for (const sprite of GREYSCALE_SPRITES) {
    if (lower === sprite || lower === `${sprite}@2x`) return true
  }
  return false
}

/**
 * RGBA8 像素原地转灰阶：灰度 = 0.299 R + 0.587 G + 0.114 B（stable 的公式，ImageSharp `GrayscaleMode.Bt601`，`:78-83`），R、G、B 取同一个灰度（四舍五入），
 * 透明度不动。（红 255 → 76，绿 255 → 150，蓝 255 → 29。）
 */
export function greyscaleRgbaInPlace(data: Uint8ClampedArray): void {
  for (let i = 0; i + 3 < data.length; i += 4) {
    const grey = Math.round(0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!)
    data[i] = grey
    data[i + 1] = grey
    data[i + 2] = grey
  }
}

/** 直通道（画布 `getImageData` 的非预乘）→ 预乘，四舍五入。Pixi 的 `'premultiplied-alpha'` 缓冲纹理要预乘数据；不透明像素原样。 */
export function premultiplyRgbaInPlace(data: Uint8ClampedArray): void {
  for (let i = 0; i + 3 < data.length; i += 4) {
    const a = data[i + 3]!
    if (a === 255) continue
    data[i] = Math.round((data[i]! * a) / 255)
    data[i + 1] = Math.round((data[i + 1]! * a) / 255)
    data[i + 2] = Math.round((data[i + 2]! * a) / 255)
  }
}
