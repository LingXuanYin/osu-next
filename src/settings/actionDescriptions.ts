// 32 号票 D254 前半：改键行显示动作的描述（不显示内部 id）。33 段 C 起文案在 `src/i18n/strings/actions.ts`（英文逐字照官方，zh 是原来的中文），这里只留动作 id → 文案的对应与官方出处。
//
// 每个描述照官方 `GetLocalisableDescription()` 的英文原文翻译（`KeyBindingRow.cs:184` 的 `Caption`）。
// 游玩动作的描述写在各模式 `*InputManager.cs` 的枚举特性上，字符串在 `osu.Game/Localisation/<模式>/ActionStrings.cs`；
// 全局快捷键的描述写在 `osu.Game/Input/Bindings/GlobalActionContainer.cs` 的 `GlobalAction` 枚举特性上，
// 字符串在 `osu.Game/Localisation/GlobalActionKeyBindingStrings.cs`。每行注释给出官方枚举成员行号 → 字符串行号 → 英文原文。
// 全部行号取自 `pinned-b11b274d`，由 `.tmp/32c/evidence/seg1/gen_desc.mjs` 生成后人工核对。
//
// 单测 `actionDescriptions.test.mts`：每个动作都有描述，且描述不等于 id。

import type { GlobalActionId, RulesetActionId } from './keybinds.ts'
import type { Message } from '../i18n/core.ts'
import { t } from '../i18n/index.ts'
import { ActionStrings as A } from '../i18n/strings/actions.ts'
import { CommonStrings } from '../i18n/strings/common.ts'

/** 游玩动作：osu! / taiko / catch。枚举成员行号 → `ActionStrings.cs` 行号 → 英文原文。 */
const RULESET_ACTION_DESCRIPTIONS: Readonly<Record<string, Message>> = {
  // osu!：`OsuInputManager.cs:110,113,116` → `Localisation/Osu/ActionStrings.cs:15,20,25`
  leftButton: A.leftButton, // "Left button"
  rightButton: A.rightButton, // "Right button"
  smoke: A.smoke, // "Smoke"
  // taiko：`TaikoInputManager.cs:24,27,30,33` → `Localisation/Taiko/ActionStrings.cs:15,20,25,30`
  rimLeft: A.rimLeft, // "Left (rim)"（官方 LeftRim）
  centreLeft: A.centreLeft, // "Left (centre)"（官方 LeftCentre）
  centreRight: A.centreRight, // "Right (centre)"（官方 RightCentre）
  rimRight: A.rimRight, // "Right (rim)"（官方 RightRim）
  // catch：`CatchInputManager.cs:24,27,30` → `Localisation/Catch/ActionStrings.cs:15,20,25`
  moveLeft: A.moveLeft, // "Move left"
  moveRight: A.moveRight, // "Move right"
  dash: A.dash, // "Engage dash"
}

/**
 * 全局快捷键：`GlobalActionContainer.cs` 的 `GlobalAction` 枚举成员行号 → `GlobalActionKeyBindingStrings.cs` 行号 → 英文原文。
 * 我方的动作 id 与官方枚举名大小写不同或有别名的，逐行注明（`resetKeyBindings` ↔ `ResetInputSettings`，`toggleFpsDisplay` ↔ `ToggleFPSDisplay`）。
 */
