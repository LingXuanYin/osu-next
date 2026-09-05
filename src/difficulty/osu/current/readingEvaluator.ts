// ReadingEvaluator (docs/ALGORITHMS.md §5.1.5 "Flashlight & Reading skill detail").
//
// CONFIRMED FULL PORT (re-audited against real `ReadingEvaluator.cs`/`Reading.cs`): the previous
// version of this file was an original, from-scratch approximation that only matched the
// documented shape qualitatively. Reading unconditionally contributes to every map's star rating
// and pp (unlike Flashlight, which only matters with the FL mod), so this is now a faithful,
// term-by-term port of the real evaluator, including the density/hidden/preempt sub-terms, the
// "constant angle" nerf's 3-object alternating-angle lookback, and the skill-level mod/OD scaling
// that real `Reading.calculateAdjustedDifficulty` applies (previously entirely absent).

import type { OsuDifficultyHitObject } from './difficultyHitObject'
import { NORMALISED_RADIUS, opacityAt } from './difficultyHitObject'
import type { AppliedOsuMods } from './difficultyHitObject'
import { clamp, lerp, norm, reverseLerp, smootherstep } from './mathUtils'
import { createChunkGate } from '../../chunkYield'

const READING_WINDOW_SIZE = 3000 // 3 seconds
const NORMALISED_DIAMETER = NORMALISED_RADIUS * 2
const DISTANCE_INFLUENCE_THRESHOLD = NORMALISED_DIAMETER * 1.5 // 1.5 circles distance between centers

function highBpmBonus(ms: number): number {
  const decay = Math.pow(0.8, ms / 1000)
  return 1 / Math.max(1e-9, 1 - decay)
}

// Nerfing factor for objects very distant in time, affecting reading less.
function getTimeNerfFactor(deltaTime: number): number {
  return clamp(2 - deltaTime / (READING_WINDOW_SIZE / 2), 0, 1)
}

// Objects visible on screen at the point in time the current object becomes visible.
function retrievePastVisibleObjects(objects: OsuDifficultyHitObject[], i: number): OsuDifficultyHitObject[] {
  const current = objects[i]
  const out: OsuDifficultyHitObject[] = []
  for (let back = 1; back <= i; back++) {
    const obj = objects[i - back]
    if (current.startTime - obj.startTime > READING_WINDOW_SIZE) break
    if (obj.startTime < current.startTime - current.preempt) break // not visible when current needs to be clicked
    out.push(obj)
  }
  return out
}

function getPastObjectDifficultyInfluence(objects: OsuDifficultyHitObject[], i: number): number {
  const current = objects[i]
  let influence = 0
  for (const loopObj of retrievePastVisibleObjects(objects, i)) {
    let loopDifficulty = opacityAt(current, loopObj.startTime, false)
    // When aiming an object at small distances, previous objects may be cheesed, so arrangement
    // confusion doesn't matter as much.
    loopDifficulty *= smootherstep(loopObj.lazyJumpDistance, 15, DISTANCE_INFLUENCE_THRESHOLD)
    const timeBetween = current.startTime - loopObj.startTime
    loopDifficulty *= getTimeNerfFactor(timeBetween)
    influence += loopDifficulty
  }
  return influence
}

// Density of objects visible at the point in time the current object needs to be clicked,
// capped by the reading window.
function retrieveCurrentVisibleObjectDensity(objects: OsuDifficultyHitObject[], i: number): number {
  const current = objects[i]
  let density = 0
  for (let j = i + 1; j < objects.length; j++) {
    const hitObject = objects[j]
    if (hitObject.startTime - current.startTime > READING_WINDOW_SIZE) break
    if (current.startTime < hitObject.startTime - hitObject.preempt) break // not visible yet
    const timeBetween = hitObject.startTime - current.startTime
    const timeNerfFactor = getTimeNerfFactor(timeBetween)
    density += opacityAt(hitObject, current.startTime, false) * timeNerfFactor
  }
  return density
}

