// 22h-1：FL 光斑的纹理烘焙（纯函数，不 import pixi，node 可测）。
//
// **未回源，自写**（票面裁定第 2 条）：osu-framework 与 osu! 两棵参照树里都没有 FL 的着色器源码，
// 所以形状、半径语义、边缘过渡都是本仓的选择。半径取 `size`，边缘过渡宽取 `(smoothness − 1) × size`
// （报告 §3.4）。不引用任何官方着色器名或贴图名（CLAUDE.md 素材边界）。先例：`src/modes/catch/catchGlow.ts`
// 的 `bakeGlowAlpha`，同样是逐纹素烘成 `Uint8Array`，渲染器构造时烘好、帧内不烘。
//
// 输出约定：RGBA。RGB 恒为 0（黑，无彩色，允许 ruleset 的 tint 相乘）；A 是遮罩值。
// 洞里（中心）A = 0，洞外 A = 255。渲染时它叠在 dim 层上，洞外变黑、洞内透出 dim 层。
//
// 纹素中心的约定：纹理四边的最外一圈纹素中心恰好落在形状的边缘上（圆取较短边，带取上下边），
// 所以边缘行的 A 恰为 255，不会因为纹素中心偏移而差一个纹素。

export type FlashlightShape = 'circle' | 'band'

/** 把 `x` 夹到 [0, 1]。 */
function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x
}

/**
 * 边缘过渡宽度，归一化到「形状的半宽 = 1」。
 * - 圆：半径即 size，过渡宽 `(s−1)·size`，归一化为 `s−1`。
 * - 带：总高即 size，半高为 `size/2`，过渡宽 `(s−1)·size`，归一化为 `2(s−1)`。
 * 夹到 [0, 1]：超过 1 时中线就不再是 0 了。`smoothness = 1` 时宽为 0，是硬边。
 */
export function flashlightEdgeWidth(shape: FlashlightShape, smoothness: number): number {
  const raw = shape === 'circle' ? smoothness - 1 : 2 * (smoothness - 1)
  return Math.min(1, Math.max(0, raw))
}

/**
 * 归一化距离 `x`（0 在中心，1 在形状边缘）处的 A 值，0..255。
 * `x ≤ 1−edgeWidth` 为 0；`1−edgeWidth .. 1` 线性升到 255；`≥ 1` 为 255。
 */
export function flashlightRimAlpha(x: number, edgeWidth: number): number {
  if (edgeWidth <= 0) return x < 1 ? 0 : 255
  return Math.round(255 * clamp01((x - (1 - edgeWidth)) / edgeWidth))
}

/**
 * 烘焙光斑的遮罩纹理。`w`、`h` 为纹理的纹素尺寸（须为 ≥2 的整数），`smoothness` 为 `FlashlightSmoothness`（1.1 或 1.4）。
 * - 圆（`circle`）：纹素中心到中心的距离按较短边归一化，`ρ = 1` 落在较短边的边缘上；角上 `ρ > 1` 为 255。
 * - 带（`band`）：只看竖直方向，`ν = |y| / 半高`；中线为 0，上下两侧为 255，横向铺满。
 * 返回 `w·h·4` 字节的 RGBA，纹素按行优先。
 */
export function bakeFlashlightAlpha(shape: FlashlightShape, w: number, h: number, smoothness: number): Uint8Array {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || h < 2) {
    throw new RangeError(`bakeFlashlightAlpha: texture size must be an integer >= 2, got ${w}x${h}`)
  }
  if (!Number.isFinite(smoothness)) {
    throw new RangeError(`bakeFlashlightAlpha: smoothness must be a finite number, got ${smoothness}`)
  }
  const edge = flashlightEdgeWidth(shape, smoothness)
  const data = new Uint8Array(w * h * 4)

  if (shape === 'circle') {
    const scale = 2 / (Math.min(w, h) - 1)
    for (let j = 0; j < h; j++) {
      const y = (j - (h - 1) / 2) * scale
      for (let i = 0; i < w; i++) {
        const x = (i - (w - 1) / 2) * scale
        data[(j * w + i) * 4 + 3] = flashlightRimAlpha(Math.hypot(x, y), edge)
      }
    }
  } else {
    const scale = 2 / (h - 1)
    for (let j = 0; j < h; j++) {
      const a = flashlightRimAlpha(Math.abs(j - (h - 1) / 2) * scale, edge)
      for (let i = 0; i < w; i++) data[(j * w + i) * 4 + 3] = a
    }
  }
  return data
}
