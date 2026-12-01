// 308：mod 卡悬停提示里的「Incompatible with:」列表。
// 与切换 mod 时用的是同一组互斥组（`catalogue.ts` 的 `EXCLUSION_GROUPS` 加上 `challengeCatalogue.ts` 的 `challengeExclusionGroupsForRuleset`），
// 所以提示列出的，正是点它会被顶掉的那些。只列本模式面板上有的 mod。
// 面板是官方 `AllMods` 的真子集：官方会列出的、不在面板上的搭档这里不列（所以 HD、FL、RD 等在面板上显示「Compatible with all mods」）；面板加 mod 时要同步补互斥组。
// 次序照官方 `Ruleset.AllMods`（`Ruleset.cs:90-92`）：先按 ModType 枚举次序，同一类型里按官方 `GetModsFor` 的次序（`OFFICIAL_COLUMN_ORDER`）。
// 注意：官方提示用的是每个类自己的 `IncompatibleMods`（单向声明），这里用的是切换用的互斥组（双向）。
// 官方 EZ 的 `IncompatibleMods` 经 `ModEasyWithExtraLives.cs:35` 含 AC（osu、catch、mania 的 EZ 继承它；taiko 的 EZ 直接继承 `ModEasy`，不列 AC），AC 一侧是 `ModAccuracyChallenge.cs:33`。
// 其余 mod 两边是否一致，没有逐个核对。

import type { RulesetId } from '../beatmap/types.ts'
import { EXCLUSION_GROUPS, type ModType } from './catalogue.ts'
import { challengeExclusionGroupsForRuleset, panelModsForRuleset } from './challengeCatalogue.ts'
import { OFFICIAL_COLUMN_ORDER } from './panelOrder.ts'

/** 官方 `ModType` 的枚举次序（`osu.Game/Rulesets/Mods/ModType.cs`）。 */
const MOD_TYPE_ENUM_ORDER: readonly ModType[] = ['DifficultyReduction', 'DifficultyIncrease', 'Conversion', 'Automation', 'Fun', 'System']

/** 与 `Ruleset.AllMods` 同序的排序键：类型次序 × 1000 + 该类型在官方 `GetModsFor` 里的位置。 */
function officialRank(mode: RulesetId, acronym: string, type: ModType): number {
  const typeRank = MOD_TYPE_ENUM_ORDER.indexOf(type)
  const column = OFFICIAL_COLUMN_ORDER[mode][type] ?? []
  const at = column.indexOf(acronym)
  return typeRank * 1000 + (at < 0 ? 999 : at)
}

/** 与 `acronym` 互斥的、本模式面板上有的 mod，按官方 `AllMods` 次序。 */
export function incompatibleModsOf(mode: RulesetId, acronym: string): readonly string[] {
  const partners = new Set<string>()
  for (const group of [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]) {
    if (!group.includes(acronym)) continue
    for (const other of group) if (other !== acronym) partners.add(other)
  }
  return panelModsForRuleset(mode)
    .filter((mod) => partners.has(mod.acronym))
    .sort((a, b) => officialRank(mode, a.acronym, a.type) - officialRank(mode, b.acronym, b.type))
    .map((mod) => mod.acronym)
}

/**
 * 322：这张卡要不要变灰。官方 `IncompatibilityDisplayingModPanel.cs:45-47`：已选集合非空、已选里没有这张卡自己的 mod、
 * 且「已选 + 这个 mod」不是兼容集。本仓的「不兼容」就是切换时顶掉对方的那些互斥组（与 `incompatibleModsOf` 同一份数据），
 * 但这里直接看「是否同属一个互斥组」，不经过 `incompatibleModsOf`：它只保留本模式面板上有的搭档，而没选难度时面板是平铺的（显示所有模式的 mod），
 * 已选的 mod 可能不在当前 ruleset 的面板上（osu 下选了 HO，NR 的卡也要灰）。
 */
export function isModDimmedBySelection(mode: RulesetId, acronym: string, selected: readonly string[]): boolean {
  if (selected.length === 0 || selected.includes(acronym)) return false
  return [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)].some(
    (group) => group.includes(acronym) && selected.some((other) => group.includes(other)),
  )
}
