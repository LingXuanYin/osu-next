// 22m 号票：选中的 mod 离开选歌页之后保留（DEBTS D289）。
//
// 官方的 `SelectedMods` 是游戏根上的一份全局 `Bindable`（`osu.Game/OsuGameBase.cs:201`），各屏经
// `OsuScreenDependencies` 拿到的都是它（`osu.Game/Screens/OsuScreen.cs:137-141`），所以离开选歌页再回来不变。
// 它不进任何配置：`osu.Game/Configuration/OsuConfigManager.cs` 里没有选中 mod 的设置项，跨重启不保留。
// 本仓的对应物是下面这个模块级 store：`SongSelect.svelte` 卸载、重新挂载都不碰它，`App.svelte` 不用改。
//
// 选中的难度换到别的模式时，照官方 `osu.Game/OsuGameBase.cs:743-756`：
//   1. 按 acronym 在新模式里重建（`osu.Game/Rulesets/Ruleset.cs:104-107`）：新模式面板里没有的，丢掉；
//   2. 过 `ModUtils.CheckValidForGameplay`（`osu.Game/Utils/ModUtils.cs:52-90`、`:115-128`），互斥的 mod 移除。
//      官方逐个 mod 看 `IncompatibleMods`，把所有与它冲突的对方都标成 invalid，`OsuGameBase` 再全部移除。
//      本仓的互斥组（`catalogue.ts` 的 `EXCLUSION_GROUPS`、`challengeCatalogue.ts` 的按模式组）在官方里都是
//      双向声明的团，所以一组里只要有两个同时在，组里的每一个都被移除。
//
// 面板的渲染、热键、互斥的交互逻辑不在这里：那些仍在 `SongSelect.svelte` 和 `catalogue.ts` / `challengeCatalogue.ts`。

import { get, writable } from 'svelte/store'
import type { RulesetId } from '../beatmap/types.ts'
import { EXCLUSION_GROUPS, coreModsForRuleset } from './catalogue.ts'
import { challengeExclusionGroupsForRuleset, challengeModsForRuleset } from './challengeCatalogue.ts'
import { copyCommonSettings, withSelectedModSetting, type ModSettingValue, type ModSettingValues, type SelectedModSettings } from './modSettings.ts'

export interface ActiveModsState {
  /** 选中的 acronym，按选中的先后排列（面板按点击顺序 push）。 */
  readonly acronyms: string[]
  /** `acronyms` 最近一次按哪个模式转换过；`null` 表示还没有按任何模式转换过（没有选中过难度）。 */
  readonly ruleset: RulesetId | null
  /** 22i：选中 mod 的设置值（acronym → 完整值）。只有改过设置的 mod 有条目，没有条目的取默认（`modSettings.ts` 的 `settingsOfSelected`）。
   *  与选中集合同一个 store：官方设置值就在 `SelectedMods` 里的 mod 实例上，跟着它走。 */
  readonly settings: SelectedModSettings
}

/** 面板在 `mode` 下渲染的 acronym。与 `SongSelect.svelte` 的 `availableMods` 是同一来源。 */
function panelAcronymsForRuleset(mode: RulesetId): string[] {
  return [...coreModsForRuleset(mode), ...challengeModsForRuleset(mode)].map((m) => m.acronym)
}

/** 面板在 `mode` 下的互斥组。与 `SongSelect.svelte` 的 `currentExclusionGroups()` 是同一来源。 */
function exclusionGroupsForRuleset(mode: RulesetId): (readonly string[])[] {
  return [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]
}

/**
 * 官方 `OsuGameBase.cs:743-756` 的转换：按 acronym 落到 `mode` 的面板里，再把互斥组内同时在的 mod 全部移除。
 * 纯函数；保留输入的先后顺序；重复的 acronym 保留第一次出现的那个。
 */
export function convertModsForRuleset(acronyms: readonly string[], mode: RulesetId): string[] {
  const available = new Set(panelAcronymsForRuleset(mode))
  const present = [...new Set(acronyms)].filter((a) => available.has(a))
  const invalid = new Set<string>()
  for (const group of exclusionGroupsForRuleset(mode)) {
    const hits = present.filter((a) => group.includes(a))
    if (hits.length > 1) for (const a of hits) invalid.add(a)
  }
  return present.filter((a) => !invalid.has(a))
}

/** 状态转移：模式没变就原样返回同一个对象（调用方据此判断要不要通知）；模式变了就转换并记下新模式。
 *  22i：留下的 mod 的设置值照官方 `CopyCommonSettingsFrom` 搬到新模式（`modSettings.ts` 的 `copyCommonSettings`）；
 *  还没有模式（`null`）时，设置值是按面板的默认模式 osu 写的（`SongSelect.svelte` 的 `panelMode ?? 'osu'`）。 */
export function nextActiveModsState(state: ActiveModsState, mode: RulesetId): ActiveModsState {
  if (state.ruleset === mode) return state
  const acronyms = convertModsForRuleset(state.acronyms, mode)
  const settings: Record<string, ModSettingValues> = {}
  for (const acronym of acronyms) {
    const values = state.settings[acronym]
    if (values === undefined) continue
    const copied = copyCommonSettings(state.ruleset ?? 'osu', mode, acronym, values)
    if (copied !== undefined) settings[acronym] = copied
  }
  return { acronyms, ruleset: mode, settings }
}

/** 全局唯一的选中 mod。模块级，所以跨选歌页的卸载与重新挂载持续存在。 */
export const activeModsStore = writable<ActiveModsState>({ acronyms: [], ruleset: null, settings: {} })

/** 写入选中的 mod。`ruleset` 不变：转换只发生在模式切换时（`syncActiveModsToRuleset`）。
 *  22i：不再选中的 mod，设置值丢掉——官方取消选中时 `ResetSettingsToDefaults`（`ModSelectOverlay.cs:440-458`、`Mod.cs:266`）。
 *  给了 `settings` 时用它替换现有的设置值（速度热键一次换掉 mod 和它的设置，官方 `ModSpeedHotkeyHandler.cs:100-105`）。 */
export function setActiveMods(acronyms: string[], settings?: SelectedModSettings): void {
  activeModsStore.update((s) => {
    const source = settings ?? s.settings
    const kept: Record<string, ModSettingValues> = {}
    for (const acronym of acronyms) {
      const values = source[acronym]
      if (values !== undefined) kept[acronym] = values
    }
    return { acronyms, ruleset: s.ruleset, settings: kept }
  })
}

/** 22i：改选中 mod 的一个设置值（定制区的控件、选歌页的速度热键调用）。取值与联动照 `modSettings.ts` 的 `setModSetting`。 */
export function setActiveModSetting(mode: RulesetId, acronym: string, key: string, value: ModSettingValue): void {
  activeModsStore.update((s) => ({ ...s, settings: withSelectedModSetting(mode, s.settings, acronym, key, value) }))
}

/** 选中的难度换到 `mode` 时调用：模式不同才转换并写回 store，相同时不发通知。 */
export function syncActiveModsToRuleset(mode: RulesetId): void {
  const state = get(activeModsStore)
  const next = nextActiveModsState(state, mode)
  if (next !== state) activeModsStore.set(next)
}
