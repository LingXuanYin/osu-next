// D308：主菜单按钮行里 logo 占位的尺寸与按钮行偏移（纯函数）。
//
// 官方（pinned-b11b274d）：
//   - LogoTrackingContainer.cs:94：facade.SetSize(Logo.SizeForFlow * Logo.Scale.X)，每帧跟着 logo 当前的缩放。
//   - ButtonSystem.cs:134：facade.Scale = 0.74；FlowContainer 排版用带缩放的包围盒，所以流里占的宽是 0.74 倍。
//   - ButtonSystem.cs:72：buttonArea.Flow.Position = (WEDGE_WIDTH × 2 − (BUTTON_WIDTH + SizeForFlow / 4), 0)，
//     SetOsuLogo 时算一次；SizeForFlow 不含 OsuLogo 自己的 Scale（OsuLogo.cs:76），所以是个常量。
//   - OsuLogo.cs:42、:177：圆（本仓叫球）= 流尺寸 × SCALE_ADJUST（0.94）。
// 本仓 logo 在 scale 1 时球径是 MAIN_MENU_LOGO_DIAMETER（200），所以流尺寸 = 200 / 0.94。

import { LOGO_SCALE_ADJUST } from './logoVisualiser.ts'

/** 主菜单 logo 在 scale 1（Initial）时的球径（px）：占位几何、外发光的换算比例与本文件的流尺寸共用这一个数。 */
export const MAIN_MENU_LOGO_DIAMETER = 200

/** ButtonSystem.cs:38-39。 */
const BUTTON_WIDTH = 140
const WEDGE_WIDTH = 20
/** ButtonSystem.cs:134。 */
const FACADE_SCALE = 0.74

/** OsuLogo.SizeForFlow 的本仓值：scale 1 时 logo 盒的边长（球径 / 0.94）。 */
export const SIZE_FOR_FLOW = MAIN_MENU_LOGO_DIAMETER / LOGO_SCALE_ADJUST

/** 按钮行里占位的宽（CSS px）：logo 当前球径换回盒边长，再乘 0.74。 */
export function facadeWidthFor(ballDiameter: number): number {
  return (ballDiameter / LOGO_SCALE_ADJUST) * FACADE_SCALE
}

/** 按钮行的水平偏移（CSS px，负为向左）：ButtonSystem.cs:72。 */
export function rowOffsetX(): number {
  return WEDGE_WIDTH * 2 - (BUTTON_WIDTH + SIZE_FOR_FLOW / 4)
}