// ---------------------------------------------------------------------------------------------
// Batched-sweep fast paths for `computeReadingObjectDifficulties`'s monotonic i=0..N-1 walk.
//
// 2026-07 perf fix: a real, unmodified community beatmap ("DubstepGutter - THE END") was found to
// pack tens of thousands of hit objects within milliseconds of each other, which makes the two
// brute-force scans above (each re-scanning up to `objects.length` neighbours from scratch, once
// per `i`) run in O(N^2) — multi-minute single-threaded blocking on import. Both functions above
// are kept COMPLETELY UNCHANGED and still back the exported single-call `readingDifficulty` API
// (used directly by tests / any future arbitrary-`i` caller); the sweep functions below are an
// internal, from-scratch equivalent transform used ONLY by `computeReadingObjectDifficulties`'s
// increasing-`i` loop, where forward-only pointer state can be carried across iterations.
//
// Both sweeps rely on one fact confirmed by reading `buildDifficultyHitObjects`
// (difficultyHitObject.ts): `preempt` is a single map-wide constant computed once from
// `mods.ar`/`mods.clockRate` and assigned identically to EVERY produced object — never a
// per-object value. That turns each function's two `break` conditions (READING_WINDOW_SIZE and
// preempt) into a single fixed time-gap bound per sweep, which is what makes a forward-only
// two-pointer walk valid: the window edge is monotonic in `i` only because every object shares
// the same preempt (verified, not assumed — see difficultyHitObject.ts:427).
// ---------------------------------------------------------------------------------------------

/**
 * `retrieveCurrentVisibleObjectDensity` as a forward two-pointer sweep, PROVABLY bit-identical to
 * the brute-force original for every `i` (not an approximation): within this function's window,
 * `opacityAt(hitObject, current.startTime, false)` and `getTimeNerfFactor(...)` are each `clamp`
 * results, so once both equal exactly 1.0 (IEEE754 exact, since `Math.min(1, x)` for `x>=1`
 * returns exactly `1`), their product is exactly `1.0`. Summing `count` such exact-1.0 terms via
 * repeated float addition is bit-identical to the plain integer `count` for any realistic object
 * count (no rounding error possible until 2^53), so replacing that whole run of "+1" additions
 * with a pure index subtraction reproduces the original running total bit-for-bit. The remaining
 * (non-flat) tail is folded explicitly, in the same increasing-j order the brute-force loop uses.
 *
 * Two forward-only pointers per `i`: `hi` mirrors the original's window `break` (same two
 * conditions, verbatim), `hiFlat` mirrors where the integrand stops being identically 1. Both are
 * non-decreasing across the whole i=0..N-1 sweep (see module doc), so each only ever advances,
 * giving O(N) amortized pointer movement; the explicit per-term tail work is bounded by how many
 * objects fall inside the (fixed-width) non-flat ramp slice for each `i`.
 */
function computeCurrentVisibleObjectDensitySweep(objects: OsuDifficultyHitObject[]): Float64Array {
  const n = objects.length
  const density = new Float64Array(n)
  let hi = 0
  let hiFlat = 0

  for (let i = 0; i < n; i++) {
    const current = objects[i]
    if (hi < i + 1) hi = i + 1
    if (hiFlat < i + 1) hiFlat = i + 1

    // Same two break conditions as `retrieveCurrentVisibleObjectDensity`, verbatim.
    while (hi < n) {
      const hitObject = objects[hi]
      if (hitObject.startTime - current.startTime > READING_WINDOW_SIZE) break
      if (current.startTime < hitObject.startTime - hitObject.preempt) break
      hi++
    }

    // Flat prefix: advance while the term is EXACTLY 1.0 (both factors clamp-saturated).
    while (hiFlat < hi) {
      const hitObject = objects[hiFlat]
      const opacity = opacityAt(hitObject, current.startTime, false)
      const timeNerfFactor = getTimeNerfFactor(hitObject.startTime - current.startTime)
      if (opacity !== 1 || timeNerfFactor !== 1) break
      hiFlat++
    }

    let d = hiFlat - (i + 1)
    for (let j = hiFlat; j < hi; j++) {
      const hitObject = objects[j]
      const timeNerfFactor = getTimeNerfFactor(hitObject.startTime - current.startTime)
      d += opacityAt(hitObject, current.startTime, false) * timeNerfFactor
    }
    density[i] = d
  }

  return density
}

