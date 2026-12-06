// 43c 号追加票：选歌页「工具栏 / 三列 / 页脚」骨架的几何——官方缩放链与闭式集中在这一处。
//
// 官方选歌页活在**两层**缩放空间里（逐行亲验，出处见各常数）：
//   外层 `ScalingContainer(Everything)`（`osu.Game/OsuGame.cs:942` → `Graphics/Containers/ScalingContainer.cs:86`
//   → framework `DrawSizePreservingFillContainer.cs:47-70`，`Strategy` 默认 `Minimum`、目标 `OsuGame.cs:940` 1024×768）
//   给出 s1 = min(W/1024, H/768)；工具栏（`Overlays/Toolbar/Toolbar.cs:26` HEIGHT 40，在外层空间）由
//   `OsuGame.cs:1722` 的 `ScreenOffsetContainer.Padding.Top = toolbarOffset`（`:183` = 0 + 40）在**外层**扣掉
//   （framework `CompositeDrawable.cs:1688` `ChildSize`），屏幕栈所在的内层 `ScalingContainer(ExcludeOverlays)`
//   （`OsuGame.cs:1108`）再按扣除后的 ChildSize **重新归一**：s2 = min((W/s1)/1024, (H/s1 − 40)/768)。
//   `SongSelect`（`Screens/Select/SongSelect.cs`）、页脚（`OsuGame.cs:1125-1130`）、logo（`:1117`）都在内层空间。
//   ⇒ 1 个选歌页单位 = u = s1·s2 px = min(W/1024, (H − 40·s1)/768)（两种受限情形逐一验过，见 `songSelectLayout.test.mts`）。
//
// 这里的 W/H 是**浏览器视口**（CSS px）。公式里的 40 是官方工具栏的 40 个外层单位（= 40·s1 px）。46c 起本仓工具栏同样是
// 40·s1（`src/app.css` 的 `--toolbar-height: calc(var(--s1) * 40)`，推翻 43b 的「工具栏不缩放」取舍），列的纵向起点取工具栏底，与官方一致。
//
// 43g：轮播滚动几何（官方 `osu.Game/Graphics/Carousel/Carousel.cs` 等，pinned-b11b274d；完整规则表随 43g 关票报告入库）
//   vhh        `:963` (DrawHeight + BleedBottom + BleedTop)/2；`Screens/Select/SongSelect.cs:188,269-270,276-277` ⇒ 选歌页高/2
//   首部       `:858`（及 `:389`）首项 y = vhh ⇒ 首项顶在居中线下方 BleedTop（136 单位）
//   尾部       `:897` SetLayoutHeight(yPos + vhh)
//   居中       `:1014-1020` ScrollTo(target − vhh + BleedTop)，target = 选中项中心（`:890`、`:1026`）；
//              `Screens/Select/BeatmapCarousel.cs:684-701` 选中项被筛掉时回落到同集合、再到所在分组（取那一项的顶）
//   动画/立即  `:167-174` 待办请求里「立即」不被「动画」覆盖；动画 = framework `ScrollContainer.cs:474,555` 指数逼近，
//              `DistanceDecayJump = 0.01`/ms（`:110`）；立即 = `:483` 直接到位
//   触发       `:418` 筛选完成后（立即，仅当不是用户在滚：`Graphics/Containers/UserTrackingScrollContainer.cs:40-64`）；
//              `:970` 选中变化 / 点击已选项（`:124,138,157`）、尺寸变化（`:1170`）后（动画，不看用户在滚）；
//              `SongSelect.cs:230` 鼠标进入左列区域（`LeftSideInteractionContainer.cs:41-56`，左列减右侧 40 单位）（动画）；
//              `:673,687,708` 翻页 / 首尾键遍历——本仓选歌页没有键盘遍历，无对应
//   横向偏移   `:999` 每帧 panel.X = GetPanelXOffset；`:1028-1034` dist = |面板中心 − 居中线| / vhh；
//              `:1044-1050` offsetX = (3 − √max(0, 9 − dist²))·vhh；`BeatmapCarousel.cs:767-770` 给非选中项再加
//              selectionFocusOffset，它只在 `VisuallyFocusSelected`（`SongSelect.cs:693` 选歌页被挂起时为真、`:717` 回到选歌页时为假）
//              期间向 300 逼近（`:764`）。129 起选歌页挂起而不卸载，251 照官方实现：让开量在 `SongSelect.svelte` 的 `panelTransform` 里加到非选中面板上。
//   43n        `:902` OffsetScrollPosition、`:997` 面板 Y 阻尼、`BeatmapCarousel.cs:66-93` 面板间距（`panelSpacingUnits`）、`Panel.cs:320-336` 选中态整块横移（`panelXOffsetUnits`）：
//              间距并进内容坐标（`carouselLayout` 的 `gap`），横移与弧形偏移叠加成一条 translate；阻尼与滚动平移在 `songSelectPanelDamping.ts`。
//   43o        面板高度不再统一：分组 54 / 集合 72 / 集内难度 45 / 单独难度 72（`PANEL_UNITS`）。内容坐标 = 各项高度（加 43n 的间距）的前缀和，
//              `carouselLayout` 是全仓唯一一份，43n 只需要填它的 `gap` 回调。
//              滚动目标：官方基类取键盘选中项的 `y + DrawHeight/2`（`Carousel.cs:1026`）；键盘选中项不在表里时回落到展开的集合、再到展开的分组，
//              取那一项的**顶**（`BeatmapCarousel.cs:684-704`）。「滚动焦点」与回落规则在 `songSelectCarousel.ts`，这里只负责把项下标换成 scrollTop。

