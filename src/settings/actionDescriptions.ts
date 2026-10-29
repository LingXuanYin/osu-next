// 32 号票 D254 前半：改键行显示动作的中文描述（不显示内部 id）。
//
// 每个描述照官方 `GetLocalisableDescription()` 的英文原文翻译（`KeyBindingRow.cs:184` 的 `Caption`）。
// 游玩动作的描述写在各模式 `*InputManager.cs` 的枚举特性上，字符串在 `osu.Game/Localisation/<模式>/ActionStrings.cs`；
// 全局快捷键的描述写在 `osu.Game/Input/Bindings/GlobalActionContainer.cs` 的 `GlobalAction` 枚举特性上，
// 字符串在 `osu.Game/Localisation/GlobalActionKeyBindingStrings.cs`。每行注释给出官方枚举成员行号 → 字符串行号 → 英文原文。
// 全部行号取自 `pinned-b11b274d`，由 `.tmp/32c/evidence/seg1/gen_desc.mjs` 生成后人工核对。
//
// 单测 `actionDescriptions.test.mts`：每个动作都有描述，且描述不等于 id。

import type { GlobalActionId, RulesetActionId } from './keybinds.ts'

/** 游玩动作：osu! / taiko / catch。枚举成员行号 → `ActionStrings.cs` 行号 → 英文原文。 */
const RULESET_ACTION_DESCRIPTIONS: Readonly<Record<string, string>> = {
  // osu!：`OsuInputManager.cs:110,113,116` → `Localisation/Osu/ActionStrings.cs:15,20,25`
  leftButton: '左键', // "Left button"
  rightButton: '右键', // "Right button"
  smoke: '烟雾', // "Smoke"
  // taiko：`TaikoInputManager.cs:24,27,30,33` → `Localisation/Taiko/ActionStrings.cs:15,20,25,30`
  rimLeft: '左边缘', // "Left (rim)"（官方 LeftRim）
  centreLeft: '左中心', // "Left (centre)"（官方 LeftCentre）
  centreRight: '右中心', // "Right (centre)"（官方 RightCentre）
  rimRight: '右边缘', // "Right (rim)"（官方 RightRim）
  // catch：`CatchInputManager.cs:24,27,30` → `Localisation/Catch/ActionStrings.cs:15,20,25`
  moveLeft: '向左移动', // "Move left"
  moveRight: '向右移动', // "Move right"
  dash: '启动冲刺', // "Engage dash"
}

/**
 * 全局快捷键：`GlobalActionContainer.cs` 的 `GlobalAction` 枚举成员行号 → `GlobalActionKeyBindingStrings.cs` 行号 → 英文原文。
 * 我方的动作 id 与官方枚举名大小写不同或有别名的，逐行注明（`resetKeyBindings` ↔ `ResetInputSettings`，`toggleFpsDisplay` ↔ `ToggleFPSDisplay`）。
 */