/**
 * `getPastObjectDifficultyInfluence` (fused with `retrievePastVisibleObjects`) as a backward
 * two-pointer sweep: bit-identical to the brute-force original, just without re-deriving the
 * window's left edge (`lo`) from scratch on every `i` — `lo` is monotonic non-decreasing in `i`
 * (both of `retrievePastVisibleObjects`'s break conditions are, since `preempt` is a single
 * map-wide constant), so it only ever advances, never needing reconsideration once past.
 *
 * An earlier version of this function also tried an O(1)-per-step prefix-sum fast path for very
 * wide windows (skipping the "flat" sub-range — where every term's opacity/time-nerf factor is
 * exactly 1 — via a cached running sum instead of folding it term-by-term). That path shipped with
 * a real, confirmed bug: the pointer tracking the flat/ramp boundary could stop advancing before
 * it actually reached the true boundary, so terms with opacity well under 1 (0.695 measured, on
 * real data) got silently counted as if they were 1 — up to ~20-35% per-object error and a
 * measured +0.99% star-rating inflation on a real difficulty. Removed rather than patched: the
 * remaining fold below is still amortized O(window) per object (same as the brute-force original),
 * which is the correct, conservative fallback until a *proven* O(1) flat-region sum is designed —
 * see this file's own SNAKING-style header note in the project history for why "provably exact" is
 * the bar here, not "empirically close enough".
 */
function computePastObjectDifficultyInfluenceSweep(objects: OsuDifficultyHitObject[]): Float64Array {
  const n = objects.length
  const influence = new Float64Array(n)
  if (n === 0) return influence

  function termAt(current: OsuDifficultyHitObject, k: number): number {
    const loopObj = objects[k]
    let loopDifficulty = opacityAt(current, loopObj.startTime, false)
    loopDifficulty *= smootherstep(loopObj.lazyJumpDistance, 15, DISTANCE_INFLUENCE_THRESHOLD)
    loopDifficulty *= getTimeNerfFactor(current.startTime - loopObj.startTime)
    return loopDifficulty
  }

  let lo = 0

  for (let i = 0; i < n; i++) {
    const current = objects[i]
    if (lo > i) lo = i

    // Same two break conditions as `retrievePastVisibleObjects`, verbatim (just walked forward
    // instead of re-scanned backward from scratch every time).
    while (lo < i) {
      const obj = objects[lo]
      const withinWindow = current.startTime - obj.startTime <= READING_WINDOW_SIZE && obj.startTime >= current.startTime - current.preempt
      if (withinWindow) break
      lo++
    }

    let sum = 0
    for (let k = i - 1; k >= lo; k--) sum += termAt(current, k)
    influence[i] = sum
  }

  return influence
}

const MIN_ANGLE_RELEVANCY_TIME = 2000 // 2 seconds
const MAX_ANGLE_RELEVANCY_TIME = 200

