// 32c 第一阶段（故事 315）：设置抽屉的搜索。纯函数与纯数据，不碰 DOM——`SettingsScreen.svelte` 只读它的结果。
// 32d 2a（裁定 2，D345）：分区与小节照官方重排（`osu.Game/Overlays/SettingsOverlay.cs:37-47` 的分区顺序，
// `osu.Game/Overlays/Settings/Sections/*` 的小节），小节也参与过滤。
//
// 匹配规则逐条照官方 `SearchContainer<T>`（framework `pinned-framework-2026.629.0`，
// `osu.Framework/Graphics/Containers/SearchContainer.cs`，行号即该文件行号）：
//   · 词：按空格切开，丢掉空串（`:123`）。大小写不敏感的子串匹配（`:183`），非连续匹配关闭（`:41` 缺省 false）。
//   · 节点（分区、小节、条目）的 FilterTerms 吃掉的词，不再交给它的子节点（`match()` 的 `nonMatchingTerms`，`:169-171`）。
//   · 容器节点可见 ⇔ 它自己的 FilterTerms 吃掉了全部剩余词，或至少一个子节点可见（`matchSubTree` 里 `matching |= …`，`:127-154`）。
//     子节点只拿到父节点没吃掉的词（`:147`）；父节点吃掉全部词时子节点收到空列表，全部可见。
//   · 叶子（条目）可见 ⇔ 它的 FilterTerms 吃掉了从父节点传下来的全部剩余词（`:159-175`）。
//   · 没有搜索词 ⇒ 全部可见（`FilteringActive` 只在有词时为真，`:124`）。
//   ⇒ 词不能分摊到两个不同的条目上：「音量 按键」在「音量」小节里找不到同时含「按键」的条目，什么都不显示。
//
// 三层的 FilterTerms（本表照抄官方；标题 / 标签随界面语言走，英文原文与当前语言的搜索词放进 keywords）：
//   · 分区：`osu.Game/Overlays/Settings/SettingsSection.cs:35`，`FilterTerms => [Header]`。
//   · 小节：`osu.Game/Overlays/Settings/SettingsSubsection.cs:25`，`FilterTerms => [Header]`；子类可再加词，
//     如 `Input/BindingSettings.cs:16`（keybindings、controls、keyboard、keys、buttons）、`Gameplay/ModsSettings.cs:18`（mod）。
//   · 条目：`osu.Game/Overlays/Settings/SettingsItem.cs:120-134`，`FilterTerms` = Keywords + LabelText。标签本身也参与匹配，
//     所以 FPS 表的标签里有「FPS」「帧率」，搜这两个词时它会命中（官方的 Show FPS 同样会被 fps 命中）。
//
// 小节、分区、条目怎么消失（32d 2b 回源核过，推翻了 2a 审查裁定 6 的前提「官方是淡出」）：
//   · 小节：`SettingsSubsection.cs:27-30` `MatchingFilter` 的 set 是 `this.FadeTo(value ? 1 : 0)`，framework 的 `FadeTo` 缺省
//     `duration = 0, easing = None`（`TransformableExtensions.cs:323`），即**立刻**把 alpha 设成 0 或 1，没有淡出。alpha 为 0 时
//     `Drawable.IsPresent` 为假（`Drawable.cs:1342`，`Alpha > visibility_cutoff`），不占位。
//   · 分区、条目：`SettingsSection.cs:45-59`、`SettingsItem.cs:140-154` 的 `MatchingFilter` 只改 `IsPresent`，也是立刻、不占位。
//   · `SearchContainer.cs` 本身只调 `MatchingFilter`，没有任何时长或缓动。
//   ⇒ 官方没有淡出：不匹配的东西当帧消失、不占位。本仓三层都用 `hidden`，与官方一致，不是偏离。
//
// **关键词放在哪里、为什么**（票面要求写明）：放在这份数据表里，和分区、小节、条目的可见文字同表。理由：
//   (a) 搜索函数与 `SettingsScreen.svelte` 读的是同一张表——条目的文字在标记里取 `label`，所以不可能出现「渲染出来了
//       却搜不到」或「搜得到却没渲染」两份漂移的副本；(b) 关键词是数据不是标记，单测可以直接调；(c) 官方的关键词挂在
//       `SettingsItem.Keywords` 上（`SettingsItem.cs:136`），我方的条目不是类，同表是最接近的对应物。
//
// 范围（写进报告）：只索引主面板的条目。改键行（`KeybindsPanel`）不进索引——它的行是按当前标签页与规则集动态生成的；
//   主面板里改键只有一个「配置」按钮条目（官方 `BindingSettings.cs:16` 的 FilterTerms 也只挂在那个小节上）。
//   改键子面板的行搜索另有一套数据（`src/settings/keybindSubPanel.ts`），但匹配规则复用 `matchesFilterTerms()` 这里的同一份。

// 33 段 C：文案随界面语言走。分区 / 小节标题与条目标签是 getter（每次现取，`SettingsScreen.svelte` 在模板里读它们，语言一变就重渲）；
// 搜索词 = 英文原文（永远算）+ 当前语言的译文，所以「当前语言与英文都能搜到」（官方 FilterTerms 只含当前语言的文案，这是本仓为四语言放宽的一点）。
// 英文原文与各语言译文在 `src/i18n/strings/settingsSearch.ts`；标题 / 标签的英文照官方 `*Strings.cs`（出处写在各条目旁），官方没有的自写。

import { CommonStrings } from '../i18n/strings/common.ts'
import { FirstRunStrings } from '../i18n/strings/firstRun.ts'
import { GeneralSettingsStrings } from '../i18n/strings/generalSettings.ts'
import { SettingsScreenStrings } from '../i18n/strings/settingsScreen.ts'
import { SettingsSearchStrings as S } from '../i18n/strings/settingsSearch.ts'
import { PlatformStrings } from '../i18n/strings/platform.ts'
import type { Message } from '../i18n/core.ts'
import { t } from '../i18n/index.ts'

