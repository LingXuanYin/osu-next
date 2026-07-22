// osu!standard hit windows, OD -> ms. docs/ALGORITHMS.md Part 1.1 + 1.2.
// Great/Ok/Meh are OD-scaled via the shared DifficultyRange primitive, then floored and
// shifted by -0.5 (matches OsuHitWindows.SetDifficulty's Math.Floor(x) - 0.5 quirk so the
// stored window always ends in .5). Miss is a fixed 400ms window, not OD-scaled or floored.

import { difficultyRange } from '../../beatmap/difficultyRanges'

export interface OsuHitWindows {
  great: number
  ok: number
  meh: number
  miss: number
}

const MISS_WINDOW_MS = 400

function rangeWindow(od: number, min: number, mid: number, max: number): number {
  return Math.floor(difficultyRange(od, min, mid, max)) - 0.5
}

export function computeHitWindows(overallDifficulty: number): OsuHitWindows {
  return {
    great: rangeWindow(overallDifficulty, 80, 50, 20),
    ok: rangeWindow(overallDifficulty, 140, 100, 60),
    meh: rangeWindow(overallDifficulty, 200, 150, 100),
    miss: MISS_WINDOW_MS,
  }
}

/** The tiers that count as a *successful* hit (`HitWindows.IsSuccessfulHit`). */
export type CircleJudgement = 'great' | 'ok' | 'meh'

/** Everything `OsuHitWindows.IsHitResultAllowed` permits, i.e. every result a **user-triggered**
 *  press can produce. Miss is in this set: it is a real judgement tier with its own window, not
 *  merely the expiry outcome. */
export type OsuPressResult = CircleJudgement | 'miss'

/**
 * `HitWindows.ResultFor(timeOffset)` — given a signed timing offset (actual click time - object
 * time, ms), picks the tightest tier whose window still contains `|offset|`, or null
 * (`HitResult.None`) if the press is outside even the Miss window.
 *
 * Verified against ppy/osu @ b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d (MIT, mechanism only):
 * `HitWindows.ResultFor` loops `for (var result = HitResult.Perfect; result >= HitResult.Miss;
 * --result)` — the loop bottoms out at **Miss, not Meh** — and `OsuHitWindows.IsHitResultAllowed`
 * returns true for Great/Ok/Meh/**Miss**, with `WindowFor(Miss) => MISS_WINDOW` (`const 400`).
 * So `meh < |offset| <= 400` yields `HitResult.Miss`: the press actively kills the object.
 *
 * This is deliberately NOT the same predicate as `HitWindows.CanBeHit` (see `canBeHit` below),
 * which is the *expiry* test and compares against the Meh window instead. Conflating the two —
 * i.e. returning null here for anything past Meh — is what made a mistimed press a silent no-op:
 * no miss popup, no combo break, object left drifting until it timed out.
 */
export function judgeTiming(offsetMs: number, windows: OsuHitWindows): OsuPressResult | null {
  const abs = Math.abs(offsetMs)
  if (abs <= windows.great) return 'great'
  if (abs <= windows.ok) return 'ok'
  if (abs <= windows.meh) return 'meh'
  if (abs <= windows.miss) return 'miss'
  return null
}

/**
 * `HitWindows.CanBeHit(timeOffset) => timeOffset <= WindowFor(LowestSuccessfulHitResult())`.
 *
 * Two things about it are easy to get wrong and are load-bearing here:
 * 1. It compares against the **Meh** window (the lowest *successful* tier), not the 400ms Miss
 *    window — so an object stops being hittable Meh-ms after its start time.
 * 2. The offset is **signed and not absolute**, because this is only ever asked on the
 *    not-user-triggered path (`DrawableHitCircle.CheckForResult(userTriggered: false, ...)`,
 *    where it gates `ApplyResult(Judgement.MinResult)`). A still-approaching object has a
 *    negative offset and is trivially "hittable"; only lateness expires it.
 */
export function canBeHit(offsetMs: number, windows: OsuHitWindows): boolean {
  return offsetMs <= windows.meh
}