// Factor of how often the current object's angle has been repeated in a certain time frame.
function getConstantAngleNerfFactor(objects: OsuDifficultyHitObject[], i: number): number {
  const current = objects[i]

  let constantAngleCount = 0
  let index = 0
  let currentTimeGap = 0

  let loopObjPrev0: OsuDifficultyHitObject = current
  let loopObjPrev1: OsuDifficultyHitObject | null = null
  let loopObjPrev2: OsuDifficultyHitObject | null = null

  while (currentTimeGap < MIN_ANGLE_RELEVANCY_TIME) {
    const idx = i - 1 - index
    if (idx < 0) break
    const loopObj = objects[idx]

    // Account less for objects that are close to the time limit.
    const longIntervalFactor = 1 - reverseLerp(loopObj.adjustedDeltaTime, MAX_ANGLE_RELEVANCY_TIME, MIN_ANGLE_RELEVANCY_TIME)

    if (loopObj.angle !== null && current.angle !== null) {
      const angleDifference = Math.abs(current.angle - loopObj.angle)
      let angleDifferenceAlternating = Math.PI

      if (loopObjPrev0.angle !== null && loopObjPrev1?.angle != null && loopObjPrev2?.angle != null) {
        let altDiff = Math.abs(loopObjPrev1.angle - loopObj.angle)
        altDiff += Math.abs(loopObjPrev2.angle - loopObjPrev0.angle)

        let weight = 1
        // Be sure that one of the angles is very sharp, when other is wide.
        weight *= reverseLerp((Math.min(loopObj.angle, loopObjPrev0.angle) * 180) / Math.PI, 20, 5)
        weight *= reverseLerp((Math.max(loopObj.angle, loopObjPrev0.angle) * 180) / Math.PI, 60, 120)

        // Lerp between max angle difference and rescaled alternating difference, with more harsh
        // scaling compared to normal difference.
        angleDifferenceAlternating = lerp(Math.PI, 0.1 * altDiff, weight)
      }

      const stackFactor = smootherstep(loopObj.lazyJumpDistance, 0, NORMALISED_RADIUS)
      constantAngleCount += Math.cos(3 * Math.min(Math.PI / 6, Math.min(angleDifference, angleDifferenceAlternating) * stackFactor)) * longIntervalFactor
    }

    currentTimeGap = current.startTime - loopObj.startTime
    index++

    loopObjPrev2 = loopObjPrev1
    loopObjPrev1 = loopObjPrev0
    loopObjPrev0 = loopObj
  }

  return clamp(2 / constantAngleCount, 0.2, 1)
}

/**
 * Per-object memoisation table for `getConstantAngleNerfFactor`'s CSE, used only by
 * `computeReadingObjectDifficulties`'s batched sweep (the brute-force `getConstantAngleNerfFactor`
 * above is kept fully unchanged and still backs `readingDifficulty`).
 *
 * `stackFactor(loopObj)`/`longIntervalFactor(loopObj)` depend only on `loopObj` (never on the
 * querying `current`/`i`), so caching them is always exact, zero-risk memoisation — read directly
 * off the source, they don't touch `loopObjPrev0/1/2` at all.
 *
 * `angleDifferenceAlternating` is trickier: tracing the `loopObjPrev0/1/2` rolling state, at loop
 * iteration `index` (processing `loopObj = objects[i-1-index]`), the triple equals
 * `(objects[j+1], objects[j+2], objects[j+3])` where `j = i-1-index`, PROVIDED `index >= 3` (i.e.
 * the rolling window has been filled by 3 real predecessors of `loopObj`, so it's no longer
 * seeded by `current` or `null`). For `index in {0,1,2}` the triple is contaminated by `current`
 * itself sitting in the initial `loopObjPrev0` slot (or by the still-`null` `loopObjPrev1/2`
 * sentinels), so those 3 nearest-to-`current` iterations are DELIBERATELY left as an explicit,
 * unmemoised, brute-force computation (`ANGLE_MEMO_MIN_INDEX = 3` below) — this is a genuine
 * dependency on `i`, not an artefact, and folding it into the "fixed neighbours" table would be
 * wrong. `objects[j+1..j+3]` are themselves plain fixed array neighbours of `j` (independent of
 * which query `i` is asking), so this half of the table is precomputable once, in one O(N)
 * forward pass, with zero numerical change versus the brute-force per-query recomputation: same
 * operations, same operand values, just computed once instead of redundantly on every query whose
 * window includes `j` at `index>=3`.
 */
const ANGLE_MEMO_MIN_INDEX = 3