export type SettingsSectionId = 'general' | 'skin' | 'input' | 'interface' | 'gameplay' | 'osu' | 'taiko' | 'mania' | 'audio' | 'graphics' | 'maintenance'

export type SettingsSubsectionId =
  | 'general-quick-actions'
  | 'general-language'
  | 'input-binding'
  | 'input-mouse'
  | 'interface-general'
  | 'interface-main-menu'
  | 'interface-song-select'
  | 'gameplay-general'
  | 'gameplay-audio'
  | 'gameplay-background'
  | 'gameplay-beatmap'
  | 'gameplay-hud'
  | 'gameplay-input'
  | 'gameplay-mods'
  | 'ruleset-osu'
  | 'ruleset-taiko'
  | 'ruleset-mania'
  | 'audio-volume'
  | 'audio-offset'
  | 'graphics-renderer'
  | 'maintenance-beatmaps'
  | 'maintenance-skins'
  | 'maintenance-scores'
  | 'maintenance-mod-presets'

export interface SettingsSectionDef {
  readonly id: SettingsSectionId
  /** 分区标题（当前界面语言），同时是它的 FilterTerms 的第一项（`SettingsSection.cs:35`）。 */
  readonly title: string
  /** 官方 Header 的英文原文（`SettingsSection.cs:35` 的 FilterTerms 原文），只用于搜索。 */
  readonly keywords: readonly string[]
}

export interface SettingsSubsectionDef {
  readonly id: SettingsSubsectionId
  readonly section: SettingsSectionId
  /** 小节标题（当前界面语言），同时是它的 FilterTerms 的第一项（`SettingsSubsection.cs:25`）。 */
  readonly title: string
  /** 官方小节的 FilterTerms 额外词（英文 Header 与子类追加的词、当前语言的额外词），只用于搜索。 */
  readonly keywords: readonly string[]
}

/** 条目的父节点：挂在小节下（`subsection`），或直接挂在分区下（`section`，官方 `SkinSection.cs` 的控件没有小节）。二者恰有其一。 */
export type SettingsItemParent =
  | { readonly subsection: SettingsSubsectionId; readonly section?: undefined }
  | { readonly section: SettingsSectionId; readonly subsection?: undefined }

export type SettingsItemDef = SettingsItemParent & {
  /** 条目 id（kebab-case，不与 `SETTINGS_SCHEMA` 的键同名，避免被 `noBareStringKeys` 误伤）。 */
  readonly id: string
  /** 可见文字（当前界面语言）；标记里直接用它。同时进 FilterTerms（`SettingItem.cs:120-134` 的 LabelText）。 */
  readonly label: string
  /** 关键词（官方 `SettingsItem.Keywords`）：只用于搜索，不显示。含英文标签原文、英文关键词与当前语言的关键词。 */
  readonly keywords: readonly string[]
}

/** 一条「`|` 分隔的搜索词」文案切成词：空串丢掉。 */
function splitTerms(text: string): string[] {
  return text.split('|').filter((term) => term !== '')
}

/** 搜索词：英文原文那一串永远算，当前语言的译文那一串再加上（语言是英文时两串相同，重复无妨）。 */
function termsOf(terms: Message): string[] {
  return [...splitTerms(terms.en), ...splitTerms(t(terms))]
}

function section(id: SettingsSectionId, title: Message, englishKeywords: readonly string[]): SettingsSectionDef {
  return {
    id,
    get title() {
      return t(title)
    },
    get keywords() {
      return [title.en, ...englishKeywords]
    },
  }
}

function subsection(id: SettingsSubsectionId, sectionId: SettingsSectionId, title: Message, englishKeywords: readonly string[], terms?: Message): SettingsSubsectionDef {
  return {
    id,
    section: sectionId,
    get title() {
      return t(title)
    },
    get keywords() {
      return [title.en, ...englishKeywords, ...(terms === undefined ? [] : termsOf(terms))]
    },
  }
}

/**
 * `hint`：这个条目悬停时显示的提示文字（官方 `FormControl.HintText`）。#10 A19（89c81fa，ppy/osu PR 38881）起官方把提示文字也放进 FilterTerms：
 * `FormCheckBox.cs:138`、`FormTextBox.cs:256` 的 `FilterTerms => [Caption, HintText]`，`FormDropdown.cs:66-72` 在标题之后 `yield return HintText`。
 * 所以按提示里的词也能搜到这个条目。这里的 `hint` 必须与标记里 `title` 属性用的是同一条 Message（`SettingsScreen.svelte` 里读同一个字符串对象），免得搜到的和看到的不一致。
 */
function item(id: string, parent: SettingsItemParent, label: Message, terms: Message, hint?: Message): SettingsItemDef {
  return {
    id,
    ...parent,
    get label() {
      return t(label)
    },
    get keywords() {
      return [label.en, ...termsOf(terms), ...(hint === undefined ? [] : [hint.en, t(hint)])]
    },
  }
}

