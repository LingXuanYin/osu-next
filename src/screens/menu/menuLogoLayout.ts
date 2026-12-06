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

// ---- #159：手机视口里按钮系统（搁板、按钮行、logo）的整体缩放 -----------------------------------------------------------------
// 官方手机只许横屏，按钮系统在 1024 宽的排版里照桌面排（`OsuGameAndroid.cs:32`）；本仓的手机视口有两处放不下，各乘一个系数 fit（≤ 1）：
//   - 竖屏：排版宽只有 470 单位上下，Play 态整行（左「返回」160 | 占位 170 | 右 Solo 160 + Roam 140 = 630）放不下，按宽度缩到放得下；
//   - 横屏：排版高只有 470 单位上下，Initial 态 432 单位的 logo 几乎顶满，底部的归属块与提示卡没有地方放。底部让出一条（`landscapeBottomReserveUnits`，
//     归属块与提示卡并排放在里面），按钮系统在剩下的高里居中，logo 缩到这块高的 0.85。
// 只缩按钮系统：归属块与提示卡的字号仍按全局单位（看得清是硬要求），由 `MainMenu.svelte` 另给一个文字单位。官方没有这个系数（偏离登记见 `PRODUCT.md`）。

/** Play 态 logo 的缩放（`ButtonSystem.cs:483` TopLevel 起 0.5）。 */
const TOP_LEVEL_LOGO_SCALE = 0.5
/** 竖屏 Play 态按钮系统左右两侧最宽处（单位）：左「返回」160（140 + 楔形 20），右 Solo 160 + Roam 140。 */
const PORTRAIT_LEFT_UNITS = BUTTON_WIDTH + WEDGE_WIDTH
const PORTRAIT_RIGHT_UNITS = BUTTON_WIDTH + WEDGE_WIDTH + BUTTON_WIDTH
/** 竖屏整行的跨度（单位）：左侧 + Play 态的占位 + 右侧 = 630。 */
export const PORTRAIT_ROW_SPAN_UNITS = PORTRAIT_LEFT_UNITS + facadeWidthFor(MAIN_MENU_LOGO_DIAMETER * TOP_LEVEL_LOGO_SCALE) + PORTRAIT_RIGHT_UNITS
/** 竖屏两侧留的边（单位）：与归属块、提示卡的边距同为 12。 */
export const PORTRAIT_EDGE_UNITS = 12
/** 横屏 Initial 态 logo 的球径占按钮区（排版高减去底部条）高的比例上限。 */
export const LANDSCAPE_LOGO_HEIGHT_RATIO = 0.85

/** 手机上底部文字（归属块、提示卡）的单位下限（px / 单位）：归属块的链接是 12.5 单位字，0.96 让它不小于 12 CSS px（390 宽手机的全局单位只有约 0.82）。 */
export const PHONE_MIN_TEXT_UNIT_PX = 0.96
export function phoneMenuTextUnit(globalUnitPx: number): number {
  return Math.max(globalUnitPx, PHONE_MIN_TEXT_UNIT_PX)
}

/** 横屏底部条的预留高（文字单位）：底边距 12 + 块高 104（归属块的免责句两行、地址两行，与提示卡并排）+ 与按钮系统的间隔 8。 */
const LANDSCAPE_BOTTOM_ROW_UNITS = 12 + 104 + 8
/** 横屏：非官方域名上第三方部署提示与归属块并排（提示较窄，折成五六行，比归属块高一点），预留再加这么多（文字单位）。 */
const LANDSCAPE_THIRD_PARTY_UNITS = 24
/** 竖屏底部的叠放（文字单位）：底边距 12 + 提示卡 64 + 间隔 8 + 归属块 140（免责句两三行、地址四行）+ 与按钮系统的间隔 8。 */
const PORTRAIT_BOTTOM_STACK_UNITS = 12 + 64 + 8 + 140 + 8
/** 竖屏：第三方部署提示（窄，正文折成四五行）。 */
const PORTRAIT_THIRD_PARTY_UNITS = 140
/**
 * 手机上底部元素组（归属块、提示卡）预留的高（文字单位）；桌面 0。按钮区（`MainMenu.svelte` 的 `.mm-area`）的下沿抬到这么高，Initial 态 logo 落在剩下那块的中心，
 * 横屏的缩放系数也按剩下的高算（`menuUnit.ts`）。数值按较长的免责句留了余量，`tests/159b-…` 在竖屏、横屏、第三方域名下用中文与英文核不相交。
 */
export function bottomReserveUnits(layout: 'portrait' | 'landscape' | null, thirdParty: boolean): number {
  if (layout === 'landscape') return LANDSCAPE_BOTTOM_ROW_UNITS + (thirdParty ? LANDSCAPE_THIRD_PARTY_UNITS : 0)
  if (layout === 'portrait') return PORTRAIT_BOTTOM_STACK_UNITS + (thirdParty ? PORTRAIT_THIRD_PARTY_UNITS : 0)
  return 0
}

/** 竖屏按钮行的水平偏移（单位）：让左右最宽处对称地落在屏心两侧（官方 `rowOffsetX` 的 −215 在 470 宽里会把 logo 推出屏外）。 */
export function portraitRowOffsetX(): number {
  return (PORTRAIT_LEFT_UNITS - PORTRAIT_RIGHT_UNITS) / 2
}

/**
 * 按钮系统的缩放系数（纯函数）。`layout` 是手机版式（`shell/phoneLayout.ts`），`widthUnits` / `heightUnits` 是屏幕层排版区的宽高（全局单位）。
 * 桌面（`null`）恒为 1。
 */
export function menuFitFor(layout: 'portrait' | 'landscape' | null, widthUnits: number, heightUnits: number): number {
  if (layout === 'portrait') return Math.min(1, (widthUnits - 2 * PORTRAIT_EDGE_UNITS) / PORTRAIT_ROW_SPAN_UNITS)
  if (layout === 'landscape') return Math.min(1, (LANDSCAPE_LOGO_HEIGHT_RATIO * heightUnits) / MAIN_MENU_LOGO_DIAMETER)
  return 1
}
