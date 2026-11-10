// 旧版舞台件的缺图替身（39k，裁定 3）：用户皮肤或谱面皮肤没有列光、打击光、长条光的图时，本仓画原创的无彩色几何顶上。
//
// 官方此时从 classic 默认皮肤取同名图（`DefaultClassicSkin`，`BeatmapSkinProvidingContainer.cs:51-65` 与 `SkinManager.AllSources`），那些图属于
// `ppy.osu.Game.Resources`、不是 MIT，不可抄（`CLAUDE.md`「素材版权边界」）。所以这里是已知偏离，不是官方行为。
//
// 替身是运行期生成的原始像素（不是二进制素材，不读任何文件）：纯白的预乘 alpha，颜色只来自渲染器给精灵的 tint
// （列光用 `ColourLight{N}`，打击光与长条光不着色）。时序与旧版件相同，只替换贴图。
// 纯函数，不 import Pixi：写进调用方给的 `Uint8Array`（RGBA，预乘 alpha，白色即 R=G=B=A）。

/** 一张替身：像素尺寸，与「显示尺寸 = 像素尺寸 ÷ scale」里的 scale（同 `@2x` 倍率的含义）。 */
export interface PlaceholderSpec {
  readonly width: number
  readonly height: number
  readonly scale: number
}

/**
 * 列光：竖直渐变，底边最亮、往上渐隐到 0（官方列光图是从列底往上的光柱，`LegacyColumnBackground.cs:44-53`）。
 * 横向均匀（渲染器把它拉到列宽）。显示高度 300 个逻辑单位（官方图高由皮肤决定，这里取一个居中的值）。
 */
export const COLUMN_LIGHT_PLACEHOLDER: PlaceholderSpec = { width: 8, height: 300, scale: 1 }

/** 打击光：径向光晕，中心最亮、边缘 0。显示直径 128 个逻辑单位（像素 64、scale 0.5）。 */
export const HIT_EXPLOSION_PLACEHOLDER: PlaceholderSpec = { width: 64, height: 64, scale: 0.5 }

/** 长条光：同样是径向光晕，略小。显示直径 96 个逻辑单位（像素 48、scale 0.5）。 */
export const HOLD_LIGHT_PLACEHOLDER: PlaceholderSpec = { width: 48, height: 48, scale: 0.5 }

/** 列光的峰值不透明度（底边）。 */
export const COLUMN_LIGHT_PEAK_ALPHA = 0.85
/** 径向光晕的峰值不透明度（中心）。 */
export const RADIAL_PEAK_ALPHA = 0.9

function writeWhite(out: Uint8Array, pixel: number, alpha01: number): void {
  const a = Math.round(255 * (alpha01 <= 0 ? 0 : alpha01 >= 1 ? 1 : alpha01))
  const o = pixel * 4
  out[o] = a
  out[o + 1] = a
  out[o + 2] = a
  out[o + 3] = a
}

/** 写列光的像素：行 j（0 是顶）的不透明度 = 峰值 × t²，t = (j + 0.5) / 高，所以底边最亮、顶端接近 0。 */
export function bakeColumnLightPlaceholder(out: Uint8Array): void {
  const { width, height } = COLUMN_LIGHT_PLACEHOLDER
  for (let j = 0; j < height; j++) {
    const t = (j + 0.5) / height
    const alpha = COLUMN_LIGHT_PEAK_ALPHA * t * t
    for (let i = 0; i < width; i++) writeWhite(out, j * width + i, alpha)
  }
}

function bakeRadial(spec: PlaceholderSpec, out: Uint8Array): void {
  const { width, height } = spec
  const cx = (width - 1) / 2
  const cy = (height - 1) / 2
  const radius = Math.min(width, height) / 2
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const r = Math.hypot(i - cx, j - cy) / radius
      const falloff = r >= 1 ? 0 : (1 - r) * (1 - r)
      writeWhite(out, j * width + i, RADIAL_PEAK_ALPHA * falloff)
    }
  }
}

/** 写打击光的像素：径向，不透明度 = 峰值 × (1 − r)²，r 为到中心的距离占半径的比例，r ≥ 1 为 0。 */
export function bakeHitExplosionPlaceholder(out: Uint8Array): void {
  bakeRadial(HIT_EXPLOSION_PLACEHOLDER, out)
}

/** 写长条光的像素：同打击光的算式，尺寸不同。 */
export function bakeHoldLightPlaceholder(out: Uint8Array): void {
  bakeRadial(HOLD_LIGHT_PLACEHOLDER, out)
}
