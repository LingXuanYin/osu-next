// #160: the play mode the shell is in (toolbar, song select, mode banner). It is the official global ruleset
// (`src/modes/globalRuleset.ts`, unchanged) unless an arcade mode is selected on top of it.
//
// Keeping `globalRuleset` a `RulesetId` means its many readers (song select filters, mod sync, listing filters, roam)
// need no review; only readers that must tell arcade apart read `playMode`.

import { derived, readable, type Readable } from 'svelte/store'
import type { RulesetId } from '../../beatmap/types.ts'
import { globalRuleset, setGlobalRuleset } from '../../modes/globalRuleset.ts'
import type { PlayModeId } from '../../modes/playMode.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { getSetting, setSetting, subscribeSetting } from '../../settings/store.ts'
import { ARCADE_MODE_IDS, type ArcadeModeId } from '../core/types.ts'
import { syncActiveModsToArcade } from '../core/mods.ts'
import { arcadeModeDef } from '../registry.ts'

/** A stored value is an arcade mode only if it names a shipped one; anything else (old builds, hand edits) reads as none. */
export function readStoredArcadeMode(raw: unknown): ArcadeModeId | null {
  if (typeof raw !== 'string' || !(ARCADE_MODE_IDS as readonly string[]).includes(raw)) return null
  return arcadeModeDef(raw as ArcadeModeId).available ? (raw as ArcadeModeId) : null
}

/** The selected arcade mode, `null` when an official ruleset is selected. */
export const globalArcadeMode: Readable<ArcadeModeId | null> = readable<ArcadeModeId | null>(null, (set) => {
  set(readStoredArcadeMode(getSetting(SETTINGS_SCHEMA.globalArcadeMode)))
  return subscribeSetting(SETTINGS_SCHEMA.globalArcadeMode, (value) => set(readStoredArcadeMode(value)))
})

/** Arcade mode when one is selected, otherwise the official global ruleset. Emits once per actual change. */
export const playMode: Readable<PlayModeId> = derived([globalRuleset, globalArcadeMode], ([ruleset, arcade]) => arcade ?? ruleset)

/**
 * Official ruleset buttons and Ctrl+1-4. The ruleset is written before the arcade mode is cleared, so `playMode` moves
 * straight from the arcade mode to the new ruleset (one switch sound, no intermediate value).
 */
export function selectOfficialRuleset(mode: RulesetId): void {
  setGlobalRuleset(mode)
  if (getSetting(SETTINGS_SCHEMA.globalArcadeMode) !== null) setSetting(SETTINGS_SCHEMA.globalArcadeMode, null)
}

/** Arcade buttons and Ctrl+5-8. Unshipped modes are ignored. Mods move to the osu! host and the arcade whitelist. */
export function selectArcadeMode(mode: ArcadeModeId): void {
  if (!arcadeModeDef(mode).available) return
  if (getSetting(SETTINGS_SCHEMA.globalArcadeMode) !== mode) setSetting(SETTINGS_SCHEMA.globalArcadeMode, mode)
  syncActiveModsToArcade()
}

/** One entry point for both groups (toolbar, hotkeys, the collapsed phone menu). */
export function selectPlayMode(mode: PlayModeId): void {
  if ((ARCADE_MODE_IDS as readonly string[]).includes(mode)) selectArcadeMode(mode as ArcadeModeId)
  else selectOfficialRuleset(mode as RulesetId)
}
