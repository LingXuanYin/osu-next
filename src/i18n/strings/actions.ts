// 33 段 C：改键行的动作描述（`src/settings/actionDescriptions.ts`）。英文原文逐字照官方：游玩动作 `osu.Game/Localisation/<模式>/ActionStrings.cs`，
// 全局快捷键 `osu.Game/Localisation/GlobalActionKeyBindingStrings.cs`（每条的行号出处在 `actionDescriptions.ts`）；`zh` 是迁移前界面上的中文，ja / ko 自译。
// 条目名就是动作 id（`keybinds.ts` 的 `RulesetActionId` / `GlobalActionId`）。「返回」（`back`）用 `CommonStrings.back`，不在这里。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/actions.ts'
import ko from '../locales/ko/actions.ts'
import zh from '../locales/zh/actions.ts'

export const ActionStrings = {
  // ---- 游玩动作：osu! / taiko / catch ----
  leftButton: msg('settings.action.left_button', 'Left button'),
  rightButton: msg('settings.action.right_button', 'Right button'),
  smoke: msg('settings.action.smoke', 'Smoke'),
  rimLeft: msg('settings.action.rim_left', 'Left (rim)'),
  centreLeft: msg('settings.action.centre_left', 'Left (centre)'),
  centreRight: msg('settings.action.centre_right', 'Right (centre)'),
  rimRight: msg('settings.action.rim_right', 'Right (rim)'),
  moveLeft: msg('settings.action.move_left', 'Move left'),
  moveRight: msg('settings.action.move_right', 'Move right'),
  dash: msg('settings.action.dash', 'Engage dash'),
  maniaKey: msg('settings.action.mania_key', 'Key {number}'),

  // ---- 全局快捷键 ----
  selectPrevious: msg('settings.action.select_previous', 'Previous selection'),
  selectNext: msg('settings.action.select_next', 'Next selection'),
  select: msg('settings.action.select', 'Select'),
  home: msg('settings.action.home', 'Home'),
  toggleToolbar: msg('settings.action.toggle_toolbar', 'Toggle toolbar'),
  resetKeyBindings: msg('settings.action.reset_key_bindings', 'Reset input settings'),
  randomSkin: msg('settings.action.random_skin', 'Random skin'),
  previousSkin: msg('settings.action.previous_skin', 'Previous skin'),
  nextSkin: msg('settings.action.next_skin', 'Next skin'),
  toggleGameplayMouseButtons: msg('settings.action.toggle_gameplay_mouse_buttons', 'Toggle gameplay mouse buttons'),
  takeScreenshot: msg('settings.action.take_screenshot', 'Take screenshot'),
  toggleFpsDisplay: msg('settings.action.toggle_fps_display', 'Toggle FPS counter'),
  toggleNowPlaying: msg('settings.action.toggle_now_playing', 'Toggle now playing overlay'),
  toggleSettings: msg('settings.action.toggle_settings', 'Toggle settings'),
  toggleNotifications: msg('settings.action.toggle_notifications', 'Toggle notifications'),
  skipCutscene: msg('settings.action.skip_cutscene', 'Skip cutscene'),
  quickRetry: msg('settings.action.quick_retry', 'Quick retry (hold)'),
  quickExit: msg('settings.action.quick_exit', 'Quick exit (hold)'),
  decreaseScrollSpeed: msg('settings.action.decrease_scroll_speed', 'Decrease scroll speed'),
  increaseScrollSpeed: msg('settings.action.increase_scroll_speed', 'Increase scroll speed'),
  toggleInGameInterface: msg('settings.action.toggle_in_game_interface', 'Toggle in-game interface'),
  toggleInGameLeaderboard: msg('settings.action.toggle_in_game_leaderboard', 'Toggle in-game leaderboard'),
  pauseGameplay: msg('settings.action.pause_gameplay', 'Pause / resume gameplay'),
  holdForHud: msg('settings.action.hold_for_hud', 'Hold for HUD'),
  saveReplay: msg('settings.action.save_replay', 'Save replay'),
  exportReplay: msg('settings.action.export_replay', 'Export replay'),
  increaseOffset: msg('settings.action.increase_offset', 'Increase offset'),
  decreaseOffset: msg('settings.action.decrease_offset', 'Decrease offset'),
  togglePauseReplay: msg('settings.action.toggle_pause_replay', 'Pause / resume replay'),
  fastForwardReplay: msg('settings.action.fast_forward_replay', 'Fast forward replay'),
  seekReplayBackward: msg('settings.action.seek_replay_backward', 'Seek replay backward'),
  seekReplayForward: msg('settings.action.seek_replay_forward', 'Seek replay forward'),
  stepReplayBackward: msg('settings.action.step_replay_backward', 'Step replay backward one frame'),
  stepReplayForward: msg('settings.action.step_replay_forward', 'Step replay forward one frame'),
  toggleReplaySettings: msg('settings.action.toggle_replay_settings', 'Toggle replay settings'),
  activatePreviousSet: msg('settings.action.activate_previous_set', 'Activate previous set'),
  activateNextSet: msg('settings.action.activate_next_set', 'Activate next set'),
  expandPreviousGroup: msg('settings.action.expand_previous_group', 'Expand previous group'),
  expandNextGroup: msg('settings.action.expand_next_group', 'Expand next group'),
  toggleCurrentGroup: msg('settings.action.toggle_current_group', 'Toggle expansion of current group'),
  toggleModSelection: msg('settings.action.toggle_mod_selection', 'Toggle mod select'),
  selectNextRandom: msg('settings.action.select_next_random', 'Random'),
  selectPreviousRandom: msg('settings.action.select_previous_random', 'Rewind'),
  toggleBeatmapOptions: msg('settings.action.toggle_beatmap_options', 'Beatmap Options'),
  deselectAllMods: msg('settings.action.deselect_all_mods', 'Deselect all mods'),
  increaseModSpeed: msg('settings.action.increase_mod_speed', 'Increase mod speed'),
  decreaseModSpeed: msg('settings.action.decrease_mod_speed', 'Decrease mod speed'),
  absoluteScrollSongList: msg('settings.action.absolute_scroll_song_list', 'Absolute scroll song list'),
  increaseVolume: msg('settings.action.increase_volume', 'Increase volume'),
  decreaseVolume: msg('settings.action.decrease_volume', 'Decrease volume'),
  previousVolumeMeter: msg('settings.action.previous_volume_meter', 'Previous volume meter'),
  nextVolumeMeter: msg('settings.action.next_volume_meter', 'Next volume meter'),
  toggleMute: msg('settings.action.toggle_mute', 'Toggle mute'),
  musicPrev: msg('settings.action.music_prev', 'Previous track'),
  musicNext: msg('settings.action.music_next', 'Next track'),
  musicPlay: msg('settings.action.music_play', 'Play / pause'),

  // ---- 兜底与空槽（`UNKNOWN_ACTION_DESCRIPTION` 是本仓自写；空槽是官方 `InputSettingsStrings.ActionHasNoKeyBinding`「(none)」） ----
  unknownAction: msg('settings.action.unknown_action', '(unknown action)'),
  noKeyBinding: msg('settings.action.no_key_binding', '(none)'),
}

registerTranslations({ zh, ja, ko })