import { LOGO_REFERENCE_SIZE, LOGO_SCALE_ADJUST } from './menu/logoVisualiser.ts'
import { OFFICIAL_TOOLBAR_UNITS, TARGET_DRAW_HEIGHT, TARGET_DRAW_WIDTH, isPhoneViewport, screenUnits, targetDrawSize } from '../design/screenUnits.ts'

// 三个常量定义在 design/screenUnits.ts（那边不能反向 import 本文件），这里重新导出，导出名不变。
export { OFFICIAL_TOOLBAR_UNITS, TARGET_DRAW_HEIGHT, TARGET_DRAW_WIDTH }
/** 列宽：`SongSelect.cs:413` 左 `Relative 0.5, maxSize: 700 + bonus*100`；`:415` 右 `Relative 0.5, minSize: 500,
 *  maxSize: 700 + bonus*300`；`:409` `bonus = Math.Max(0, DrawWidth / DrawHeight - 2f)`。framework
 *  `GridContainer.cs:270-271` 先算 `0.5 × span`、`:310` 再 `Math.Clamp`；中列 `:414` `new Dimension()` = Distributed。 */
export const COLUMN_RELATIVE = 0.5
export const COLUMN_MAX_UNITS = 700
export const LEFT_BONUS_UNITS = 100
export const RIGHT_MIN_UNITS = 500
export const RIGHT_BONUS_UNITS = 300
export const WIDESCREEN_ASPECT = 2
/** 页脚高：`Screens/Footer/ScreenFooter.cs:39` `HEIGHT = 50`；列在其上方结束：`SongSelect.cs:188`
 *  `mainContent.Padding.Bottom = ScreenFooter.HEIGHT`。 */
export const FOOTER_HEIGHT_UNITS = 50
/** 轮播容器的上下内边距里的「5」：`SongSelect.cs:269` `Top = FilterControl.HEIGHT_FROM_SCREEN_TOP + 5`、`:270`
 *  `Bottom = 5`。⚠️ 官方轮播顶是**常数** 131 + 5 = 136 单位（`FilterControl.cs:38`），与筛选栏实际高度无关；
 *  本仓「列表原位（136 起是占位盒）顶 = 筛选栏底 + 5u」是**结构类比**，不是官方规则。底部的 5 则是原样照搬。 */
export const CAROUSEL_GAP_UNITS = 5
/** `Screens/Select/FilterControl.cs:38` `HEIGHT_FROM_SCREEN_TOP = 141 - corner_radius`、`:40` `corner_radius = 10`。
 *  vhh 的闭式里它会消掉（见 `carouselVisibleHalfHeightPx`）；出血 `CAROUSEL_BLEED_TOP_UNITS` 用它。 */
export const FILTER_HEIGHT_FROM_SCREEN_TOP_UNITS = 141 - 10
/** 轮播出血：`SongSelect.cs:276` `BleedTop = FilterControl.HEIGHT_FROM_SCREEN_TOP + 5` = 136；
 *  `:277` `BleedBottom = ScreenFooter.HEIGHT + 5` = 55。 */
export const CAROUSEL_BLEED_TOP_UNITS = FILTER_HEIGHT_FROM_SCREEN_TOP_UNITS + CAROUSEL_GAP_UNITS
export const CAROUSEL_BLEED_BOTTOM_UNITS = FOOTER_HEIGHT_UNITS + CAROUSEL_GAP_UNITS
/** 轮播里四种面板：分组标题、集合面板、集合内的难度面板、单独成行的难度面板（官方 `BeatmapCarouselFilterGrouping.cs:84,113,126`）。 */
export type PanelKind = 'group' | 'set' | 'beatmap' | 'standalone'

/** `Graphics/Carousel/CarouselItem.cs:14` `DEFAULT_HEIGHT = 45`。 */
export const CAROUSEL_DEFAULT_HEIGHT_UNITS = 45