const GLOBAL_ACTION_DESCRIPTIONS: Readonly<Record<string, Message>> = {
  // general
  selectPrevious: A.selectPrevious, // GlobalActionContainer.cs:314 → GlobalActionKeyBindingStrings.cs:125 "select_previous"
  selectNext: A.selectNext, // GlobalActionContainer.cs:317 → GlobalActionKeyBindingStrings.cs:130 "select_next"
  select: A.select, // GlobalActionContainer.cs:296 → GlobalActionKeyBindingStrings.cs:95 "select"
  back: CommonStrings.back, // GlobalActionContainer.cs:287 → GlobalActionKeyBindingStrings.cs:80 "back"
  home: A.home, // GlobalActionContainer.cs:320 → GlobalActionKeyBindingStrings.cs:160 "home"
  toggleToolbar: A.toggleToolbar, // GlobalActionContainer.cs:257 → GlobalActionKeyBindingStrings.cs:30 "toggle_toolbar"
  resetKeyBindings: A.resetKeyBindings, // GlobalActionContainer.cs:254 (ResetInputSettings) → GlobalActionKeyBindingStrings.cs:25 "reset_input_settings"
  randomSkin: A.randomSkin, // GlobalActionContainer.cs:344 → GlobalActionKeyBindingStrings.cs:230 "random_skin"
  previousSkin: A.previousSkin, // GlobalActionContainer.cs:530 → GlobalActionKeyBindingStrings.cs:235 "previous_skin"
  nextSkin: A.nextSkin, // GlobalActionContainer.cs:533 → GlobalActionKeyBindingStrings.cs:240 "next_skin"
  toggleGameplayMouseButtons: A.toggleGameplayMouseButtons, // GlobalActionContainer.cs:284 → GlobalActionKeyBindingStrings.cs:75 "toggle_gameplay_mouse_buttons"
  takeScreenshot: A.takeScreenshot, // GlobalActionContainer.cs:281 → GlobalActionKeyBindingStrings.cs:70 "take_screenshot"
  toggleFpsDisplay: A.toggleFpsDisplay, // GlobalActionContainer.cs:422 (ToggleFPSDisplay) → GlobalActionKeyBindingStrings.cs:335 "toggle_fps_counter"
  // overlays
  toggleNowPlaying: A.toggleNowPlaying, // GlobalActionContainer.cs:311 → GlobalActionKeyBindingStrings.cs:120 "toggle_now_playing"
  toggleSettings: A.toggleSettings, // GlobalActionContainer.cs:260 → GlobalActionKeyBindingStrings.cs:35 "toggle_settings"
  toggleNotifications: A.toggleNotifications, // GlobalActionContainer.cs:323 → GlobalActionKeyBindingStrings.cs:165 "toggle_notifications"
  // inGame
  skipCutscene: A.skipCutscene, // GlobalActionContainer.cs:275 → GlobalActionKeyBindingStrings.cs:60 "skip_cutscene"
  quickRetry: A.quickRetry, // GlobalActionContainer.cs:278 → GlobalActionKeyBindingStrings.cs:65 "quick_retry"
  quickExit: A.quickExit, // GlobalActionContainer.cs:299 → GlobalActionKeyBindingStrings.cs:100 "quick_exit"
  decreaseScrollSpeed: A.decreaseScrollSpeed, // GlobalActionContainer.cs:293 → GlobalActionKeyBindingStrings.cs:90 "decrease_scroll_speed"
  increaseScrollSpeed: A.increaseScrollSpeed, // GlobalActionContainer.cs:290 → GlobalActionKeyBindingStrings.cs:85 "increase_scroll_speed"
  toggleInGameInterface: A.toggleInGameInterface, // GlobalActionContainer.cs:350 → GlobalActionKeyBindingStrings.cs:250 "toggle_in_game_interface"
  toggleInGameLeaderboard: A.toggleInGameLeaderboard, // GlobalActionContainer.cs:446 → GlobalActionKeyBindingStrings.cs:255 "toggle_in_game_leaderboard"
  pauseGameplay: A.pauseGameplay, // GlobalActionContainer.cs:326 → GlobalActionKeyBindingStrings.cs:175 "pause_gameplay"
  holdForHud: A.holdForHud, // GlobalActionContainer.cs:341 (HoldForHUD) → GlobalActionKeyBindingStrings.cs:225 "hold_for_hud"
  saveReplay: A.saveReplay, // GlobalActionContainer.cs:437 → GlobalActionKeyBindingStrings.cs:385 "save_replay"
  exportReplay: A.exportReplay, // GlobalActionContainer.cs:440 → GlobalActionKeyBindingStrings.cs:390 "export_replay"
  increaseOffset: A.increaseOffset, // GlobalActionContainer.cs:452 → GlobalActionKeyBindingStrings.cs:395 "increase_offset"
  decreaseOffset: A.decreaseOffset, // GlobalActionContainer.cs:455 → GlobalActionKeyBindingStrings.cs:400 "decrease_offset"
  // replay
  togglePauseReplay: A.togglePauseReplay, // GlobalActionContainer.cs:347 → GlobalActionKeyBindingStrings.cs:245 "toggle_pause_replay"
  fastForwardReplay: A.fastForwardReplay, // GlobalActionContainer.cs:542 → GlobalActionKeyBindingStrings.cs:370 "fast_forward_replay"
  seekReplayBackward: A.seekReplayBackward, // GlobalActionContainer.cs:386 → GlobalActionKeyBindingStrings.cs:355 "seek_replay_backward"
  seekReplayForward: A.seekReplayForward, // GlobalActionContainer.cs:383 → GlobalActionKeyBindingStrings.cs:350 "seek_replay_forward"
  stepReplayBackward: A.stepReplayBackward, // GlobalActionContainer.cs:461 → GlobalActionKeyBindingStrings.cs:365 "step_replay_backward"
  stepReplayForward: A.stepReplayForward, // GlobalActionContainer.cs:458 → GlobalActionKeyBindingStrings.cs:360 "step_replay_forward"
  toggleReplaySettings: A.toggleReplaySettings, // GlobalActionContainer.cs:443 → GlobalActionKeyBindingStrings.cs:380 "toggle_replay_settings"
  // songSelect
  activatePreviousSet: A.activatePreviousSet, // GlobalActionContainer.cs:410 → GlobalActionKeyBindingStrings.cs:135 "activate_previous_set"
  activateNextSet: A.activateNextSet, // GlobalActionContainer.cs:413 → GlobalActionKeyBindingStrings.cs:140 "activate_next_set"
  expandPreviousGroup: A.expandPreviousGroup, // GlobalActionContainer.cs:521 → GlobalActionKeyBindingStrings.cs:145 "expand_previous_group"
  expandNextGroup: A.expandNextGroup, // GlobalActionContainer.cs:524 → GlobalActionKeyBindingStrings.cs:150 "expand_next_group"
  toggleCurrentGroup: A.toggleCurrentGroup, // GlobalActionContainer.cs:527 → GlobalActionKeyBindingStrings.cs:155 "toggle_current_group"
  toggleModSelection: A.toggleModSelection, // GlobalActionContainer.cs:353 → GlobalActionKeyBindingStrings.cs:260 "toggle_mod_selection"
  selectNextRandom: A.selectNextRandom, // GlobalActionContainer.cs:356 → GlobalActionKeyBindingStrings.cs:270 "select_next_random"
  selectPreviousRandom: A.selectPreviousRandom, // GlobalActionContainer.cs:359 → GlobalActionKeyBindingStrings.cs:275 "select_previous_random"
  toggleBeatmapOptions: A.toggleBeatmapOptions, // GlobalActionContainer.cs:362 → GlobalActionKeyBindingStrings.cs:280 "toggle_beatmap_options"
  deselectAllMods: A.deselectAllMods, // GlobalActionContainer.cs:416 → GlobalActionKeyBindingStrings.cs:265 "deselect_all_mods"
  increaseModSpeed: A.increaseModSpeed, // GlobalActionContainer.cs:464 → GlobalActionKeyBindingStrings.cs:435 "increase_mod_speed"
  decreaseModSpeed: A.decreaseModSpeed, // GlobalActionContainer.cs:467 → GlobalActionKeyBindingStrings.cs:440 "decrease_mod_speed"
  absoluteScrollSongList: A.absoluteScrollSongList, // GlobalActionContainer.cs:512 → GlobalActionKeyBindingStrings.cs:485 "absolute_scroll_song_list"
  // audioControl
  increaseVolume: A.increaseVolume, // GlobalActionContainer.cs:266 → GlobalActionKeyBindingStrings.cs:45 "increase_volume"
  decreaseVolume: A.decreaseVolume, // GlobalActionContainer.cs:269 → GlobalActionKeyBindingStrings.cs:50 "decrease_volume"
  previousVolumeMeter: A.previousVolumeMeter, // GlobalActionContainer.cs:377 → GlobalActionKeyBindingStrings.cs:340 "previous_volume_meter"
  nextVolumeMeter: A.nextVolumeMeter, // GlobalActionContainer.cs:380 → GlobalActionKeyBindingStrings.cs:345 "next_volume_meter"
  toggleMute: A.toggleMute, // GlobalActionContainer.cs:272 → GlobalActionKeyBindingStrings.cs:55 "toggle_mute"
  musicPrev: A.musicPrev, // GlobalActionContainer.cs:305 → GlobalActionKeyBindingStrings.cs:110 "music_prev"
  musicNext: A.musicNext, // GlobalActionContainer.cs:302 → GlobalActionKeyBindingStrings.cs:105 "music_next"
  musicPlay: A.musicPlay, // GlobalActionContainer.cs:308 → GlobalActionKeyBindingStrings.cs:115 "music_play"
}