function computeAngleAltDiffFixed(objects: OsuDifficultyHitObject[]): { stackFactor: Float64Array; longIntervalFactor: Float64Array; angleDifferenceAlternating: Float64Array } {
  const n = objects.length
  const stackFactor = new Float64Array(n)
  const longIntervalFactor = new Float64Array(n)
  const angleDifferenceAlternating = new Float64Array(n).fill(Math.PI)

  for (let j = 0; j < n; j++) {
    const loopObj = objects[j]
    stackFactor[j] = smootherstep(loopObj.lazyJumpDistance, 0, NORMALISED_RADIUS)
    longIntervalFactor[j] = 1 - reverseLerp(loopObj.adjustedDeltaTime, MAX_ANGLE_RELEVANCY_TIME, MIN_ANGLE_RELEVANCY_TIME)

    // Fixed neighbours (objects[j+1], objects[j+2], objects[j+3]) — only meaningful/used when a
    // query `i` is far enough past `j` (`i >= j + 1 + ANGLE_MEMO_MIN_INDEX`, see doc comment); out
    // of bounds here just means it'll never be read, so the `Math.PI` default above is fine.
    if (j + 3 >= n) continue
    const p0 = objects[j + 1]
    const p1 = objects[j + 2]
    const p2 = objects[j + 3]
    if (p0.angle === null || p1.angle == null || p2.angle == null) continue

    let altDiff = Math.abs(p1.angle - loopObj.angle!)
    altDiff += Math.abs(p2.angle - p0.angle)

    let weight = 1
    weight *= reverseLerp((Math.min(loopObj.angle!, p0.angle) * 180) / Math.PI, 20, 5)
    weight *= reverseLerp((Math.max(loopObj.angle!, p0.angle) * 180) / Math.PI, 60, 120)

    angleDifferenceAlternating[j] = lerp(Math.PI, 0.1 * altDiff, weight)
  }

  return { stackFactor, longIntervalFactor, angleDifferenceAlternating }
}

/**
 * `getConstantAngleNerfFactor` with the CSE memoisation from `computeAngleAltDiffFixed` applied:
 * PROVABLY bit-identical to the brute-force original for every `i` (not an approximation) — same
 * operations in the same order, `loopObj`-only subexpressions are just read from the table instead
 * of recomputed. NOT a sliding-window rewrite (see module doc / task notes): still O(window) per
 * query, since `angleDifference`/the final `cos(min(...))` combination genuinely depends on the
 * pairing between `current` and each `loopObj` and isn't separable/aggregable. Left as a modest
 * constant-factor win only.
 */
function getConstantAngleNerfFactorMemo(
  objects: OsuDifficultyHitObject[],
  i: number,
  memo: { stackFactor: Float64Array; longIntervalFactor: Float64Array; angleDifferenceAlternating: Float64Array },
): number {
  const current = objects[i]

  let constantAngleCount = 0
  let index = 0
  let currentTimeGap = 0

  let loopObjPrev0: OsuDifficultyHitObject = current
  let loopObjPrev1: OsuDifficultyHitObject | null = null
  let loopObjPrev2: OsuDifficultyHitObject | null = null

  while (currentTimeGap < MIN_ANGLE_RELEVANCY_TIME) {
    const idx = i - 1 - index
    if (idx < 0) break
    const loopObj = objects[idx]

    const longIntervalFactor = memo.longIntervalFactor[idx]

    if (loopObj.angle !== null && current.angle !== null) {
      const angleDifference = Math.abs(current.angle - loopObj.angle)
      let angleDifferenceAlternating: number

      if (index >= ANGLE_MEMO_MIN_INDEX) {
        // Same condition as the brute-force original (`loopObjPrev0/1/2.angle` all non-null) —
        // already baked into the memo table (defaults to Math.PI when it doesn't hold).
        angleDifferenceAlternating = memo.angleDifferenceAlternating[idx]
      } else {
        angleDifferenceAlternating = Math.PI
        if (loopObjPrev0.angle !== null && loopObjPrev1?.angle != null && loopObjPrev2?.angle != null) {
          let altDiff = Math.abs(loopObjPrev1.angle - loopObj.angle)
          altDiff += Math.abs(loopObjPrev2.angle - loopObjPrev0.angle)

          let weight = 1
          weight *= reverseLerp((Math.min(loopObj.angle, loopObjPrev0.angle) * 180) / Math.PI, 20, 5)
          weight *= reverseLerp((Math.max(loopObj.angle, loopObjPrev0.angle) * 180) / Math.PI, 60, 120)

          angleDifferenceAlternating = lerp(Math.PI, 0.1 * altDiff, weight)
        }
      }

      const stackFactor = memo.stackFactor[idx]
      constantAngleCount += Math.cos(3 * Math.min(Math.PI / 6, Math.min(angleDifference, angleDifferenceAlternating) * stackFactor)) * longIntervalFactor
    }

    currentTimeGap = current.startTime - loopObj.startTime
    index++

    loopObjPrev2 = loopObjPrev1
    loopObjPrev1 = loopObjPrev0
    loopObjPrev0 = loopObj
  }

  return clamp(2 / constantAngleCount, 0.2, 1)
}

