// osu!catch catcher/catch-width geometry, per docs/ALGORITHMS.md §2.6, plus the shared
// AR->preempt primitive (§2.2, same DifficultyRange call osu!standard uses for TimePreempt).
// This module has no gameplay-loop state — it's pure CS/AR -> pixel-geometry math so scoring,
// judgement and rendering all read the same numbers.

import { arToPreemptMs, csToScale } from '../../beatmap/difficultyRanges'
import { PLAYFIELD_HEIGHT, PLAYFIELD_WIDTH } from '../../engine/PixiApp'

/** Catcher.cs `BASE_SIZE`: catcher plate width (osu!px) at catcher scale 1. */
const BASE_SIZE = 106.75
/** Catcher.cs `ALLOWED_CATCH_RANGE`: fraction of the plate's width that actually catches fruit. */
const ALLOWED_CATCH_RANGE = 0.8

/** Catcher.cs `BASE_WALK_SPEED` (osu!px/ms) — catcher speed while not dashing (hyperDashModifier=1). */
export const BASE_WALK_SPEED = 0.5
/** Catcher.cs `BASE_DASH_SPEED` (osu!px/ms) — catcher speed while dashing (hyperDashModifier=1). Also
 *  the unit `initialiseHyperDash`'s `distanceToHyper` is computed against, and the divisor `judge()`
 *  uses to turn a required raw velocity back into a `hyperDashModifier`. PLAYFIELD_WIDTH already
 *  equals CatchPlayfield.WIDTH (512), so these px/ms constants need no unit conversion in this repo. */
export const BASE_DASH_SPEED = 1.0
/** Catcher.cs `HYPER_DASH_TRANSITION_DURATION` (ms): catcher white<->red colour fade length. */
export const HYPER_DASH_TRANSITION_DURATION_MS = 180
/** Catcher.cs `DEFAULT_HYPER_DASH_COLOUR` (Color4.Red). */
export const HYPER_DASH_COLOUR = 0xff0000

/**
 * CS -> per-fruit render/hitbox scale (CatchHitObject.cs#L155). Catch does not apply the
 * osu!-standard-only 1.00041 "fudge" factor (docs §2.3) — CalculateScaleFromCircleSize is
 * called with applyFudge=false here.
 */
export function fruitScale(circleSize: number): number {
  return csToScale(circleSize, false)
}

/** CS -> catcher plate scale (both axes) = fruit scale doubled (Catcher.cs#L495). */
export function catcherScale(circleSize: number): number {
  return fruitScale(circleSize) * 2
}

/**
 * CS -> the horizontal band (osu!px, centred on the catcher) that actually catches a fruit.
 * `CalculateCatchWidth = BASE_SIZE * scale.X * ALLOWED_CATCH_RANGE` (Catcher.cs#L184,190).
 * Closed form: 85.4 * (1 - 0.14*(CS-5)) px, 85.4px at CS=5.
 */
export function catchWidth(circleSize: number): number {
  return BASE_SIZE * catcherScale(circleSize) * ALLOWED_CATCH_RANGE
}

/** Full plate width for rendering (wider than the effective catch band — matches the real game's visual margin). */
export function catcherPlateWidth(circleSize: number): number {
  return BASE_SIZE * catcherScale(circleSize)
}

export { arToPreemptMs }

// Rendering-only constants (not part of any verified scoring/judgement formula — catch judgement
// is purely a function of X, so the exact Y of the catch line is a presentation choice).
export const CATCHER_Y = PLAYFIELD_HEIGHT - 44
export const SPAWN_Y = -12

export function clampCatcherX(x: number): number {
  return Math.min(PLAYFIELD_WIDTH, Math.max(0, x))
}

export { PLAYFIELD_HEIGHT, PLAYFIELD_WIDTH }