/** 各面板高度（单位）：分组 `Screens/Select/PanelGroup.cs:29` 45 × 1.2 = 54；集合 `PanelBeatmapSet.cs:39` 45 × 1.6 = 72；
 *  集内难度 `PanelBeatmap.cs:36` 45；单独难度 `PanelBeatmapStandalone.cs:32` 45 × 1.6 = 72。
 *  43g 曾把分组标题也定成 72（单一行高，D74 尾注「随 D108 / 43o 重审」），43o 起改回官方的 54。 */
export const PANEL_UNITS: Readonly<Record<PanelKind, number>> = {
  group: CAROUSEL_DEFAULT_HEIGHT_UNITS * 1.2,
  set: CAROUSEL_DEFAULT_HEIGHT_UNITS * 1.6,
  beatmap: CAROUSEL_DEFAULT_HEIGHT_UNITS,
  standalone: CAROUSEL_DEFAULT_HEIGHT_UNITS * 1.6,
}

/** `Screens/Select/BeatmapCarousel.cs:53` `SPACING = 3`。 */
export const CAROUSEL_SPACING_UNITS = 3
/** `Screens/Select/Panel.cs:23` `CORNER_RADIUS = 10`：`TopLevelContent.X = CORNER_RADIUS`（`:107`）。 */
export const PANEL_CORNER_UNITS = 10
/** `Panel.cs:33` `active_x_offset = 25`。 */
export const PANEL_ACTIVE_X_UNITS = 25
/** 各面板自己的 `PanelXOffset`（`Panel.cs:30` 缺省 0）：分组标题没设（0）；集合面板 `PanelBeatmapSet.cs:86`；单独难度 `PanelBeatmapStandalone.cs:78`；集内难度 `PanelBeatmap.cs:74`。 */
export const PANEL_X_OFFSET_UNITS: Readonly<Record<PanelKind, number>> = { group: 0, set: 20, standalone: 20, beatmap: 60 }

/** 面板的三个状态位（官方 `Panel.Selected` / `Expanded` / `KeyboardSelected`，`Panel.cs:386-388`）。 */
export interface PanelState {
  readonly selected: boolean
  readonly expanded: boolean
  readonly keyboardSelected: boolean
}

/**
 * 官方 `Panel.updateXOffset`（`Panel.cs:320-336`）算出的面板横向位置（单位）：
 *   x = PanelXOffset + CORNER_RADIUS；未展开且未选中时，难度面板（`PanelBeatmap` / `PanelBeatmapStandalone`）再加 2 × 25，其他面板加 4 × 25；
 *   不是键盘选中项再加 25。之后 `TopLevelContent.MoveToX(x, 400 ms, OutQuint)`（`:335`）——**整块平移**，右缘随之移出右侧。
 * 与弧形偏移（`carouselPanelXOffset`）相加才是面板在滚动口里的实际位置。
 */
export function panelXOffsetUnits(kind: PanelKind, state: PanelState): number {
  let x = PANEL_X_OFFSET_UNITS[kind] + PANEL_CORNER_UNITS
  if (!state.expanded && !state.selected) x += PANEL_ACTIVE_X_UNITS * (kind === 'beatmap' || kind === 'standalone' ? 2 : 4)
  if (!state.keyboardSelected) x += PANEL_ACTIVE_X_UNITS
  return x
}

/** 这种面板在所有状态下的最大横向偏移（单位）= 未展开、未选中、不是键盘选中。面板内容（省略号的右缘）要给它留出右侧空间。 */
export function panelMaxXOffsetUnits(kind: PanelKind): number {
  return panelXOffsetUnits(kind, { selected: false, expanded: false, keyboardSelected: false })
}

/** `panelSpacingUnits` 要看的面板信息。`expanded` 是官方 `CarouselItem.IsExpanded`（集合面板展开、分组标题展开）；`selected` 是 `CurrentSelectionItem`（选中的难度面板）。 */
export interface SpacingPanel {
  readonly kind: PanelKind
  readonly expanded: boolean
  readonly selected: boolean
}

/**
 * 官方 `BeatmapCarousel.GetSpacingBetweenPanels(top, bottom)`（`BeatmapCarousel.cs:66-93`）：相邻两个可见面板之间的间距（单位，负数 = 重叠）。
 *   恰有一个是分组标题 ⇒ 2 × SPACING；
 *   难度按谱面集聚在一起（`BeatmapSetsGroupedTogether`）：下方是展开的集合面板 ⇒ 2 × SPACING；上方是难度、下方是集合面板 ⇒ 2 × SPACING；二者之一是难度面板 ⇒ SPACING；
 *   难度各自独立成面板：上或下是当前选中项 ⇒ 2 × SPACING；
 *   其余 ⇒ −SPACING。
 */