function calculateDensityDifficulty(
  nextObj: OsuDifficultyHitObject | null,
  velocity: number,
  constantAngleNerfFactor: number,
  pastObjectDifficultyInfluence: number,
  currentVisibleObjectDensity: number,
): number {
  const DENSITY_MULTIPLIER = 2.4
  const DENSITY_DIFFICULTY_BASE = 2.5

  // Consider future densities too because it can make the path the cursor takes less clear.
  let futureObjectDifficultyInfluence = Math.sqrt(currentVisibleObjectDensity)
  if (nextObj) {
    futureObjectDifficultyInfluence *= smootherstep(nextObj.lazyJumpDistance, 15, DISTANCE_INFLUENCE_THRESHOLD)
  }

  // Value higher note densities exponentially.
  let noteDensityDifficulty = Math.pow(pastObjectDifficultyInfluence + futureObjectDifficultyInfluence, 1.7) * 0.4 * constantAngleNerfFactor * velocity

  // Award only denser than average maps.
  noteDensityDifficulty = Math.max(0, noteDensityDifficulty - DENSITY_DIFFICULTY_BASE)

  // Soft cap for partial memorisation.
  noteDensityDifficulty = Math.pow(noteDensityDifficulty, 0.45) * DENSITY_MULTIPLIER

  return noteDensityDifficulty
}

function calculatePreemptDifficulty(velocity: number, constantAngleNerfFactor: number, preempt: number): number {
  const PREEMPT_BALANCING_FACTOR = 140000
  const PREEMPT_STARTING_POINT = 500 // AR 9.66 in milliseconds

  let preemptDifficulty = Math.pow((PREEMPT_STARTING_POINT - preempt + Math.abs(preempt - PREEMPT_STARTING_POINT)) / 2, 2.5) / PREEMPT_BALANCING_FACTOR
  preemptDifficulty *= constantAngleNerfFactor * velocity
  return preemptDifficulty
}

function calculateHiddenDifficulty(
  objects: OsuDifficultyHitObject[],
  i: number,
  pastObjectDifficultyInfluence: number,
  currentVisibleObjectDensity: number,
  velocity: number,
  constantAngleNerfFactor: number,
): number {
  const HIDDEN_MULTIPLIER = 0.28
  const current = objects[i]

  // Higher preempt means that time spent invisible is higher too, we want to reward that.
  const preemptFactor = Math.pow(current.preempt, 2.2) * 0.01
  // Account for both past and current densities.
  const densityFactor = Math.pow(currentVisibleObjectDensity + pastObjectDifficultyInfluence, 3.3) * 3

  let hiddenDifficulty = (preemptFactor + densityFactor) * constantAngleNerfFactor * velocity * 0.01
  hiddenDifficulty = Math.pow(hiddenDifficulty, 0.4) * HIDDEN_MULTIPLIER

  const previousObj = objects[i - 1]
  // Buff perfect stacks only if current note is completely invisible at the time you click the
  // previous note.
  if (
    current.lazyJumpDistance === 0 &&
    opacityAt(current, previousObj.startTime, true) === 0 &&
    previousObj.startTime > current.startTime - current.preempt
  ) {
    hiddenDifficulty += (HIDDEN_MULTIPLIER * 2500) / Math.pow(current.adjustedDeltaTime, 1.5)
  }

  return hiddenDifficulty
}

/**
 * Reading's per-object difficulty: Norm(1.5; preemptDifficulty, hiddenDifficulty,
 * noteDensityDifficulty) — pure tail-end combination once the three windowed sub-quantities
 * (currentVisibleObjectDensity/pastObjectDifficultyInfluence/constantAngleNerfFactor) are known.
 * Factored out of `readingDifficulty` so `computeReadingObjectDifficulties`'s batched sweep can
 * feed it sweep-computed components instead of recomputing them via the brute-force scans —
 * this is a pure refactor (identical operations, same order), not a numeric change.
 */
