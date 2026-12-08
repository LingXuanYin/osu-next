// #160: the mode a play session runs in. `RulesetId` keeps meaning "the `.osu` source format / official ruleset";
// arcade modes are a separate id space, and the play pipeline takes the union.
//
// Arcade modes borrow the official osu! ruleset in three purely data-driven places only: the mod catalogue and settings
// (`modRulesetOf`), the HUD layout (`hudModeOf`) and hit-sample resolution (`sampleRulesetOf`). Nothing else may treat an
// arcade session as osu! (osu!-only paths cast the ruleset to `OsuRuleset`).

import type { RulesetId } from '../beatmap/types.ts'
import { ARCADE_MODE_IDS, type ArcadeModeId } from '../arcade/core/types.ts'
import type { HudMode } from '../screens/hud/hudLayout.ts'

export type PlayModeId = RulesetId | ArcadeModeId

/** Official rulesets first (switcher order), then the arcade group. */
export const PLAY_MODE_IDS: readonly PlayModeId[] = ['osu', 'taiko', 'catch', 'mania', ...ARCADE_MODE_IDS]

export function isArcadeMode(mode: PlayModeId): mode is ArcadeModeId {
  return (ARCADE_MODE_IDS as readonly string[]).includes(mode)
}

/** Host of the mod catalogue, setting rules, score multipliers and fail mods for arcade modes. */
export const ARCADE_MOD_RULESET: RulesetId = 'osu'

export function modRulesetOf(mode: PlayModeId): RulesetId {
  return isArcadeMode(mode) ? ARCADE_MOD_RULESET : mode
}

/** Arcade sessions use the generic Argon HUD layout of osu!. */
export function hudModeOf(mode: PlayModeId): HudMode {
  return isArcadeMode(mode) ? 'osu' : mode
}

/** Source-object hit samples of arcade sessions resolve with the osu! rules. */
export function sampleRulesetOf(mode: PlayModeId): RulesetId {
  return isArcadeMode(mode) ? 'osu' : mode
}