const GLOBAL_ACTION_DESCRIPTIONS: Readonly<Record<string, string>> = {
  // general
  selectPrevious: '上一个选项', // GlobalActionContainer.cs:314 → GlobalActionKeyBindingStrings.cs:125 "select_previous"
  selectNext: '下一个选项', // GlobalActionContainer.cs:317 → GlobalActionKeyBindingStrings.cs:130 "select_next"
  select: '确认', // GlobalActionContainer.cs:296 → GlobalActionKeyBindingStrings.cs:95 "select"
  back: '返回', // GlobalActionContainer.cs:287 → GlobalActionKeyBindingStrings.cs:80 "back"
  home: '首页', // GlobalActionContainer.cs:320 → GlobalActionKeyBindingStrings.cs:160 "home"
  toggleToolbar: '切换工具栏', // GlobalActionContainer.cs:257 → GlobalActionKeyBindingStrings.cs:30 "toggle_toolbar"
  resetKeyBindings: '重置输入设置', // GlobalActionContainer.cs:254 (ResetInputSettings) → GlobalActionKeyBindingStrings.cs:25 "reset_input_settings"
  randomSkin: '随机皮肤', // GlobalActionContainer.cs:344 → GlobalActionKeyBindingStrings.cs:230 "random_skin"
  previousSkin: '上一个皮肤', // GlobalActionContainer.cs:530 → GlobalActionKeyBindingStrings.cs:235 "previous_skin"
  nextSkin: '下一个皮肤', // GlobalActionContainer.cs:533 → GlobalActionKeyBindingStrings.cs:240 "next_skin"
  toggleGameplayMouseButtons: '切换游玩中鼠标按键', // GlobalActionContainer.cs:284 → GlobalActionKeyBindingStrings.cs:75 "toggle_gameplay_mouse_buttons"
  takeScreenshot: '截图', // GlobalActionContainer.cs:281 → GlobalActionKeyBindingStrings.cs:70 "take_screenshot"
  toggleFpsDisplay: '切换 FPS 计数器', // GlobalActionContainer.cs:422 (ToggleFPSDisplay) → GlobalActionKeyBindingStrings.cs:335 "toggle_fps_counter"
  // overlays
  toggleNowPlaying: '切换正在播放浮层', // GlobalActionContainer.cs:311 → GlobalActionKeyBindingStrings.cs:120 "toggle_now_playing"
  toggleSettings: '切换设置', // GlobalActionContainer.cs:260 → GlobalActionKeyBindingStrings.cs:35 "toggle_settings"
  toggleNotifications: '切换通知', // GlobalActionContainer.cs:323 → GlobalActionKeyBindingStrings.cs:165 "toggle_notifications"
  // inGame
  skipCutscene: '跳过过场', // GlobalActionContainer.cs:275 → GlobalActionKeyBindingStrings.cs:60 "skip_cutscene"
  quickRetry: '快速重试（按住）', // GlobalActionContainer.cs:278 → GlobalActionKeyBindingStrings.cs:65 "quick_retry"
  quickExit: '快速退出（按住）', // GlobalActionContainer.cs:299 → GlobalActionKeyBindingStrings.cs:100 "quick_exit"
  decreaseScrollSpeed: '降低滚动速度', // GlobalActionContainer.cs:293 → GlobalActionKeyBindingStrings.cs:90 "decrease_scroll_speed"
  increaseScrollSpeed: '提高滚动速度', // GlobalActionContainer.cs:290 → GlobalActionKeyBindingStrings.cs:85 "increase_scroll_speed"
  toggleInGameInterface: '切换游戏内界面', // GlobalActionContainer.cs:350 → GlobalActionKeyBindingStrings.cs:250 "toggle_in_game_interface"
  toggleInGameLeaderboard: '切换游戏内排行榜', // GlobalActionContainer.cs:446 → GlobalActionKeyBindingStrings.cs:255 "toggle_in_game_leaderboard"
  pauseGameplay: '暂停 / 继续游玩', // GlobalActionContainer.cs:326 → GlobalActionKeyBindingStrings.cs:175 "pause_gameplay"
  holdForHud: '按住显示 HUD', // GlobalActionContainer.cs:341 (HoldForHUD) → GlobalActionKeyBindingStrings.cs:225 "hold_for_hud"
  saveReplay: '保存回放', // GlobalActionContainer.cs:437 → GlobalActionKeyBindingStrings.cs:385 "save_replay"
  exportReplay: '导出回放', // GlobalActionContainer.cs:440 → GlobalActionKeyBindingStrings.cs:390 "export_replay"
  increaseOffset: '增加偏移', // GlobalActionContainer.cs:452 → GlobalActionKeyBindingStrings.cs:395 "increase_offset"
  decreaseOffset: '减少偏移', // GlobalActionContainer.cs:455 → GlobalActionKeyBindingStrings.cs:400 "decrease_offset"
  // replay
  togglePauseReplay: '暂停 / 继续回放', // GlobalActionContainer.cs:347 → GlobalActionKeyBindingStrings.cs:245 "toggle_pause_replay"
  fastForwardReplay: '快进回放', // GlobalActionContainer.cs:542 → GlobalActionKeyBindingStrings.cs:370 "fast_forward_replay"
  seekReplayBackward: '回放后退', // GlobalActionContainer.cs:386 → GlobalActionKeyBindingStrings.cs:355 "seek_replay_backward"
  seekReplayForward: '回放前进', // GlobalActionContainer.cs:383 → GlobalActionKeyBindingStrings.cs:350 "seek_replay_forward"
  stepReplayBackward: '回放后退一帧', // GlobalActionContainer.cs:461 → GlobalActionKeyBindingStrings.cs:365 "step_replay_backward"
  stepReplayForward: '回放前进一帧', // GlobalActionContainer.cs:458 → GlobalActionKeyBindingStrings.cs:360 "step_replay_forward"
  toggleReplaySettings: '切换回放设置', // GlobalActionContainer.cs:443 → GlobalActionKeyBindingStrings.cs:380 "toggle_replay_settings"
  // songSelect
  activatePreviousSet: '选中上一个谱面集', // GlobalActionContainer.cs:410 → GlobalActionKeyBindingStrings.cs:135 "activate_previous_set"
  activateNextSet: '选中下一个谱面集', // GlobalActionContainer.cs:413 → GlobalActionKeyBindingStrings.cs:140 "activate_next_set"
  expandPreviousGroup: '展开上一个分组', // GlobalActionContainer.cs:521 → GlobalActionKeyBindingStrings.cs:145 "expand_previous_group"
  expandNextGroup: '展开下一个分组', // GlobalActionContainer.cs:524 → GlobalActionKeyBindingStrings.cs:150 "expand_next_group"
  toggleCurrentGroup: '切换当前分组的展开', // GlobalActionContainer.cs:527 → GlobalActionKeyBindingStrings.cs:155 "toggle_current_group"
  toggleModSelection: '切换 mod 选择', // GlobalActionContainer.cs:353 → GlobalActionKeyBindingStrings.cs:260 "toggle_mod_selection"
  selectNextRandom: '随机', // GlobalActionContainer.cs:356 → GlobalActionKeyBindingStrings.cs:270 "select_next_random"
  selectPreviousRandom: '回退随机', // GlobalActionContainer.cs:359 → GlobalActionKeyBindingStrings.cs:275 "select_previous_random"
  toggleBeatmapOptions: '谱面选项', // GlobalActionContainer.cs:362 → GlobalActionKeyBindingStrings.cs:280 "toggle_beatmap_options"
  deselectAllMods: '取消选择全部 mod', // GlobalActionContainer.cs:416 → GlobalActionKeyBindingStrings.cs:265 "deselect_all_mods"
  increaseModSpeed: '提高 mod 速度', // GlobalActionContainer.cs:464 → GlobalActionKeyBindingStrings.cs:435 "increase_mod_speed"
  decreaseModSpeed: '降低 mod 速度', // GlobalActionContainer.cs:467 → GlobalActionKeyBindingStrings.cs:440 "decrease_mod_speed"
  absoluteScrollSongList: '绝对滚动谱面列表', // GlobalActionContainer.cs:512 → GlobalActionKeyBindingStrings.cs:485 "absolute_scroll_song_list"
  // audioControl
  increaseVolume: '提高音量', // GlobalActionContainer.cs:266 → GlobalActionKeyBindingStrings.cs:45 "increase_volume"
  decreaseVolume: '降低音量', // GlobalActionContainer.cs:269 → GlobalActionKeyBindingStrings.cs:50 "decrease_volume"
  previousVolumeMeter: '上一个音量计', // GlobalActionContainer.cs:377 → GlobalActionKeyBindingStrings.cs:340 "previous_volume_meter"
  nextVolumeMeter: '下一个音量计', // GlobalActionContainer.cs:380 → GlobalActionKeyBindingStrings.cs:345 "next_volume_meter"
  toggleMute: '切换静音', // GlobalActionContainer.cs:272 → GlobalActionKeyBindingStrings.cs:55 "toggle_mute"
  musicPrev: '上一首', // GlobalActionContainer.cs:305 → GlobalActionKeyBindingStrings.cs:110 "music_prev"
  musicNext: '下一首', // GlobalActionContainer.cs:302 → GlobalActionKeyBindingStrings.cs:105 "music_next"
  musicPlay: '播放 / 暂停', // GlobalActionContainer.cs:308 → GlobalActionKeyBindingStrings.cs:115 "music_play"
}

