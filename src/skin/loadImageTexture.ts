// 39e 段 2：data URI（皮肤贴图）→ Pixi 纹理。与 `modes/osu/skinTextureBridge.ts` 的 `decodeImage` 同一条路径（原因写在那里：Pixi 的字符串形式 `Texture.from(url)`
// 只查缓存，data URI 又没有可靠的扩展名交给 Assets 的加载器分派），差别是这里不按逻辑名缓存、不裁切：字形表由 `loadLegacyGlyphTable` 一次性装好，裁切也在那里做。
// 加载出的纹理 resolution 是 1，所以 `texture.width` 就是原生像素宽（字形的显示宽 = 它 / ScaleAdjust）。
//
// 179：这里创建的纹理没有主人：`Texture.from(img)` 把它登记进 Pixi 的全局缓存（以 `img` 为键），不销毁就永远留在里面。所以调用方各有归属——
// 属于某一套皮肤的（字体、转盘、光标、旧版反馈部件、爆炸）经各模式纹理桥那一套的 `lazy` 取，随那一套退役时销毁（`modes/shared/textureSetRetirement.ts`）；
// 只为量尺寸的（HUD 的位图）用 `loadImageSize`，不建纹理；喷泉粒子由它自己的换层逻辑销毁。
//
// #123：皮肤贴图（内置默认皮肤的 SVG 光栅图、导入皮肤的位图）一律经 `skinTextureFromImage` 建纹理，开三线性 mipmap。
// 官方皮肤贴图都从 `TextureStore` 取（`Skin.cs:88`，默认 `filteringMode = Linear`、`manualMipmaps = false`，osu-framework `TextureStore.cs:51`），
// GL 纹理上传后 `GenerateMipmap`（`GLTexture.cs:358-361`），缩小过滤 `LinearMipmapLinear`（`GLTexture.cs:423-424`）。
// 默认皮肤按 `RASTER_SCALE=3` 光栅化（`svg/primitives.ts`），屏上缩小 2.3–3.5 倍显示；不带 mipmap 时双线性只读最近的 2×2 纹素，边缘在一个屏幕像素内硬跳变（锯齿）。
// - 图是 `HTMLImageElement`，上传时由浏览器预乘（`premultiply-alpha-on-upload`），`generateMipmap` 的盒滤波对预乘数据是正确的平均（catch 图集同理，`modes/catch/argonAtlasTexture.ts`）。
// - 放大显示只走 `magFilter`（双线性），不受 mipmap 影响。
// - WebGL1 上非 2 的幂尺寸不能 mipmap：Pixi 在那里不建 mip 链（`mipLevelCount` 保持 1），采样退回双线性，不报错。
// - 显存：完整 mip 链约为原图的 4/3。
// - 与官方的差别：官方 `TextureMaxLevel` 钉在 3（`IRenderer.MAX_MIPMAP_LEVELS`），Pixi 在 WebGL 路径上生成完整链；只在缩小超过 8 倍时有别（更平滑）。
// `Texture.from({ resource: img, … })` 与原来的 `Texture.from(img)` 同一条路径（按 `img` 登记进 Pixi 的全局缓存，销毁时移除），只多带采样参数；每次解码都是新的 `img`，不会与别处共用纹理源。

import { Texture, type TextureSourceOptions } from 'pixi.js'

/** #123：皮肤贴图纹理源的采样参数（三线性 mipmap）。 */
export const SKIN_TEXTURE_SAMPLING = {
  scaleMode: 'linear',
  minFilter: 'linear',
  magFilter: 'linear',
  mipmapFilter: 'linear',
  autoGenerateMipmaps: true,
} as const satisfies Partial<TextureSourceOptions>

/** #123：已解码的皮肤贴图 → Pixi 纹理（三线性 mipmap）。各模式纹理桥与 `TextureOwner.loadImage` 都经这里。 */
export function skinTextureFromImage(img: HTMLImageElement): Texture {
  return Texture.from({ resource: img, ...SKIN_TEXTURE_SAMPLING })
}

/** 把 data URI 解码成 `HTMLImageElement`（解不开 reject）。 */
export function decodeImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`loadImageTexture: failed to decode "${url.slice(0, 32)}..."`))
    img.src = url
  })
}

export async function loadImageTexture(url: string): Promise<Texture> {
  return skinTextureFromImage(await decodeImageElement(url))
}

/** 只量原生像素尺寸（= `loadImageTexture(url)` 出的纹理的 `width` / `height`），不建 Pixi 纹理，没有东西要销毁。 */
export async function loadImageSize(url: string): Promise<{ readonly width: number; readonly height: number }> {
  const img = await decodeImageElement(url)
  return { width: img.naturalWidth || img.width, height: img.naturalHeight || img.height }
}
