// 36：HUD 右上角的 mod 显示（官方 `ModDisplay`）与「右上元素组」的位置代数。纯函数，单位都是官方单位（参考画布 1024 × 768，`hudLayout.ts` 头注释）。
//
// 官方（`pinned-b11b274d`）：
//   · `HUDOverlay.cs:137-152`：`TopRightElements` 是 TopRight / TopRight 的垂直 `FillFlowContainer`，Margin 10、Spacing 10，自动尺寸；里面放 `ModDisplay`（TopRight / TopRight）。
//   · `HUDOverlay.cs:260-273`：每帧把它的 Y 摆到「最低的右上元素」的底边下面，夹在 [0, DrawHeight − 组高]；没有这样的元素、或夹不动（`DrawHeight − 组高 ≤ 0`）时为 0。
//   · `ReplaySettingsOverlay.cs:111`：回放设置的齿轮 Y = 这一组的屏幕绘制矩形的底边（Margin 在绘制矩形之外：`Drawable.cs:885-892`，所以底边 = Y + 外边距上沿 10 + 组高）。
//   · `ModDisplay.cs:25,103-104`：每个 `ModIcon`（80 × 80，`ModIcon.cs:35,100-101`）缩放 0.6 ⇒ 48 × 48；按 `AsOrdered`（类型枚举序、再按缩写，`ModExtensions.cs:35-37`）排。
//   · `ModDisplay.cs:128-138`：展开时间距 (5, −10)、收起时 (−25, −25)，500 ms OutQuint；水平排布只有 X 分量起作用。
//   · `HUDOverlay.cs:226-243`：回放（`replayLoaded`）时 `FadeIn(1000)`——`ModDisplay` 的 Alpha 本来就是 1，所以是空动作，回放里它就一直在；实况里 `Delay(2000).FadeOut(200)`；
//     另外启动后 1200 ms 内强制展开（`AlwaysExpanded`），之后才是悬停展开。整组跟着 `ShowHud` 淡入淡出（`hideTargets`，`:178`、`:220`）。

import type { RulesetId } from '../../beatmap/types.ts'
import { MOD_TYPE_ENUM_ORDER, type ModType } from '../../mods/catalogue.ts'
import { panelModsForRuleset } from '../../mods/challengeCatalogue.ts'

/** `ModIcon.MOD_ICON_SIZE`（`ModIcon.cs:35`）× `ModDisplay.MOD_ICON_SCALE`（`ModDisplay.cs:25`）。 */
export const MOD_ICON_DISPLAY_SIZE = 80 * 0.6

/** `TopRightElements.Margin`（`HUDOverlay.cs:142`）。 */
export const TOP_RIGHT_MARGIN = 10

/** `ModDisplay` 的图标间距（X 分量）：展开 / 收起（`ModDisplay.cs:128-138`）。 */
export const MOD_ICON_SPACING_EXPANDED = 5
export const MOD_ICON_SPACING_CONTRACTED = -25

/** 启动后强制展开的时长（`HUDOverlay.cs:243`）、展开 / 收起的过渡时长（`ModDisplay.cs:107,128,134`，默认 500）。 */
export const MOD_DISPLAY_FORCED_EXPAND_MS = 1200
export const MOD_DISPLAY_EXPANSION_MS = 500
/** 实况里 `ModDisplay.Delay(2000).FadeOut(200)`（`HUDOverlay.cs:235`）。 */
export const MOD_DISPLAY_LIVE_FADE_DELAY_MS = 2000
export const MOD_DISPLAY_LIVE_FADE_MS = 200

export interface DisplayMod {
  readonly acronym: string
  readonly name: string
  readonly type: ModType
}

/** 要画的图标，次序照官方 `AsOrdered`；本模式的 mod 目录里没有的缩写（回放可能带着旧版本存下的）不画。 */
export function displayModsOf(mode: RulesetId, acronyms: readonly string[]): DisplayMod[] {
  const catalogue = panelModsForRuleset(mode)
  const shown: DisplayMod[] = []
  for (const acronym of acronyms) {
    const def = catalogue.find((m) => m.acronym === acronym)
    if (def !== undefined) shown.push({ acronym: def.acronym, name: def.name, type: def.type })
  }
  return shown.sort((a, b) => MOD_TYPE_ENUM_ORDER.indexOf(a.type) - MOD_TYPE_ENUM_ORDER.indexOf(b.type) || (a.acronym < b.acronym ? -1 : a.acronym > b.acronym ? 1 : 0))
}

/** `TopRightElements` 的绘制高度（不含外边距）：有 mod 时是一个图标的高，没有时 `ModDisplay` 自动尺寸成 0。 */
export function topRightGroupHeight(modCount: number): number {
  return modCount > 0 ? MOD_ICON_DISPLAY_SIZE : 0
}

/**
 * `TopRightElements.Y`（`HUDOverlay.cs:270-273`）。`lowestBottom` 是最低的右上元素的屏幕绘制盒（AABB）底边（HUD 的单位坐标），没有这样的元素时为 `null`。
 * 夹取的上限是 `drawHeight − groupHeight`；它不为正时官方走 else 分支，Y = 0。
 */
export function topRightGroupY(lowestBottom: number | null, drawHeight: number, groupHeight: number): number {
  if (lowestBottom === null || drawHeight - groupHeight <= 0) return 0
  return Math.min(Math.max(lowestBottom, 0), drawHeight - groupHeight)
}

/** 这一组的绘制底边（`ReplaySettingsOverlay.cs:111` 取的那个）= Y + 外边距上沿 + 组高。 */
export function topRightGroupBottom(groupY: number, modCount: number): number {
  return groupY + TOP_RIGHT_MARGIN + topRightGroupHeight(modCount)
}

/** 相邻两个图标左缘的距离：图标宽 48 + 间距。 */
export function modDisplayPitch(expanded: boolean): number {
  return MOD_ICON_DISPLAY_SIZE + (expanded ? MOD_ICON_SPACING_EXPANDED : MOD_ICON_SPACING_CONTRACTED)
}
