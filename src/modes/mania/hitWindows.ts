// osu!mania hit windows — docs/ALGORITHMS.md Part 1.5.
//
// Two branches exist upstream, gated on the "classic" mod in the real game:
//  - lazer-default ("ScoreV2-style"): true DifficultyRange curves, not collinear.
//  - classic/stable-faithful: linear in OD, fixed Perfect=16.
// We expose both behind an explicit `classic` flag and default to the lazer-default branch.
//
// Every window (both branches) is additionally scaled by a rate-independence multiplier
// (`SpeedMultiplier / DifficultyMultiplier` upstream — i.e. DT/HT track-rate mods don't change
// the *real-world* hit window) before the final floor. We default that multiplier to 1 (no
// mods wired up in this module) but accept it as a parameter for a future mods layer.

import { difficultyRange } from '../../beatmap/difficultyRanges'
import type { JudgementResult } from '../shared/Ruleset'

/** Tightest to widest — ResultFor semantics pick the first (tightest) tier that still contains the offset. */
const TIER_ORDER: readonly JudgementResult[] = ['perfect', 'great', 'good', 'ok', 'meh', 'miss']

/** [min@OD0, mid@OD5, max@OD10] per docs Part 1.5 lazer-default table. */
const LAZER_RANGES: Record<JudgementResult, readonly [number, number, number]> = {
  perfect: [22.4, 19.4, 13.9],
  great: [64, 49, 34],
  good: [97, 82, 67],
  ok: [127, 112, 97],
  meh: [151, 136, 121],
  miss: [188, 173, 158],
}

export interface ManiaHitWindowOptions {
  /** Use the stable-faithful linear windows instead of the lazer-default curves. Default false. */
  classic?: boolean
  /** Rate-independence multiplier (SpeedMultiplier / DifficultyMultiplier). Default 1 (no mods). */
  totalMultiplier?: number
}

/** ± tolerance in ms for each judgement tier (HitWindows.WindowFor semantics — already half the total range). */
export type ManiaHitWindows = Record<JudgementResult, number>

function classicRawWindows(od: number): Record<JudgementResult, number> {
  const invertedOd = Math.min(10, Math.max(0, 10 - od))
  return {
    perfect: 16, // fixed, not OD-scaled (wiki's "MAX: 16")
    great: 34 + 3 * invertedOd,
    good: 67 + 3 * invertedOd,
    ok: 97 + 3 * invertedOd,
    meh: 121 + 3 * invertedOd,
    miss: 158 + 3 * invertedOd,
  }
}

function lazerRawWindows(od: number): Record<JudgementResult, number> {
  const out = {} as Record<JudgementResult, number>
  for (const tier of TIER_ORDER) {
    const [min, mid, max] = LAZER_RANGES[tier]
    out[tier] = difficultyRange(od, min, mid, max)
  }
  return out
}

/** Computes the six ± hit-window tolerances (ms) for a given OD. */
export function computeManiaHitWindows(od: number, options: ManiaHitWindowOptions = {}): ManiaHitWindows {
  const totalMultiplier = options.totalMultiplier ?? 1
  const raw = options.classic ? classicRawWindows(od) : lazerRawWindows(od)
  const result = {} as ManiaHitWindows
  for (const tier of TIER_ORDER) {
    // docs Part 1.1: mania flooring uses `Math.Floor(...) + 0.5` (osu!/taiko use -0.5).
    result[tier] = Math.floor(raw[tier] * totalMultiplier) + 0.5
  }
  return result
}

/** Picks the tightest tier whose window still contains |offsetMs|; null if the press is outside even Miss (i.e. should be ignored, not judged). */
export function judgeOffset(offsetMs: number, windows: ManiaHitWindows): JudgementResult | null {
  const abs = Math.abs(offsetMs)
  for (const tier of TIER_ORDER) {
    if (abs <= windows[tier]) return tier
  }
  return null
}

export const MANIA_JUDGEMENT_TIER_ORDER = TIER_ORDER
