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