export function panelSpacingUnits(top: SpacingPanel, bottom: SpacingPanel, setsTogether: boolean): number {
  const S = CAROUSEL_SPACING_UNITS
  if ((top.kind === 'group') !== (bottom.kind === 'group')) return S * 2
  const isDiff = (k: PanelKind) => k === 'beatmap' || k === 'standalone'
  if (setsTogether) {
    if (bottom.kind === 'set' && bottom.expanded) return S * 2
    if (isDiff(top.kind) && bottom.kind === 'set') return S * 2
    if (isDiff(top.kind) || isDiff(bottom.kind)) return S
  } else if (top.selected || bottom.selected) {
    return S * 2
  }
  return -S
}

/** 最高的面板（72 单位）。43g 的两道夹取以它为准：居中线上任意一种面板都要整块可见。 */
export const CAROUSEL_ROW_UNITS = Math.max(...Object.values(PANEL_UNITS))
/** `Graphics/Carousel/Carousel.cs:1047` `circle_radius = 3`（轮播「绕圆」的半径，以 vhh 为单位）。 */
export const CAROUSEL_CIRCLE_RADIUS = 3
/** 筛选栏内行距 / 行内间距：`FilterControl.cs:121` `Spacing = (0, 5)`、`:178/:180` `Absolute, 5`；
 *  搜索框顶 = 选歌页顶 + 5（`:93` `Margin.Top = -10` + `:113` `Padding.Top = 10 + 5`）。 */
export const FILTER_SPACING_UNITS = 5
/** `OsuGame.SCREEN_EDGE_MARGIN = 12`（`OsuGame.cs:118`）；楔形内容边距 = 20（出血）+ 12（`SongSelect.cs:81-82`）。 */
export const SCREEN_EDGE_MARGIN_UNITS = 12
/** `SongSelect.cs:78` `logo_scale = 0.4f`（`:785` `logo.ScaleTo(logo_scale, …)`）。 */
export const LOGO_SCALE = 0.4
/** logo 跟踪点：`ScreenFooter.cs:143-145` facade `Anchor = BottomRight; Origin = Centre; Position = (-76, -36)`；
 *  `Graphics/Containers/LogoTrackingContainer.cs:77-80` 跟踪 facade 的**中心**。 */
export const LOGO_FACADE_FROM_RIGHT_UNITS = 76
export const LOGO_FACADE_FROM_BOTTOM_UNITS = 36
/** 球径（单位）= 贴图边长 × `OsuLogo.SCALE_ADJUST`（`Screens/Menu/OsuLogo.cs:42`，圆在 `:177` 按它缩放）× `logo_scale`。
 *  ⚠️ **贴图边长不在代码里，不可核验**：`OsuLogo.cs:285` 取 `textures.Get(@"Menu/logo")`，尺寸是资源属性。
 *  这里沿用本仓 `LOGO_REFERENCE_SIZE = 460`（`menu/logoVisualiser.ts`，出处 `IntroSequence.cs:21` `logo_size = 460`，
 *  官方自注「should probably be 480」）作代用值；若实际是 480，球径偏小 4.3%（480/460 − 1）。
 *  `tests/43c-songselect-columns.spec.ts` 与 `tests/05b-menu-kiai-visualiser.spec.ts` 用同一代用值。 */
export const LOGO_BALL_UNITS = LOGO_SCALE * LOGO_SCALE_ADJUST * LOGO_REFERENCE_SIZE
/** 页脚按钮槽：`ScreenFooter.cs:93` 左内边距 = `OsuGame.SCREEN_EDGE_MARGIN`(12) + `ScreenBackButton.BUTTON_WIDTH`
 *  (240，`ScreenBackButton.cs:20`) + `padding`(60，`ScreenFooter.cs:41`) = 312；`:103-111` 按钮流左下锚、
 *  `Y = CORNER_RADIUS`(10)、横向间距 7；`ScreenFooterButton.cs:29-32,105` 每个按钮 116 × 75、圆角 10。
 *  ⇒ 第 i 槽左缘 = 312 + 123i，按钮底在屏幕底下方 10、可见部分高 65（比页脚高出 15）。
 *  返回按钮（`ScreenFooter.cs:122-128`）43c 当时没做（DEBTS D67 → 43d）；**43d 已交付**选歌页页脚
 *  的 Back（`SongSelect.svelte` 的 `handleFooterBack`，含 Esc）与 logo 上的 Start
 *  （`MenuLogo disabled={!canStartSelected}`），槽位与这里给的几何一致。 */
export const FOOTER_SLOT_X0_UNITS = 12 + 240 + 60
export const FOOTER_BUTTON_WIDTH_UNITS = 116
export const FOOTER_BUTTON_SPACING_UNITS = 7
export const FOOTER_BUTTON_HEIGHT_UNITS = 75
export const FOOTER_BUTTON_HIDDEN_UNITS = 10
export const FOOTER_BUTTON_RADIUS_UNITS = 10