/** 分区顺序照官方 `SettingsOverlay.cs:37-47`，只列有条目的分区（Online、Maintenance、Debug 暂无条目）。 */
export const SETTINGS_SECTIONS: readonly SettingsSectionDef[] = [
  // 33 段 A：官方 `GeneralSection.cs:15`（Header = CommonStrings.General），`SettingsOverlay.cs:37` 排在第一位。本仓的通用分区有快捷操作（41）与语言两个小节
  // （官方的更新、安装小节本仓没有对应）。
  section('general', CommonStrings.general, ['general']),
  section('skin', S.sectionSkin, ['skin']),
  section('input', S.sectionInput, ['input']),
  section('interface', S.sectionInterface, ['user interface', 'interface']),
  section('gameplay', S.sectionGameplay, ['gameplay']),
  // #10 A19（38b9aa5，ppy/osu PR 38640「Drop the "ruleset" terminology」）：官方不再有「Rulesets」父分区，`RulesetSection.cs:11-27` 变成每个规则集一个顶层分区
  // （标题 = `ruleset.RulesetInfo.Name`，字面量不翻译），仍排在游玩之后、音频之前（`SettingsOverlay.cs`）。分区标题只有规则集名，所以搜「规则集」不再命中。
  { id: 'osu', title: 'osu!', keywords: ['osu!'] },
  { id: 'taiko', title: 'osu!taiko', keywords: ['osu!taiko'] },
  { id: 'mania', title: 'osu!mania', keywords: ['osu!mania'] },
  section('audio', S.sectionAudio, ['audio']),
  section('graphics', S.sectionGraphics, ['graphics']),
  // 300：`MaintenanceSection.cs:22-33`（Header = `MaintenanceSettingsStrings.MaintenanceSectionHeader`）。官方 `SettingsOverlay.cs:46` 排在 Online 之后、Debug 之前；本仓没有 Online，接在图形之后。
  section('maintenance', S.sectionMaintenance, ['maintenance']),
]

/** 小节顺序与官方一致（各分区的 `*Section.cs` 里 `Children` 的顺序）。 */
export const SETTINGS_SUBSECTIONS: readonly SettingsSubsectionDef[] = [
  // 41：`General/QuickActionSettings.cs:25`（Header = GeneralSettingsStrings.QuickActionsHeader），`GeneralSection.cs:24` 排在语言之前。
  subsection('general-quick-actions', 'general', GeneralSettingsStrings.quickActionsHeader, ['quick actions']),
  // 33 段 A：`General/LanguageSettings.cs:14`（Header = GeneralSettingsStrings.LanguageHeader），`GeneralSection.cs:25-26`。
  subsection('general-language', 'general', GeneralSettingsStrings.languageHeader, ['language settings']),
  // 皮肤分区没有小节：官方 `SkinSection.cs` 的控件直接放在分区下（32d 2a 审查裁定 1），导入项见 SETTINGS_ITEMS 里的 `section: 'skin'`。
  // `Input/BindingSettings.cs:14`（Header「Shortcuts and gameplay bindings」）与 `:16` 的 FilterTerms。
  subsection('input-binding', 'input', S.subsectionInputBinding, [], S.subsectionInputBindingTerms),
  // `Input/MouseSettings.cs:22`（Header MouseSettingsStrings.Mouse），经 handler 挂到 Input 分区（`InputSection.cs:44`）。
  subsection('input-mouse', 'input', S.subsectionInputMouse, ['mouse']),
  // `UserInterface/GeneralSettings.cs:16`（Header CommonStrings.General），`UserInterfaceSection.cs:26-28` 排在主菜单之前（17e 加旋转与大小两项，16d 加按住确认激活时间；一节两批项，官方顺序 `GeneralSettings.cs:23`、`:31`、`:43`）。
  subsection('interface-general', 'interface', CommonStrings.general, ['general']),
  // `UserInterface/MainMenuSettings.cs:18`（UserInterfaceStrings.MainMenuHeader）。
  subsection('interface-main-menu', 'interface', S.subsectionInterfaceMainMenu, ['main menu', 'menu']),
  // `UserInterface/SongSelectSettings.cs:16`（UserInterfaceStrings.SongSelectHeader = 「Song Select」），`UserInterfaceSection.cs:28` 排在主菜单之后。
  subsection('interface-song-select', 'interface', S.subsectionInterfaceSongSelect, ['song select', 'song', 'select']),
  // `Gameplay/GeneralSettings.cs:17`（Header CommonStrings.General），`GameplaySection.cs:24` 排在音频之前（05c：星幕喷泉开关挂在这里）。
  subsection('gameplay-general', 'gameplay', CommonStrings.general, ['general']),
  // `Gameplay/AudioSettings.cs:16`（GameplaySettingsStrings.AudioHeader）。
  subsection('gameplay-audio', 'gameplay', S.subsectionGameplayAudio, ['audio']),
  // `Gameplay/BackgroundSettings.cs:15`（GameplaySettingsStrings.BackgroundHeader），`GameplaySection.cs:27` 排在谱面之后、HUD 之前（37b）。
  subsection('gameplay-background', 'gameplay', S.subsectionGameplayBackground, ['background']),
  // `Gameplay/BeatmapSettings.cs:16`（GameplaySettingsStrings.BeatmapHeader）。
  subsection('gameplay-beatmap', 'gameplay', S.subsectionGameplayBeatmap, ['beatmap']),
  // `Gameplay/HUDSettings.cs:16`（GameplaySettingsStrings.HUDHeader）。
  subsection('gameplay-hud', 'gameplay', S.subsectionGameplayHud, ['hud']),
  // `Gameplay/InputSettings.cs:16`（GameplaySettingsStrings.InputHeader = 「Input」），`GameplaySection.cs:26-27` 排在 HUD 之后、模组之前（17c）。
  subsection('gameplay-input', 'gameplay', S.subsectionGameplayInput, ['input']),
  // `Gameplay/ModsSettings.cs:16`（Header「Mods」）与 `:18` 的 FilterTerms「mod」。
  subsection('gameplay-mods', 'gameplay', S.subsectionGameplayMods, ['mods', 'mod']),
  // `osu.Game.Rulesets.Osu/UI/OsuSettingsSubsection.cs:17`（Header 是字面量「osu!」），官方 osu! 排在规则集分区的第一个（`RulesetSection.cs:29-32`，17c）。
  // 三个规则集小节的标题是不翻译的字面量，不走 `t()`。#10 A19（38b9aa5）：规则集小节自己没有标题（官方 `RulesetSettingsSubsection.cs`：`Header => string.Empty`、
  // `CreateHeader() => Empty()`），标题挪到了它所在的顶层分区上；小节本身只留着装条目。
  { id: 'ruleset-osu', section: 'osu', title: '', keywords: ['osu'] },
  // `osu.Game.Rulesets.Taiko/TaikoSettingsSubsection.cs:17`（Header 是字面量「osu!taiko」，`fetched-fc819e0`），挂在规则集分区下（`RulesetSection.cs:29-32` 每个规则集一个小节）。
  { id: 'ruleset-taiko', section: 'taiko', title: '', keywords: ['taiko'] },
  // `osu.Game.Rulesets.Mania/ManiaSettingsSubsection.cs:20`（Header「osu!mania」，不翻译）。
  { id: 'ruleset-mania', section: 'mania', title: '', keywords: ['mania'] },
  // `Audio/VolumeSettings.cs:16`（AudioSettingsStrings.VolumeHeader）。
  subsection('audio-volume', 'audio', S.subsectionAudioVolume, ['volume']),
  // `Audio/OffsetSettings.cs:17`（AudioSettingsStrings.OffsetHeader =「Offset Adjustment」）排在音量之后（`AudioSection.cs:28-33`）；`:19` 的 FilterTerms
  // 追加 universal、uo、timing、delay、latency、wizard。官方的音频设备小节本仓不建（没有设备选择）。
  subsection('audio-offset', 'audio', S.subsectionAudioOffset, [], S.subsectionAudioOffsetTerms),
  // `Graphics/RendererSettings.cs:21`（GraphicsSettingsStrings.RendererHeader）。
  subsection('graphics-renderer', 'graphics', S.subsectionGraphicsRenderer, ['renderer']),
  // 300 维护分区的四个小节，顺序照官方 `MaintenanceSection.cs:22-33`（General 与 Collections 不做，票面「不做」）。
  // `Maintenance/BeatmapSettings.cs:15`（Header = CommonStrings.Beatmaps）。
  subsection('maintenance-beatmaps', 'maintenance', S.subsectionMaintenanceBeatmaps, ['beatmaps', 'beatmap']),
  // `Maintenance/SkinSettings.cs:14`（Header = CommonStrings.Skins）。
  subsection('maintenance-skins', 'maintenance', S.subsectionMaintenanceSkins, ['skins', 'skin']),
  // `Maintenance/ScoreSettings.cs:14`（Header = CommonStrings.Scores）。
  subsection('maintenance-scores', 'maintenance', S.subsectionMaintenanceScores, ['scores', 'score']),
  // `Maintenance/ModPresetSettings.cs:20`（Header = CommonStrings.ModPresets）。
  subsection('maintenance-mod-presets', 'maintenance', S.subsectionMaintenanceModPresets, ['mod presets', 'presets']),
]