function readingDifficultyFromComponents(
  objects: OsuDifficultyHitObject[],
  i: number,
  hidden: boolean,
  currentVisibleObjectDensity: number,
  pastObjectDifficultyInfluence: number,
  constantAngleNerfFactor: number,
): number {
  if (i === 0) return 0
  const current = objects[i]
  if (current.isSpinner) return 0

  const nextObj = i + 1 < objects.length ? objects[i + 1] : null

  const velocity = Math.max(1, current.lazyJumpDistance / current.adjustedDeltaTime) // Only allow velocity to buff.

  const noteDensityDifficulty = calculateDensityDifficulty(nextObj, velocity, constantAngleNerfFactor, pastObjectDifficultyInfluence, currentVisibleObjectDensity)

  const hiddenDifficulty = hidden
    ? calculateHiddenDifficulty(objects, i, pastObjectDifficultyInfluence, currentVisibleObjectDensity, velocity, constantAngleNerfFactor)
    : 0

  const preemptDifficulty = calculatePreemptDifficulty(velocity, constantAngleNerfFactor, current.preempt)

  let value = norm(1.5, preemptDifficulty, hiddenDifficulty, noteDensityDifficulty)

  // Having less time to process information is harder.
  value *= highBpmBonus(current.adjustedDeltaTime)

  return value
}

/** Reading's per-object difficulty: Norm(1.5; preemptDifficulty, hiddenDifficulty, noteDensityDifficulty). */
export function readingDifficulty(objects: OsuDifficultyHitObject[], i: number, hidden: boolean): number {
  if (i === 0) return 0
  const current = objects[i]
  if (current.isSpinner) return 0

  const currentVisibleObjectDensity = retrieveCurrentVisibleObjectDensity(objects, i)
  const pastObjectDifficultyInfluence = getPastObjectDifficultyInfluence(objects, i)
  const constantAngleNerfFactor = getConstantAngleNerfFactor(objects, i)

  return readingDifficultyFromComponents(objects, i, hidden, currentVisibleObjectDensity, pastObjectDifficultyInfluence, constantAngleNerfFactor)
}

/**
 * Skill-level `Reading.calculateAdjustedDifficulty` wrapper: TouchDevice/Relax/Autopilot scaling
 * (Magnetised's attraction-strength float isn't available from our string[] mods representation,
 * same documented gap as Aim/Flashlight) plus the OD-based difficulty multiplier — previously
 * entirely absent from this port. Component-based twin of the below, used by the batched sweep.
 */
function calculateAdjustedDifficultyFromComponents(
  objects: OsuDifficultyHitObject[],
  i: number,
  hidden: boolean,
  mods: AppliedOsuMods,
  currentVisibleObjectDensity: number,
  pastObjectDifficultyInfluence: number,
  constantAngleNerfFactor: number,
): number {
  let difficulty = readingDifficultyFromComponents(objects, i, hidden, currentVisibleObjectDensity, pastObjectDifficultyInfluence, constantAngleNerfFactor)

  if (mods.touchDevice) difficulty = Math.pow(difficulty, 0.89)
  if (mods.relax) difficulty *= 0.4
  if (mods.autopilot) difficulty *= 0.1

  difficulty *= 0.825 + Math.pow(Math.max(0, objects[i].overallDifficulty), 2.2) / 1125.0

  return difficulty
}