export interface OfficialChain {
  s1: number
  s2: number
  /** px / 选歌页单位（= s1·s2） */
  u: number
  /** 选歌页 DrawWidth / DrawHeight（单位） */
  drawWidth: number
  drawHeight: number
  bonus: number
  /** 三列宽（px） */
  left: number
  middle: number
  right: number
}

/** 官方链逐步复现（单测的 oracle；产品走下面的闭式）。 */
export function officialChain(viewportW: number, viewportH: number): OfficialChain {
  // #159：两层容器的目标尺寸都是 `ScalingContainerTargetDrawSize`（`ScalingContainer.cs:121`）；手机视口换成移动端的目标（`targetDrawSize`）。
  const target = targetDrawSize(viewportW, viewportH)
  const s1 = Math.min(viewportW / target.w, viewportH / target.h)
  const childW = viewportW / s1
  const childH = viewportH / s1 - OFFICIAL_TOOLBAR_UNITS
  const s2 = Math.min(childW / target.w, childH / target.h)
  const drawWidth = childW / s2
  const drawHeight = childH / s2
  const bonus = Math.max(0, drawWidth / drawHeight - WIDESCREEN_ASPECT)
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)
  const leftU = clamp(COLUMN_RELATIVE * drawWidth, 0, COLUMN_MAX_UNITS + bonus * LEFT_BONUS_UNITS)
  const rightU = clamp(COLUMN_RELATIVE * drawWidth, RIGHT_MIN_UNITS, COLUMN_MAX_UNITS + bonus * RIGHT_BONUS_UNITS)
  const middleU = Math.max(0, drawWidth - leftU - rightU)
  const u = s1 * s2
  // 轮播 visibleHalfHeight 的逐项相加版本只在单测里（`songSelectLayout.test.mts`）：产品代码里 vhh 只有一处，
  // 即 `songSelectMetrics` 的 `carouselVisibleHalfHeightPx`（43g 验收：不得出现两份 vhh）。
  return { s1, s2, u, drawWidth, drawHeight, bonus, left: leftU * u, middle: middleU * u, right: rightU * u }
}

export interface SongSelectMetrics {
  /** px / 选歌页单位 */
  u: number
  /** bonus × u（px）——只用长度表达，两种受限情形都精确（推导见单测头注释） */
  bonusU: number
  leftMaxPx: number
  rightMinPx: number
  rightMaxPx: number
  footerPx: number
  carouselGapPx: number
  filterSpacingPx: number
  edgePx: number
  logoDiameterPx: number
  /** facade 中心到视口右缘 / 底缘的距离（px） */
  logoCentreFromRightPx: number
  logoCentreFromBottomPx: number
  footerSlotX0Px: number
  footerSlotStepPx: number
  footerButtonWidthPx: number
  footerButtonVisibleHeightPx: number
  footerButtonRadiusPx: number
  /** 官方轮播的 `visibleHalfHeight`（px）。**全仓唯一的一份 vhh**：首部留白、居中线、末尾留白、横向偏移都从它推出，
   *  见 `carouselGeometry`；推导见 `songSelectMetrics` 里的注释。 */
  carouselVisibleHalfHeightPx: number
}

