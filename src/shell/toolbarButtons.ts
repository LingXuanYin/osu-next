// 73a：工具栏图标钮的数据（官方 `ToolbarButton.cs` 全是图标钮：内容区宽 `Toolbar.HEIGHT` = 40、图标 20×20，`:74`、`:117`）。
//   · 设置、主菜单的内容区宽 ×1.4（`ToolbarSettingsButton.cs:13`、`ToolbarHomeButton.cs:15`）；其余 ×1。
//   · 官方的图标是 `OsuIcon.*`（osu-resources 的图标字体，字形不可抄，见 `CLAUDE.md` 版权边界），这里用 Font Awesome 5.15.4 的同义字形代替（`icons.ts`）：
//     设置 `OsuIcon.Settings`（`SettingsOverlay.cs:28`）、主菜单 `OsuIcon.Home`（`ToolbarHomeButton.cs:24`）、谱面列表 `OsuIcon.Beatmap`（`BeatmapListingOverlay.cs:27`）、
//     正在播放 `OsuIcon.Music`（`NowPlayingOverlay.cs:34`）、通知 `OsuIcon.Notification`（`NotificationOverlay.cs:32`）。
import type { IconName } from './icons.ts'

export type ToolbarButtonId = 'settings' | 'home' | 'listing' | 'jukebox' | 'notifications'

/** 官方 `Toolbar.HEIGHT`（`Toolbar.cs:26`）：按钮内容区的基准宽，也是工具栏高。 */
export const TOOLBAR_BUTTON_BASE_WIDTH = 40
/** 官方 `ConstrainedIconContainer` 的边长（`ToolbarButton.cs:117`）。 */
export const TOOLBAR_ICON_SIZE = 20

export const TOOLBAR_BUTTONS: Readonly<Record<ToolbarButtonId, { readonly icon: IconName; readonly widthScale: number }>> = {
  settings: { icon: 'cog', widthScale: 1.4 },
  home: { icon: 'home', widthScale: 1.4 },
  listing: { icon: 'layer-group', widthScale: 1 },
  jukebox: { icon: 'music', widthScale: 1 },
  notifications: { icon: 'bell', widthScale: 1 },
}

/** 按钮内容区的宽（工具栏单位，乘 `--s1` 才是 CSS 像素）。 */
export const toolbarButtonWidth = (id: ToolbarButtonId): number => TOOLBAR_BUTTON_BASE_WIDTH * TOOLBAR_BUTTONS[id].widthScale
