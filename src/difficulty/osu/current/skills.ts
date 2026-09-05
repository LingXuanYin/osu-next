// Strain-accumulation base patterns shared across osu!standard's "current" skills
// (docs/ALGORITHMS.md §5.1.2). Ported as generic, reusable helpers rather than per-skill code.
//
// SIMPLIFICATION (documented in the top-level task summary): Aim's real base class is
// `VariableLengthStrainSkill`, which uses variable-length peak sections with a "backfill" step.
// We approximate it with the classic fixed-400ms-section `StrainDecaySkill`/`StrainSkill`
// mechanism instead. The doc itself notes the continuous-time formula "collapses to the exact
// same value as the classic discrete 0.9ⁿ sum when every peak is exactly one 400ms section
// long" — i.e. our simplification is exact in that regime and only diverges when a single very
// hard object sits right before a much easier stretch (the specific case VariableLengthStrainSkill
// was introduced to fix).

import { clamp, logistic } from './mathUtils'
import { createChunkGate } from '../../chunkYield'

const SECTION_LENGTH_MS = 400

/**
 * Classic `StrainDecaySkill` EMA + fixed-400ms-section peak tracking
 * (docs/ALGORITHMS.md §5.1.2a): `currentStrain = currentStrain*decay(Δt) + value*skillMultiplier`.
 *
 * `normalized=true` switches to the *normalised* EMA form actually used by real `Aim.StrainValueAt`
 * (verified against source): `currentStrain = currentStrain*decay(Δt) + value*skillMultiplier*(1-decay(Δt))`.
 * Unlike the classic form, this keeps the steady-state strain bounded to roughly the recent
 * per-object value instead of accumulating up to `value/(1-decay)` — Flashlight (the only other
 * consumer of this helper) genuinely uses the classic unnormalised form, so this must stay opt-in.
 */
export async function computeStrainPeaks(
  startTimes: number[],
  deltaTimesMs: number[],
  strainValueOf: (index: number) => number,
  decayBase: number,
  skillMultiplier: number,
  sectionLengthMs = SECTION_LENGTH_MS,
  normalized = false,
): Promise<number[]> {
  if (startTimes.length === 0) return []
  const peaks: number[] = []
  let currentStrain = 0
  let sectionEnd = Math.ceil(startTimes[0] / sectionLengthMs) * sectionLengthMs
  let sectionPeak = 0

  // 2026-07 OOM fix: a real, unmodified community beatmap (DubstepGutter) was found to have a hit
  // object with a pathologically distant `time` from its predecessor (a joke/troll map field, not a
  // realistic multi-minute break) — the `while` below used to walk one 400ms section at a time
  // across that entire gap, pushing millions/billions of near-duplicate low-value peaks and
  // allocating a multi-GB array before finishing. Once a gap has run past this many sections,
  // `currentStrain`/`sectionPeak` have long since stopped changing (nothing updates them until the
  // next real object), so every further section would just repeat the same value already pushed —
  // fast-forward straight to the section containing the next object instead of enumerating each one.
  const MAX_EMPTY_SECTIONS_PER_GAP = 10_000
  // 2026-07 main-thread-freeze fix: one gate for this whole call — see difficulty/chunkYield.ts's
  // doc. `tick()` is awaited once per outer-loop iteration (never inside `strainValueOf`, which is
  // the per-skill evaluator callback — this keeps the yield point at exactly the same granularity
  // for every skill that reuses this shared helper: Aim ×2 and Flashlight).
  const gate = createChunkGate()
  for (let i = 0; i < startTimes.length; i++) {
    let emptySections = 0
    while (startTimes[i] > sectionEnd) {
      peaks.push(Math.max(sectionPeak, currentStrain))
      sectionPeak = 0
      sectionEnd += sectionLengthMs
      emptySections++
      if (emptySections >= MAX_EMPTY_SECTIONS_PER_GAP) {
        sectionEnd = Math.ceil(startTimes[i] / sectionLengthMs) * sectionLengthMs
        break
      }
    }
    const decay = Math.pow(decayBase, deltaTimesMs[i] / 1000)
    const addend = strainValueOf(i) * skillMultiplier * (normalized ? 1 - decay : 1)
    currentStrain = currentStrain * decay + addend
    sectionPeak = Math.max(sectionPeak, currentStrain)
    await gate.tick()
  }
  peaks.push(sectionPeak)
  return peaks
}

/**
 * "Reduce the hardest few seconds" nerf (docs/ALGORITHMS.md §5.1.2b): the highest-strain peaks
 * within the first `reducedSectionTime`=4000ms of *accumulated sorted time* are scaled down by
 * a log10-interpolated ramp from 0.727 to 1.0.
 * GAP: the doc describes this operating "in 20ms sub-chunks"; we approximate with a continuous
 * log10 ramp over each peak's 400ms-equivalent section instead of literally sub-chunking.
 */
