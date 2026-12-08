// 33 段 C：设置抽屉（`src/settings/SettingsScreen.svelte`）、恢复默认按钮（`RevertToDefaultButton.svelte`）与设置变更提示条（`osd.ts`）的文案。
// 英文原文：官方有同名界面元素的照官方 `osu.Game/Localisation/*Strings.cs`（出处写在条目上），官方没有的自写；`zh` 就是迁移前界面上的中文。
// 条目标签 / 分区 / 小节标题在 `settingsSearch.ts`（`strings/settingsSearch.ts`），这里只放抽屉里别的文字。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/settingsScreen.ts'
import ko from '../locales/ko/settingsScreen.ts'
import zh from '../locales/zh/settingsScreen.ts'

export const SettingsScreenStrings = {
  // ---- 抽屉的外框、搜索与空状态（`SettingsStrings.HeaderTitle`「settings」；官方搜索框占位是 `CommonStrings.TypeToSearch`，本仓自写） ----
  title: msg('settings.screen.title', 'Settings'),
  sections: msg('settings.screen.sections', 'Settings sections'),
  close: msg('settings.screen.close', 'Close'),
  // 123（E-12）：页头标题下的副标题（官方 `SettingsStrings.HeaderDescription`，`SettingsOverlay.cs:30`、`:61`；英文里指本产品的 `osu!` 换成 `osu!next`，同 `firstRun.ts` 的做法）。
  subtitle: msg('settings.screen.subtitle', 'change the way osu!next behaves'),
  searchPlaceholder: msg('settings.screen.search_placeholder', 'Search settings'),
  searchEmpty: msg('settings.screen.search_empty', 'No matching settings'),
  // #10 A12：滑条值为 0 时的标签（官方 `CommonStrings.Disabled`，`GeneralSettings.cs:42`）。
  valueDisabled: msg('settings.screen.value_disabled', 'Disabled'),
  frameLimitNote: msg('settings.screen.frame_limit_note', 'In a browser the frame rate follows the display refresh rate; this setting does not change it.'),
  taikoHitAnimationsTooltip: msg('settings.screen.taiko_hit_animations_tooltip', 'When on, hit notes fly off the screen; when off, they disappear immediately'),
  taikoRateAdjustedTooltip: msg('settings.screen.taiko_rate_adjusted_tooltip', 'Hits will fly faster or slower when beatmap rate is adjusted via mods.'),
  // #159：纵向下落轨道的说明与三个选项（官方没有，本仓自写）。
  taikoVerticalTrackTooltip: msg('settings.screen.taiko_vertical_track_tooltip', 'Notes fall from the top of the screen to a judgement circle at the bottom. Display only: judgement and scoring are unchanged.'),
  taikoVerticalTrackAuto: msg('settings.screen.taiko_vertical_track_auto', 'Automatic (portrait screens)'),
  taikoVerticalTrackAlways: msg('settings.screen.taiko_vertical_track_always', 'Always'),
  taikoVerticalTrackNever: msg('settings.screen.taiko_vertical_track_never', 'Never'),
  osuHitAnimationsTooltip: msg('settings.screen.osu_hit_animations_tooltip', 'When enabled, hit circles will play an animation when hit. When disabled, they will disappear almost immediately.'),

  // ---- 输入 > 快捷键与游玩键位、改键子面板的页眉（官方 `BindingSettingsStrings.ChangeBindingsButton`、`InputSettingsStrings.KeyBindingPanelHeader` / `KeyBindingPanelDescription`） ----
  configureTooltip: msg('settings.screen.configure_tooltip', 'change global shortcut keys and gameplay bindings'),
  keybindsTitle: msg('settings.screen.keybinds_title', 'Key configuration'),
  keybindsDescription: msg('settings.screen.keybinds_description', 'Customise your keys!'),
  keybindsSearchPlaceholder: msg('settings.screen.keybinds_search_placeholder', 'Search key bindings'),

  // ---- 皮肤（官方 `SkinSection.cs`：`CommonStrings.Rename`、`WebCommonStrings.ButtonsDelete`、`SkinSettingsStrings.SkinName`、`WebCommonStrings.ButtonsSave`；删除确认与提示本仓自写） ----
  skinRename: msg('settings.screen.skin_rename', 'Rename'),
  skinDelete: msg('settings.screen.skin_delete', 'Delete'),
  skinName: msg('settings.screen.skin_name', 'Skin name'),
  skinSave: msg('settings.screen.skin_save', 'Save'),
  skinDeleteTitle: msg('settings.screen.skin_delete_title', 'Delete skin?'),
  skinDeleteMessage: msg('settings.screen.skin_delete_message', '"{name}" will be deleted, and the default skin will be restored.'),
  skinReadFailed: msg('settings.screen.skin_read_failed', 'Skin loading failed: the file could not be read (it was moved or changed after selection). Please choose it again.'),
  skinLoadFailed: msg('settings.screen.skin_load_failed', 'Skin loading failed: {error}'),
  // 123（E-17）：皮肤导入控件的按钮与状态行（官方没有对应物；原来是浏览器原生文件框，文字由浏览器按系统语言显示）。
  skinImportChoose: msg('settings.screen.skin_import_choose', 'Choose file'),
  skinImportNone: msg('settings.screen.skin_import_none', 'No skin imported yet'),
  skinImportDone: msg('settings.screen.skin_import_done', 'Imported "{name}"'),
  skinRestored: msg('settings.screen.skin_restored', 'Restored the default skin'),
  // #198：导入的旧版皮肤对齐 lazer / stable（官方没有对应物）。
  skinLegacyFidelityLazer: msg('settings.screen.skin_legacy_fidelity_lazer', 'Match lazer'),
  skinLegacyFidelityStable: msg('settings.screen.skin_legacy_fidelity_stable', 'Match stable'),
  skinLegacyFidelityHint: msg('settings.screen.skin_legacy_fidelity_hint', 'Only affects imported .osk skins. Match stable also uses the skin for the menu cursor, interface sounds, results and pause screens.'),

  // ---- 300 维护分区：危险确认框（官方 `Overlays/Dialog/DangerousActionDialog.cs` 的构造：标题 `DialogStrings.CautionHeaderText`，按钮 `DialogStrings.Confirm` / `Cancel`）、四条正文（`DeleteConfirmationContentStrings.cs`）、
  //      模组预设的两条提示（`MaintenanceSettingsStrings.cs`，本仓以 toast 呈现）----
  maintenanceCautionTitle: msg('settings.screen.maintenance_caution_title', 'Caution'),
  maintenanceConfirm: msg('settings.screen.maintenance_confirm', 'Yes. Go for it.'),
  maintenanceCancel: msg('settings.screen.maintenance_cancel', 'No! Abort mission'),
  maintenanceConfirmBeatmaps: msg('settings.screen.maintenance_confirm_beatmaps', 'Are you sure you want to delete all beatmaps? This cannot be undone!'),
  maintenanceConfirmSkins: msg('settings.screen.maintenance_confirm_skins', 'Are you sure you want to delete all skins? This cannot be undone!'),
  maintenanceConfirmScores: msg('settings.screen.maintenance_confirm_scores', 'Are you sure you want to delete all scores? This cannot be undone!'),
  maintenanceConfirmModPresets: msg('settings.screen.maintenance_confirm_mod_presets', 'Are you sure you want to delete all mod presets? This cannot be undone!'),
  maintenanceModPresetsDeleted: msg('settings.screen.maintenance_mod_presets_deleted', 'Deleted all mod presets!'),
  maintenanceModPresetsNone: msg('settings.screen.maintenance_mod_presets_none', 'No mod presets found to delete!'),
  // 300：谱面、皮肤、成绩的完成提示（官方 `ModelManager.cs` 的 `Delete`：「Deleted all …!」与「No … found to delete!」）。
  maintenanceBeatmapsDeleted: msg('settings.screen.maintenance_beatmaps_deleted', 'Deleted all beatmaps!'),
  maintenanceBeatmapsNone: msg('settings.screen.maintenance_beatmaps_none', 'No beatmaps found to delete!'),
  maintenanceSkinsDeleted: msg('settings.screen.maintenance_skins_deleted', 'Deleted all skins!'),
  maintenanceSkinsNone: msg('settings.screen.maintenance_skins_none', 'No skins found to delete!'),
  maintenanceScoresDeleted: msg('settings.screen.maintenance_scores_deleted', 'Deleted all scores!'),
  maintenanceScoresNone: msg('settings.screen.maintenance_scores_none', 'No scores found to delete!'),

  // ---- 下拉的选项（设置页的下拉与变更提示条共用；官方 `GameplaySettingsStrings.AlwaysShowHUD` / `HideDuringGameplay` / `NeverShowHUD`、framework `FrameSync` 的 Description、`RulesetSettingsStrings.ScrollingDirectionDown` / `Up` / `BorderNone` / `BorderCorners` / `BorderFull`） ----
  hudAlways: msg('settings.screen.hud_always', 'Always'),
  hudHideDuringGameplay: msg('settings.screen.hud_hide_during_gameplay', 'Hide during gameplay'),
  hudNever: msg('settings.screen.hud_never', 'Never'),
  // #158：按键计数器样式（本仓的项，官方没有；Flow 是官方组件名 `FlowKeyCounterDisplay`，各语言照原词）。
  keyCounterStyleClassic: msg('settings.screen.key_counter_style_classic', 'Classic'),
  keyCounterStyleFlow: msg('settings.screen.key_counter_style_flow', 'Flow'),
  frameSyncVsync: msg('settings.screen.frame_sync_vsync', 'VSync'),
  frameSync2x: msg('settings.screen.frame_sync_2x', '2x refresh rate'),
  frameSync4x: msg('settings.screen.frame_sync_4x', '4x refresh rate'),
  frameSync8x: msg('settings.screen.frame_sync_8x', '8x refresh rate'),
  frameSyncUnlimited: msg('settings.screen.frame_sync_unlimited', 'Basically unlimited'),
  directionDown: msg('settings.screen.direction_down', 'Down'),
  directionUp: msg('settings.screen.direction_up', 'Up'),
  borderNone: msg('settings.screen.border_none', 'None'),
  borderCorners: msg('settings.screen.border_corners', 'Corners'),
  borderFull: msg('settings.screen.border_full', 'Full'),

  // ---- 恢复默认按钮（`CommonStrings.RevertToDefault`） ----
  revertToDefault: msg('settings.screen.revert_to_default', 'Revert to default'),

  // ---- 设置变更提示条的设置名（官方 `OsuConfigManager.CreateTrackedSettings`：`GlobalActionKeyBindingStrings.ToggleFPSCounter` / `ToggleGameplayMouseButtons` / `ToggleInGameLeaderboard`、`GameplaySettingsStrings.HUDVisibilityMode`、`SkinSettingsStrings.SkinSectionHeader`、`GraphicsSettingsStrings.FrameLimiter`、`AudioSettingsStrings` 的音量名） ----
  osdMasterVolume: msg('settings.osd.master_volume', 'Master volume'),
  osdMusicVolume: msg('settings.osd.music_volume', 'Music volume'),
  osdEffectVolume: msg('settings.osd.effect_volume', 'Effect volume'),
  osdHitsoundVolume: msg('settings.osd.hitsound_volume', 'Hitsound volume'),
  osdInactiveVolume: msg('settings.osd.inactive_volume', 'Master volume (window inactive)'),
  osdFps: msg('settings.osd.fps', 'Toggle FPS counter'),
  osdMouseButtons: msg('settings.osd.mouse_buttons', 'Toggle gameplay mouse buttons'),
  osdHudVisibility: msg('settings.osd.hud_visibility', 'HUD overlay visibility mode'),
  osdGameplayLeaderboard: msg('settings.osd.gameplay_leaderboard', 'Toggle in-game leaderboard'),
  osdManiaScrollSpeed: msg('settings.osd.mania_scroll_speed', 'Scroll speed'),
  osdFrameSync: msg('settings.osd.frame_sync', 'Frame limiter'),
  osdSkin: msg('settings.osd.skin', 'Skin'),

  // ---- 设置变更提示条的值与快捷键行（官方布尔值是 `CommonStrings.Enabled` / `Disabled` 的小写；快捷键行 `{0}: {1}`） ----
  osdOn: msg('settings.osd.on', 'enabled'),
  osdOff: msg('settings.osd.off', 'disabled'),
  osdToggleInterface: msg('settings.osd.toggle_interface', 'Toggle interface: {keys}'),
  osdHoldToShow: msg('settings.osd.hold_to_show', 'Hold to show: {keys}'),
  osdActionWithKeys: msg('settings.osd.action_with_keys', '{action}: {keys}'),
}

registerTranslations({ zh, ja, ko })
