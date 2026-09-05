// osu!standard "current" (post-2026-rework) difficulty & performance calculator.
// Implements docs/ALGORITHMS.md §5.1 — Snap/Agility/Flow-blended Aim, HarmonicSkill-based
// Speed and Reading, StrainSkill-based Flashlight with flat-sum override, p-norm rating/pp
// combination. See the per-file header comments under `./current/` for what is faithfully
// ported vs. approximated/omitted, and the task's final summary for the consolidated gap list.

import type { Beatmap, RulesetId } from '../../beatmap/types'
import type {
  DifficultyAttributes,
  DifficultyCalculator,
  DifficultyCalculatorVersion,
  OsuDifficultyAttributes,
  PerformanceCalculator,
  ScoreInput,
} from '../types'

import {
  applyOsuMods,
  buildDifficultyHitObjects,
  countObjectKinds,
  estimateMaxCombo,
  rawGreatHitWindowMs,
  rawOkHitWindowMs,
  rawMehHitWindowMs,
} from './current/difficultyHitObject'
import type { AppliedOsuMods, OsuDifficultyHitObject } from './current/difficultyHitObject'
import { csToRadius } from '../../beatmap/difficultyRanges'
import { aimBlend } from './current/aimEvaluators'
import { computeSpeedObjectDifficulties } from './current/speedEvaluators'
import { computeReadingObjectDifficulties } from './current/readingEvaluator'
import { flashlightDifficulty, FLASHLIGHT_SCALING_RADIUS } from './current/flashlightEvaluator'
import {
  applyReducedSectionNerf,
  computeStrainPeaks,
  consistentTopFromHarmonicSkill,
  consistentTopFromStrainSkill,
  countTopWeighted,
  flatSumWithLengthCorrection,
  harmonicDifficultyValue,
  relevantObjectCount,
  weightedPeakSum,
} from './current/skills'
import { clamp, erf, erfInv, lerp, norm, reverseLerp } from './current/mathUtils'

export interface OsuCurrentDifficultyAttributes extends OsuDifficultyAttributes {
  mode: 'osu'
  version: 'current'
  // Internal-only extras consumed by this module's own PerformanceCalculator. Not part of the
  // shared DifficultyAttributes contract, but harmless extra properties on the returned object.
  overallDifficulty: number
  hitWindowGreatMs: number
  hitWindowOkMs: number
  hitWindowMehMs: number
  circleCount: number
  sliderCount: number
  spinnerCount: number
  totalObjectCount: number
  flashlightActive: boolean
  aimDifficultStrainCount: number
  speedDifficultStrainCount: number
  readingDifficultNoteCount: number
  aimDifficultSliderCount: number
  speedNoteCount: number
}

const AIM_STRAIN_DECAY_BASE = 0.2 // Verified against real `Aim.strainDecay`: `DiffUtils.Pow(0.2, ms/1000)`.
const FLASHLIGHT_STRAIN_DECAY_BASE = 0.15
const FLASHLIGHT_SKILL_MULTIPLIER = 0.058
const SPEED_HARMONIC_SCALE = 20
const READING_HARMONIC_SCALE = 1
const HARMONIC_DECAY_EXPONENT = 0.9
const PEAK_DECAY_WEIGHT = 0.9
const PERFORMANCE_BASE_MULTIPLIER = 1.12

function calculateAimDifficultyRating(v: number): number {
  return Math.pow(Math.max(0, v), 0.63) * 0.02275
}

function calculateDifficultyRating(v: number): number {
  return Math.sqrt(Math.max(0, v)) * 0.0675
}

function sumCognitionDifficulty(reading: number, flashlight: number): number {
  if (reading <= 0) return flashlight
  if (flashlight <= 0) return reading
  return norm(1.1, reading, flashlight * clamp(flashlight / reading, 0.25, 1.0))
}

