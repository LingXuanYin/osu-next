// 39g：旧版滑条体的分层（官方 `LegacySliderBody` 的 `LegacyDrawableSliderPath.ColourAt`，`LegacySliderBody.cs:27-44`，`pinned-b11b274d`）。
//
// 官方把路径画成一根「管」，横截面的颜色是 `ColourAt(position)`：position 0 在最外缘、1 在中心线。分三段：
//   [0, shadow_portion]：透明 → (0, 0, 0, 0.25)（`LegacySliderBody.cs:38`）；
//   (shadow_portion, border_portion]：`BorderColour`（`[Colours] SliderBorder`，没声明为白，`:19`）；
//   (border_portion, 1]：`AccentColour.Darken(0.1)` → `lighten(AccentColour, 0.5)`（`:30-31`），sRGB 直接插值；`AccentColour` 是 `SliderTrackOverride ?? 连击色` 乘不透明度 0.7（`:23`）。
// 本仓用 Pixi 的描边画：同一条折线从外到内叠画若干条逐渐变窄的描边，每条取它覆盖的那一带的中点颜色。叠画必须是「替换」而不是混合（里层带的 0.7 不透明度不能透出外层带的颜色），
// 所以渲染器把它们画在带 `none` 混合的 Graphics 里、外面套一层 `AlphaFilter`（见 `OsuPlayfieldRenderer.updateSliderVisual`）。

import type { RgbColour } from '../../skin/types.ts'

/** `shadow_portion = 1 − LEGACY_CIRCLE_RADIUS / OBJECT_RADIUS`（`LegacySliderBody.cs:34`；`LEGACY_CIRCLE_RADIUS = OBJECT_RADIUS − 5`，`OsuLegacySkinTransformer.cs:28`）。 */
const SHADOW_PORTION = 1 - (64 - 5) / 64
/** `border_portion`（`LegacySliderBody.cs:35`）。 */
const BORDER_PORTION = 0.1875
/** 阴影最浓处 `(0, 0, 0, 0.25)`（`:29`）。 */
const SHADOW_ALPHA = 0.25
/** 主体的不透明度（`LegacySliderBody.cs:23` 的 `Opacity(0.7f)`）。 */
const BODY_ALPHA = 0.7
/** 本仓把渐变离散成几带：阴影渐变两带、主体渐变八带（每带取中点颜色）。 */
const SHADOW_BANDS = 2
const BODY_BANDS = 8

export interface LegacyBodyBand {
  readonly kind: 'shadow' | 'border' | 'body'
  /** 这一条描边的宽度 / 整条管的宽度（`2R`）= `1 −` 这一带外缘的 position。从外到内逐带变窄。 */
  readonly widthRatio: number
  /** 0xRRGGBB。 */
  readonly colour: number
  readonly alpha: number
}

const pack = (r: number, g: number, b: number): number => (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)

/** 官方 `lighten`（`LegacySliderBody.cs:49-57`）：amount × 0.5 之后每个通道 `min(1, c × (1 + 0.5a) + a)`（通道取 0..1）。这里通道是 0..255。 */
function lightenChannel(c: number): number {
  const amount = 0.5 * 0.5
  return Math.min(1, (c / 255) * (1 + 0.5 * amount) + amount) * 255
}

/**
 * 从外到内的描边列表（先画先在下）。`border` 是 `[Colours] SliderBorder`（没声明传白），`accent` 是 `SliderTrackOverride ?? 连击色`。
 */
export function legacySliderBodyBands(border: RgbColour, accent: RgbColour): LegacyBodyBand[] {
  const bands: LegacyBodyBand[] = []
  for (let i = 0; i < SHADOW_BANDS; i++) {
    bands.push({ kind: 'shadow', widthRatio: 1 - (i * SHADOW_PORTION) / SHADOW_BANDS, colour: 0x000000, alpha: (SHADOW_ALPHA * (i + 0.5)) / SHADOW_BANDS })
  }
  bands.push({ kind: 'border', widthRatio: 1 - SHADOW_PORTION, colour: pack(border.r, border.g, border.b), alpha: 1 })
  const outer = [accent.r / 1.1, accent.g / 1.1, accent.b / 1.1]
  const inner = [lightenChannel(accent.r), lightenChannel(accent.g), lightenChannel(accent.b)]
  for (let j = 0; j < BODY_BANDS; j++) {
    const t = (j + 0.5) / BODY_BANDS
    bands.push({
      kind: 'body',
      widthRatio: 1 - (BORDER_PORTION + ((1 - BORDER_PORTION) * j) / BODY_BANDS),
      colour: pack(outer[0]! + t * (inner[0]! - outer[0]!), outer[1]! + t * (inner[1]! - outer[1]!), outer[2]! + t * (inner[2]! - outer[2]!)),
      alpha: BODY_ALPHA,
    })
  }
  return bands
}
