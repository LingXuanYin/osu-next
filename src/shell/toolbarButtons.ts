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

/** 宽度由本表定的按钮；音乐钮宽度随内容（图标 + 音量条 + 左右内边距 10，`ToolbarMusicButton.cs:31-36,39-65`），不在这里。 */
export type FixedWidthButtonId = Exclude<ToolbarButtonId, 'jukebox'>

export const TOOLBAR_BUTTONS: Readonly<Record<ToolbarButtonId, { readonly icon: IconName }>> = {
  settings: { icon: 'cog' },
  home: { icon: 'home' },
  listing: { icon: 'layer-group' },
  jukebox: { icon: 'music' },
  notifications: { icon: 'bell' },
}

const WIDTH_SCALE: Readonly<Record<FixedWidthButtonId, number>> = { settings: 1.4, home: 1.4, listing: 1, notifications: 1 }

/** 固定宽度按钮的内容区宽（工具栏单位，乘 `--s1` 才是 CSS 像素）。 */
export const toolbarButtonWidth = (id: FixedWidthButtonId): number => TOOLBAR_BUTTON_BASE_WIDTH * WIDTH_SCALE[id]
