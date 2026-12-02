// 27-3a-1：回放设置面板（齿轮 + 展开面板）的纯函数与动画常量。
// 官方出处（pinned-b11b274d，回源读过）：
//   - osu.Game/Screens/Play/HUD/ReplaySettingsOverlay.cs:24-28（padding = 10，player_settings_width = 270，EXPANDED_WIDTH = 270 + 10 × 2）、
//     :97-98（只在齿轮右侧接收定位输入）、:100-117（鼠标移动时判定；Update 中仅已展开时复查）、:120-128（只看指针 x，闭区间；拖拽中保持展开）。
//   - osu.Game/Graphics/Containers/ExpandingContainer.cs:17（TRANSITION_DURATION = 500）。
//   - osu.Game/Screens/Play/HUD/ReplayOverlay.cs:19（fade_duration = 200），:54-60（显隐用 OutQuint）。

/** 展开后的宽度（官方单位）：270 + 10 × 2。ReplaySettingsOverlay.cs:24-28。名字里的 PX 是历史遗留；50a 起这是官方单位数，乘 HUD 单位（`hudLayout.ts` 的 `hudUnit`，CSS 的 `--hud-u`）才是屏幕像素。 */
export const EXPANDED_WIDTH_PX = 290
/** 展开、收起的过渡时长（毫秒）。ExpandingContainer.cs:17。 */
export const EXPAND_DURATION_MS = 500
/** 整个回放浮层显隐的淡入淡出时长（毫秒）。ReplayOverlay.cs:19。 */
export const OVERLAY_FADE_MS = 200

/**
 * 面板是否应展开（ReplaySettingsOverlay.cs:120-128）：指针 x 在 [cogLeftX, expandedRightX] 闭区间内，或正在拖拽（DraggedDrawable != null）。
 * expandedRightX 由调用方算成 ToScreenSpace(DrawWidth + EXPANDED_WIDTH_PX).X。
 * 调用的时机（鼠标移动时判定，以及 Update 中仅在已展开时复查，:100-117）属于接线，不在这里。
 */
export function expandedByPointerX(pointerX: number, cogLeftX: number, expandedRightX: number, dragging: boolean): boolean {
  if (dragging) return true
  return pointerX >= cogLeftX && pointerX <= expandedRightX
}

/**
 * 点齿轮之后面板是否展开（75）。官方齿轮的 `Action` 是 `Expanded.Toggle()`（`ReplaySettingsOverlay.cs:76`），而鼠标一落到齿轮右边（含齿轮）面板就已按指针规则展开（`:100-104`）；
 * 点击再切一次就把它切回收起，之后要等下一次鼠标移动才会重新展开。真鼠标总有微动，看上去是闪一下；合成点击（先移动、再点击）和不产生移动的触屏点按则停在收起——「点了没反应」。
 * 本仓偏离这一行的字面：有悬停的指针（鼠标 / 笔，`pointerX` 是点击位置）按指针规则定，指针就在齿轮上，所以点击后是展开；要收起把指针移到齿轮左边（`:113-117`）。
 * 触屏（没有悬停，点按前没有移动）与键盘（Tab 到齿轮后 Enter / Space）传 `pointerX = null`，仍是切换；触屏点齿轮左边收起走 `WatchControls` 的按下判定。
 */
export function expandedAfterCogActivation(wasExpanded: boolean, pointerX: number | null, cogLeftX: number, expandedRightX: number, dragging: boolean): boolean {
  if (pointerX === null) return !wasExpanded
  return expandedByPointerX(pointerX, cogLeftX, expandedRightX, dragging)
}
