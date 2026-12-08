// #160 S3: what the roam stage does differently in an arcade mode. Pure functions, so `App.svelte` and the roam stage keep
// one-line calls and the decisions are unit tested. Official modes keep the roam behaviour of #87 unchanged.
//
// - Start: the beatmap of the card (library or roam cache, the same `startRoamPlay` path) is played in the arcade mode of the
//   toolbar. Mods are cut to the arcade whitelist (`startModsFor`, as song select does).
// - Radio auto (#87, the machine playing a roam run) is official-only: an arcade run has no radio arbiter (`Gameplay` gives arcade
//   runs availability `none`), so AT is a plain autoplay run and "start from where the radio is" (#135) cannot apply.
// - Results: an arcade run moves the roam stream on (the card leaves, the next one is on air) but writes nothing the roam
//   profile reads: no history outcome, no trip accuracy (`roamResultsHandoff`).

import type { RulesetId } from '../../beatmap/types.ts'
import { t } from '../../i18n/index.ts'
import { ArcadeRoamStrings } from '../../i18n/strings/arcadeRoam.ts'
import type { CoreModDef } from '../../mods/catalogue.ts'
import { AUTOPLAY_ACRONYM, CINEMA_ACRONYM } from '../../mods/automationMods.ts'
import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'
import type { ArcadeModeId } from '../core/types.ts'
import { playModeLabel } from './playModeLabel.ts'
import { modRulesetForRow, panelModsFor, startModsFor } from './songSelectArcade.ts'

export interface RoamStartPlan {
  /** Present only in an arcade mode: `App.handleStart` plays the beatmap in it. */
  readonly arcadeMode?: ArcadeModeId
  /** The run starts with radio auto in control (official roam only). */
  readonly initialAuto: boolean
  readonly runMods: string[]
}

/**
 * How a roam start plays. Official: AT without CN (or the countdown of a results page that ended under radio auto, `keepAuto`)
 * becomes a live run with radio auto on, AT removed (#87). Arcade: never radio auto; AT stays (an autoplay run).
 */
export function roamStartPlan(playMode: PlayModeId, acronyms: readonly string[], keepAuto: boolean): RoamStartPlan {
  if (isArcadeMode(playMode)) return { arcadeMode: playMode, initialAuto: false, runMods: [...startModsFor(playMode, acronyms)] }
  const initialAuto = (acronyms.includes(AUTOPLAY_ACRONYM) || keepAuto) && !acronyms.includes(CINEMA_ACRONYM)
  return { initialAuto, runMods: initialAuto ? acronyms.filter((m) => m !== AUTOPLAY_ACRONYM) : [...acronyms] }
}

/** Whether the roam stage offers radio auto (the "start from where the radio is" switch); arcade modes have none. */
export function roamRadioAutoOffered(playMode: PlayModeId): boolean {
  return !isArcadeMode(playMode)
}

/**
 * What the roam session gets from a finished run. `record`: the official hand-off (history outcome, trip accuracy, taste).
 * `advanceOnly`: the card leaves the stream (so Next and the on-air card move on) and nothing is written that the roam profile,
 * history or trip log read. Arcade accuracies are not comparable with official ones and arcade plays are not taste signals.
 */
export function roamResultsHandoff(arcadeMode: ArcadeModeId | undefined): 'record' | 'advanceOnly' {
  return arcadeMode === undefined ? 'record' : 'advanceOnly'
}

/** The roam mods drawer: the same panel and mod host song select uses for this play mode and the channel's source mode. */
export function roamModsPanel(playMode: PlayModeId, sourceMode: RulesetId): { readonly mods: readonly CoreModDef[]; readonly ruleset: RulesetId } {
  return { mods: panelModsFor(playMode, sourceMode, []), ruleset: modRulesetForRow(playMode, sourceMode) }
}

/** Status strip subtitle: the channel's source mode name, prefixed by the arcade mode in an arcade mode. */
export function roamChannelLabel(playMode: PlayModeId, sourceName: string): string {
  return isArcadeMode(playMode) ? t(ArcadeRoamStrings.channel, { mode: playModeLabel(playMode), source: sourceName }) : sourceName
}