/** 闭式（产品用）：u = min(W/1024, (H − 40·s1)/768)，bonus·u = max(0, W/768 − 2u)。 */
export function songSelectMetrics(viewportW: number, viewportH: number): SongSelectMetrics {
  const { s1, u } = screenUnits(viewportW, viewportH)
  // #159：手机视口不是按高度受限的 1024×768，闭式 W/768 不成立；用一般式 bonus·u = (排版宽 / 排版高 − 2)·u = W·u/(H − 40·s1) − 2u。
  const bonusU = isPhoneViewport(viewportW, viewportH)
    ? Math.max(0, (viewportW * u) / (viewportH - OFFICIAL_TOOLBAR_UNITS * s1) - WIDESCREEN_ASPECT * u)
    : Math.max(0, viewportW / TARGET_DRAW_HEIGHT - WIDESCREEN_ASPECT * u)
  return {
    u,
    bonusU,
    leftMaxPx: COLUMN_MAX_UNITS * u + LEFT_BONUS_UNITS * bonusU,
    rightMinPx: RIGHT_MIN_UNITS * u,
    rightMaxPx: COLUMN_MAX_UNITS * u + RIGHT_BONUS_UNITS * bonusU,
    footerPx: FOOTER_HEIGHT_UNITS * u,
    carouselGapPx: CAROUSEL_GAP_UNITS * u,
    filterSpacingPx: FILTER_SPACING_UNITS * u,
    edgePx: SCREEN_EDGE_MARGIN_UNITS * u,
    logoDiameterPx: LOGO_BALL_UNITS * u,
    logoCentreFromRightPx: LOGO_FACADE_FROM_RIGHT_UNITS * u,
    logoCentreFromBottomPx: LOGO_FACADE_FROM_BOTTOM_UNITS * u,
    footerSlotX0Px: FOOTER_SLOT_X0_UNITS * u,
    footerSlotStepPx: (FOOTER_BUTTON_WIDTH_UNITS + FOOTER_BUTTON_SPACING_UNITS) * u,
    footerButtonWidthPx: FOOTER_BUTTON_WIDTH_UNITS * u,
    footerButtonVisibleHeightPx: (FOOTER_BUTTON_HEIGHT_UNITS - FOOTER_BUTTON_HIDDEN_UNITS) * u,
    footerButtonRadiusPx: FOOTER_BUTTON_RADIUS_UNITS * u,
    // 官方（pinned-b11b274d）`Graphics/Carousel/Carousel.cs:963` visibleHalfHeight = (DrawHeight + BleedBottom + BleedTop) / 2，
    // DrawHeight 是轮播盒高。`Screens/Select/SongSelect.cs:269-270,276-277` 的 BleedTop 恰等于上内边距（都是
    // `HEIGHT_FROM_SCREEN_TOP + 5`），BleedBottom = 50 + 5 = 下内边距 5 + 页脚 50（`:188`）⇒ 轮播盒 + 两段出血 = 选歌页
    // DrawHeight（单位）⇒ visibleHalfHeight = 选歌页高 / 2，换成 px：(DrawHeight·u) / 2 = (H − 40·s1) / 2。
    // 逐项相加的版本在 `songSelectLayout.test.mts`（单测的 oracle），扫描比对两者。
    carouselVisibleHalfHeightPx: (viewportH - OFFICIAL_TOOLBAR_UNITS * s1) / 2,
  }
}

/** Chromium 的布局单位是 1/64 CSS px（LayoutUnit）。列表里每一段高度（首部留白、行、spacer、尾部留白）都先量化到它，
 *  这样 JS 算的内容坐标 = 浏览器排出来的内容坐标，行数再多也不会逐行累积误差（D74：行高不再是整数 px）。 */
export function layoutPx(v: number): number {
  return Math.round(v * 64) / 64
}

export interface CarouselGeometry {
  /** 官方 visibleHalfHeight（px），= `SongSelectMetrics.carouselVisibleHalfHeightPx` */
  vhh: number
  /** 各种面板的高（px，已量化）：`PANEL_UNITS` × u。内容坐标的前缀和（`carouselLayout`）用它。 */
  panelHeights: Readonly<Record<PanelKind, number>>
  /** 最高面板的高（px，已量化）：72 单位 × u。居中线的夹取以它为准——居中线上无论落着哪一种面板都整块可见 */
  rowHeight: number
  /** 居中线在滚动口本地坐标里的 y（px，已量化）：选中项中心滚到这里 */
  centre: number
  /** 首部留白（px，已量化）：第一项顶在内容坐标里的 y */
  head: number
  /** 尾部留白（px，已量化）：最后一项之后的可滚动内容 */
  tail: number
  /** 输入：列表滚动口高（px） */
  scrollport: number
}

