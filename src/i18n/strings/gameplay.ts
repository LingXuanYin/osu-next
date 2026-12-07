// 33 段 D：游玩屏的文案——暂停层、失败层（`GameplayMenu.svelte`、`gameplayMenu.ts`）、保存成绩钮（`saveReplay.ts`）、恢复确认门（`ResumeGate.svelte`）、
// 游玩屏里的角标与观看横幅的人名（`Gameplay.svelte`）、HUD 的标签与读屏名（`src/screens/hud/`）。
// 英文原文：官方有同名界面元素的照官方 `osu.Game/Localisation/*Strings.cs`（出处写在条目上），没有的自写；`zh` 逐字等于迁移前界面上的中文。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/gameplay.ts'
import ko from '../locales/ko/gameplay.ts'
import zh from '../locales/zh/gameplay.ts'

export const GameplayStrings = {
  // ---- 暂停层 / 失败层（官方 `GameplayMenuOverlayStrings.Continue` / `Retry` / `Quit` / `PausedHeader` / `FailedHeader` / `RetryCount` / `SongProgress`；官方标题是小写的样式）----
  menuContinue: msg('gameplay.menu.continue', 'Continue'),
  menuRetry: msg('gameplay.menu.retry', 'Retry'),
  menuQuit: msg('gameplay.menu.quit', 'Quit'),
  menuPaused: msg('gameplay.menu.paused', 'Paused'),
  menuFailed: msg('gameplay.menu.failed', 'Failed'),
  /** 官方原文 `Retry count: `，数值接在后面；冒号与空格由本条自带还是由版式给，各语言不同，所以 zh 不带冒号（迁移前就是这样）。 */
  menuRetryCount: msg('gameplay.menu.retry_count', 'Retry count:'),
  menuSongProgress: msg('gameplay.menu.song_progress', 'Song progress:'),
  menuAccuracy: msg('gameplay.menu.accuracy', 'Accuracy'),

  // ---- 失败层的保存成绩钮（官方 `SaveFailedScoreButton.cs:83-107` 的 tooltip：`save score` / `importing score` / `watch replay` / `replay unavailable`）----
  saveScore: msg('gameplay.save.save', 'Save score'),
  saveImporting: msg('gameplay.save.importing', 'Importing score'),
  saveWatchReplay: msg('gameplay.save.watch_replay', 'Watch replay'),
  saveUnavailable: msg('gameplay.save.unavailable', 'Replay unavailable'),

  // ---- 右下的「按住以暂停」按钮（官方 `HoldForMenuButton.cs:94-98`，字串 `UserInterfaceStrings.HoldForMenu` / `PressForMenu`，`UserInterfaceStrings.cs:180、:185`）----
  holdForMenu: msg('gameplay.hold_for_menu.hold', 'hold for menu'),
  pressForMenu: msg('gameplay.hold_for_menu.press', 'press for menu'),
  /** #192：触屏游玩屏顶部的暂停钮（无障碍名）。 */
  touchPause: msg('gameplay.touch.pause', 'Pause'),

  // ---- 恢复确认门（官方 `OsuResumeOverlay.cs:29` 的 `Click the orange cursor to resume`）----
  resumeMessage: msg('gameplay.resume.message', 'Click the orange cursor to resume'),
  resumeCursorLabel: msg('gameplay.resume.cursor_label', 'Click to resume play'),

  // ---- 游玩屏本体 ----
  /** 观看横幅里本人的名字（官方是 `Score.ScoreInfo.User.Username`；本仓没有账号）。 */
  playerYou: msg('gameplay.player_you', 'You'),

  // ---- HUD（读屏名与 Argon 计数器的小标签）----
  hudAccuracy: msg('gameplay.hud.accuracy', 'Accuracy'),
  hudCombo: msg('gameplay.hud.combo', 'Combo'),
  hudHealth: msg('gameplay.hud.health', 'Health'),

  // ---- 休息段覆盖层（官方 `BreakInfoStrings.CurrentProgressTitle` / `ShowInfoGrade`，`BreakInfoStrings.cs:15,20`；标题官方 `.ToUpper()`，由样式大写）----
  breakCurrentProgress: msg('gameplay.break.current_progress', 'Current Progress'),
  breakGrade: msg('gameplay.break.grade', 'Grade'),

  // ---- 装配失败时游玩屏错误条与「谱面加载失败」通知里显示的异常（`LocalizedError`，见 `../localizedError.ts`；`message` 仍是英文）----
  errorReplayModeMismatch: msg('gameplay.errors.replay_mode_mismatch', 'replay.mode ({replayMode}) does not match beatmap.general.mode ({beatmapMode})'),
  /** #160: an arcade replay recorded with another converter version would play back a different chart. */
  errorReplayConverterMismatch: msg('gameplay.errors.replay_converter_mismatch', 'This {mode} replay was recorded with converter version {recorded}; this version converts with {current}, so it cannot be played back.'),
  errorTimeStretchWorker: msg('gameplay.errors.time_stretch_worker', 'Time-stretch worker error: {detail}'),
}

registerTranslations({ zh, ja, ko })