/** 全部条目（含两个指向项目仓库的外链「了解更多」「报告问题」；#153 起它们在任何构建里都在）。 */
export const SETTINGS_ITEMS: readonly SettingsItemDef[] = [
  // 通用 > 快捷操作（41，官方 `QuickActionSettings.cs:27-43` 的三个按钮：运行设置向导、了解更多、反馈问题；官方的导出日志本仓没有对应，不建）。
  item('run-setup-wizard', { subsection: 'general-quick-actions' }, GeneralSettingsStrings.runSetupWizard, S.runSetupWizardTerms, FirstRunStrings.description),
  item('learn-more', { subsection: 'general-quick-actions' }, GeneralSettingsStrings.learnMore, S.learnMoreTerms, GeneralSettingsStrings.learnMoreTooltip),
  item('report-issue', { subsection: 'general-quick-actions' }, GeneralSettingsStrings.reportIssue, S.reportIssueTerms, GeneralSettingsStrings.reportIssueTooltip),
  // 通用 > 语言（33 段 A，官方 `LanguageSettings.cs:24-40` 的三项，顺序相同）。文案取自 `GeneralSettingsStrings`（`GeneralSettingsStrings.cs`），随界面语言走；
  // 关键词里放英文原文，界面是中日韩时仍能用英文搜到。
  item('language-select', { subsection: 'general-language' }, GeneralSettingsStrings.languageDropdown, S.languageSelectTerms),
  item('prefer-original-metadata', { subsection: 'general-language' }, GeneralSettingsStrings.preferOriginalMetadataLanguage, S.preferOriginalMetadataTerms),
  item('prefer-24-hour-time', { subsection: 'general-language' }, GeneralSettingsStrings.prefer24HourTimeDisplay, S.prefer24HourTimeTerms),
  // 皮肤（分区下直接放，没有小节）。「当前皮肤」下拉与改名、删除按钮是官方 `SkinSection.cs:62-82` 的控件（39l；导出不做，spec Q13）。
  // 标签 `SkinSettingsStrings.CurrentSkin`。
  item('skin-current', { section: 'skin' }, S.skinCurrent, S.skinCurrentTerms),
  // #198：导入的旧版皮肤对齐 lazer / stable（官方没有这一项，所有者裁定）。
  item('skin-legacy-fidelity', { section: 'skin' }, S.skinLegacyFidelity, S.skinLegacyFidelityTerms),
  // 导入项的偏离：官方没有导入项，最近的官方分区是 Skin。
  item('skin-import', { section: 'skin' }, S.skinImport, S.skinImportTerms),
  // 输入 > 快捷键与游玩键位：一个「配置」按钮，点开改键子面板（官方 `BindingSettings.cs:18-28`，Text = Configure，Action = ToggleVisibility；`BindingSettingsStrings.Configure`）。
  // 子面板里的每一行键位不进这张索引：它们按当前标签页与规则集动态生成，由子面板自己的搜索框过滤（`keybindSubPanel.ts`）。
  item('keybinds-configure', { subsection: 'input-binding' }, S.keybindsConfigure, S.keybindsConfigureTerms, SettingsScreenStrings.configureTooltip),
  // 输入 > 鼠标（官方 `MouseSettings.cs:86` 的 MouseDisableWheel 是全局开关，本仓只管游玩中：近似；`MouseSettingsStrings.DisableMouseWheelVolumeAdjust` 加 tooltip 的括注）。
  item('scroll-locks-volume', { subsection: 'input-mouse' }, S.scrollLocksVolume, S.scrollLocksVolumeTerms),
  // 输入 > 鼠标（官方 `MouseSettings.cs:92` 的 MouseDisableButtons，本仓存正向语义；官方是 `DisableClicksDuringGameplay`，这里取反）。
  item('mouse-buttons', { subsection: 'input-mouse' }, S.mouseButtons, S.mouseButtonsTerms),
  // 用户界面 > 通用（官方 `UserInterface/GeneralSettings.cs:23-37`，17e；字串 `UserInterfaceStrings.cs:20`、`:25`；旋转那一行另带官方的 `Keywords = "spin"`，`:30`）。
  item('cursor-rotation', { subsection: 'interface-general' }, S.cursorRotation, S.cursorRotationTerms),
  item('menu-cursor-size', { subsection: 'interface-general' }, S.menuCursorSize, S.menuCursorSizeTerms),
  // 用户界面 > 通用（50h：官方 `GeneralSettings.cs:38-42`，Caption UserInterfaceStrings.Parallax = 「Parallax」，OsuSetting.MenuParallax；光标大小之后、按住确认时间之前）。
  item('menu-parallax', { subsection: 'interface-general' }, S.menuParallax, S.menuParallaxTerms),
  // 用户界面 > 通用（官方 `GeneralSettings.cs:40-48`，Caption UserInterfaceStrings.HoldToConfirmActivationTime = 「Hold-to-confirm activation time」，Keywords 「delay」，OsuSetting.UIHoldActivationDelay）。
  item('hold-to-confirm-delay', { subsection: 'interface-general' }, S.holdToConfirmDelay, S.holdToConfirmDelayTerms),
  // 用户界面 > 主菜单（官方 `MainMenuSettings.cs:33`，ShowMenuTips；`UserInterfaceStrings.ShowMenuTips`）。
  item('menu-tips', { subsection: 'interface-main-menu' }, S.menuTips, S.menuTipsTerms),
  // 用户界面 > 选歌（官方 `SongSelectSettings.cs:30-44`：ModSelectHotkeyStyle 下拉与 ModSelectTextSearchStartsActive 复选框，字串 `UserInterfaceStrings.cs:120`、`:125`；排在背景模糊之前，51 R2）。
  item('mod-select-hotkey-style', { subsection: 'interface-song-select' }, S.modSelectHotkeyStyle, S.modSelectHotkeyStyleTerms),
  item('mod-select-text-search-starts-active', { subsection: 'interface-song-select' }, S.modSelectTextSearchStartsActive, S.modSelectTextSearchStartsActiveTerms),
  // 用户界面 > 选歌（官方 `SongSelectSettings.cs:54-58`，Caption GameplaySettingsStrings.BackgroundBlur = 「Background blur」，OsuSetting.SongSelectBackgroundBlur）。
  item('song-select-background-blur', { subsection: 'interface-song-select' }, S.songSelectBackgroundBlur, S.songSelectBackgroundBlurTerms),
  // 游玩 > 音频（官方 `AudioSettings.cs:25`，PositionalHitsoundsLevel，`AudioSettingsStrings.PositionalLevel`；`:35` AlwaysPlayFirstComboBreak，`GameplaySettingsStrings.AlwaysPlayFirstComboBreak`）。
  item('hitsound-positional-level', { subsection: 'gameplay-audio' }, S.hitsoundPositionalLevel, S.hitsoundPositionalLevelTerms),
  item('always-first-combo-break', { subsection: 'gameplay-audio' }, S.alwaysFirstComboBreak, S.alwaysFirstComboBreakTerms),
  // 游玩 > 谱面（官方 `BeatmapSettings.cs:29、:34、:42`，`SkinSettingsStrings.BeatmapSkins` / `BeatmapColours` / `BeatmapHitsounds`；`:55` 连击色归一化，与谱面皮肤、谱面连击色、谱面打击音同一小节）。
  item('beatmap-skins', { subsection: 'gameplay-beatmap' }, S.beatmapSkins, S.beatmapSkinsTerms),
  item('beatmap-colours', { subsection: 'gameplay-beatmap' }, S.beatmapColours, S.beatmapColoursTerms),
  item('beatmap-hitsounds', { subsection: 'gameplay-beatmap' }, S.beatmapHitsounds, S.beatmapHitsoundsTerms),
  // 37b：`:48-52` ShowStoryboard，文案 `GraphicsSettingsStrings.StoryboardVideo`（「Storyboard / video」），排在谱面打击音之后、连击色归一化之前。
  item('storyboard-video', { subsection: 'gameplay-beatmap' }, S.storyboardVideo, S.storyboardVideoTerms),
  // `GraphicsSettingsStrings.ComboColourNormalisation`。
  item('combo-colour-normalisation', { subsection: 'gameplay-beatmap' }, S.comboColourNormalisation, S.comboColourNormalisationTerms),
  // 游玩 > 通用（05c；官方 `Gameplay/GeneralSettings.cs:38-42`：StarFountains 复选框，字串 `GameplaySettingsStrings.cs:80`「Star fountains」；`:24-32` 的 ScoreDisplayMode 不在 05c）。
  // 69：`:33-37` HitLighting 复选框，字串 `GraphicsSettingsStrings.HitLighting`「Hit lighting」，排在 ScoreDisplayMode 之后、StarFountains 之前（本仓没有 ScoreDisplayMode，所以是本小节第一项）。
  item('hit-lighting', { subsection: 'gameplay-general' }, S.hitLighting, S.hitLightingTerms),
  item('star-fountains', { subsection: 'gameplay-general' }, S.starFountains, S.starFountainsTerms),
  // 游玩 > 背景（37b；官方 `BackgroundSettings.cs:21-49`：`:21-27` DimLevel（`BackgroundDim`）、`:28-34` BlurLevel（`BackgroundBlur`）、`:35-42` LightenDuringBreaks（Keywords「dim」「level」）、`:43-47` FadePlayfieldWhenHealthLow）。
  item('background-dim', { subsection: 'gameplay-background' }, S.backgroundDim, S.backgroundDimTerms),
  item('background-blur', { subsection: 'gameplay-background' }, S.backgroundBlur, S.backgroundBlurTerms),
  item('lighten-during-breaks', { subsection: 'gameplay-background' }, S.lightenDuringBreaks, S.lightenDuringBreaksTerms),
  item('fade-playfield-when-health-low', { subsection: 'gameplay-background' }, S.fadePlayfieldWhenHealthLow, S.fadePlayfieldWhenHealthLowTerms),
  // 游玩 > HUD（官方 `HUDSettings.cs:25` HUDVisibilityMode，`:30-36` ShowReplaySettingsOverlay（Keywords「hide」），`:38` AlwaysShowKeyOverlay）。
  item('hud-visibility', { subsection: 'gameplay-hud' }, S.hudVisibility, S.hudVisibilityTerms),
  item('replay-settings-overlay', { subsection: 'gameplay-hud' }, S.replaySettingsOverlay, S.replaySettingsOverlayTerms),
  item('key-counter', { subsection: 'gameplay-hud' }, S.keyCounter, S.keyCounterTerms),
  // #158：按键计数器样式（经典 / Flow）。官方没有这一项（Flow 计数器在皮肤编辑器里加），本仓没有皮肤编辑器，用它代替（PRODUCT.md 登记的偏离）。
  item('key-counter-style', { subsection: 'gameplay-hud' }, S.keyCounterStyle, S.keyCounterStyleTerms),
  // 40：`:45-48` AlwaysShowGameplayLeaderboard（`OsuSetting.GameplayLeaderboard`，默认开）。
  item('gameplay-leaderboard', { subsection: 'gameplay-hud' }, S.gameplayLeaderboard, S.gameplayLeaderboardTerms),
  // 13hm：`:49-58` AlwaysRequireHoldForMenu（`OsuSetting.AlwaysRequireHoldingForPause`）、AlwaysShowHoldForMenuButton（`OsuSetting.AlwaysShowHoldForMenuButton`），都默认关。
  item('require-hold-for-pause', { subsection: 'gameplay-hud' }, S.alwaysRequireHoldForPause, S.alwaysRequireHoldForPauseTerms),
  item('show-hold-for-menu-button', { subsection: 'gameplay-hud' }, S.alwaysShowHoldForMenu, S.alwaysShowHoldForMenuTerms),
  // 游玩 > 输入（官方 `Gameplay/InputSettings.cs:24-42`，17c；字串 `SkinSettingsStrings.cs:35、:40、:45`；触屏那一行另带官方的 `Keywords = "touchscreen"`，`:41`）。
  item('gameplay-cursor-size', { subsection: 'gameplay-input' }, S.gameplayCursorSize, S.gameplayCursorSizeTerms),
  item('auto-cursor-size', { subsection: 'gameplay-input' }, S.autoCursorSize, S.autoCursorSizeTerms),
  item('cursor-during-touch', { subsection: 'gameplay-input' }, S.cursorDuringTouch, S.cursorDuringTouchTerms),
  // 游玩 > 模组（官方 `ModsSettings.cs:27`，IncreaseFirstObjectVisibility）。
  item('first-object-visibility', { subsection: 'gameplay-mods' }, S.firstObjectVisibility, S.firstObjectVisibilityTerms),
  // 规则集 > osu!（官方 `OsuSettingsSubsection.cs:30-55`，17c；字串 `RulesetSettingsStrings.cs:18-55`）。
  item('osu-snaking-in', { subsection: 'ruleset-osu' }, S.osuSnakingIn, S.osuSnakingInTerms),
  item('osu-snaking-out', { subsection: 'ruleset-osu' }, S.osuSnakingOut, S.osuSnakingOutTerms),
  // 打击动画（e643ee3 `OsuSettingsSubsection.cs`：排在 snaking out 之后、光标拖尾之前；#10 A4）。
  item('osu-hit-animations', { subsection: 'ruleset-osu' }, S.osuHitAnimations, S.osuHitAnimationsTerms),
  item('osu-cursor-trail', { subsection: 'ruleset-osu' }, S.osuCursorTrail, S.osuCursorTrailTerms),
  item('osu-cursor-ripples', { subsection: 'ruleset-osu' }, S.osuCursorRipples, S.osuCursorRipplesTerms),
  item('osu-playfield-border-style', { subsection: 'ruleset-osu' }, S.osuPlayfieldBorderStyle, S.osuPlayfieldBorderStyleTerms),
  // 规则集 > osu!taiko（官方 `TaikoSettingsSubsection.cs:35-52`，字串 `RulesetSettingsStrings.HitAnimations` / `RateAdjustedHitAnimation`，`fetched-fc819e0`；18b 加的两行）。
  item('taiko-hit-animations', { subsection: 'ruleset-taiko' }, S.taikoHitAnimations, S.taikoHitAnimationsTerms, SettingsScreenStrings.taikoHitAnimationsTooltip),
  item('taiko-rate-adjusted-hit-animation', { subsection: 'ruleset-taiko' }, S.taikoRateAdjustedHitAnimation, S.taikoRateAdjustedHitAnimationTerms, SettingsScreenStrings.taikoRateAdjustedTooltip),
  // #159：纵向下落轨道（官方没有，本仓新增），排在命中动画两行之后。
  item('taiko-vertical-track', { subsection: 'ruleset-taiko' }, S.taikoVerticalTrack, S.taikoVerticalTrackTerms, SettingsScreenStrings.taikoVerticalTrackTooltip),
  // 规则集 > osu!mania（官方 `ManiaSettingsSubsection.cs:34-38` 方向下拉、`:39-45` 速度滑块、`:46-53` 时值染色，顺序同此；
  // 英文 Caption 来自 `RulesetSettingsStrings.cs:60`、`:75`、`:80`；时值染色另带官方的 `Keywords = "color"`，`:52`）。
  item('mania-scroll-direction', { subsection: 'ruleset-mania' }, S.maniaScrollDirection, S.maniaScrollDirectionTerms),
  item('mania-scroll-speed', { subsection: 'ruleset-mania' }, S.maniaScrollSpeed, S.maniaScrollSpeedTerms),
  item('mania-timing-colouring', { subsection: 'ruleset-mania' }, S.maniaTimingColouring, S.maniaTimingColouringTerms),
  // 音频 > 音量（官方 `VolumeSettings.cs:25、:33、:40、:48`：主、失焦、音效、音乐；`AudioSettingsStrings.MasterVolume` / `MasterVolumeInactive` / `EffectVolume` / `MusicVolume`）。
  item('volume-master', { subsection: 'audio-volume' }, S.volumeMaster, S.volumeMasterTerms),
  item('volume-inactive', { subsection: 'audio-volume' }, S.volumeInactive, S.volumeInactiveTerms),
  item('volume-effect', { subsection: 'audio-volume' }, S.volumeEffect, S.volumeEffectTerms),
  item('volume-music', { subsection: 'audio-volume' }, S.volumeMusic, S.volumeMusicTerms),
  // latest-20261126 新增（`VolumeSettings.cs:54-60`，`AudioSettingsStrings.HitsoundVolume`）：第 5 条（最后一条）。
  item('volume-hitsound', { subsection: 'audio-volume' }, S.volumeHitsound, S.volumeHitsoundTerms),
  // 音频 > 偏移调整（09b；官方 `AudioOffsetAdjustControl.cs:59-67` 的滑条「Audio offset」、`:90-101` 的「Apply suggested offset」；`AudioSettingsStrings.cs:65`、`:85`）。
  // 「偏移向导」：官方只有一个没接上的字符串 `AudioSettingsStrings.OffsetWizard`（`:90`）与 `OffsetSettings.cs:19` 的搜索词 wizard，没有实现；本仓按 spec 故事 341、369、520 做成从这里进入的独立屏。
  // 官方这一节的第二个控件「自动调整谱面偏移」（`OffsetSettings.cs:31-36`）是谱面级且会自动生效，Q9 排除，不建。
  item('audio-offset', { subsection: 'audio-offset' }, S.audioOffset, S.audioOffsetTerms),
  item('audio-offset-apply', { subsection: 'audio-offset' }, S.audioOffsetApply, S.audioOffsetApplyTerms),
  item('audio-offset-wizard', { subsection: 'audio-offset' }, S.audioOffsetWizard, S.audioOffsetWizardTerms),
  // 图形 > 渲染（官方 `RendererSettings.cs:54` FrameLimiter（`GraphicsSettingsStrings.FrameLimiter`），`:67` ShowFpsDisplay（`ShowFPS`）：近似）。
  item('frame-limit', { subsection: 'graphics-renderer' }, S.frameLimit, S.frameLimitTerms),
  item('fps-meter', { subsection: 'graphics-renderer' }, S.fpsMeter, S.fpsMeterTerms),
  // #159：只在触屏设备上出现的两项（官方没有，官方客户端不在手机浏览器里）：流畅优先档（`platform/mobileQuality.ts`）与全屏按钮（`platform/screenControls.ts`）。
  // 桌面上不渲染、也不进搜索（`settingsItemsForDevice`），桌面的设置页与搜索结果不变。
  item('touch-performance', { subsection: 'graphics-renderer' }, PlatformStrings.touchPerformance, PlatformStrings.touchPerformanceTerms),
  item('fullscreen', { subsection: 'graphics-renderer' }, PlatformStrings.fullscreen, PlatformStrings.fullscreenTerms),
  // 300 维护：官方 `BeatmapSettings.cs:69-74`（恢复全部隐藏难度，不弹确认、不提示）与 `:26-85` 的删除按钮，`SkinSettings.cs:21-32`、`ScoreSettings.cs:21-32`、`ModPresetSettings.cs:36-102`。
  item('maintenance-restore-hidden', { subsection: 'maintenance-beatmaps' }, S.maintenanceRestoreHidden, S.maintenanceRestoreHiddenTerms),
  item('maintenance-delete-beatmaps', { subsection: 'maintenance-beatmaps' }, S.maintenanceDeleteBeatmaps, S.maintenanceDeleteBeatmapsTerms),
  // #87：漫游缓存上限（官方没有漫游，有意偏离官方，见 #87）。漫游下载的谱面不进曲库，放在这块缓存里，所以挂在「维护 → 谱面」下。
  item('roam-cache-limit', { subsection: 'maintenance-beatmaps' }, S.roamCacheLimit, S.roamCacheLimitTerms),
  item('maintenance-delete-skins', { subsection: 'maintenance-skins' }, S.maintenanceDeleteSkins, S.maintenanceDeleteSkinsTerms),
  item('maintenance-delete-scores', { subsection: 'maintenance-scores' }, S.maintenanceDeleteScores, S.maintenanceDeleteScoresTerms),
  item('maintenance-delete-mod-presets', { subsection: 'maintenance-mod-presets' }, S.maintenanceDeleteModPresets, S.maintenanceDeleteModPresetsTerms),
]