/** 找不到描述时的兜底：宁可显示一个明确的占位，也不把内部 id 露出来。表里齐全时不会走到这里（单测核对）。 */
export const UNKNOWN_ACTION_DESCRIPTION: Message = A.unknownAction

/**
 * mania 列动作：`key{n}`，n 从 0 起（与 `ManiaAction` 同序；`ManiaInputManager.cs:24` 的 `Key1` 没有显式赋值，是第 0 个值）。
 * 官方 `ActionStrings.Key(int)` 的英文是 "Key {0}"（`Localisation/Mania/ActionStrings.cs:15`），编号从 1 起 ⇒ 动作 n 的描述是「按键 n+1」。
 */
export function maniaColumnDescription(columnIndex: number): string {
  return t(A.maniaKey, { number: columnIndex + 1 })
}

/** 动作 id → 当前界面语言的描述（33 段 C：随语言走；英文原文照官方，见 `strings/actions.ts`）。给 `KeybindsPanel.svelte` 的改键行用。 */
export function actionDescription(actionId: RulesetActionId | GlobalActionId): string {
  const direct = RULESET_ACTION_DESCRIPTIONS[actionId] ?? GLOBAL_ACTION_DESCRIPTIONS[actionId]
  if (direct !== undefined) return t(direct)
  const mania = /^key(\d+)$/.exec(actionId)
  if (mania) return maniaColumnDescription(Number(mania[1]))
  return t(UNKNOWN_ACTION_DESCRIPTION)
}