async function aimDifficultyValue(objects: OsuDifficultyHitObject[], includeSliders: boolean, mods: AppliedOsuMods): Promise<{ value: number; peaks: number[] }> {
  const startTimes = objects.map((o) => o.startTime)
  const deltaTimes = objects.map((o) => o.deltaTime)
  const peaks = await computeStrainPeaks(
    startTimes,
    deltaTimes,
    (i) => aimBlend(objects, i, includeSliders, mods).total,
    AIM_STRAIN_DECAY_BASE,
    1,
    undefined,
    true, // normalized EMA — verified against real `Aim.StrainValueAt`, see skills.ts
  )
  const sorted = peaks.filter((p) => p > 0).sort((a, b) => b - a)
  const nerfed = applyReducedSectionNerf(sorted)
  return { value: weightedPeakSum(nerfed, PEAK_DECAY_WEIGHT), peaks: nerfed }
}

export class OsuCurrentDifficultyCalculator implements DifficultyCalculator {
  readonly version: DifficultyCalculatorVersion = 'current'
  readonly mode: RulesetId = 'osu'

  async calculate(beatmap: Beatmap, mods: string[] = []): Promise<OsuCurrentDifficultyAttributes> {
    const applied = applyOsuMods(beatmap.difficulty, mods)
    const objects = buildDifficultyHitObjects(beatmap, applied)
    const counts = countObjectKinds(beatmap)
    const totalObjectCount = beatmap.hitObjects.length

    // 2026-07 main-thread-freeze fix: every one of these was a fully synchronous, unbroken O(N)
    // (or several-times-O(N)) pass over `objects` — see difficulty/chunkYield.ts's doc for why each
    // now yields internally via a shared time-budget gate instead of a fixed object-count interval.
    // Sequential (not Promise.all'd): the original code ran these one after another too, and
    // Promise.all here would offer no real parallelism (this is still single-threaded JS) while
    // making the "same order of operations as before" argument harder to see at a glance.
    const aimWithSliders = await aimDifficultyValue(objects, true, applied)
    const aimWithoutSliders = await aimDifficultyValue(objects, false, applied)

    const speedObjectDifficulties = await computeSpeedObjectDifficulties(objects)
    const speedHarmonic = harmonicDifficultyValue(speedObjectDifficulties, SPEED_HARMONIC_SCALE, HARMONIC_DECAY_EXPONENT)

    const readingObjectDifficulties = await computeReadingObjectDifficulties(objects, applied.hidden, applied)
    const readingHarmonic = harmonicDifficultyValue(readingObjectDifficulties, READING_HARMONIC_SCALE, HARMONIC_DECAY_EXPONENT)

    let flashlightValue = 0
    if (applied.flashlight) {
      const radius = csToRadius(applied.cs)
      // CONFIRMED BUG FIX: Flashlight has its own 52.0 scaling-factor radius, distinct from the
      // generic NORMALISED_RADIUS (50) used by every other skill.
      const scalingFactor = FLASHLIGHT_SCALING_RADIUS / radius
      const startTimes = objects.map((o) => o.startTime)
      const deltaTimes = objects.map((o) => o.deltaTime)
      const flPeaks = await computeStrainPeaks(
        startTimes,
        deltaTimes,
        (i) => flashlightDifficulty(objects, i, applied.hidden, scalingFactor),
        FLASHLIGHT_STRAIN_DECAY_BASE,
        FLASHLIGHT_SKILL_MULTIPLIER,
      )
      flashlightValue = flatSumWithLengthCorrection(flPeaks, totalObjectCount)
    }

    const aimRatingWithSliders = calculateAimDifficultyRating(aimWithSliders.value)
    const aimRatingWithoutSliders = calculateAimDifficultyRating(aimWithoutSliders.value)
    const speedRating = calculateDifficultyRating(speedHarmonic.value)
    const readingRating = calculateDifficultyRating(readingHarmonic.value)
    const flashlightRating = applied.flashlight ? calculateDifficultyRating(flashlightValue) : 0

    const sliderFactor = aimWithSliders.value > 0 ? aimRatingWithoutSliders / aimRatingWithSliders : 1

    const baseAim = 4 * Math.pow(aimRatingWithSliders, 3)
    const baseSpeed = 4 * Math.pow(speedRating, 3)
    const baseReading = 4 * Math.pow(readingRating, 3)
    const baseFlashlight = applied.flashlight ? 25 * Math.pow(flashlightRating, 2) : 0
    const baseCognition = sumCognitionDifficulty(baseReading, baseFlashlight)
    const basePerformance = norm(1.1, baseAim, baseSpeed, baseCognition)
    const starRating = Math.cbrt(basePerformance * PERFORMANCE_BASE_MULTIPLIER)

    const maxCombo = estimateMaxCombo(beatmap)
    const rawGreatWindow = rawGreatHitWindowMs(applied.od)
    const rawOkWindow = rawOkHitWindowMs(applied.od)
    const rawMehWindow = rawMehHitWindowMs(applied.od)
    const hitWindowGreatMs = (2 * rawGreatWindow) / applied.clockRate
    const hitWindowOkMs = (2 * rawOkWindow) / applied.clockRate
    const hitWindowMehMs = (2 * rawMehWindow) / applied.clockRate

    const aimDifficultStrainCount = countTopWeighted(aimWithSliders.peaks, consistentTopFromStrainSkill(aimWithSliders.value, PEAK_DECAY_WEIGHT))
    const speedDifficultStrainCount = countTopWeighted(speedObjectDifficulties, consistentTopFromHarmonicSkill(speedHarmonic.value, speedHarmonic.weightSum))
    // CONFIRMED BUG FIX: real `Reading.CountTopWeightedObjectDifficulties` overrides the base
    // HarmonicSkill logistic constants (0.88, 10, 1.1) with its own (1.15, 5, 1.1).
    const readingDifficultNoteCount = countTopWeighted(
      readingObjectDifficulties,
      consistentTopFromHarmonicSkill(readingHarmonic.value, readingHarmonic.weightSum),
      1.15,
      5,
      1.1,
    )
    const aimDifficultSliderCount = counts.sliderCount > 0 && totalObjectCount > 0
      ? Math.min(counts.sliderCount, aimDifficultStrainCount * (counts.sliderCount / totalObjectCount))
      : 0
    const speedNoteCount = relevantObjectCount(speedObjectDifficulties)

    return {
      mode: 'osu',
      version: 'current',
      starRating,
      maxCombo,
      aimRating: aimRatingWithSliders,
      speedRating,
      flashlightRating,
      readingRating,
      sliderFactor,
      overallDifficulty: applied.od,
      hitWindowGreatMs,
      hitWindowOkMs,
      hitWindowMehMs,
      circleCount: counts.circleCount,
      sliderCount: counts.sliderCount,
      spinnerCount: counts.spinnerCount,
      totalObjectCount,
      flashlightActive: applied.flashlight,
      aimDifficultStrainCount,
      speedDifficultStrainCount,
      readingDifficultNoteCount,
      aimDifficultSliderCount,
      speedNoteCount,
    }
  }
}