/**
 * Reading skill EMA (§5.1.2c/§5.1.5): slow decay (0.8), skill_multiplier=2.5, HarmonicSkill-style.
 *
 * Uses the batched two-pointer sweeps above for `currentVisibleObjectDensity`/
 * `pastObjectDifficultyInfluence` instead of the brute-force per-`i` scans (see their doc
 * comments for the exactness/threshold argument). `constantAngleNerfFactor` itself is NOT a
 * sliding-window candidate (see module doc / task notes: its per-pair `min()`/`cos()` combination
 * isn't separable across `i`, so it stays O(window) per query) — but its `loopObj`-only
 * subexpression (`stackFactor`/`longIntervalFactor`/the "fixed neighbours" half of
 * `angleDifferenceAlternating`) is redundantly recomputed by the brute-force original on every
 * query whose window includes a given object, so it's memoised once via `computeAngleAltDiffFixed`
 * and read through `getConstantAngleNerfFactorMemo` — a zero-risk CSE, not a numeric change (see
 * that function's doc comment for the exactness argument), giving a modest constant-factor win.
 */
export async function computeReadingObjectDifficulties(objects: OsuDifficultyHitObject[], hidden: boolean, mods: AppliedOsuMods): Promise<number[]> {
  // The 3 two-pointer sweeps above (computeCurrentVisibleObjectDensitySweep /
  // computePastObjectDifficultyInfluenceSweep / computeAngleAltDiffFixed) are DELIBERATELY left
  // untouched by the 2026-07 main-thread-freeze fix: they were independently verified for numeric
  // correctness/OOM-safety in an earlier pass, and each is a linear, small-constant-factor scan —
  // cheap relative to the main per-object loop below, which is where this function's actual cost
  // concentrates (per docs/chunkYield.ts's own reasoning: Reading's per-object work is the most
  // expensive of any osu!std skill/evaluator here). Not inserting yield points inside them keeps
  // this change's numeric-correctness review surface limited to loops that are actually new.
  const currentVisibleObjectDensity = computeCurrentVisibleObjectDensitySweep(objects)
  const pastObjectDifficultyInfluence = computePastObjectDifficultyInfluenceSweep(objects)
  const angleMemo = computeAngleAltDiffFixed(objects)

  let currentStrain = 0
  const out: number[] = []
  // Unlike every other chunk-gated loop here, this one does NOT use createChunkGate()'s default
  // checkIntervalIterations=128: `getConstantAngleNerfFactorMemo` below is a per-object O(window)
  // scan, and on a pathologically dense real beatmap (tens of thousands of objects within
  // milliseconds of each other) the window can hold hundreds-to-thousands of objects, making a
  // single iteration itself cost multiple milliseconds. 128 such iterations back-to-back — the
  // gate not even *checking* the clock in between, by chunkYield.ts's own design — measured at 60+
  // seconds of continuous main-thread block on a real community beatmap (2026-07), the exact
  // multi-minute freeze this whole async/chunked rewrite exists to prevent. Checking the clock
  // every single iteration (checkIntervalIterations=1) costs one extra `performance.now()` call
  // (tens of nanoseconds) per object — negligible next to this loop's own per-object cost, and it
  // bounds the worst case to one iteration's cost instead of 128.
  const gate = createChunkGate(1)
  for (let i = 0; i < objects.length; i++) {
    const constantAngleNerfFactor = getConstantAngleNerfFactorMemo(objects, i, angleMemo)
    const decay = Math.pow(0.8, objects[i].adjustedDeltaTime / 1000)
    const difficulty = calculateAdjustedDifficultyFromComponents(
      objects, i, hidden, mods,
      currentVisibleObjectDensity[i], pastObjectDifficultyInfluence[i], constantAngleNerfFactor,
    )
    currentStrain = currentStrain * decay + difficulty * (1 - decay) * 2.5
    out.push(currentStrain)
    await gate.tick()
  }
  return applyOpeningMinuteDiscount(objects, out)
}

/**
 * Opening-minute memorisation discount (§5.1.2c): objects within the map's first 60 real
 * seconds are scaled by a log10-interpolated ramp from 0.0 to 1.0.
 */
function applyOpeningMinuteDiscount(objects: OsuDifficultyHitObject[], difficulties: number[]): number[] {
  if (objects.length === 0) return difficulties
  const t0 = objects[0].startTime
  return difficulties.map((d, idx) => {
    const elapsed = objects[idx].startTime - t0
    if (elapsed >= 60000) return d
    const progress = Math.max(0, elapsed) / 60000
    return d * Math.log10(1 + 9 * progress)
  })
}
