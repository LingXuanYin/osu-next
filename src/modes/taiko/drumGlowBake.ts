// 18e（D250）：输入鼓面闪光的发光（官方 `ArgonInputDrum` 的 `Glow` 边缘效果）——径向烘焙。
//
// 官方（`pinned-b11b274d` / framework `2026.629.0`）：`EdgeEffectParameters { Type = Glow, Radius = 50, Colour = … }`（`ArgonInputDrum.cs:162-165,184-187`）；
// framework 的 Glow 加色混合（`CompositeDrawable.DrawNode.cs:140`），离圆边距离 d 处 alpha = `(1 − d / Radius)²`（`:134-135` 线性混合区 + `AlphaExponent = 2`；`sh_Masking.h:110`），
// 圆内不挖空（`Hollow` 缺省 false）。
//
// 本仓此前用 33 层同心加色圆叠这条曲线：每一层单独在 RGBA8 帧缓冲里四舍五入，外圈的层每层只贡献不到 0.5 级就整层丢掉——2026-10-21 在真机（D3D11）上读到发光比官方曲线暗
// 约 20%（蓝通道离边 2 px 处少 16 级），并且在 80% 半径处就截断为 0；对比度放大 6 倍的差分图里能看到一圈圈台阶。改成一张烘焙好的径向纹理 + 一次加色混合：
// 纹理里存归一化的 alpha 曲线（预乘白，RGBA 四通道同值），精灵用 `tint` 给颜色、用 `alpha` 给发光不透明度，一次混合只舍入一次。
//
// 纹理是形状无关的比例图：归一化半径 ρ = 离圆心距离 / (圆半径 + 发光半径)；圆半径 / 发光半径 = 90 / 50（咔）与 63 / 50（咚）两个固定比例（都以鼓面局部单位计），
// 所以每个比例烘一张，随视口缩放只改精灵尺寸，不重烘。

/** 纹理边长（纹素，正方形）。曲线过渡段在 256 的 1/4 以上（咔 46 纹素、咚 57 纹素），双线性采样足够平滑。 */
export const DRUM_GLOW_TEXELS = 256

/**
 * 归一化 alpha 曲线：ρ ≤ plateau（圆内，含圆边）= 1；plateau < ρ < 1 时 = `(1 − (ρ − plateau) / (1 − plateau))²`；ρ ≥ 1 = 0。
 * `plateau = 圆半径 / (圆半径 + 发光半径)`。
 */
export function drumGlowProfile(rho: number, plateau: number): number {
  if (rho <= plateau) return 1
  if (rho >= 1) return 0
  const t = (rho - plateau) / (1 - plateau)
  return (1 - t) * (1 - t)
}

/** 烘焙：`texels × texels` 的 RGBA8，预乘白（R = G = B = A = round(255 × 曲线)）。纹素中心在 `(i + 0.5) / texels`，精灵铺满 `[−(R+G), +(R+G)]`。 */
export function bakeDrumGlow(plateau: number, texels: number = DRUM_GLOW_TEXELS): Uint8Array {
  const out = new Uint8Array(texels * texels * 4)
  for (let y = 0; y < texels; y++) {
    const dy = ((y + 0.5) / texels) * 2 - 1
    for (let x = 0; x < texels; x++) {
      const dx = ((x + 0.5) / texels) * 2 - 1
      const v = Math.round(255 * drumGlowProfile(Math.hypot(dx, dy), plateau))
      const o = (y * texels + x) * 4
      out[o] = v
      out[o + 1] = v
      out[o + 2] = v
      out[o + 3] = v
    }
  }
  return out
}