/** #159：只在触屏设备上出现的条目。`fullscreen` 另外要求浏览器有全屏 API（iPhone Safari 没有）。 */
export const TOUCH_ONLY_SETTINGS_ITEMS: ReadonlySet<string> = new Set(['touch-performance', 'fullscreen'])

/** #159：这台设备上参与搜索的条目：桌面去掉触屏专用的两项；触屏但没有全屏 API 时去掉全屏。 */
export function settingsItemsForDevice(touch: boolean, fullscreenAvailable: boolean): readonly SettingsItemDef[] {
  return SETTINGS_ITEMS.filter((it) => !TOUCH_ONLY_SETTINGS_ITEMS.has(it.id) || (touch && (it.id !== 'fullscreen' || fullscreenAvailable)))
}

/** 标记里渲染条目文字用的入口：文字只在这张表里定义一次。 */
export function settingsItemLabel(id: string): string {
  const item = SETTINGS_ITEMS.find((it) => it.id === id)
  if (!item) throw new Error(`Unregistered settings item: ${id}`)
  return item.label
}

/** 标记里渲染分区标题用的入口（同上，单一来源）。 */
export function settingsSectionTitle(id: SettingsSectionId): string {
  const section = SETTINGS_SECTIONS.find((s) => s.id === id)
  if (!section) throw new Error(`Unregistered settings section: ${id}`)
  return section.title
}

