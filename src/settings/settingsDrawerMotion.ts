// 32c 第一阶段：设置抽屉的尺寸、时序与推屏（「要建什么」3）。常数逐条出自官方，行号即 `pinned-b11b274d` 文件行号。
//
// 尺寸：侧栏 170 : 内容 400（官方 `SettingsSidebar.EXPANDED_WIDTH` 与 `SettingsPanel.PANEL_WIDTH`），合计 570（`SettingsPanel.WIDTH`）。
//   抽屉宽度只在 CSS 里出现一次：`app.css` 的 `--settings-drawer-width`（由 `--settings-sidebar-width` 与 `--settings-content-width` 相加），
//   46c 把它接进缩放链时取这个变量；这里的数字与它逐字对应，单测读 `app.css` 核对。
// 时序：滑入滑出 600 ms、透明度 300 ms，都是 OutQuint（`SettingsPanel.cs:37,175-209`）。
// 推屏：底下的屏幕往右推抽屉宽度的 5%（`OsuGame.cs:108,1735-1751`），每帧用 `DampContinuously(…, 100, 帧间隔)` 趋近（`:1744`）。

import { dampContinuously } from '../engine/clockInterpolation.ts'

/** `SettingsSidebar.cs:23` `EXPANDED_WIDTH = 170`。 */
export const SETTINGS_SIDEBAR_WIDTH = 170
/** `SettingsPanel.cs:44` `PANEL_WIDTH = 400`。 */
export const SETTINGS_CONTENT_WIDTH = 400
/** `SettingsPanel.cs:49` `WIDTH = sidebar_width + PANEL_WIDTH`。 */
export const SETTINGS_DRAWER_WIDTH = SETTINGS_SIDEBAR_WIDTH + SETTINGS_CONTENT_WIDTH

/** `SettingsPanel.cs:37` `TRANSITION_LENGTH = 600`：侧栏与内容的滑动时长（OutQuint）。 */
export const SETTINGS_DRAWER_SLIDE_MS = 600
/** `SettingsPanel.cs:188`、`:204` 的 `TRANSITION_LENGTH / 2`：整体透明度的时长（OutQuint）。 */
export const SETTINGS_DRAWER_FADE_MS = 300

/** `OsuGame.cs:108` `SIDE_OVERLAY_OFFSET_RATIO = 0.05f`。 */
export const SIDE_OVERLAY_OFFSET_RATIO = 0.05
/** 推屏的目标位移（外层单位，46c 起写到样式上时乘 `--s1`）：`OsuGame.cs:1740` 的 `SettingsPanel.WIDTH * SIDE_OVERLAY_OFFSET_RATIO`。 */
export const SETTINGS_PUSH_TARGET = SETTINGS_DRAWER_WIDTH * SIDE_OVERLAY_OFFSET_RATIO
/** `OsuGame.cs:1744` 的 `DampContinuously` 半衰期（ms）。 */
export const SETTINGS_PUSH_HALF_LIFE_MS = 100
/** `OsuGame.cs:1746` 的吸附阈值：目标为 0 且误差小于它时直接归零，避免屏幕因为零点几像素一直在动。 */
const SNAP_TO_REST_PX = 0.2

/** 抽屉打开时推屏目标为正，关闭时为 0。 */
export function settingsPushTarget(open: boolean): number {
  return open ? SETTINGS_PUSH_TARGET : 0
}

/** 推屏的一步：`elapsedMs` 是本帧间隔（毫秒）。间隔为 0 时位置不变（`dampContinuously` 的指数为 0）。 */
export function stepSettingsPush(current: number, target: number, elapsedMs: number): number {
  const next = dampContinuously(current, target, SETTINGS_PUSH_HALF_LIFE_MS, elapsedMs)
  return target === 0 && Math.abs(next) < SNAP_TO_REST_PX ? 0 : next
}
