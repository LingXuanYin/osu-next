// D308：主菜单按钮行里 logo 占位的尺寸与按钮行偏移（纯函数）。
//
// 官方（pinned-b11b274d）：
//   - LogoTrackingContainer.cs:94：facade.SetSize(Logo.SizeForFlow * Logo.Scale.X)，每帧跟着 logo 当前的缩放。
//   - ButtonSystem.cs:134：facade.Scale = 0.74；FlowContainer 排版用带缩放的包围盒，所以流里占的宽是 0.74 倍。
//   - ButtonSystem.cs:72：buttonArea.Flow.Position = (WEDGE_WIDTH × 2 − (BUTTON_WIDTH + SizeForFlow / 4), 0)，
//     SetOsuLogo 时算一次；SizeForFlow 不含 OsuLogo 自己的 Scale（OsuLogo.cs:76），所以是个常量。
//   - OsuLogo.cs:42、:177：圆（本仓叫球）= 流尺寸 × SCALE_ADJUST（0.94）。
//   - OsuLogo.cs:76：SizeForFlow = logo 贴图的 DrawSize（AutoSize）= 贴图边长。本仓的代用值 460（IntroSequence.cs:21 的 logo_size，
//     与选歌页、过渡屏、频谱环同一个数，见 logoVisualiser.ts 的 LOGO_REFERENCE_SIZE）。
// 134：所以 scale 1（Initial，ButtonSystem.cs:474）时球径 = 460 × 0.94 = 432.4 个屏幕单位、流尺寸 = 460；此前写的是球径 200（117 只换了单位，没核基准）。

import { LOGO_REFERENCE_SIZE, LOGO_SCALE_ADJUST } from './logoVisualiser.ts'

/** 主菜单 logo 在 scale 1（Initial）时的球径（屏幕单位）：贴图边长 × 0.94（OsuLogo.cs:42）。占位几何与本文件的流尺寸共用这一个数。 */
export const MAIN_MENU_LOGO_DIAMETER = LOGO_REFERENCE_SIZE * LOGO_SCALE_ADJUST

/** ButtonSystem.cs:38-39。 */
const BUTTON_WIDTH = 140
const WEDGE_WIDTH = 20
/** ButtonSystem.cs:134。 */
const FACADE_SCALE = 0.74

/** OsuLogo.SizeForFlow 的本仓值：scale 1 时 logo 盒的边长（球径 / 0.94 = 460）。 */
export const SIZE_FOR_FLOW = MAIN_MENU_LOGO_DIAMETER / LOGO_SCALE_ADJUST

/** 按钮行里占位的宽（与球径同一单位）：logo 当前球径换回盒边长，再乘 0.74。 */
export function facadeWidthFor(ballDiameter: number): number {
  return (ballDiameter / LOGO_SCALE_ADJUST) * FACADE_SCALE
}

/** 按钮行的水平偏移（屏幕单位，负为向左）：ButtonSystem.cs:72。 */
export function rowOffsetX(): number {
  return WEDGE_WIDTH * 2 - (BUTTON_WIDTH + SIZE_FOR_FLOW / 4)
}
