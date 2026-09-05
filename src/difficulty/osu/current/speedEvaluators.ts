// Speed evaluators: SpeedEvaluator + RhythmEvaluator (docs/ALGORITHMS.md §5.1.5 "Speed skill
// detail"). RhythmEvaluator is, per the doc itself, "the most involved piece of the calculator...
// transcribed at a conceptual level" with no full branch-by-branch formula given — this port
// implements the documented dominant shape (island grouping, ratio-based effective difficulty,
// historical decay, final sqrt(4+sum*0.95)/2 multiplier) and omits the situational cascade of
// extra multipliers (slider-transition half-weight, polarity-repetition half-weight, one-note-ago
// echo dampening, acceleration dampening, occurrence-based repetition dampener). See summary.

import type { OsuDifficultyHitObject } from './difficultyHitObject'
import { NORMALISED_RADIUS, highBpmBonus } from './difficultyHitObject'
import { bellCurve, clamp, reverseLerp } from './mathUtils'
import { createChunkGate } from '../../chunkYield'

const NORMALISED_DIAMETER = NORMALISED_RADIUS * 2

/**
 * Doubletap-cheese feasibility (real `OsuDifficultyHitObject.CalculateDoubleTapFeasibility`,
 * verified against source — despite the earlier GAP note claiming no concrete formula exists,
 * it does): returns the fraction of "this could be a legitimate doubletap, not a cheese", i.e.
 * callers use `1 - CalculateDoubleTapFeasibility(...)` as the actual difficulty multiplier.
 */
export function doubleTapFeasibility(objects: OsuDifficultyHitObject[], i: number): number {
  const current = objects[i]
  const next = i + 1 < objects.length ? objects[i + 1] : null
  if (!next) return 0

  const currDeltaTime = Math.max(1, current.deltaTime)
  const nextDeltaTime = Math.max(1, next.deltaTime)

  const deltaDifference = Math.abs(nextDeltaTime - currDeltaTime)
  const speedRatio = currDeltaTime / Math.max(currDeltaTime, deltaDifference)
  const windowRatio = Math.pow(Math.min(1, currDeltaTime / current.hitWindowGreat), 5)

  // Can't doubletap if circles don't intersect.
  const distanceFactor = Math.pow(reverseLerp(current.lazyJumpDistance, NORMALISED_DIAMETER, NORMALISED_RADIUS), 2)

  return 1 - Math.pow(speedRatio, distanceFactor * (1 - windowRatio))
}

/** SpeedEvaluator (§5.1.5): raw tap speed + doubletap-cheese nerf. */
export function speedDifficulty(objects: OsuDifficultyHitObject[], i: number): number {
  const current = objects[i]
  let strainTime = current.adjustedDeltaTime
  const windowRatio = strainTime / current.hitWindowGreat / 0.93
  strainTime /= clamp(windowRatio, 0.92, 1)

  const msAt200Bpm = 15000 / 200
  const bpm = 15000 / Math.max(1e-6, strainTime)
  const speedBonus = bpm > 200 ? 0.75 * Math.pow((msAt200Bpm - strainTime) / 40, 2) : 0

  let value = (1 + speedBonus) * (1000 / Math.max(1e-6, strainTime))
  // Real source scales the high-BPM bonus by the MIN_DELTA_TIME-clamped `AdjustedDeltaTime`, not
  // the raw (possibly sub-25ms, e.g. near-simultaneous) `DeltaTime`.
  value *= highBpmBonus(current.adjustedDeltaTime, 0.3)
  value *= 1 - doubleTapFeasibility(objects, i)
  return Math.max(0, value)
}

interface Island { delta: number; count: number }

