// Shared difficulty-value interpolation primitives, ported from osu.Game's
// IBeatmapDifficultyInfo.DifficultyRange (confirmed exact in docs/ALGORITHMS.md Part 1.1).
// This is the single most-reused formula across AR/OD/HP-derived values — every module that
// needs an AR->preempt, OD->hitWindow, or HP->target mapping should go through here.

/** diff in [0,10]; min/mid/max are the outputs at diff=0/5/10. */
export function difficultyRange(diff: number, min: number, mid: number, max: number): number {
  if (diff > 5) return mid + (max - mid) * (diff - 5) / 5
  if (diff < 5) return mid + (mid - min) * (diff - 5) / 5
  return mid
}

const PREEMPT_MIN = 450  // AR10
const PREEMPT_MID = 1200 // AR5
const PREEMPT_MAX = 1800 // AR0

/** osu!/catch AR -> time (ms) an object is visible before its hit time. */
export function arToPreemptMs(ar: number): number {
  return Math.floor(difficultyRange(ar, PREEMPT_MAX, PREEMPT_MID, PREEMPT_MIN))
}

/** osu.ALGORITHMS.md Part 2.1: flat 400ms fade-in, shrinking only when preempt itself drops below 450ms (AR>10 mods). */
export function preemptToFadeInMs(preemptMs: number): number {
  return 400 * Math.min(1, preemptMs / 450)
}

const OBJECT_RADIUS = 64
/** Historical widescreen-rounding compensation applied to osu!-standard gameplay objects (docs/ALGORITHMS.md #2.3). */
const BROKEN_GAMEFIELD_ROUNDING_FUDGE = 1.00041

/** CS -> 0..1 scale multiplier on the base 64px object radius. */
export function csToScale(cs: number, applyFudge = true): number {
  const scale = (1 - 0.7 * (cs - 5) / 5) / 2
  return applyFudge ? scale * BROKEN_GAMEFIELD_ROUNDING_FUDGE : scale
}

/** osu!-standard hit circle radius in osu!pixels. */
export function csToRadius(cs: number, applyFudge = true): number {
  return OBJECT_RADIUS * csToScale(cs, applyFudge)
}
