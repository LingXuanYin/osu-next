// #160: what song select does differently in an arcade mode. Pure functions, so `SongSelect.svelte` keeps one-line calls.
//
// In an arcade mode every source mode is playable (the converters take any `.osu`), mods are hosted by osu! and cut to the
// arcade whitelist, scores come from the arcade store, and the shown star rating is the source beatmap's one (only the
// rate-changing mods follow, EZ does not: it changes the arcade judgement, not the source difficulty).

import type { RulesetId } from '../../beatmap/types.ts'
import type { CoreModDef } from '../../mods/catalogue.ts'
import { panelModsForRuleset } from '../../mods/challengeCatalogue.ts'
import { isArcadeMode, modRulesetOf, type PlayModeId } from '../../modes/playMode.ts'
import { localRankIndex, type LocalRankShown } from '../../scores/localRank.ts'
import type { StoredScoreRecord } from '../../scores/types.ts'
import { arcadeScoreStore, scoreStoreFor } from '../scores/arcadeScoreStore.ts'
import { arcadePanelMods, filterArcadeMods } from '../core/mods.ts'
import type { ScoreStore } from '../../scores/scoreStore.ts'
import { scoreStore } from '../../scores/scoreStore.ts'

/** Mode filter of the carousel: the official ruleset, or none in an arcade mode (rows of every source mode are listed). */
export function rowRulesetFilter(playMode: PlayModeId): RulesetId | undefined {
  return isArcadeMode(playMode) ? undefined : playMode
}

/** Selecting a row of another mode switches the global ruleset (official `PresentBeatmap`), except in an arcade mode. */
export function needsRulesetSwitch(playMode: PlayModeId, rowMode: RulesetId): boolean {
  return !isArcadeMode(playMode) && playMode !== rowMode
}

/** The ruleset that hosts the mods of a row: osu! in an arcade mode, otherwise the row's own mode. */
export function modRulesetForRow(playMode: PlayModeId, rowMode: RulesetId): RulesetId {
  return isArcadeMode(playMode) ? modRulesetOf(playMode) : rowMode
}

/** The mod panel: the arcade whitelist, the row's own panel, or `noRow` (official, nothing selected yet). */
export function panelModsFor(playMode: PlayModeId, rowMode: RulesetId | null, noRow: readonly CoreModDef[]): readonly CoreModDef[] {
  if (isArcadeMode(playMode)) return arcadePanelMods()
  return rowMode === null ? noRow : panelModsForRuleset(rowMode)
}

/** Mods a run starts with: cut to the whitelist in an arcade mode (a selection made elsewhere cannot leak in). */
export function startModsFor(playMode: PlayModeId, mods: readonly string[]): readonly string[] {
  return isArcadeMode(playMode) ? filterArcadeMods(mods) : mods
}

const RATE_MODS: readonly string[] = ['DT', 'HT']

/** Mods the star rating follows: in an arcade mode only the rate changes (the source beatmap's stars), otherwise all. */
export function starModsFor(playMode: PlayModeId, mods: readonly string[]): readonly string[] {
  return isArcadeMode(playMode) ? mods.filter((acronym) => RATE_MODS.includes(acronym)) : mods
}

/**
 * Local rank badges. Arcade records keep `mode` = source mode, so after keeping only the current arcade mode's records
 * the index keys (`md5|sourceMode`) line up with the rows exactly like the official ones.
 */
export function localRanksFor(playMode: PlayModeId, records: readonly StoredScoreRecord[]): Map<string, LocalRankShown> {
  return localRankIndex(isArcadeMode(playMode) ? records.filter((record) => record.arcade === playMode) : records)
}

/** The store a given record lives in (delete, replay, open): arcade records are only ever in the arcade store. */
export function scoreStoreOfRecord(record: Pick<StoredScoreRecord, 'arcade'>, stores: { official: ScoreStore; arcade: ScoreStore } = { official: scoreStore, arcade: arcadeScoreStore }): ScoreStore {
  return record.arcade === undefined ? stores.official : scoreStoreFor(record.arcade, stores)
}

/** The global (online) leaderboard only exists for official modes. */
export function onlineBoardAvailable(playMode: PlayModeId): boolean {
  return !isArcadeMode(playMode)
}

/** Whether a difficulty of `rowMode` belongs to the current mode's carousel (every source mode does in an arcade mode). */
export function rowModeShown(playMode: PlayModeId, rowMode: RulesetId): boolean {
  return isArcadeMode(playMode) || playMode === rowMode
}