function isOsuCurrentAttributes(attrs: DifficultyAttributes): attrs is OsuCurrentDifficultyAttributes {
  return attrs.mode === 'osu' && attrs.version === 'current' && 'overallDifficulty' in attrs
}

function missPenalty(missCount: number, difficultStrainCount: number): number {
  return 0.93 / (missCount / (4 * Math.log(Math.max(1, difficultStrainCount))) + 1)
}

/**
 * Verified against real `OsuPerformanceCalculator.calculateComboBasedEstimatedMissCount`
 * (non-classic-slider-accuracy branch, which is the only one relevant here — this project doesn't
 * model the `ScoreInfo.IsLegacyScore`/`OsuScoreV1Processor` classic slider-accuracy path):
 *   double fullComboThreshold = attributes.MaxCombo - countSliderEndsDropped;
 *   if (scoreMaxCombo < fullComboThreshold) missCount = fullComboThreshold / Math.Max(1.0, scoreMaxCombo);
 *   missCount = Math.Min(missCount, countSliderTickMiss + countMiss);
 * This project's `ScoreInput` only carries aggregate great/ok/meh/miss counts (see
 * `difficulty/types.ts`) — it has no per-slider-end/tick-miss tracking, so `countSliderEndsDropped`
 * and `countSliderTickMiss` can't be sourced and are treated as 0 (their neutral/unknown value)
 * here. Previously this used an invented `0.1 * sliderCount` stand-in for `countSliderEndsDropped`
 * (not derived from any real source constant) and, critically, omitted real source's final
 * `Math.Min(missCount, countSliderTickMiss + countMiss)` clamp entirely — without that clamp the
 * combo-based estimate could exceed the actual known miss count by an arbitrary amount whenever
 * combo broke without a registered Miss judgement (e.g. an untracked slider break), which is
 * exactly the safety net real source's clamp exists to prevent. With `countSliderTickMiss`
 * unavailable (treated as 0), the clamp reduces to `Math.min(missCount, score.countMiss)`, which
 * is the closest faithful behaviour achievable with the data this project actually tracks.
 */