/** 找不到描述时的兜底：宁可显示一个明确的占位，也不把内部 id 露出来。表里齐全时不会走到这里（单测核对）。 */
export const UNKNOWN_ACTION_DESCRIPTION = '（未知动作）'

/**
 * mania 列动作：`key{n}`，n 从 0 起（与 `ManiaAction` 同序；`ManiaInputManager.cs:24` 的 `Key1` 没有显式赋值，是第 0 个值）。
 * 官方 `ActionStrings.Key(int)` 的英文是 "Key {0}"（`Localisation/Mania/ActionStrings.cs:15`），编号从 1 起 ⇒ 动作 n 的描述是「按键 n+1」。
 */
export function maniaColumnDescription(columnIndex: number): string {
  return `按键 ${columnIndex + 1}`
}

/** 动作 id → 中文描述。给 `KeybindsPanel.svelte` 的改键行用。 */
export function actionDescription(actionId: RulesetActionId | GlobalActionId): string {
  const direct = RULESET_ACTION_DESCRIPTIONS[actionId] ?? GLOBAL_ACTION_DESCRIPTIONS[actionId]
  if (direct !== undefined) return direct
  const mania = /^key(\d+)$/.exec(actionId)
  if (mania) return maniaColumnDescription(Number(mania[1]))
  return UNKNOWN_ACTION_DESCRIPTION
}