/** 标记里渲染小节标题用的入口（同上，单一来源）。 */
export function settingsSubsectionTitle(id: SettingsSubsectionId): string {
  const subsection = SETTINGS_SUBSECTIONS.find((s) => s.id === id)
  if (!subsection) throw new Error(`Unregistered settings subsection: ${id}`)
  return subsection.title
}

export interface SettingsSearchResult {
  /** 搜索词非空（官方 `FilteringActive`）。 */
  readonly active: boolean
  readonly sectionVisible: Readonly<Record<SettingsSectionId, boolean>>
  readonly subsectionVisible: Readonly<Record<SettingsSubsectionId, boolean>>
  readonly itemVisible: Readonly<Record<string, boolean>>
  /** 没有任何分区可见 ⇒ 标记里显示空状态提示。无搜索词时恒为 true。 */
  readonly anyVisible: boolean
}

/** 按空格切词，丢掉空串（`SearchContainer.cs:123`）。 */
export function splitSearchTerms(query: string): string[] {
  return query.split(' ').filter((term) => term.length > 0)
}

/** 大小写不敏感的子串匹配（`SearchContainer.cs:183`）。`toLowerCase` 与 OrdinalIgnoreCase 在本表用到的字符上一致。 */
function containsTerm(haystack: string, term: string): boolean {
  return haystack.toLowerCase().includes(term.toLowerCase())
}