function computeEffectiveMissCount(attrs: OsuCurrentDifficultyAttributes, score: ScoreInput, totalHits: number): number {
  let comboBasedMissCount = 0
  if (attrs.sliderCount > 0) {
    const fullComboThreshold = attrs.maxCombo
    if (score.maxCombo < fullComboThreshold) comboBasedMissCount = fullComboThreshold / Math.max(1, score.maxCombo)
    comboBasedMissCount = Math.min(comboBasedMissCount, score.countMiss)
  }
  return clamp(Math.max(score.countMiss, comboBasedMissCount), 0, totalHits)
}

/**
 * Tap-deviation estimate (§5.1.7 `calculateDeviation`), ported exactly from real
 * `OsuPerformanceCalculator.calculateDeviation`: a 99% Wilson-score lower bound on P(Great|Ok)
 * (z = 2.32634787404, NOT a generic ~99% z of 2.576), with the documented low-confidence
 * fallback branch (`pLowerBound <= 0.01` -> `okHitWindow/sqrt(3)`), the truncated-normal
 * ok-hit-window tail correction, and the final Meh-uniform-distribution variance blend.
 * All three hit windows (great/ok/meh) are the true (undoubled) per-side windows.
 */
export function calculateDeviation(
  relevantCountGreat: number,
  relevantCountOk: number,
  relevantCountMeh: number,
  greatHitWindow: number,
  okHitWindow: number,
  mehHitWindow: number,
): number | null {
  if (relevantCountGreat + relevantCountOk + relevantCountMeh <= 0) return null

  // The sample proportion of successful hits.
  const n = Math.max(1, relevantCountGreat + relevantCountOk)
  const p = relevantCountGreat / n

  // 99% critical value for the normal distribution (one-tailed).
  const z = 2.32634787404

  // We can be 99% confident that the population proportion is at least this value.
  const pLowerBound = Math.min(p, (n * p + (z * z) / 2) / (n + z * z) - (z / (n + z * z)) * Math.sqrt(n * p * (1 - p) + (z * z) / 4))

  let deviation: number
  if (pLowerBound > 0.01) {
    // Compute deviation assuming greats and oks are normally distributed.
    deviation = greatHitWindow / (Math.SQRT2 * erfInv(pLowerBound))

    // Subtract the deviation provided by tails that land outside the ok hit window — equivalent
    // to calculating the deviation of a normal distribution truncated at +-okHitWindow.
    const okHitWindowTailAmount =
      (Math.sqrt(2 / Math.PI) * okHitWindow * Math.exp(-0.5 * Math.pow(okHitWindow / deviation, 2))) /
      (deviation * erf(okHitWindow / (Math.SQRT2 * deviation)))

    deviation *= Math.sqrt(1 - okHitWindowTailAmount)
  } else {
    // A tested limit value for the case of a score only containing oks.
    deviation = okHitWindow / Math.sqrt(3)
  }

  // Compute and add the variance for mehs, assuming that they are uniformly distributed.
  const mehVariance = (mehHitWindow * mehHitWindow + okHitWindow * mehHitWindow + okHitWindow * okHitWindow) / 3

  deviation = Math.sqrt(
    ((relevantCountGreat + relevantCountOk) * Math.pow(deviation, 2) + relevantCountMeh * mehVariance) /
      (relevantCountGreat + relevantCountOk + relevantCountMeh),
  )

  return deviation
}