/** 43g 的统一滚动几何，43o 起面板高度按种类变。输入：选歌页度量（u 与 vhh）、列表滚动元素的实际高（`clientHeight`）、
 *  以及**最后一项的面板种类**（可选，缺省按最高的面板算）。
 *
 *  136 起滚动元素带出血（官方 `SongSelect.cs:276-277` `BleedTop` / `BleedBottom`，`Carousel.cs:318` 滚动容器不裁剪）：它上伸到选歌页顶、
 *  下伸到屏幕底，面板滑到筛选栏的楔形底下面、页脚后面；原来的位置（官方的轮播盒）留一个占位盒（`SongSelect.svelte` 的 `.ss-list-box`）。
 *  于是滚动元素 = 官方「可见区」= 轮播盒 + 两段出血 = 整个选歌页 [屏幕底 − 2·vhh, 屏幕底]，**底边对齐**屏幕底：
 *  - 居中线（选中项落点）在滚动元素本地坐标里是 `滚动口高 − vhh`（滚动口高 = 2·vhh，居中线 = vhh，选歌页正中）；
 *  - 首项顶在居中线下方 BleedTop（`Carousel.cs:858` 首项 y = vhh，`:1017` 居中时项落在可见区的 vhh 处）⇒ 首部留白 = 居中线 + BleedTop；
 *  - 官方可滚范围 = 内容高 (vhh + 总高 + vhh，`:858,897`) − 轮播盒高 (2·vhh − BleedTop − BleedBottom) = 总高 + BleedTop + BleedBottom；
 *    本仓 = 首部 + 总高 + 尾部 − 滚动口高 ⇒ 尾部留白 = vhh + BleedBottom（滚到底时末项底停在居中线上方 BleedBottom，与官方同一屏幕 y）。
 *  滚动位置因此逐值等于官方 `Scroll.Current`（`carouselScrollTarget`、`songSelectTraversal.ts` 的 `displayRange` 都靠这一条）。
 *  （136 之前滚动元素是轮播盒本身，底 = 屏幕底 − BleedBottom，居中线写成 `滚动口高 + BleedBottom − vhh`、尾部 = vhh；屏幕上的落点与现在相同。）
 *
 *  本仓自定的两道夹取（官方没有对应；只在视口比最高面板矮、滚动口装不下一整块面板与它的居中位置时起作用）：
 *  - 居中线夹在 [最高面板/2, 滚动口高 − 最高面板/2]：官方中心落到滚动口外时，选中项停在最近的、整块可见的位置；
 *  - 尾部留白夹在 [0, 滚动口高 − 末项高]（43c 原有，43o 起用**末项自己的高**）：滚到底时末项整块可见。
 *  两道夹取合起来保证「每一项都能滚到居中线」：target(末项) = head + top(末项) + h/2 − centre ≤ 最大滚动量
 *  ⟺ tail ≥ 滚动口高 − centre − h/2（h = 末项高）。居中线夹在下沿（centre = 最高面板/2）时，tail = 滚动口高 − h 仍满足
 *  （最高面板/2 ≥ h/2）；若尾部留白仍按最高面板算，末项比最高面板矮时这一条会差 (最高 − h)/2，所以尾部留白要看末项种类。
 *  未夹取时 tail = vhh + BleedBottom ≥ vhh − h/2 = 滚动口高 − centre − h/2，同样满足。
 *  （其余各项的 target 都小于末项的：target(末) − target(i) ≥ (h_i + h_末)/2 > 0。单测扫描验证。）五档视口下两道夹取都不触发。 */
export function carouselGeometry(m: SongSelectMetrics, scrollportHeightPx: number, lastKind?: PanelKind): CarouselGeometry {
  const vhh = m.carouselVisibleHalfHeightPx
  const panelHeights = {
    group: layoutPx(PANEL_UNITS.group * m.u),
    set: layoutPx(PANEL_UNITS.set * m.u),
    beatmap: layoutPx(PANEL_UNITS.beatmap * m.u),
    standalone: layoutPx(PANEL_UNITS.standalone * m.u),
  }
  const rowHeight = layoutPx(CAROUSEL_ROW_UNITS * m.u)
  const lastHeight = lastKind === undefined ? rowHeight : panelHeights[lastKind]
  const officialCentre = scrollportHeightPx - vhh
  const centre = layoutPx(Math.max(rowHeight / 2, Math.min(officialCentre, scrollportHeightPx - rowHeight / 2)))
  const head = layoutPx(centre + CAROUSEL_BLEED_TOP_UNITS * m.u)
  const tail = layoutPx(Math.max(0, Math.min(vhh + CAROUSEL_BLEED_BOTTOM_UNITS * m.u, scrollportHeightPx - lastHeight)))
  return { vhh, panelHeights, rowHeight, centre, head, tail, scrollport: scrollportHeightPx }
}

/** 一张可见项列表的内容坐标（相对 `head` 之后，即第一项的顶 = 0）。全仓唯一一份：滚动目标、虚拟列表、横向偏移都读它。
 *  `gaps[i]` 是第 i 项**之前**的间距（`gaps[0] = 0`）——43n 的面板间距（D107）填 `gap` 回调，不用动这里的结构。 */
export interface CarouselLayout {
  readonly count: number
  /** 第 i 项的顶（px，已量化）= 前面各项高度与间距之和 */
  readonly tops: Float64Array
  readonly heights: Float64Array
  readonly gaps: Float64Array
  /** 最后一项的底（空表为 0）；内容总高 = head + total + tail */
  readonly total: number
}

/** 前缀和。每个高度与间距先过 `layoutPx`（1/64 px），再做加法——量化后的数相加仍是 1/64 的整数倍，双精度下无舍入误差，
 *  所以 JS 的 tops 逐位等于 Chromium 排出来的坐标（不会随项数累积）。
 *  `gap(index)` 返回第 `index`（≥ 1）项之前的间距（px），缺省 0。 */
export function carouselLayout(
  g: Pick<CarouselGeometry, 'panelHeights'>,
  kinds: readonly PanelKind[],
  gap?: (index: number) => number,
): CarouselLayout {
  const count = kinds.length
  const tops = new Float64Array(count)
  const heights = new Float64Array(count)
  const gaps = new Float64Array(count)
  let y = 0
  for (let i = 0; i < count; i++) {
    const gapBefore = i === 0 || !gap ? 0 : layoutPx(gap(i))
    gaps[i] = gapBefore
    y += gapBefore
    tops[i] = y
    const h = g.panelHeights[kinds[i]!]
    heights[i] = h
    y += h
  }
  return { count, tops, heights, gaps, total: y }
}

