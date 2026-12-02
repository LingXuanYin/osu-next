// logo 外圈（`MenuLogo.svelte` 的 `.menu-logo-rim`，启动期副本 `BootPrecompile.svelte` 的 `.logo-rim`）的几何。
//
// 外圈是自绘的实心环，盖住频谱条根部那一带的短条（官方由 `OsuLogo.cs:214` 的 logo 贴图盖住，本仓没有那张贴图，见 `MenuLogo.svelte` 的模板注释）。
// 环从球边向外 `RIM_OUTER` 倍球半径，内缘落在球边里面（`RIM_INNER` < 1）：球边与环的内缘各有一圈抗锯齿的半透明像素，
// 两者恰好重合会在接缝处透出底下的灰条（视觉轮第二轮实测，内缘在球边外 0.4% 时有 2 px 的缝），所以必须让内缘压进球里。

/** 环外缘 = 球半径的倍数。条根一带的短条在球径 405 时约 10 px 高，环宽 ≥ 10 px 才收得住。 */
export const RIM_OUTER = 1.045
/** 环内缘 = 球半径的倍数，< 1：压进球里，盖住球边的抗锯齿像素。 */
export const RIM_INNER = 0.992

export interface RimGeometry {
  /** 环的盒子相对 logo 盒（球径见方）四边外扩的比例（百分数，负值）。 */
  readonly insetPercent: number
  /** 环宽（px，CSS `border-width`）。 */
  readonly borderWidthPx: number
}

/** 球径 `diameter`（px）下的环几何：盒子 = 球径 × `RIM_OUTER`，环宽 = 球半径 × (外 − 内)。 */
export function rimGeometry(diameter: number): RimGeometry {
  return { insetPercent: (-(RIM_OUTER - 1) / 2) * 100, borderWidthPx: (diameter / 2) * (RIM_OUTER - RIM_INNER) }
}