/**
 * Estimates the player's deviation on speed notes (real `calculateSpeedDeviation`), assuming the
 * worst case (all mistakes landed on speed notes) and reallocating Great/Ok/Meh/Miss counts
 * across an estimated `speedNoteCount` (real notes weighted 1.0, everything else weighted 0.1) —
 * NOT the map's single overall deviation reused verbatim for speed.
 */
export function calculateSpeedDeviation(
  attrs: OsuCurrentDifficultyAttributes,
  score: ScoreInput,
  totalHits: number,
  greatHitWindow: number,
  okHitWindow: number,
  mehHitWindow: number,
): number | null {
  const totalSuccessfulHits = score.countGreat + score.countOk + score.countMeh
  if (totalSuccessfulHits === 0) return null

  let speedNoteCount = attrs.speedNoteCount
  speedNoteCount += (totalHits - attrs.speedNoteCount) * 0.1

  const relevantCountMiss = Math.min(score.countMiss, speedNoteCount)
  const relevantCountMeh = Math.min(score.countMeh, speedNoteCount - relevantCountMiss)
  const relevantCountOk = Math.min(score.countOk, speedNoteCount - relevantCountMiss - relevantCountMeh)
  const relevantCountGreat = Math.max(0, speedNoteCount - relevantCountMiss - relevantCountMeh - relevantCountOk)

  return calculateDeviation(relevantCountGreat, relevantCountOk, relevantCountMeh, greatHitWindow, okHitWindow, mehHitWindow)
}

/**
 * Calculates the multiplier for speed to account for improper tapping, based on the deviation
 * and speed difficulty (real `calculateSpeedHighDeviationNerf`): a cutoff PP value derived from
 * the deviation, above which "excess" speed pp is compressed logarithmically — NOT a pure
 * deviation-only log decay.
 */
export function calculateSpeedHighDeviationNerf(speedRating: number, speedDeviation: number | null): number {
  if (speedDeviation === null) return 0

  const speedValue = 4 * Math.pow(speedRating, 3)

  // Point where the PP value achieved compared to the speed deviation is assumed to be tapped
  // improperly. PP above this point is "excess" and scales logarithmically toward the original.
  const excessSpeedDifficultyCutoff = 100 + 220 * Math.pow(22 / speedDeviation, 6.5)

  if (speedValue <= excessSpeedDifficultyCutoff) return 1

  const scale = 50
  let adjustedSpeedValue = scale * (Math.log((speedValue - excessSpeedDifficultyCutoff) / scale + 1) + excessSpeedDifficultyCutoff / scale)

  // 220 UR and less are considered tapped correctly to ensure normal scores are punished as
  // little as possible.
  const lerpT = 1 - reverseLerp(speedDeviation, 22, 27)
  adjustedSpeedValue = lerp(adjustedSpeedValue, speedValue, lerpT)

  return adjustedSpeedValue / speedValue
}

export class OsuCurrentPerformanceCalculator implements PerformanceCalculator {
  readonly version: DifficultyCalculatorVersion = 'current'
  readonly mode: RulesetId = 'osu'

