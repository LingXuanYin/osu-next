// 32d：改键子面板的纯模块（不 import Svelte）。子面板的标记与进出动效在 `SettingsScreen.svelte`（2b，常数经 `--sp-*` 变量传进样式）；这里只放常数与行搜索。
//
// 每个常数旁边的 file:line 是官方 `pinned-b11b274d` 的源码行（回源核过，见 32d 票面「第一阶段审查」）：
//   · `osu.Game/Overlays/Settings/SettingsSidebar.cs:22-23`（CONTRACTED_WIDTH、EXPANDED_WIDTH）
//   · `osu.Game/Graphics/Containers/ExpandingContainer.cs:17`（TRANSITION_DURATION）
//   · `osu.Game/Overlays/SettingsOverlay.cs:113-127`（子面板开、关时侧栏、分区、主内容的动效）
//   · `osu.Game/Overlays/SettingsPanel.cs:37`（TRANSITION_LENGTH）、`:44`（PANEL_WIDTH）、`:175-210`（PopIn / PopOut）

import { formatSlot } from './keybindEditorLogic.ts'
import type { KeyChord, Slot } from './keybinds.ts'
import { matchesFilterTerms } from './settingsSearch.ts'

/** 官方 `Easing.OutQuint`（`SettingsOverlay.cs:113` 等处的缓动名）。 */
export const EASING_OUT_QUINT = 'OutQuint' as const

/** 侧栏收起宽度（`SettingsSidebar.cs:22` CONTRACTED_WIDTH = 70）。 */
export const SIDEBAR_COLLAPSED_WIDTH = 70
/** 侧栏展开宽度（`SettingsSidebar.cs:23` EXPANDED_WIDTH = 170）。 */
export const SIDEBAR_EXPANDED_WIDTH = 170
/** 侧栏收起与展开的过渡时长（`ExpandingContainer.cs:17` TRANSITION_DURATION = 500）。 */
export const SIDEBAR_TRANSITION_MS = 500

/** 子面板打开时侧栏变暗（`SettingsOverlay.cs:113` FadeColour(DarkGray, 300, OutQuint)）。 */
export const SIDEBAR_DIM_MS = 300
/** 子面板关闭时侧栏还原（`SettingsOverlay.cs:124` FadeColour(White, 300, OutQuint)）。 */
export const SIDEBAR_UNDIM_MS = 300

/** 子面板打开时分区淡出（`SettingsOverlay.cs:115` SectionsContainer.FadeOut(300, OutQuint)）。 */
export const SECTIONS_FADE_OUT_MS = 300
/** 子面板关闭时分区淡入（`SettingsOverlay.cs:126` SectionsContainer.FadeIn(500, OutQuint)）。 */
export const SECTIONS_FADE_IN_MS = 500

/** 设置面板的固定宽度（`SettingsPanel.cs:44` PANEL_WIDTH = 400）：子面板打开时主内容左移这么多。 */
export const PANEL_WIDTH = 400
/** 子面板打开、关闭时主内容左移与还原（`SettingsOverlay.cs:116` MoveToX(-PANEL_WIDTH, 500, OutQuint)；`:127` MoveToX(0, 500, OutQuint)）。 */
export const CONTENT_SLIDE_MS = 500

/** 面板进出场的滑动时长（`SettingsPanel.cs:37` TRANSITION_LENGTH = 600；PopIn 的 `:177`、`:187`，PopOut 的 `:201`、`:203`）。 */
export const PANEL_TRANSITION_MS = 600
/** 面板整体淡入淡出时长（`SettingsPanel.cs:188` FadeTo(1, TRANSITION_LENGTH / 2)，`:204` FadeTo(0, TRANSITION_LENGTH / 2)）。 */
export const PANEL_FADE_MS = 300

/**
 * 改键子面板的一行可被搜索的文字（官方 `KeyBindingRow.cs:76` 的 FilterTerms：`caption.Caption`（动作描述）在前，
 * 随后是每个键位的可读文字）。
 */
export interface KeyBindingRowTerms {
  /** 动作描述（官方 caption.Caption）。 */
  readonly description: string
  /** 绑定的键位的可读文字（官方 `keyCombinationProvider.GetReadableString(b.KeyCombination)`）。 */
  readonly keyTexts: readonly string[]
}

/**
 * 一行的搜索词：动作描述在前，随后是每个非空槽位的可读文字（官方 `KeyBindingRow.cs:76`）。
 * 空槽位只是显示用的占位（「(空)」），不是键位，不进搜索词。
 */
export function keyBindingRowTerms(description: string, slots: readonly Slot[]): KeyBindingRowTerms {
  return { description, keyTexts: slots.filter((slot): slot is KeyChord => slot !== null).map(formatSlot) }
}

/**
 * 子面板的行是否匹配搜索词：判断规则与主面板的条目完全相同，直接复用 `settingsSearch.ts` 的 `matchesFilterTerms`，
 * 不另写一套（票面 2a 第 8 条）。空查询全部匹配。
 */
export function keyBindingRowMatches(query: string, row: KeyBindingRowTerms): boolean {
  return matchesFilterTerms(query, [row.description, ...row.keyTexts])
}