export function applyReducedSectionNerf(sortedDescendingPeaks: number[], sectionLengthMs = SECTION_LENGTH_MS): number[] {
  const reducedSectionTime = 4000
  const baseline = 0.727
  return sortedDescendingPeaks.map((p, i) => {
    const startT = i * sectionLengthMs
    if (startT >= reducedSectionTime) return p
    const progress = clamp(startT / reducedSectionTime, 0, 1)
    const scale = baseline + (1 - baseline) * Math.log10(1 + 9 * progress)
    return p * scale
  })
}

/** Classic weighted-sum-of-sorted-peaks: Σ peaks[i] * decayWeight^i. */
export function weightedPeakSum(sortedDescendingPeaks: number[], decayWeight = 0.9): number {
  let value = 0
  for (let i = 0; i < sortedDescendingPeaks.length; i++) value += sortedDescendingPeaks[i] * Math.pow(decayWeight, i)
  return value
}

/** Flashlight's flat (unweighted) sum with a short-map-length correction (§5.1.2a). */
export function flatSumWithLengthCorrection(peaks: number[], totalObjects: number): number {
  let sum = 0
  for (const p of peaks) sum += p
  sum *= 0.7 + 0.1 * Math.min(1, totalObjects / 200) + (totalObjects > 200 ? 0.2 * Math.min(1, (totalObjects - 200) / 200) : 0)
  return sum
}

/** `HarmonicSkill` per-rank weight (§5.1.2c): weight_i = (1 + H/(1+i)) / (i^p + 1 + H/(1+i)). */
export function harmonicWeight(i: number, harmonicScale: number, decayExponent: number): number {
  const t = 1 + harmonicScale / (1 + i)
  return t / (Math.pow(i, decayExponent) + t)
}

export interface HarmonicResult { value: number; weightSum: number }

/** Sorts all per-object difficulties descending and sums with harmonic weighting (§5.1.2c). */
export function harmonicDifficultyValue(objectDifficulties: number[], harmonicScale: number, decayExponent: number): HarmonicResult {
  const sorted = [...objectDifficulties].sort((a, b) => b - a)
  let value = 0
  let weightSum = 0
  for (let i = 0; i < sorted.length; i++) {
    const w = harmonicWeight(i, harmonicScale, decayExponent)
    value += sorted[i] * w
    weightSum += w
  }
  return { value, weightSum }
}

/**
 * "Count of top-weighted strains/objects" (§5.1.4): a smooth logistic count of how many values
 * are close to the top strain, used later to scale the pp miss-penalty.
 *
 * Default constants (0.88, 10, 1.1) match the base `HarmonicSkill`/`StrainSkill`
 * `CountTopWeightedObjectDifficulties`/`CountTopWeightedSliders`, used as-is by Aim/Speed.
 * CONFIRMED BUG FIX: real `Reading.CountTopWeightedObjectDifficulties` *overrides* this with
 * different constants (1.15, 5, 1.1) — callers for Reading must pass those explicitly instead of
 * reusing Aim/Speed's base-class constants.
 */
export function countTopWeighted(values: number[], consistentTop: number, midpointOffset = 0.88, multiplier = 10, maxValue = 1.1): number {
  const top = Math.max(1e-10, consistentTop)
  let count = 0
  for (const v of values) count += logistic(v / top, midpointOffset, multiplier, maxValue)
  return count
}

/**
 * "Relevant object count" (real `Speed.RelevantObjectCount`/`Aim.GetDifficultSliders`): a plain
 * (non-`HarmonicSkill`) logistic sum of each raw per-object strain against the map's single
 * hardest strain — `Σ 1/(1+e^-(v/max*12-6))`. Used by `calculateSpeedDeviation` to estimate how
 * many of the map's notes are "speed-relevant" for the tap-deviation reallocation.
 */
export function relevantObjectCount(values: number[]): number {
  if (values.length === 0) return 0
  const maxValue = Math.max(...values)
  if (maxValue === 0) return 0
  let sum = 0
  for (const v of values) sum += 1 / (1 + Math.exp(-((v / maxValue) * 12 - 6)))
  return sum
}

export function consistentTopFromStrainSkill(difficultyValue: number, decayWeight = 0.9): number {
  return difficultyValue * (1 - decayWeight)
}

export function consistentTopFromHarmonicSkill(difficultyValue: number, weightSum: number): number {
  return difficultyValue / Math.max(1e-10, weightSum)
}