  calculate(attributes: DifficultyAttributes, score: ScoreInput): number {
    if (!isOsuCurrentAttributes(attributes)) {
      throw new Error('OsuCurrentPerformanceCalculator requires attributes produced by OsuCurrentDifficultyCalculator')
    }
    const attrs = attributes
    const mods = new Set(score.mods.map((m) => m.toUpperCase()))
    const relax = mods.has('RX')
    const autopilot = mods.has('AP')
    const noFail = mods.has('NF')
    const spinOut = mods.has('SO')

    const totalHits = score.countGreat + score.countOk + score.countMeh + score.countMiss
    const accuracy = clamp(score.accuracy, 0, 1)
    const effectiveMissCount = computeEffectiveMissCount(attrs, score, totalHits)

    // --- Aim ---
    let aimDifficulty = attrs.aimRating
    if (attrs.sliderCount > 0 && attrs.aimDifficultSliderCount > 0) {
      const estimateBadSliders = clamp(effectiveMissCount, 0, attrs.aimDifficultSliderCount)
      const sliderNerf = (1 - attrs.sliderFactor) * Math.pow(1 - estimateBadSliders / attrs.aimDifficultSliderCount, 3) + attrs.sliderFactor
      aimDifficulty *= sliderNerf
    }
    let aimValue = 4 * Math.pow(aimDifficulty, 3)
    const lengthBonus = 0.95 + 0.35 * Math.min(1, totalHits / 2000) + (totalHits > 2000 ? 0.5 * Math.log10(totalHits / 2000) : 0)
    aimValue *= lengthBonus
    if (effectiveMissCount > 0) aimValue *= missPenalty(effectiveMissCount, attrs.aimDifficultStrainCount)
    aimValue *= accuracy
    if (autopilot) aimValue = 0

    // --- Speed ---
    const greatHitWindow = attrs.hitWindowGreatMs / 2
    const okHitWindow = attrs.hitWindowOkMs / 2
    const mehHitWindow = attrs.hitWindowMehMs / 2
    const speedDeviation = calculateSpeedDeviation(attrs, score, totalHits, greatHitWindow, okHitWindow, mehHitWindow)

    let speedValue = 0
    if (!relax && speedDeviation !== null) {
      speedValue = 4 * Math.pow(attrs.speedRating, 3)
      if (effectiveMissCount > 0) speedValue *= missPenalty(effectiveMissCount, attrs.speedDifficultStrainCount)
      speedValue *= calculateSpeedHighDeviationNerf(attrs.speedRating, speedDeviation)
      // An effective hit window is created based on the speed SR — the higher the speed
      // difficulty, the shorter the hit window (e.g. speed SR 4.0 -> 20ms, i.e. OD 10).
      const effectiveHitWindow = 20 * Math.pow(4 / Math.max(0.001, attrs.speedRating), 0.35)
      const effectiveAccuracy = erf(effectiveHitWindow / speedDeviation)
      speedValue *= effectiveAccuracy * effectiveAccuracy
    }

    // --- Accuracy ---
    const relevantObjects = attrs.circleCount + attrs.sliderCount
    const betterAccuracyPercentage = relevantObjects > 0
      ? clamp(((score.countGreat - Math.max(totalHits - relevantObjects, 0)) * 6 + score.countOk * 2 + score.countMeh) / (relevantObjects * 6), 0, 1)
      : 0
    let accuracyValue = Math.pow(1.52163, attrs.overallDifficulty) * Math.pow(betterAccuracyPercentage, 24) * 2.83
    accuracyValue *= relevantObjects < 1000 ? Math.pow(relevantObjects / 1000, 0.3) : Math.pow(relevantObjects / 1000, 0.1)
    if (relax) accuracyValue = 0

    // --- Reading & Flashlight -> Cognition ---
    let readingValue = 4 * Math.pow(attrs.readingRating, 3)
    if (effectiveMissCount > 0) readingValue *= missPenalty(effectiveMissCount, attrs.readingDifficultNoteCount)
    readingValue *= Math.pow(accuracy, 3)

    let flashlightValue = attrs.flashlightActive ? 25 * Math.pow(attrs.flashlightRating, 2) : 0
    if (attrs.flashlightActive) {
      if (effectiveMissCount > 0) {
        flashlightValue *= 0.97 * Math.pow(1 - Math.pow(effectiveMissCount / Math.max(1, totalHits), 0.775), Math.pow(effectiveMissCount, 0.875))
      }
      const comboScalingFactor = Math.min(Math.pow(score.maxCombo / Math.max(1, attrs.maxCombo), 0.8), 1)
      flashlightValue *= comboScalingFactor
      flashlightValue *= 0.5 + accuracy / 2
    }
    const cognitionValue = sumCognitionDifficulty(readingValue, flashlightValue)

    // --- Combine ---
    let multiplier = PERFORMANCE_BASE_MULTIPLIER
    if (noFail) multiplier *= Math.max(0.9, 1 - 0.02 * effectiveMissCount)
    if (spinOut) multiplier *= 1 - Math.pow(attrs.spinnerCount / Math.max(1, totalHits), 0.85)

    return norm(1.1, aimValue, speedValue, accuracyValue, cognitionValue) * multiplier
  }
}
