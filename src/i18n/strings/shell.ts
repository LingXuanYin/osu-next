// 33 段 A：应用壳（`src/shell/`：工具栏、点唱机浮层、通知托盘、音量浮层、返回钮、加载指示、拖入覆盖层、截图、音乐热键提示）的文案。
// 这是「区域文案文件」的样板：`msg(完整 key, 英文原文)` + 文件末尾登记 zh / ja / ko 三张译文表（`../locales/<lang>/shell.ts`）。
// 英文原文：官方有同名界面元素的照官方 `osu.Game/Localisation/*Strings.cs`（出处写在条目上），没有的自写。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/shell.ts'
import ko from '../locales/ko/shell.ts'
import zh from '../locales/zh/shell.ts'

export const ShellStrings = {
  // ---- 工具栏（`Toolbar.svelte`；官方 `ToolbarStrings.HomeHeaderTitle` / `NowPlayingStrings.HeaderTitle` / `SettingsStrings.HeaderTitle` / `NotificationsStrings.HeaderTitle`，官方是小写的标题样式）----
  toolbarHome: msg('shell.toolbar.home', 'Home'),
  toolbarJukebox: msg('shell.toolbar.jukebox', 'Now Playing'),
  toolbarSettings: msg('shell.toolbar.settings', 'Settings'),
  toolbarNotifications: msg('shell.toolbar.notifications', 'Notifications'),
  /** #192：手机工具栏的一键全屏钮（只在触屏的浏览器标签页里出现）。 */
  toolbarFullscreenEnter: msg('shell.toolbar.fullscreen_enter', 'Enter fullscreen'),
  toolbarFullscreenExit: msg('shell.toolbar.fullscreen_exit', 'Exit fullscreen'),
  /** #192：没有全屏 API（iPhone Safari）或全屏被拒时，点全屏钮发的引导。 */
  toolbarFullscreenGuide: msg('shell.toolbar.fullscreen_guide', 'This browser cannot go fullscreen from a button. To play fullscreen, open the browser Share menu, choose Add to Home Screen, then start the game from the new icon.'),
  /** #192：手机竖屏的模式抽屉标题。 */
  toolbarModeSheetTitle: msg('shell.toolbar.mode_sheet_title', 'Game mode'),
  // 118 A-15：工具栏按钮的悬停说明（官方 `ToolbarButton.TooltipMain / TooltipSub`）。标题与说明照官方 `ToolbarStrings.HomeHeaderTitle / HomeHeaderDescription`、
  // `SettingsStrings.HeaderTitle / HeaderDescription`、`NowPlayingStrings.HeaderTitle / HeaderDescription`、`NotificationsStrings.HeaderTitle / HeaderDescription`（官方小写）。
  toolbarHomeTooltip: msg('shell.toolbar.home_tooltip', 'home'),
  toolbarHomeTooltipSub: msg('shell.toolbar.home_tooltip_sub', 'return to the main menu'),
  // 301：全局模式选择器。悬停副标题照官方 `ToolbarStrings.PlaySomeRuleset`（`ToolbarStrings.cs:40`，英文 "play some {0}"）；选择器的读屏名是本仓自加的。
  toolbarRulesetPlaySome: msg('shell.toolbar.ruleset_play_some', 'play some {ruleset}'),
  toolbarRulesetsLabel: msg('shell.toolbar.rulesets_label', 'Game mode'),
  toolbarSettingsTooltip: msg('shell.toolbar.settings_tooltip', 'settings'),
  toolbarSettingsTooltipSub: msg('shell.toolbar.settings_tooltip_sub', 'change the way osu!next behaves'),
  toolbarJukeboxTooltip: msg('shell.toolbar.jukebox_tooltip', 'now playing'),
  toolbarJukeboxTooltipSub: msg('shell.toolbar.jukebox_tooltip_sub', 'manage the currently playing track'),
  toolbarNotificationsTooltip: msg('shell.toolbar.notifications_tooltip', 'notifications'),
  toolbarNotificationsTooltipSub: msg('shell.toolbar.notifications_tooltip_sub', "waiting for 'ya"),
  /** 时钟下面的运行时长前缀（官方 `ToolbarStrings.TimeRunning`）。 */
  toolbarClockRunning: msg('shell.toolbar.clock_running', 'running'),
  /** 时钟的无障碍名（官方没有，时钟是纯显示加点一下换样式）。 */
  toolbarClockLabel: msg('shell.toolbar.clock_label', 'Clock (click to change the display)'),
  /** 测试钩子 `__owJukeboxFillTestQueue` 造的队列条目标题。 */
  toolbarTestQueueTrack: msg('shell.toolbar.test_queue_track', 'Test queue track {index}'),

  // ---- 点唱机浮层（`JukeboxPopover.svelte`；空状态照官方 `NowPlayingOverlay.cs:121` 的字面量 `Nothing to play`）----
  jukeboxNothingToPlay: msg('shell.jukebox.nothing_to_play', 'Nothing to play'),
  jukeboxPrevious: msg('shell.jukebox.previous', 'Previous'),
  jukeboxNext: msg('shell.jukebox.next', 'Next'),
  jukeboxPlay: msg('shell.jukebox.play', 'Play'),
  jukeboxPause: msg('shell.jukebox.pause', 'Pause'),
  jukeboxShuffle: msg('shell.jukebox.shuffle', 'Shuffle'),
  jukeboxQueueEmpty: msg('shell.jukebox.queue_empty', 'The playlist is empty'),
  /** 132：播放列表开关（官方 `NowPlayingOverlay.cs:195-202` 的 `playlistButton`，只有图标；这里是它的可读名与悬停标题）。 */
  jukeboxPlaylist: msg('shell.jukebox.playlist', 'Playlist'),
  /** 132：进度条的可读名（官方 `HoverableProgressBar`，没有文字）。 */
  jukeboxSeek: msg('shell.jukebox.seek', 'Seek'),
  /** #87：点唱机在漫游电台模式（队列是漫游台的流，不是整座库）。 */
  jukeboxRadio: msg('shell.jukebox.radio', 'Roam radio'),
  /** #87：电台在播的那张还在下载，试听顶着。 */
  jukeboxBuffering: msg('shell.jukebox.buffering', 'Buffering {percent}%'),
  jukeboxBufferingUnknown: msg('shell.jukebox.buffering_unknown', 'Buffering'),

  // ---- 通知托盘（`NotificationTray.svelte`）----
  notificationError: msg('shell.notifications.error', 'Error notification'),
  notificationProgress: msg('shell.notifications.progress', 'Progress notification'),
  notificationProgressCancelled: msg('shell.notifications.progress_cancelled', 'Cancelled progress notification'),
  notificationInfo: msg('shell.notifications.info', 'Info notification'),
  notificationImporting: msg('shell.notifications.importing', 'Importing'),
  notificationCancelImport: msg('shell.notifications.cancel_import', 'Cancel import'),
  notificationDismiss: msg('shell.notifications.dismiss', 'Dismiss notification'),
  // 通知面板（#76；官方 `NotificationOverlay`）。「Running Tasks」「Clear All」取自官方 `NotificationsStrings.RunningTasks` / `ClearAll`；
  // 「Notifications」官方在 Web 资源里（`AccountsStrings.NotificationsTitle`，不在 `osu.Game/Localisation/*.cs`），这里自写。
  notificationPanelTitle: msg('shell.notifications.panel_title', 'Notifications'),
  notificationSectionNotifications: msg('shell.notifications.section_notifications', 'Notifications'),
  notificationSectionRunning: msg('shell.notifications.section_running', 'Running Tasks'),
  notificationClearAll: msg('shell.notifications.clear_all', 'Clear All'),

  // ---- 音量浮层（`VolumeOverlay.svelte`；官方 `AudioSettingsStrings.VolumeHeader` / `EffectVolume` / `MasterVolume` / `MusicVolume`、`GlobalActionKeyBindingStrings.ToggleMute`）----
  volumeTitle: msg('shell.volume.title', 'Volume'),
  volumeEffect: msg('shell.volume.effect', 'Effect'),
  volumeMaster: msg('shell.volume.master', 'Master'),
  /** 官方 latest `AudioSettingsStrings.HitsoundVolume`（"Hitsound"），音量浮层第 4 条与设置页同名。 */
  volumeHitsound: msg('shell.volume.hitsound', 'Hitsound'),
  volumeMusic: msg('shell.volume.music', 'Music'),
  volumeMute: msg('shell.volume.mute', 'Toggle mute'),

  // ---- 音乐热键的提示（`musicHotkeys.ts`；官方 `ToastStrings.MusicPlayback` / `PlayTrack` / `PauseTrack` / `RestartTrack`、`GlobalActionKeyBindingStrings.MusicNext` / `MusicPrev`）----
  musicToastTitle: msg('shell.music_toast.title', 'Music Playback'),
  musicToastPlay: msg('shell.music_toast.play', 'Play track'),
  musicToastPause: msg('shell.music_toast.pause', 'Pause track'),
  musicToastNext: msg('shell.music_toast.next', 'Next track'),
  musicToastPrev: msg('shell.music_toast.prev', 'Previous track'),
  musicToastRestart: msg('shell.music_toast.restart', 'Restart track'),

  // ---- 其余 ----
  loading: msg('shell.loading', 'Loading…'),
  fileDropTitle: msg('shell.file_drop.title', 'Release to import beatmaps or skins'),
}

registerTranslations({ zh, ja, ko })
