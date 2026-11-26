// 33 段 C：Mods 浮层里设置与预设相关的文案——定制区（`ModCustomisationPanel.svelte`）、个人预设列（`ModPresetColumn.svelte`）、新建 / 编辑预设弹层（`ModPresetPopover.svelte`）、
// 预设右键菜单（`mods/modPresets.ts`）、变速热键提示（`mods/modSpeedHotkey.ts`）。
// 英文原文：官方有同名界面元素的照官方 `ModSelectOverlayStrings.cs` / `CommonStrings.cs` / `DialogStrings.cs` / `ToastStrings.cs`（出处写在条目上），官方没有的自写；
// `zh` 是迁移前界面上的中文，ja / ko 自译。Mod 名称、缩写与各 mod 设置项的名字（`catalogue.ts` / `modSettingRules.ts`）是官方原名，不翻译。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/mods.ts'
import ko from '../locales/ko/mods.ts'
import zh from '../locales/zh/mods.ts'

export const ModsStrings = {
  // ---- 定制区（官方 `ModSelectOverlayStrings.CustomisationPanelHeader`「Customise」、`CustomisationPanelDisabledReason`；重置钮、种子框占位本仓自写） ----
  customise: msg('mods.customisation.header', 'Customise'),
  customiseDisabled: msg('mods.customisation.disabled_reason', 'No mod selected which can be customised.'),
  followBeatmap: msg('mods.customisation.follow_beatmap', 'Follow the beatmap value'),
  followBeatmapFor: msg('mods.customisation.follow_beatmap_for', '{label}: follow the beatmap value'),
  reset: msg('mods.customisation.reset', 'Reset'),
  seedRandom: msg('mods.customisation.seed_random', 'Random'),

  // ---- 个人预设列与弹层（官方 `ModSelectOverlayStrings.PersonalPresets` / `AddPreset` / `UseCurrentMods`、`CommonStrings.Name` / `Description` / `MenuBarEdit`、`WebCommonStrings.ButtonsSave` / `ButtonsDelete`、`DialogStrings.DeletionHeaderText`） ----
  presetsTitle: msg('mods.presets.title', 'Personal Presets'),
  addPreset: msg('mods.presets.add', 'Add preset'),
  editPreset: msg('mods.presets.edit_title', 'Edit preset'),
  presetActions: msg('mods.presets.actions', 'Preset actions'),
  edit: msg('mods.presets.edit', 'Edit'),
  delete: msg('mods.presets.delete', 'Delete'),
  deleteTitle: msg('mods.presets.delete_title', 'Are you sure you want to delete the following:'),
  name: msg('mods.presets.name', 'Name'),
  description: msg('mods.presets.description', 'Description'),
  useCurrentMods: msg('mods.presets.use_current_mods', 'Use current mods'),
  save: msg('mods.presets.save', 'Save'),

  // ---- 变速热键提示（官方 `SpeedChangeToast`：标题 `ModCustomisation`「Mod Customisation」、正文 `ToastStrings.SpeedChangedTo`「Speed changed to {0:N2}x」、附加文字是两个热键） ----
  speedChangedToast: msg('mods.speed_toast', 'Mod Customisation: Speed changed to {speed}x ({increaseKeys} / {decreaseKeys})'),

  // ---- mod 卡的悬停提示的互斥行（308；官方 `IncompatibilityDisplayingTooltip.cs:37`、`:57`，英文逐字照官方） ----
  incompatibleWith: msg('mods.tooltip.incompatible_with', 'Incompatible with:'),
  compatibleWithAll: msg('mods.tooltip.compatible_with_all', 'Compatible with all mods'),
}

registerTranslations({ zh, ja, ko })