/**
 * RhythmEvaluator (§5.1.5), simplified per the note above: island detection + bell-curve-shaped
 * ratio "awkwardness" + historical decay -> sqrt(4 + rhythmComplexitySum*0.95)/2 multiplier.
 *
 * CONFIRMED BUG FIX (re-audit against live `RhythmEvaluator.cs` at the ALGORITHMS.md-pinned
 * commit): `historicalDecay` must be `Math.min(noteDecay, timeDecay)` — real source:
 * `double currHistoricalDecay = Math.Min(noteDecay, timeDecay);` where
 * `noteDecay = (historicalNoteCount - i) / historicalNoteCount` and
 * `timeDecay = (history_time_max - elapsed) / history_time_max` (our `back`/`HISTORY_MAX` and
 * `accumulatedTime`/`HISTORY_TIME_MAX` terms are the same two fractions). This file previously
 * *multiplied* the two fractions instead of taking their min, which is always <= either factor
 * alone and silently over-decayed (under-weighted) older rhythm history on every object.
 *
 * Other real-source details confirmed during this pass but NOT yet ported (left as-is, still an
 * approximation — recorded here so a future pass doesn't have to re-fetch): `getEffectiveDifficulty`
 * is `1.0 + 26.0 * min(0.5, DiffUtils.SmoothstepBellCurve(ratio - Math.Truncate(ratio)))` (fractional
 * part via truncation, NOT distance-to-nearest-integer as `fractionalPart` below computes, and fed
 * through an undocumented `SmoothstepBellCurve` helper we don't have the definition of) further
 * scaled by a `windowPenalty`/`differenceMultiplier` pair; real source also applies ~8 situational
 * multipliers we don't model at all (×0.5 slider-transition, ×0.5 similar-island-polarity, ×0.125
 * "echoed one note ago", ×0.5 repeated-island-size, ×0.65 accelerating, a logistic-power
 * occurrence-count dampener, ×(1 - doubleTapFeasibility×0.75) applied per rhythm-change point, and
 * ×0.6 on certain slider-adjacent first-switches); and the multi-note island contribution is
 * `sqrt(effectiveDifficulty * startDifficulty) * historicalDecay` where `startDifficulty` is the
 * effective-difficulty value carried from the island's own start, not literally `island.count` as
 * used below. Full fidelity requires more source (`SmoothstepBellCurve`, the occurrence-tracking
 * data structure) this pass didn't fetch.
 */
export function rhythmMultiplier(objects: OsuDifficultyHitObject[], i: number): number {
  const HISTORY_MAX = 32
  const HISTORY_TIME_MAX = 5000
  const current = objects[i]
  const epsilon = 0.3 * current.hitWindowGreat

  let rhythmComplexitySum = 0
  let accumulatedTime = 0
  let island: Island = { delta: current.adjustedDeltaTime, count: 1 }

  for (let back = 1; back <= HISTORY_MAX && i - back >= 0; back++) {
    const obj = objects[i - back]
    const closer = objects[i - back + 1]
    accumulatedTime += closer.adjustedDeltaTime
    if (accumulatedTime > HISTORY_TIME_MAX) break

    const delta = obj.adjustedDeltaTime
    const noteDecay = Math.max(0, 1 - back / HISTORY_MAX)
    const timeDecay = Math.max(0, 1 - accumulatedTime / HISTORY_TIME_MAX)
    const historicalDecay = Math.min(noteDecay, timeDecay)

    if (Math.abs(delta - island.delta) < epsilon) {
      island.count++
      continue
    }

    const ratio = delta / Math.max(1, island.delta)
    const fractionalPart = Math.abs(ratio - Math.round(ratio))
    const awkwardness = 1 - bellCurve(fractionalPart, 0, 0.25, 1)
    const contribution = island.count === 1
      ? 0.7 * historicalDecay
      : Math.sqrt(Math.max(0, awkwardness) * island.count) * historicalDecay
    rhythmComplexitySum += contribution
    island = { delta, count: 1 }
  }

  // Discount long, still-ongoing consistent islands.
  rhythmComplexitySum *= reverseLerp(island.count, 22, 3)
  rhythmComplexitySum *= 1 - doubleTapFeasibility(objects, i)

  return Math.sqrt(4 + rhythmComplexitySum * 0.95) / 2
}

/** Speed skill EMA (§5.1.5): currentStrain = currentStrain*decay + SpeedEvaluator*(1-decay)*1.16, × rhythm multiplier.
 *  2026-07 main-thread-freeze fix: yields via the shared chunk gate (difficulty/chunkYield.ts) once
 *  per object — see that module's doc for why a time budget, not a fixed object count. */
export async function computeSpeedObjectDifficulties(objects: OsuDifficultyHitObject[]): Promise<number[]> {
  let currentStrain = 0
  const out: number[] = []
  const gate = createChunkGate()
  for (let i = 0; i < objects.length; i++) {
    const decay = Math.pow(0.3, objects[i].adjustedDeltaTime / 1000)
    currentStrain = currentStrain * decay + speedDifficulty(objects, i) * (1 - decay) * 1.16
    out.push(currentStrain * rhythmMultiplier(objects, i))
    await gate.tick()
  }
  return out
}
