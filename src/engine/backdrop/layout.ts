// 36c 2a：背景层的几何计算（纯函数）。

/** 「cover」铺满：保持宽高比放大到刚好盖住视口，居中。官方 `Background` 里的 `Sprite` 用 `FillMode.Fill`
 *  （`osu.Game/Graphics/Backgrounds/Background.cs:39`），与 CSS `object-fit: cover` 同义。 */
export interface CoverFit {
  /** 纹理像素 → 视口坐标的缩放（各向同性）。 */
  readonly scale: number
  /** 纹理**中心**在视口坐标里的位置（配合 `anchor = 0.5`）。 */
  readonly centerX: number
  readonly centerY: number
}

export function coverFit(textureWidth: number, textureHeight: number, viewWidth: number, viewHeight: number): CoverFit {
  if (!(textureWidth > 0) || !(textureHeight > 0) || !(viewWidth > 0) || !(viewHeight > 0)) {
    return { scale: 0, centerX: viewWidth / 2, centerY: viewHeight / 2 }
  }
  return {
    scale: Math.max(viewWidth / textureWidth, viewHeight / textureHeight),
    centerX: viewWidth / 2,
    centerY: viewHeight / 2,
  }
}

/** 没有背景图时的兜底：与旧 `BackgroundLayer.svelte` 的
 *  `radial-gradient(circle at 50% 40%, var(--gray-800), var(--gray-950))` 同一几何。
 *  CSS 的 `circle` 默认尺寸是 `farthest-corner`：半径 = 圆心到最远角的距离。 */
export interface RadialGradientGeometry {
  readonly cx: number
  readonly cy: number
  readonly radius: number
}

export function fallbackGradientGeometry(width: number, height: number): RadialGradientGeometry {
  const cx = width * 0.5
  const cy = height * 0.4
  const dx = Math.max(cx, width - cx)
  const dy = Math.max(cy, height - cy)
  return { cx, cy, radius: Math.hypot(dx, dy) }
}

/** `src/app.css:25,27` 的 `--gray-950: hsl(245 10% 6%)` / `--gray-800: hsl(245 9% 16%)`（旧兜底渐变两端）
 *  换算成 sRGB 8 位整数。单测会读 app.css 核对，令牌改了这里会红。 */
export const FALLBACK_INNER_RGB: readonly [number, number, number] = hslToRgb8(245, 9, 16)
export const FALLBACK_OUTER_RGB: readonly [number, number, number] = hslToRgb8(245, 10, 6)

/** CSS Color 4 §7.2 的 HSL → sRGB，四舍五入到 0..255。 */
export function hslToRgb8(hDeg: number, sPct: number, lPct: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360
  const s = sPct / 100
  const l = lPct / 100
  const a = s * Math.min(l, 1 - l)
  const f = (n: number): number => {
    const k = (n + h * 12) % 12
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)]
}
