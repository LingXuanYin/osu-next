// Pure-function A/B regression tests for a batch of confirmed bugs found by an official-source
// audit of src/difficulty/osu/current.ts and src/difficulty/osu/current/*.ts (the osu!standard
// "current" star-rating/pp calculator) against osu.Game.Rulesets.Osu's real Difficulty evaluators
// and skills, and osu.Game.Rulesets.Osu.Difficulty.OsuPerformanceCalculator. No `page` fixture --
// same "trustworthy on the GPU-less dev box" pure-function category as
// tests/mod-difficulty-scaling.spec.ts / tests/osu-slider-tick-fixes.spec.ts.
//
// Each test below independently re-transcribes the relevant slice of the *real* C# formula (not
// by importing the fixed implementation's internals) and cross-checks it against this project's
// actual output, AND separately re-transcribes the OLD (pre-fix) formula to prove the two
// genuinely diverge for the chosen inputs -- i.e. these tests fail against the pre-fix code and
// pass against the fixed code, rather than being tautologically true either way.
import { test, expect } from '@playwright/test'
import type { Beatmap, SampleSetName, Slider, HitCircle, TimingPoint } from '../src/beatmap/types'
import type { ScoreInput } from '../src/difficulty/types'
import { csToRadius } from '../src/beatmap/difficultyRanges'
import {
  applyOsuMods,
  buildDifficultyHitObjects,
  opacityAt,
  NORMALISED_RADIUS,
} from '../src/difficulty/osu/current/difficultyHitObject'
import type { OsuDifficultyHitObject, AppliedOsuMods } from '../src/difficulty/osu/current/difficultyHitObject'
import { speedDifficulty, doubleTapFeasibility } from '../src/difficulty/osu/current/speedEvaluators'
import { flashlightDifficulty, FLASHLIGHT_SCALING_RADIUS } from '../src/difficulty/osu/current/flashlightEvaluator'
import { aimBlend, snapAimDifficulty, agilityDifficulty, flowAimDifficulty } from '../src/difficulty/osu/current/aimEvaluators'
import { readingDifficulty, computeReadingObjectDifficulties } from '../src/difficulty/osu/current/readingEvaluator'
import {
  countTopWeighted,
  harmonicDifficultyValue,
  consistentTopFromHarmonicSkill,
  computeStrainPeaks,
  flatSumWithLengthCorrection,
} from '../src/difficulty/osu/current/skills'
import { clamp, erf, erfInv, lerp, norm, reverseLerp, logisticFromExponent, smootherstep, angleBetween } from '../src/difficulty/osu/current/mathUtils'
import {
  OsuCurrentDifficultyCalculator,
  OsuCurrentPerformanceCalculator,
  calculateDeviation,
  calculateSpeedDeviation,
  calculateSpeedHighDeviationNerf,
  type OsuCurrentDifficultyAttributes,
} from '../src/difficulty/osu/current'

// ---------------------------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------------------------

function makeObj(overrides: Partial<OsuDifficultyHitObject> = {}): OsuDifficultyHitObject {
  return {
    index: 0,
    baseObject: {} as HitCircle,
    lastObject: null,
    deltaTime: 300,
    adjustedDeltaTime: 300,
    startTime: 0,
    endTime: 0,
    preempt: 600,
    jumpDistance: 0,
    lazyJumpDistance: 0,
    minimumJumpDistance: 0,
    minimumJumpTime: 300,
    travelDistance: 0,
    travelTime: 1,
    lazyTravelDistance: 0,
    lazyTravelTime: 1,
    angle: null,
    normalisedVectorAngle: null,
    smallCircleBonus: 1,
    overallDifficulty: 5,
    hitWindowGreat: 140,
    isSlider: false,
    isSpinner: false,
    rawPosition: { x: 0, y: 0 },
    lazyEndPosition: { x: 0, y: 0 },
    slides: 1,
    ...overrides,
  }
}

const BASE_MODS: AppliedOsuMods = {
  clockRate: 1, cs: 4, ar: 9, od: 8, hp: 5,
  hidden: false, flashlight: false, touchDevice: false,
  relax: false, autopilot: false, noFail: false, spinOut: false, magnetised: false,
}

function tp(overrides: Partial<TimingPoint> & { time: number; uninherited: boolean }): TimingPoint {
  return {
    beatLength: 1000, meter: 4, sampleSet: 'Normal' as SampleSetName, sampleIndex: 0,
    volume: 100, kiai: false, omitFirstBarLine: false, sliderVelocityMultiplier: 1,
    ...overrides,
  }
}

function circleAt(x: number, y: number, time: number): HitCircle {
  return {
    x, y, time, newCombo: false, comboColourSkip: 0,
    hitSound: { normal: true, whistle: false, finish: false, clap: false },
    samples: { normalSet: 'Normal', additionSet: 'Normal', index: 0, volume: 0, filename: '' },
    kind: 'circle',
  }
}

