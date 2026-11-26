// 33 段 D：回放观看（`src/replay/`）的文案——回放设置面板（`WatchControls.svelte`）、观看横幅（`WatchBanner.svelte`）、回放失败指示器（`ReplayFailIndicator.svelte`）、进度条的读屏名。
// 英文原文：官方有同名界面元素的照官方 `osu.Game/Localisation/PlayerSettingsOverlayStrings.cs` / `ReplayFailIndicatorStrings.cs` 与 `ReplayPlayer.cs` 的字面量（出处写在条目上），没有的自写；`zh` 逐字等于迁移前界面上的中文。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/replay.ts'
import ko from '../locales/ko/replay.ts'
import zh from '../locales/zh/replay.ts'

export const ReplayStrings = {
  // ---- 观看横幅（官方 `ReplayPlayer.cs:111-120`：`Watching ` 用户名 ` play ` 谱面名 ` on ` 日期；三处半粗。占位符的位置各语言不同，所以整句一条）----
  bannerText: msg('replay.banner.text', 'Watching {player} play {title} on {date}'),
  progressLabel: msg('replay.progress.label', 'Song progress'),

  // ---- 回放失败指示器（官方 `ReplayFailIndicatorStrings.ReplayFailed` / `GoToResults`）----
  failTitle: msg('replay.fail.title', 'Replay failed'),
  failGoToResults: msg('replay.fail.go_to_results', 'Go to results'),

  // ---- 回放设置面板 ----
  panelCollapse: msg('replay.panel.collapse', 'Collapse replay settings'),
  panelExpand: msg('replay.panel.expand', 'Expand replay settings'),
  /** 官方 `PlayerSettingsOverlayStrings.PlaybackTitle` / `AnalysisSettingsTitle`。 */
  playbackTitle: msg('replay.panel.playback_title', 'Playback'),
  analysisTitle: msg('replay.panel.analysis_title', 'Analysis Settings'),
  groupCollapse: msg('replay.panel.group_collapse', 'Collapse "{title}"'),
  groupExpand: msg('replay.panel.group_expand', 'Expand "{title}"'),
  /** 官方 `SeekBackwardSeconds` / `SeekForwardSeconds`：`Seek backward {0} seconds` / `Seek forward {0} seconds`。 */
  seekBackward: msg('replay.panel.seek_backward', 'Seek backward {seconds} seconds'),
  seekForward: msg('replay.panel.seek_forward', 'Seek forward {seconds} seconds'),
  /** 官方 `StepBackward` / `StepForward`：`Step backward one frame` / `Step forward one frame`。 */
  stepBackward: msg('replay.panel.step_backward', 'Step backward one frame'),
  stepForward: msg('replay.panel.step_forward', 'Step forward one frame'),
  resume: msg('replay.panel.resume', 'Resume'),
  pause: msg('replay.panel.pause', 'Pause'),
  /** 官方 `PlaybackSpeed`。 */
  playbackSpeed: msg('replay.panel.playback_speed', 'Playback speed'),
  /** 官方 `ShowClickMarkers` / `ShowFrameMarkers` / `ShowCursorPath` / `HideGameplayCursor` / `DisplayLength`。 */
  showClickMarkers: msg('replay.panel.show_click_markers', 'Show click markers'),
  showFrameMarkers: msg('replay.panel.show_frame_markers', 'Show frame markers'),
  showCursorPath: msg('replay.panel.show_cursor_path', 'Show cursor path'),
  hideGameplayCursor: msg('replay.panel.hide_gameplay_cursor', 'Hide gameplay cursor'),
  displayLength: msg('replay.panel.display_length', 'Display length'),
}

registerTranslations({ zh, ja, ko })
