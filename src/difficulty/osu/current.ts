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
  NORMALISED_RADIUS,
} from './current/difficultyHitObject'
import type { AppliedOsuMods, OsuDifficultyHitObject } from './current/difficultyHitObject'
import { csToRadius } from '../../beatmap/difficultyRanges'
import { aimBlend } from './current/aimEvaluators'
import { computeSpeedObjectDifficulties } from './current/speedEvaluators'
import { computeReadingObjectDifficulties } from './current/readingEvaluator'
import { flashlightDifficulty } from './current/flashlightEvaluator'
import {
  applyReducedSectionNerf,
  computeStrainPeaks,
  consistentTopFromHarmonicSkill,
  consistentTopFromStrainSkill,
  countTopWeighted,
  flatSumWithLengthCorrection,
  harmonicDifficultyValue,
  weightedPeakSum,
} from './current/skills'
import { clamp, erf, erfInv, norm } from './current/mathUtils'

export interface OsuCurrentDifficultyAttributes extends OsuDifficultyAttributes {
  mode: 'osu'
  version: 'current'
  // Internal-only extras consumed by this module's own PerformanceCalculator. Not part of the
  // shared DifficultyAttributes contract, but harmless extra properties on the returned object.
  overallDifficulty: number
  hitWindowGreatMs: number
  circleCount: number
  sliderCount: number
  spinnerCount: number
  totalObjectCount: number
  flashlightActive: boolean
  aimDifficultStrainCount: number
  speedDifficultStrainCount: number
  readingDifficultNoteCount: number
  aimDifficultSliderCount: number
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

function aimDifficultyValue(objects: OsuDifficultyHitObject[], includeSliders: boolean, mods: AppliedOsuMods): { value: number; peaks: number[] } {
  const startTimes = objects.map((o) => o.startTime)
  const deltaTimes = objects.map((o) => o.deltaTime)
  const peaks = computeStrainPeaks(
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

  calculate(beatmap: Beatmap, mods: string[] = []): OsuCurrentDifficultyAttributes {
    const applied = applyOsuMods(beatmap.difficulty, mods)
    const objects = buildDifficultyHitObjects(beatmap, applied)
    const counts = countObjectKinds(beatmap)
    const totalObjectCount = beatmap.hitObjects.length

    const aimWithSliders = aimDifficultyValue(objects, true, applied)
    const aimWithoutSliders = aimDifficultyValue(objects, false, applied)

    const speedObjectDifficulties = computeSpeedObjectDifficulties(objects)
    const speedHarmonic = harmonicDifficultyValue(speedObjectDifficulties, SPEED_HARMONIC_SCALE, HARMONIC_DECAY_EXPONENT)

    const readingObjectDifficulties = computeReadingObjectDifficulties(objects, applied.hidden)
    const readingHarmonic = harmonicDifficultyValue(readingObjectDifficulties, READING_HARMONIC_SCALE, HARMONIC_DECAY_EXPONENT)

    let flashlightValue = 0
    if (applied.flashlight) {
      const radius = csToRadius(applied.cs)
      const scalingFactor = NORMALISED_RADIUS / radius
      const startTimes = objects.map((o) => o.startTime)
      const deltaTimes = objects.map((o) => o.deltaTime)
      const flPeaks = computeStrainPeaks(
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
    const hitWindowGreatMs = (2 * rawGreatWindow) / applied.clockRate

    const aimDifficultStrainCount = countTopWeighted(aimWithSliders.peaks, consistentTopFromStrainSkill(aimWithSliders.value, PEAK_DECAY_WEIGHT))
    const speedDifficultStrainCount = countTopWeighted(speedObjectDifficulties, consistentTopFromHarmonicSkill(speedHarmonic.value, speedHarmonic.weightSum))
    const readingDifficultNoteCount = countTopWeighted(readingObjectDifficulties, consistentTopFromHarmonicSkill(readingHarmonic.value, readingHarmonic.weightSum))
    const aimDifficultSliderCount = counts.sliderCount > 0 && totalObjectCount > 0
      ? Math.min(counts.sliderCount, aimDifficultStrainCount * (counts.sliderCount / totalObjectCount))
      : 0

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
      circleCount: counts.circleCount,
      sliderCount: counts.sliderCount,
      spinnerCount: counts.spinnerCount,
      totalObjectCount,
      flashlightActive: applied.flashlight,
      aimDifficultStrainCount,
      speedDifficultStrainCount,
      readingDifficultNoteCount,
      aimDifficultSliderCount,
    }
  }
}

function isOsuCurrentAttributes(attrs: DifficultyAttributes): attrs is OsuCurrentDifficultyAttributes {
  return attrs.mode === 'osu' && attrs.version === 'current' && 'overallDifficulty' in attrs
}

function missPenalty(missCount: number, difficultStrainCount: number): number {
  return 0.93 / (missCount / (4 * Math.log(Math.max(1, difficultStrainCount))) + 1)
}

function computeEffectiveMissCount(attrs: OsuCurrentDifficultyAttributes, score: ScoreInput, totalHits: number): number {
  let comboBasedMissCount = 0
  if (attrs.sliderCount > 0) {
    const fullComboThreshold = attrs.maxCombo - 0.1 * attrs.sliderCount
    if (score.maxCombo < fullComboThreshold) comboBasedMissCount = fullComboThreshold / Math.max(1, score.maxCombo)
  }
  comboBasedMissCount = Math.min(comboBasedMissCount, totalHits)
  return clamp(Math.max(score.countMiss, comboBasedMissCount), 0, totalHits)
}

/**
 * Tap-deviation estimate (§5.1.7 `calculateDeviation`), simplified: Wilson-score lower bound on
 * P(Great) from the Great/Ok/Meh split, inverted through the normal distribution via the hit
 * window. GAP: omits the Meh-uniform-distribution variance correction and the truncated-normal
 * boundary correction the real implementation applies.
 */
function estimateDeviation(score: ScoreInput, hitWindowGreatMs: number): number {
  const total = score.countGreat + score.countOk + score.countMeh
  if (total <= 0) return Infinity
  const n = total
  const phat = score.countGreat / n
  const z = 2.576 // ~99% one-sided
  const denom = 1 + (z * z) / n
  const center = phat + (z * z) / (2 * n)
  const margin = z * Math.sqrt((phat * (1 - phat)) / n + (z * z) / (4 * n * n))
  const pLower = clamp((center - margin) / denom, 1e-6, 0.999999)
  const deviation = hitWindowGreatMs / 2 / (Math.SQRT2 * erfInv(pLower))
  return Math.max(1, deviation)
}

/**
 * GAP: approximate compression shape for "speed pp implied by SR exceeds what the player's
 * actual deviation supports" — the doc describes the *purpose* of this term but not its exact
 * formula.
 */
function speedHighDeviationMultiplier(deviation: number): number {
  const cutoff = 22
  if (deviation <= cutoff) return 1
  const excess = deviation - cutoff
  return Math.max(0.5, 1 - Math.log(1 + excess) * 0.05)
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
    let speedValue = 4 * Math.pow(attrs.speedRating, 3)
    if (effectiveMissCount > 0) speedValue *= missPenalty(effectiveMissCount, attrs.speedDifficultStrainCount)
    const deviation = estimateDeviation(score, attrs.hitWindowGreatMs)
    speedValue *= speedHighDeviationMultiplier(deviation)
    const effectiveHitWindow = 20 * Math.pow(4 / Math.max(0.001, attrs.speedRating), 0.35)
    const effectiveAccuracy = Number.isFinite(deviation) ? erf(effectiveHitWindow / Math.max(0.001, deviation)) : 0
    speedValue *= effectiveAccuracy * effectiveAccuracy
    if (relax) speedValue = 0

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
