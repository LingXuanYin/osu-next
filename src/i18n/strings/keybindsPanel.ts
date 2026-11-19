// 33 段 C：改键子面板（`src/settings/KeybindsPanel.svelte`）的文案。英文原文：官方有同名界面元素的照官方（`InputSettingsStrings.cs` 的 PendingBinding / ClearBindingButton / ResetSectionButton /
// KeepExistingBinding / ApplyNewBinding，`CommonStrings.ButtonsCancel`），官方没有的自写；`zh` 是迁移前界面上的中文，ja / ko 自译。
// 子面板外框（页眉、返回、搜索框）在 `strings/settingsScreen.ts`，动作名在 `strings/actions.ts`。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/keybindsPanel.ts'
import ko from '../locales/ko/keybindsPanel.ts'
import zh from '../locales/zh/keybindsPanel.ts'

export const KeybindsPanelStrings = {
  // ---- 标签页与下拉的可读名称（本仓自写；官方没有标签页，分类标题是 `InputSettingsStrings.GlobalKeyBindingHeader` 等） ----
  tabRuleset: msg('settings.keybinds.tab_ruleset', 'Gameplay actions'),
  tabGlobal: msg('settings.keybinds.tab_global', 'Global shortcuts'),
  rulesetLabel: msg('settings.keybinds.ruleset_label', 'Ruleset'),
  maniaVariantLabel: msg('settings.keybinds.mania_variant_label', 'Mania key count'),
  globalCategoryLabel: msg('settings.keybinds.global_category_label', 'Global shortcut category'),

  // ---- 全局快捷键分类下拉的选项名（50d）。官方是逐小节平铺：Overlays / Audio / Song Select / In Game / Replay 的标题在 `InputSettingsStrings.cs:30-50`（`GlobalKeyBindingsSection.cs:27-34`），
  //      General 小节标题是 `string.Empty`（`:27`），下拉需要一个名字，取 `CommonStrings.General`（已知偏离：本仓用下拉，官方平铺）。 ----
  categoryGeneral: msg('settings.keybinds.category_general', 'General'),
  categoryOverlays: msg('settings.keybinds.category_overlays', 'Overlays'),
  categoryInGame: msg('settings.keybinds.category_in_game', 'In Game'),
  categoryReplay: msg('settings.keybinds.category_replay', 'Replay'),
  categorySongSelect: msg('settings.keybinds.category_song_select', 'Song Select'),
  categoryAudio: msg('settings.keybinds.category_audio', 'Audio'),

  // ---- 行、录入态与按钮（官方 `InputSettingsStrings.PendingBinding` / `ClearBindingButton` / `ResetSectionButton`、`CommonStrings.ButtonsCancel`） ----
  empty: msg('settings.keybinds.empty', 'No matching key bindings'),
  capturing: msg('settings.keybinds.capturing', 'Press a key combination to set a new binding...'),
  cancel: msg('settings.keybinds.cancel', 'Cancel'),
  clear: msg('settings.keybinds.clear', 'Clear binding'),
  resetCategory: msg('settings.keybinds.reset_category', 'Reset all bindings in section'),

  // ---- 错误与冲突提示（官方 `InputSettingsStrings.KeyBindingConflictDetected` / `KeepExistingBinding` / `ApplyNewBinding`，253 起冲突正文照官方；哪个动作、哪个键位由提示里的两条预览说明；错误文字自写） ----
  errorWheelBanned: msg('settings.keybinds.error_wheel_banned', 'Gameplay actions cannot be bound to the mouse wheel'),
  errorMouseButtons: msg('settings.keybinds.error_mouse_buttons', 'Global shortcuts cannot be bound to the left or right mouse button'),
  conflictTitle: msg('settings.keybinds.conflict_title', 'Key binding conflict'),
  conflictDetected: msg('settings.keybinds.conflict_detected', "The binding you've selected conflicts with another existing binding."),
  conflictKeep: msg('settings.keybinds.conflict_keep', 'Keep existing'),
  conflictApply: msg('settings.keybinds.conflict_apply', 'Apply new'),
}

registerTranslations({ zh, ja, ko })
