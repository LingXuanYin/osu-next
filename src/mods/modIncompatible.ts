// 308：mod 卡悬停提示里的「Incompatible with:」列表。
// 与切换 mod 时用的是同一组互斥组（`catalogue.ts` 的 `EXCLUSION_GROUPS` 加上 `challengeCatalogue.ts` 的 `challengeExclusionGroupsForRuleset`），
// 所以提示列出的，正是点它会被顶掉的那些。只列本模式面板上有的 mod。
// 次序照官方 `Ruleset.AllMods`（`Ruleset.cs:90-92`）：先按 ModType 枚举次序，同一类型里按官方 `GetModsFor` 的次序（`OFFICIAL_COLUMN_ORDER`）。
// 注意：官方提示用的是每个类自己的 `IncompatibleMods`（单向），这里用的是切换用的互斥组（双向）。两者在个别处不同：
// 官方 EZ 的 `IncompatibleMods` 只有 HR、DA，而 AC 的列表含 EZ 的基类，所以官方的 EZ 提示不列 AC，本仓的列 AC（切换时 EZ 与 AC 确实互斥）。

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