function baseBeatmap(hitObjects: Beatmap['hitObjects'], cs = 4, sliderTickRate = 1): Beatmap {
  return {
    formatVersion: 14,
    general: {
      audioFilename: '', audioLeadIn: 0, previewTime: -1, countdown: 0,
      sampleSet: 'Normal', stackLeniency: 0.7, mode: 'osu',
      letterboxInBreaks: false, widescreenStoryboard: false,
    },
    editor: { bookmarks: [], distanceSpacing: 1, beatDivisor: 4, gridSize: 4, timelineZoom: 1 },
    metadata: {
      title: '', titleUnicode: '', artist: '', artistUnicode: '', creator: '', version: '',
      source: '', tags: [], beatmapId: 0, beatmapSetId: 0,
    },
    difficulty: { hpDrainRate: 5, circleSize: cs, overallDifficulty: 8, approachRate: 9, sliderMultiplier: 1, sliderTickRate },
    timingPoints: [tp({ time: 0, uninherited: true, beatLength: 1000 })],
    hitObjects,
    backgroundFile: null,
    breaks: [],
    comboColours: [],
  }
}

function makeFakeAttrs(overrides: Partial<OsuCurrentDifficultyAttributes> = {}): OsuCurrentDifficultyAttributes {
  return {
    mode: 'osu', version: 'current', starRating: 5, maxCombo: 1000,
    aimRating: 3, speedRating: 3, flashlightRating: 0, readingRating: 2, sliderFactor: 1,
    overallDifficulty: 8, hitWindowGreatMs: 70, hitWindowOkMs: 200, hitWindowMehMs: 300,
    circleCount: 500, sliderCount: 100, spinnerCount: 0, totalObjectCount: 600,
    flashlightActive: false, aimDifficultStrainCount: 50, speedDifficultStrainCount: 50,
    readingDifficultNoteCount: 50, aimDifficultSliderCount: 20, speedNoteCount: 300,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------------------------
// Finding #1: SpeedEvaluator's high-BPM bonus must use AdjustedDeltaTime, not raw DeltaTime.
// ---------------------------------------------------------------------------------------------

test('speedDifficulty scales the high-BPM bonus by AdjustedDeltaTime, not raw (sub-25ms) DeltaTime', () => {
  const objects = [makeObj({ deltaTime: 5, adjustedDeltaTime: 25, hitWindowGreat: 140 })]
  const actual = speedDifficulty(objects, 0)

  function official(highBpmArgMs: number): number {
    let strainTime = 25 // AdjustedDeltaTime, always used as the strainTime seed regardless of the bug
    strainTime /= clamp((strainTime / 140) / 0.93, 0.92, 1)
    const msAt200Bpm = 15000 / 200
    const bpm = 15000 / strainTime
    const speedBonus = bpm > 200 ? 0.75 * Math.pow((msAt200Bpm - strainTime) / 40, 2) : 0
    let value = (1 + speedBonus) * (1000 / strainTime)
    value *= 1 / (1 - Math.pow(0.3, highBpmArgMs / 1000))
    return value // doubleTapFeasibility == 0 (no `next` object)
  }

  const expectedCorrect = official(25) // real source: highBpmBonus(AdjustedDeltaTime)
  const expectedBuggy = official(5) // pre-fix: highBpmBonus(raw DeltaTime)

  expect(actual).toBeCloseTo(expectedCorrect, 6)
  expect(Math.abs(actual - expectedBuggy)).toBeGreaterThan(1)
})

// ---------------------------------------------------------------------------------------------
// Finding #8: CalculateDoubleTapFeasibility has a real, concrete official formula.
// ---------------------------------------------------------------------------------------------

test('doubleTapFeasibility matches the real CalculateDoubleTapFeasibility formula, not the old distance/window heuristic', () => {
  const current = makeObj({ deltaTime: 100, hitWindowGreat: 140, lazyJumpDistance: 60, jumpDistance: 60 })
  const next = makeObj({ deltaTime: 400 })
  const objects = [current, next]
  const actual = doubleTapFeasibility(objects, 0)

  const currDeltaTime = Math.max(1, 100)
  const nextDeltaTime = Math.max(1, 400)
  const deltaDifference = Math.abs(nextDeltaTime - currDeltaTime)
  const speedRatio = currDeltaTime / Math.max(currDeltaTime, deltaDifference)
  const windowRatio = Math.pow(Math.min(1, currDeltaTime / 140), 5)
  const distanceFactor = Math.pow(reverseLerp(60, 100, 50), 2)
  const expectedCorrect = 1 - Math.pow(speedRatio, distanceFactor * (1 - windowRatio))

  // Old (pre-fix) heuristic: 0.9 * deltaSimilarity * windowTightness * spacingFactor, clamped [0,0.9].
  const deltaSimilarity = 1 - clamp(Math.abs(100 - 400) / Math.max(1, 100), 0, 1)
  const windowTightness = clamp(140 / Math.max(1, 100 + 400), 0, 1)
  const spacingFactor = 1 - clamp(next.jumpDistance / 100, 0, 1)
  const expectedOld = clamp(0.9 * deltaSimilarity * windowTightness * spacingFactor, 0, 0.9)

  expect(actual).toBeCloseTo(expectedCorrect, 10)
  expect(Math.abs(actual - expectedOld)).toBeGreaterThan(0.05)
})

// ---------------------------------------------------------------------------------------------
// Finding #7: Aim's pSnap must be computed from the pre-TouchDevice/pre-Relax ratio.
// ---------------------------------------------------------------------------------------------

test('aimBlend computes pSnap from the pre-TouchDevice ratio, applying TD only to the blended value', () => {
  const objs: OsuDifficultyHitObject[] = [0, 1, 2].map((idx) => makeObj({
    index: idx,
    adjustedDeltaTime: 150,
    deltaTime: 150,
    jumpDistance: 120,
    lazyJumpDistance: 120,
    minimumJumpDistance: 120,
    overallDifficulty: 5,
    angle: null,
  }))
  const mods: AppliedOsuMods = { ...BASE_MODS, touchDevice: true }

  const snapRaw = snapAimDifficulty(objs, 2, true) * 70.9
  const agilityRaw = agilityDifficulty(objs, 2) * 2.35
  const flowRaw = flowAimDifficulty(objs, 2, true) * 242.0
  expect(snapRaw).toBeGreaterThan(0)
  expect(flowRaw).toBeGreaterThan(0)

  const odMultiplier = 0.985 + Math.pow(Math.max(0, objs[2].overallDifficulty), 2) / 4000

  // Correct (real `Aim.calculateTotalValue`): pSnap uses the PRE-TD ratio.
  const combinedSnapPreTD = norm(1.2, snapRaw, agilityRaw)
  const ratio = flowRaw / combinedSnapPreTD
  const pSnap = logisticFromExponent(-7.27 * Math.log(ratio))
  const pFlow = 1 - pSnap
  const combinedSnapTD = norm(1.2, Math.pow(snapRaw, 0.89), agilityRaw)
  const expectedCorrect = (combinedSnapTD * pSnap + flowRaw * pFlow) * 1.12 * odMultiplier

  // Buggy (pre-fix): TD applied to snap BEFORE computing pSnap/ratio.
  const combinedSnapBuggy = norm(1.2, Math.pow(snapRaw, 0.89), agilityRaw)
  const ratioBuggy = flowRaw / combinedSnapBuggy
  const pSnapBuggy = logisticFromExponent(-7.27 * Math.log(ratioBuggy))
  const pFlowBuggy = 1 - pSnapBuggy
  const expectedBuggy = (combinedSnapBuggy * pSnapBuggy + flowRaw * pFlowBuggy) * 1.12 * odMultiplier

  const actual = aimBlend(objs, 2, true, mods).total

  expect(actual).toBeCloseTo(expectedCorrect, 6)
  expect(Math.abs(actual - expectedBuggy)).toBeGreaterThan(1e-4)
})

// ---------------------------------------------------------------------------------------------
// Findings #2 & #9: Flashlight's opacityBonus direction and stackNerf formula.
// ---------------------------------------------------------------------------------------------

test('flashlightDifficulty evaluates opacity from the CURRENT object at each PAST object\'s time, and applies a real stackNerf', () => {
  const past = makeObj({
    index: 0, startTime: 500, preempt: 600, rawPosition: { x: 0, y: 0 }, lazyEndPosition: { x: 0, y: 0 },
    lazyJumpDistance: 10, adjustedDeltaTime: 300,
  })
  const current = makeObj({
    index: 1, startTime: 520, preempt: 600, rawPosition: { x: 100, y: 0 }, lazyEndPosition: { x: 100, y: 0 },
    adjustedDeltaTime: 300, angle: null, isSlider: false, travelTime: 0, overallDifficulty: 5,
  })
  const objects = [past, current]
  const scalingFactor = 1

  const actual = flashlightDifficulty(objects, 1, false, scalingFactor)

  const jumpDist = 100 * scalingFactor
  const cumulativeStrainTime = current.adjustedDeltaTime

  // Correct: opacity of CURRENT at PAST's time.
  const correctOpacity = opacityAt(current, past.startTime, false)
  const correctOpacityBonus = 1 + 0.4 * (1 - correctOpacity)
  const correctStackNerf = Math.min(1, (past.lazyJumpDistance / scalingFactor) / 25)
  const correctAccumulated = (correctStackNerf * correctOpacityBonus * jumpDist) / Math.max(1, cumulativeStrainTime)
  const odMultiplier = 0.985 + Math.pow(Math.max(0, current.overallDifficulty), 2) / 4000
  const expectedCorrect = correctAccumulated * correctAccumulated * odMultiplier

  // Buggy (pre-fix): opacity of PAST at CURRENT's time, stackNerf hardcoded to 1, no OD multiplier.
  const buggyOpacity = opacityAt(past, current.startTime, false)
  const buggyOpacityBonus = 1 + 0.4 * (1 - buggyOpacity)
  const buggyAccumulated = (1 * buggyOpacityBonus * jumpDist) / Math.max(1, cumulativeStrainTime)
  const expectedBuggy = buggyAccumulated * buggyAccumulated

  expect(correctOpacity).toBeCloseTo(1, 6) // current is long-visible by the time `past` occurs
  expect(buggyOpacity).toBeCloseTo(0, 6) // past has already "passed" by the time `current` occurs
  expect(actual).toBeCloseTo(expectedCorrect, 8)
  expect(Math.abs(actual - expectedBuggy)).toBeGreaterThan(0.01)
})

test('flashlightDifficulty applies the skill-level OD-based difficulty multiplier (0.985 + OD^2/4000)', () => {
  function makeObjs(od: number): OsuDifficultyHitObject[] {
    const past = makeObj({
      index: 0, startTime: 0, preempt: 600, lazyJumpDistance: 200, rawPosition: { x: 0, y: 0 },
      lazyEndPosition: { x: 0, y: 0 }, adjustedDeltaTime: 300,
    })
    const current = makeObj({
      index: 1, startTime: 400, preempt: 600, rawPosition: { x: 150, y: 0 }, lazyEndPosition: { x: 150, y: 0 },
      adjustedDeltaTime: 300, overallDifficulty: od, angle: null, isSlider: false,
    })
    return [past, current]
  }
  const scalingFactor = 1
  const lowOd = flashlightDifficulty(makeObjs(0), 1, false, scalingFactor)
  const highOd = flashlightDifficulty(makeObjs(10), 1, false, scalingFactor)

  expect(lowOd).toBeGreaterThan(0)
  const expectedRatio = (0.985 + Math.pow(10, 2) / 4000) / (0.985 + Math.pow(0, 2) / 4000)
  expect(highOd / lowOd).toBeCloseTo(expectedRatio, 6)
})

// ---------------------------------------------------------------------------------------------
// Finding #10: Flashlight's own 52.0 scaling-factor radius (distinct from generic 50).
// ---------------------------------------------------------------------------------------------

test('FLASHLIGHT_SCALING_RADIUS is 52.0, distinct from the generic NORMALISED_RADIUS (50)', () => {
  expect(FLASHLIGHT_SCALING_RADIUS).toBe(52.0)
  expect(NORMALISED_RADIUS).toBe(50)
})

test('OsuCurrentDifficultyCalculator wires Flashlight\'s scalingFactor from 52.0, not NORMALISED_RADIUS (50)', async () => {
  const bm = baseBeatmap([circleAt(0, 0, 0), circleAt(200, 0, 400), circleAt(0, 200, 800)])
  const attrs = await new OsuCurrentDifficultyCalculator().calculate(bm, ['FL'])

  const applied = applyOsuMods(bm.difficulty, ['FL'])
  const objects = buildDifficultyHitObjects(bm, applied)
  const radius = csToRadius(applied.cs)
  const totalObjectCount = bm.hitObjects.length

  async function ratingFor(scalingFactor: number): Promise<number> {
    const startTimes = objects.map((o) => o.startTime)
    const deltaTimes = objects.map((o) => o.deltaTime)
    const peaks = await computeStrainPeaks(startTimes, deltaTimes, (i) => flashlightDifficulty(objects, i, applied.hidden, scalingFactor), 0.15, 0.058)
    const value = flatSumWithLengthCorrection(peaks, totalObjectCount)
    return Math.sqrt(Math.max(0, value)) * 0.0675
  }

  const expectedCorrect = await ratingFor(FLASHLIGHT_SCALING_RADIUS / radius)
  const expectedBuggy = await ratingFor(NORMALISED_RADIUS / radius)

  expect(attrs.flashlightRating).toBeGreaterThan(0)
  expect(attrs.flashlightRating).toBeCloseTo(expectedCorrect, 8)
  expect(Math.abs(attrs.flashlightRating - expectedBuggy)).toBeGreaterThan(1e-6)
})

// ---------------------------------------------------------------------------------------------
// Finding #11: Reading.CountTopWeightedObjectDifficulties overrides the base logistic constants.
// ---------------------------------------------------------------------------------------------

test('countTopWeighted uses Reading-specific logistic constants (1.15, 5, 1.1) when passed explicitly', () => {
  const values = [10, 8, 6, 4, 2, 1]
  const consistentTop = 5
  const defaultResult = countTopWeighted(values, consistentTop)
  const readingResult = countTopWeighted(values, consistentTop, 1.15, 5, 1.1)
  expect(Math.abs(readingResult - defaultResult)).toBeGreaterThan(0.01)

  const expectedReading = values.reduce((sum, v) => sum + 1.1 / (1 + Math.exp(5 * (1.15 - v / consistentTop))), 0)
  expect(readingResult).toBeCloseTo(expectedReading, 8)
})

test('OsuCurrentDifficultyCalculator.readingDifficultNoteCount uses Reading-specific logistic constants end-to-end', async () => {
  const bm = baseBeatmap([circleAt(0, 0, 0), circleAt(200, 0, 300), circleAt(0, 200, 600), circleAt(200, 200, 900)])
  const attrs = await new OsuCurrentDifficultyCalculator().calculate(bm, [])

  const applied = applyOsuMods(bm.difficulty, [])
  const objects = buildDifficultyHitObjects(bm, applied)
  const readingObjectDifficulties = await computeReadingObjectDifficulties(objects, applied.hidden, applied)
  const readingHarmonic = harmonicDifficultyValue(readingObjectDifficulties, 1, 0.9)
  const consistentTop = consistentTopFromHarmonicSkill(readingHarmonic.value, readingHarmonic.weightSum)

  const expectedCorrect = countTopWeighted(readingObjectDifficulties, consistentTop, 1.15, 5, 1.1)
  const expectedBuggy = countTopWeighted(readingObjectDifficulties, consistentTop) // Aim/Speed defaults

  expect(attrs.readingDifficultNoteCount).toBeCloseTo(expectedCorrect, 8)
  expect(Math.abs(attrs.readingDifficultNoteCount - expectedBuggy)).toBeGreaterThan(1e-6)
})

// ---------------------------------------------------------------------------------------------
// Finding #3: resolveSlider's follow-circle radii (1.0x repeat midpoints, 1.8x tail not 2.4x).
// ---------------------------------------------------------------------------------------------

test('resolveSlider uses 1.0x radius for repeat midpoints and 1.8x (not 2.4x) for the tail', () => {
  const slider: Slider = {
    x: 0, y: 0, time: 1000, newCombo: true, comboColourSkip: 0,
    hitSound: { normal: true, whistle: false, finish: false, clap: false },
    samples: { normalSet: 'Normal', additionSet: 'Normal', index: 0, volume: 0, filename: '' },
    kind: 'slider', curveType: 'linear', controlPoints: [{ x: 0, y: 0 }, { x: 300, y: 0 }],
    slides: 2, length: 300,
    edgeSounds: [
      { normal: true, whistle: false, finish: false, clap: false },
      { normal: true, whistle: false, finish: false, clap: false },
    ],
    edgeSamples: [
      { normalSet: 'Normal', additionSet: 'Normal' },
      { normalSet: 'Normal', additionSet: 'Normal' },
    ],
  }
  // A leading circle far away in time so it doesn't affect stacking, and so `objects[0]` (the
  // slider's own difficulty object) exists.
  const bm = baseBeatmap([circleAt(1000, 1000, 0), slider], 4, 0.01) // tiny sliderTickRate -> no ticks

  const applied = applyOsuMods(bm.difficulty, [])
  const objects = buildDifficultyHitObjects(bm, applied)
  const sliderObj = objects[0]
  expect(sliderObj.isSlider).toBe(true)

  const radius = csToRadius(applied.cs)
  const scalingFactor = NORMALISED_RADIUS / radius

  // Independent geometric replication: straight line (0,0)->(300,0), slides=2 -> the repeat
  // marker lands at the far end (300,0), the tail lands back at the start (0,0).
  function lazyTravelRaw(repeatRadius: number, tailRadius: number): number {
    let cursor = 0
    let total = 0
    let dist = Math.abs(300 - cursor)
    if (dist > repeatRadius) { const move = dist - repeatRadius; cursor += move; total += move }
    dist = Math.abs(0 - cursor)
    if (dist > tailRadius) { const move = dist - tailRadius; total += move }
    return total
  }

  const expectedCorrect = lazyTravelRaw(radius, 1.8 * radius) * scalingFactor
  const expectedBuggy = lazyTravelRaw(1.8 * radius, 2.4 * radius) * scalingFactor

  expect(sliderObj.lazyTravelDistance).toBeCloseTo(expectedCorrect, 4)
  expect(Math.abs(sliderObj.lazyTravelDistance - expectedBuggy)).toBeGreaterThan(1)
})

// ---------------------------------------------------------------------------------------------
// Finding #12: Angle computation must take min(angle, sliderAngle), not just one variant.
// ---------------------------------------------------------------------------------------------

test('the angle after a travelled-through slider is min(angle, sliderAngle), not a single fixed variant', () => {
  const slider: Slider = {
    x: 100, y: 0, time: 500, newCombo: true, comboColourSkip: 0,
    hitSound: { normal: true, whistle: false, finish: false, clap: false },
    samples: { normalSet: 'Normal', additionSet: 'Normal', index: 0, volume: 0, filename: '' },
    kind: 'slider', curveType: 'linear', controlPoints: [{ x: 100, y: 0 }, { x: 100, y: 300 }],
    slides: 1, length: 300,
    edgeSounds: [
      { normal: true, whistle: false, finish: false, clap: false },
      { normal: true, whistle: false, finish: false, clap: false },
    ],
    edgeSamples: [
      { normalSet: 'Normal', additionSet: 'Normal' },
      { normalSet: 'Normal', additionSet: 'Normal' },
    ],
  }
  const bm = baseBeatmap([
    circleAt(0, -500, -1000), // seed object, irrelevant geometry
    circleAt(0, 0, 0), // becomes prevPrev (objects[0])
    slider, // becomes previous (objects[1])
    circleAt(100, 150, 2200), // becomes current (objects[2])
  ], 4, 0.01)

  const applied = applyOsuMods(bm.difficulty, [])
  const objects = buildDifficultyHitObjects(bm, applied)
  const prevPrev = objects[0]
  const previous = objects[1]
  const current = objects[2]

  expect(previous.isSlider).toBe(true)
  expect(previous.travelDistance).toBeGreaterThan(0) // travelled-through, not just cut short
  expect(prevPrev.isSlider).toBe(false)

  // "angle" variant: approach the slider from its HEAD (rawPosition) when travelled through.
  const angleVariant = angleBetween(prevPrev.rawPosition, previous.rawPosition, current.rawPosition)
  // "sliderAngle" variant: always approach from the slider's lazy end; the vertex-before-last is
  // the slider's own second-to-last nested position, which (single-span, no ticks) falls back to
  // its head -- i.e. `previous.rawPosition` here too.
  const sliderAngleVariant = angleBetween(previous.rawPosition, previous.lazyEndPosition, current.rawPosition)

  const expectedCorrect = Math.min(angleVariant, sliderAngleVariant)
  // Old (pre-fix): always `angleBetween(prevPrev.rawPosition, previous.lazyEndPosition, current.rawPosition)`.
  const expectedBuggy = angleBetween(prevPrev.rawPosition, previous.lazyEndPosition, current.rawPosition)

  expect(previous.lazyEndPosition).not.toEqual(previous.rawPosition) // sanity: real travel occurred
  expect(current.angle).not.toBeNull()
  expect(current.angle as number).toBeCloseTo(expectedCorrect, 6)
  expect(Math.abs((current.angle as number) - expectedBuggy)).toBeGreaterThan(0.01)
})

// ---------------------------------------------------------------------------------------------
// Finding #6: calculateDeviation's real Wilson critical value / branch / speed-note reallocation.
// ---------------------------------------------------------------------------------------------

test('calculateDeviation uses the real 99% critical value (2.32634787404), truncated-normal tail correction, and meh-variance blend', () => {
  const relevantCountGreat = 400, relevantCountOk = 30, relevantCountMeh = 5
  const greatHitWindow = 35, okHitWindow = 80, mehHitWindow = 130

  const actual = calculateDeviation(relevantCountGreat, relevantCountOk, relevantCountMeh, greatHitWindow, okHitWindow, mehHitWindow)
  expect(actual).not.toBeNull()

  const z = 2.32634787404
  const n = Math.max(1, relevantCountGreat + relevantCountOk)
  const p = relevantCountGreat / n
  const pLowerBound = Math.min(p, (n * p + (z * z) / 2) / (n + z * z) - (z / (n + z * z)) * Math.sqrt(n * p * (1 - p) + (z * z) / 4))
  expect(pLowerBound).toBeGreaterThan(0.01) // exercise the "normal" branch, not the fallback
  let dev = greatHitWindow / (Math.SQRT2 * erfInv(pLowerBound))
  const tail = (Math.sqrt(2 / Math.PI) * okHitWindow * Math.exp(-0.5 * Math.pow(okHitWindow / dev, 2))) / (dev * erf(okHitWindow / (Math.SQRT2 * dev)))
  dev *= Math.sqrt(1 - tail)
  const mehVariance = (mehHitWindow * mehHitWindow + okHitWindow * mehHitWindow + okHitWindow * okHitWindow) / 3
  const expectedCorrect = Math.sqrt(((relevantCountGreat + relevantCountOk) * dev * dev + relevantCountMeh * mehVariance) / (relevantCountGreat + relevantCountOk + relevantCountMeh))

  expect(actual as number).toBeCloseTo(expectedCorrect, 6)

  // Old (pre-fix) formula: Wilson-score bound with z=2.576, no low-confidence branch, no meh blend.
  const zOld = 2.576
  const total = relevantCountGreat + relevantCountOk + relevantCountMeh
  const phat = relevantCountGreat / total
  const denom = 1 + (zOld * zOld) / total
  const center = phat + (zOld * zOld) / (2 * total)
  const margin = zOld * Math.sqrt((phat * (1 - phat)) / total + (zOld * zOld) / (4 * total * total))
  const pLowerOld = Math.min(0.999999, Math.max(1e-6, (center - margin) / denom))
  const expectedOld = Math.max(1, greatHitWindow / (Math.SQRT2 * erfInv(pLowerOld)))

  expect(Math.abs((actual as number) - expectedOld)).toBeGreaterThan(0.5)
})

test('calculateDeviation falls back to okHitWindow/sqrt(3) when the Wilson lower bound is <= 0.01 (all-Ok scores)', () => {
  const greatHitWindow = 35, okHitWindow = 80, mehHitWindow = 130
  const actual = calculateDeviation(0, 1, 0, greatHitWindow, okHitWindow, mehHitWindow)
  expect(actual).toBeCloseTo(okHitWindow / Math.sqrt(3), 10)
})

test('calculateDeviation returns null when there are no relevant hits', () => {
  expect(calculateDeviation(0, 0, 0, 35, 80, 130)).toBeNull()
})

test('calculateSpeedDeviation reallocates counts across a speedNoteCount-weighted subset, not the raw full score split', () => {
  const attrs = makeFakeAttrs({ speedNoteCount: 300 })
  const totalHits = 600
  const score: ScoreInput = { accuracy: 0.95, maxCombo: 900, countGreat: 550, countOk: 30, countMeh: 10, countMiss: 10, mods: [] }
  const greatHitWindow = 35, okHitWindow = 80, mehHitWindow = 130

  const actual = calculateSpeedDeviation(attrs, score, totalHits, greatHitWindow, okHitWindow, mehHitWindow)
  expect(actual).not.toBeNull()

  const speedNoteCount = attrs.speedNoteCount + (totalHits - attrs.speedNoteCount) * 0.1
  const relevantCountMiss = Math.min(score.countMiss, speedNoteCount)
  const relevantCountMeh = Math.min(score.countMeh, speedNoteCount - relevantCountMiss)
  const relevantCountOk = Math.min(score.countOk, speedNoteCount - relevantCountMiss - relevantCountMeh)
  const relevantCountGreat = Math.max(0, speedNoteCount - relevantCountMiss - relevantCountMeh - relevantCountOk)
  const expectedCorrect = calculateDeviation(relevantCountGreat, relevantCountOk, relevantCountMeh, greatHitWindow, okHitWindow, mehHitWindow)

  expect(actual).toBeCloseTo(expectedCorrect as number, 10)

  // A generic deviation computed directly from the full (non-reallocated) score split should
  // differ meaningfully -- this is effectively what the old flat `estimateDeviation` did.
  const genericDeviation = calculateDeviation(score.countGreat, score.countOk, score.countMeh, greatHitWindow, okHitWindow, mehHitWindow)
  expect(Math.abs((actual as number) - (genericDeviation as number))).toBeGreaterThan(0.5)
})

test('calculateSpeedDeviation returns null when there are zero successful hits', () => {
  const attrs = makeFakeAttrs()
  const score: ScoreInput = { accuracy: 0, maxCombo: 0, countGreat: 0, countOk: 0, countMeh: 0, countMiss: 50, mods: [] }
  expect(calculateSpeedDeviation(attrs, score, 50, 35, 80, 130)).toBeNull()
})

// ---------------------------------------------------------------------------------------------
// Finding #5: calculateSpeedHighDeviationNerf's real PP-cutoff/log-compression shape.
// ---------------------------------------------------------------------------------------------

test('calculateSpeedHighDeviationNerf uses the PP-cutoff/log-compression shape, not a pure deviation-only log decay', () => {
  const speedRating = 4.5
  const speedDeviation = 30 // > 22 threshold

  const actual = calculateSpeedHighDeviationNerf(speedRating, speedDeviation)

  const speedValue = 4 * Math.pow(speedRating, 3)
  const cutoff = 100 + 220 * Math.pow(22 / speedDeviation, 6.5)
  expect(speedValue).toBeGreaterThan(cutoff) // sanity: the nerf should actually engage
  const scale = 50
  let adjusted = scale * (Math.log((speedValue - cutoff) / scale + 1) + cutoff / scale)
  const lerpT = 1 - reverseLerp(speedDeviation, 22, 27)
  adjusted = lerp(adjusted, speedValue, lerpT)
  const expectedCorrect = adjusted / speedValue

  expect(actual).toBeCloseTo(expectedCorrect, 8)

  // Old (pre-fix) formula: a pure log decay purely from deviation, floor 0.5, ignoring speed pp.
  const expectedOld = Math.max(0.5, 1 - Math.log(1 + (speedDeviation - 22)) * 0.05)
  expect(Math.abs(actual - expectedOld)).toBeGreaterThan(0.01)
})

test('calculateSpeedHighDeviationNerf returns exactly 1 below the excess-difficulty cutoff', () => {
  expect(calculateSpeedHighDeviationNerf(1.0, 15)).toBe(1)
})

test('calculateSpeedHighDeviationNerf returns 0 when speedDeviation is null (no successful hits)', () => {
  expect(calculateSpeedHighDeviationNerf(5, null)).toBe(0)
})

// ---------------------------------------------------------------------------------------------
// erfInv: the real DiffUtils.ErfInv high-|x| correction term (needed for calculateDeviation to be
// faithful at all).
// ---------------------------------------------------------------------------------------------

test('erfInv applies the real >= 0.85 correction term ((x-0.85)/0.293)^8', () => {
  const x = 0.95
  const a = 0.147
  const ln = Math.log(1 - x * x)
  const t1 = 2 / (Math.PI * a) + ln / 2
  const t2 = ln / a
  const baseApprox = Math.sqrt(t1 * t1 - t2) - t1
  const c = Math.pow((x - 0.85) / 0.293, 8)
  const expectedCorrect = Math.sqrt(baseApprox) + c
  const expectedWithoutCorrection = Math.sqrt(baseApprox) // old (Winitzki-style) approximations lack this term

  expect(erfInv(x)).toBeCloseTo(expectedCorrect, 8)
  expect(Math.abs(erfInv(x) - expectedWithoutCorrection)).toBeGreaterThan(1e-4)
})

// ---------------------------------------------------------------------------------------------
// Finding #4: ReadingEvaluator is a faithful port, not an invented density-count approximation.
// ---------------------------------------------------------------------------------------------

test('readingDifficulty computes the real preempt/density/hidden Norm(1.5) formula for a simple two-object case', () => {
  const obj0 = makeObj({ index: 0, startTime: 0, preempt: 600, lazyJumpDistance: 50, angle: null })
  const obj1 = makeObj({ index: 1, startTime: 300, preempt: 200, lazyJumpDistance: 80, adjustedDeltaTime: 300, angle: null })
  const objects = [obj0, obj1]

  const actual = readingDifficulty(objects, 1, false)

  // Independent transcription of the active terms only (nextObj is null here, so the "future
  // density" term is 0; current.angle is null, so constantAngleNerfFactor short-circuits to 1;
  // hidden is false).
  const velocity = Math.max(1, obj1.lazyJumpDistance / obj1.adjustedDeltaTime)
  const currentVisibleObjectDensity = 0 // no object after obj1
  const pastLoopDifficulty = opacityAt(obj1, obj0.startTime, false) * smootherstep(obj0.lazyJumpDistance, 15, 150)
  const pastObjectDifficultyInfluence = pastLoopDifficulty * clamp(2 - (obj1.startTime - obj0.startTime) / 1500, 0, 1)
  const constantAngleNerfFactor = 1 // current.angle === null

  let noteDensityDifficulty = Math.pow(pastObjectDifficultyInfluence + Math.sqrt(currentVisibleObjectDensity), 1.7) * 0.4 * constantAngleNerfFactor * velocity
  noteDensityDifficulty = Math.max(0, noteDensityDifficulty - 2.5)
  noteDensityDifficulty = Math.pow(noteDensityDifficulty, 0.45) * 2.4

  const preemptStart = 500
  let preemptDifficulty = Math.pow((preemptStart - obj1.preempt + Math.abs(obj1.preempt - preemptStart)) / 2, 2.5) / 140000
  preemptDifficulty *= constantAngleNerfFactor * velocity

  let expectedCorrect = norm(1.5, preemptDifficulty, 0, noteDensityDifficulty)
  expectedCorrect *= 1 / (1 - Math.pow(0.8, obj1.adjustedDeltaTime / 1000))

  expect(preemptDifficulty).toBeGreaterThan(0) // sanity: high-AR term actually engages
  expect(actual).toBeCloseTo(expectedCorrect, 6)

  // The old (pre-fix) implementation was a from-scratch approximation using a flat ±1500ms
  // neighbour COUNT (`densityNear`) rather than any of the real sub-terms above; for this
  // configuration densityNear counts only obj0 itself (1 neighbour), giving a value on a
  // completely different scale.
  const oldPreemptFactor = clamp(500 - obj1.preempt, 0, 300) / 300 // reverseLerp(500-preempt,0,300)
  const oldPreemptDifficulty = oldPreemptFactor * (1 + velocity * 0.1)
  const oldNoteDensityDifficulty = Math.pow(1, 0.45) // densityNear == 1
  const oldValue = norm(1.5, oldPreemptDifficulty, 0, oldNoteDensityDifficulty) * (1 / (1 - Math.pow(0.8, obj1.adjustedDeltaTime / 1000)))

  expect(Math.abs(actual - oldValue)).toBeGreaterThan(1)
})