/** 第 `index` 项的底（内容坐标，第一项顶 = 0）。 */
export function carouselItemBottom(layout: CarouselLayout, index: number): number {
  return layout.tops[index]! + layout.heights[index]!
}

/** 把第 `index` 项（项中心）滚到居中线所需的 scrollTop：官方 `Carousel.cs:1017`
 *  `ScrollTo(scrollTarget − visibleHalfHeight + BleedTop)`，scrollTarget = 选中项 `CarouselYPosition + DrawHeight/2`（`:890-894`）。
 *  `toTopOfItem` 对应 `BeatmapCarousel.cs:684-701` 的回落目标：取的是那一项的 `CarouselYPosition`（顶），不加半项高。 */
export function carouselScrollTarget(g: CarouselGeometry, layout: CarouselLayout, index: number, toTopOfItem = false): number {
  return g.head + layout.tops[index]! + (toTopOfItem ? 0 : layout.heights[index]! / 2) - g.centre
}

/** 行的横向偏移（px）：官方 `Carousel.cs:1028-1034` dist = |1 − (面板中心 + BleedTop) / vhh| = |面板中心 − 居中线| / vhh，
 *  `:1044-1050` offsetX = (r − √max(0, r² − dist²)) × vhh，r = `circle_radius` = 3。`rowCentreY` 是行中心在滚动口本地坐标里的 y。
 *  本仓自定（看不见的部分）：完全在滚动口外的行（虚拟化的 overscan 行）取「刚好露出半行」处的偏移，不再随距离增大——
 *  离得很远的行若照公式会被推到滚动口右缘之外很远，键盘焦点要把它滚进视野时会连带横向滚动。43n 起偏移与状态位移一起走 `transform` /
 *  `translate`（整块平移，`panelXOffsetUnits`），不再是 43g 的 margin-left。与滚动口相交的行（中心在 [−项高/2, 滚动口高 + 项高/2] 内）一律照官方公式。
 *  43o：面板高度按种类变，`itemHeight` 是这一项自己的高（缺省 = 最高面板），「与滚动口相交」按它算。 */
export function carouselPanelXOffset(g: CarouselGeometry, rowCentreY: number, itemHeight: number = g.rowHeight): number {
  const y = Math.max(-itemHeight / 2, Math.min(rowCentreY, g.scrollport + itemHeight / 2))
  const dist = Math.abs(y - g.centre) / g.vhh
  const r = CAROUSEL_CIRCLE_RADIUS
  return (r - Math.sqrt(Math.max(0, r * r - dist * dist))) * g.vhh
}

/** 列宽的 CSS 版（`grid-template-columns` 的 clamp 用 `50%` 取 `.ss-body` 自己的宽），这里给单测与核对用：
 *  左 = clamp(0, W/2, leftMax)，右 = clamp(rightMin, W/2, rightMax)，中 = 余量。 */
export function columnsFromMetrics(m: SongSelectMetrics, bodyWidth: number): { left: number; middle: number; right: number } {
  const half = COLUMN_RELATIVE * bodyWidth
  const left = Math.max(0, Math.min(half, m.leftMaxPx))
  const right = Math.max(m.rightMinPx, Math.min(half, m.rightMaxPx))
  return { left, middle: Math.max(0, bodyWidth - left - right), right }
}

/** 写到 `<main>` 上的 CSS 自定义属性（全部是 px 长度；单一来源，CSS 里不再写这些官方常数）。 */
export function songSelectCssVars(m: SongSelectMetrics): string {
  const vars: Record<string, number> = {
    '--ss-u': m.u,
    '--ss-col-left-max': m.leftMaxPx,
    '--ss-col-right-min': m.rightMinPx,
    '--ss-col-right-max': m.rightMaxPx,
    '--ss-footer-h': m.footerPx,
    '--ss-carousel-gap': m.carouselGapPx,
    '--ss-filter-gap': m.filterSpacingPx,
    '--ss-edge': m.edgePx,
    '--ss-logo-d': m.logoDiameterPx,
    '--ss-logo-right': m.logoCentreFromRightPx - m.logoDiameterPx / 2,
    '--ss-logo-bottom': m.logoCentreFromBottomPx - m.logoDiameterPx / 2,
    '--ss-slot-x0': m.footerSlotX0Px,
    '--ss-slot-step': m.footerSlotStepPx,
    '--ss-slot-w': m.footerButtonWidthPx,
    '--ss-slot-h': m.footerButtonVisibleHeightPx,
    '--ss-slot-radius': m.footerButtonRadiusPx,
  }
  return Object.entries(vars)
    .map(([k, v]) => `${k}: ${v}px`)
    .join('; ')
}