/** `SearchContainer.match()` 的一步：去掉被这组 FilterTerms 命中的词，剩下的交给子节点（`:169-171`）。 */
function unmatchedTerms(terms: readonly string[], filterTerms: readonly string[]): string[] {
  return terms.filter((term) => !filterTerms.some((filterTerm) => containsTerm(filterTerm, term)))
}

/**
 * 叶子节点（子面板的行、主面板的条目）的匹配：查询词是否被这一组 FilterTerms 全部吃掉。
 * 与 `searchSettings` 里条目的判定是同一条规则（`SearchContainer.cs:159-175`），子面板的改键行搜索复用它，不另写一套。
 */
export function matchesFilterTerms(query: string, filterTerms: readonly string[]): boolean {
  return unmatchedTerms(splitSearchTerms(query), filterTerms).length === 0
}

export function searchSettings(
  query: string,
  sections: readonly SettingsSectionDef[] = SETTINGS_SECTIONS,
  subsections: readonly SettingsSubsectionDef[] = SETTINGS_SUBSECTIONS,
  items: readonly SettingsItemDef[] = SETTINGS_ITEMS,
): SettingsSearchResult {
  const terms = splitSearchTerms(query)
  const sectionVisible: Partial<Record<SettingsSectionId, boolean>> = {}
  const subsectionVisible: Partial<Record<SettingsSubsectionId, boolean>> = {}
  const itemVisible: Record<string, boolean> = {}

  for (const section of sections) {
    // 分区先用自己的 FilterTerms（标题与英文 Header）吃词（`:145-147`）。
    const sectionLeftover = unmatchedTerms(terms, [section.title, ...section.keywords])
    let sectionMatching = sectionLeftover.length === 0
    // 直接挂在分区下的条目（没有小节）：与小节下的条目同一条规则，只看分区没吃掉的词。
    for (const item of items) {
      if (item.section !== section.id) continue
      const visible = unmatchedTerms(sectionLeftover, [item.label, ...item.keywords]).length === 0
      itemVisible[item.id] = visible
      sectionMatching ||= visible
    }
    for (const subsection of subsections) {
      if (subsection.section !== section.id) continue
      // 小节再吃一轮（`SettingsSubsection.cs:25` 的 FilterTerms 与子类追加的词）。
      const subLeftover = unmatchedTerms(sectionLeftover, [subsection.title, ...subsection.keywords])
      let subsectionMatching = subLeftover.length === 0
      for (const item of items) {
        if (item.subsection !== subsection.id) continue
        // 条目是叶子：只看父没吃掉的词，并且要全部命中（`:159-175`）。剩余为空时自然全部可见（`:147`）。
        const visible = unmatchedTerms(subLeftover, [item.label, ...item.keywords]).length === 0
        itemVisible[item.id] = visible
        subsectionMatching ||= visible
      }
      // 小节可见 ⇔ 标题吃掉全部词，或有条目可见（`matchSubTree` 的 `matching |= …`）。
      subsectionVisible[subsection.id] = subsectionMatching
      sectionMatching ||= subsectionMatching
    }
    // 分区可见 ⇔ 标题吃掉全部词，或有小节可见（`:150-154`）。
    sectionVisible[section.id] = sectionMatching
  }

  const sectionFlags = Object.fromEntries(sections.map((s) => [s.id, sectionVisible[s.id] ?? false])) as Record<SettingsSectionId, boolean>
  const subsectionFlags = Object.fromEntries(subsections.map((s) => [s.id, subsectionVisible[s.id] ?? false])) as Record<
    SettingsSubsectionId,
    boolean
  >
  return {
    active: terms.length > 0,
    sectionVisible: sectionFlags,
    subsectionVisible: subsectionFlags,
    itemVisible,
    anyVisible: terms.length === 0 || Object.values(sectionFlags).some((flag) => flag),
  }
}
