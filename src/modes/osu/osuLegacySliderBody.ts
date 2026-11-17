// 39g / 173：旧版滑条体的路径纹理取色（官方 `LegacySliderBody` 的 `LegacyDrawableSliderPath.ColourAt`，`LegacySliderBody.cs:27-44`，`pinned-b11b274d`）。
//
// 官方把路径画成一根「管」，横截面的颜色是 `ColourAt(position)`：position 0 在最外缘、1 在中心线。分三段：
//   [0, shadow_portion]：(0, 0, 0, 0) → (0, 0, 0, 0.25)（`LegacySliderBody.cs:38`）；
//   (shadow_portion, border_portion]：`BorderColour`（`[Colours] SliderBorder`，没声明为白，`:19`）；
//   (border_portion, 1]：`AccentColour.Darken(0.1)` → `lighten(AccentColour, 0.5)`（`:30-31`），sRGB 直接插值；`AccentColour` 是 `SliderTrackOverride ?? 连击色` 乘不透明度 0.7（`:23`）。
// 173 起整条体按这张路径纹理着色（`engine/smoothPath.ts`，与官方同一做法），不再离散成逐带叠画的描边。

import type { SmoothPathColourAt } from '../../engine/smoothPath.ts'
import type { RgbColour } from '../../skin/types.ts'

/** `shadow_portion = 1 − LEGACY_CIRCLE_RADIUS / OBJECT_RADIUS`（`LegacySliderBody.cs:34`；`LEGACY_CIRCLE_RADIUS = OBJECT_RADIUS − 5`，`OsuLegacySkinTransformer.cs:28`）。 */
const SHADOW_PORTION = 1 - (64 - 5) / 64
/** `border_portion`（`LegacySliderBody.cs:35`）。 */
const BORDER_PORTION = 0.1875
/** 阴影最浓处 `(0, 0, 0, 0.25)`（`:29`）。 */
const SHADOW_ALPHA = 0.25
/** 主体的不透明度（`LegacySliderBody.cs:23` 的 `Opacity(0.7f)`）。 */
const BODY_ALPHA = 0.7

/** 官方 `lighten`（`LegacySliderBody.cs:49-57`）：amount × 0.5 之后每个通道 `min(1, c × (1 + 0.5a) + a)`（通道 0..1）。 */
function lightenChannel(c: number): number {
  const amount = 0.5 * 0.5
  return Math.min(1, c * (1 + 0.5 * amount) + amount)
}

/** `border` 是 `[Colours] SliderBorder`（没声明传白），`accent` 是 `SliderTrackOverride ?? 连击色`（通道 0..255）。返回的颜色通道 0..1、直通 alpha。 */
export function legacySliderPathColourAt(border: RgbColour, accent: RgbColour): SmoothPathColourAt {
  const borderColour = [border.r / 255, border.g / 255, border.b / 255, 1] as const
  const a = [accent.r / 255, accent.g / 255, accent.b / 255]
  const outer = a.map((c) => c / 1.1)
  const inner = a.map(lightenChannel)
  return (position) => {
    if (position <= SHADOW_PORTION) return [0, 0, 0, (SHADOW_ALPHA * position) / SHADOW_PORTION]
    if (position <= BORDER_PORTION) return borderColour
    const t = (position - BORDER_PORTION) / (1 - BORDER_PORTION)
    return [outer[0]! + t * (inner[0]! - outer[0]!), outer[1]! + t * (inner[1]! - outer[1]!), outer[2]! + t * (inner[2]! - outer[2]!), BODY_ALPHA]
  }
}
