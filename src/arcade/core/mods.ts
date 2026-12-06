// #160: mods in arcade modes. Only DT, HT, NF, AT and EZ are allowed. The catalogue, setting rules, exclusion groups,
// score multipliers and fail mods are borrowed from osu! (`ARCADE_MOD_RULESET`); nothing under `src/mods/` changes.
// The panel lists only these five (the rest are not shown at all, like the official per-mode panels).
//
// EZ in arcade modes: hit windows use OD x 0.5 (`hitWindows.ts`), the drain fit uses HP x 0.5, and the extra lives come
// from `attachFailMods(..., 'osu')`. The arcade core reads the raw difficulty and halves it itself instead of reading the
// source-mode baked values of `applyModsToBeatmap` (mania-source EZ means something else there).

import type { DifficultySection } from '../../beatmap/types.ts'
import { activeModsStore, setActiveMods, syncActiveModsToRuleset } from '../../mods/activeMods.ts'
import type { CoreModDef } from '../../mods/catalogue.ts'
import { panelModsForRuleset } from '../../mods/challengeCatalogue.ts'
import { ARCADE_MOD_RULESET } from '../../modes/playMode.ts'
import { get } from 'svelte/store'

export const ARCADE_MODS: readonly string[] = ['DT', 'HT', 'NF', 'AT', 'EZ']

export function isArcadeMod(acronym: string): boolean {
  return ARCADE_MODS.includes(acronym)
}

/** Keeps only the whitelisted acronyms, in their original order. */
export function filterArcadeMods(acronyms: readonly string[]): string[] {
  return acronyms.filter(isArcadeMod)
}

/** The arcade mod panel: the osu! panel filtered to the whitelist, in the osu! panel order. */
export function arcadePanelMods(): readonly CoreModDef[] {
  return panelModsForRuleset(ARCADE_MOD_RULESET).filter((mod) => isArcadeMod(mod.acronym))
}

/** Switching to an arcade mode: convert the selection to the osu! host, then drop everything outside the whitelist. */
export function syncActiveModsToArcade(): void {
  syncActiveModsToRuleset(ARCADE_MOD_RULESET)
  const state = get(activeModsStore)
  const kept = filterArcadeMods(state.acronyms)
  if (kept.length !== state.acronyms.length) setActiveMods(kept)
}

/** The difficulty an arcade session plays with: raw values, EZ halves OD and HP. */
export function arcadeDifficulty(raw: DifficultySection, mods: readonly string[]): DifficultySection {
  if (!mods.includes('EZ')) return raw
  return { ...raw, overallDifficulty: raw.overallDifficulty * 0.5, hpDrainRate: raw.hpDrainRate * 0.5 }
}
