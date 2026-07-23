// osu!catch difficulty & performance calculator.
//
// Per docs/ALGORITHMS.md §5.3, catch's difficulty calculator is a single `Movement` strain
// skill (no cross-skill combination) feeding a long-stable "classic" count/combo-based pp
// formula — and, unlike osu!standard/taiko, this is *unchanged* between the 'classic' and
// 'current' calculator versions. So both versions are wired to the exact same implementation
// below (see the exported `catchDifficultyCalculator*` / `catchPerformanceCalculator*` pairs).
//
// Ported in original structure from the prose description in ALGORITHMS.md §5.3.1-§5.3.3
// (own-words evaluator writeup, not transliterated source).

import type { Beatmap, TimingPoint } from '../../beatmap/types'
import { buildSliderPath, positionAtSlide } from '../../beatmap/sliderPath'
import { csToScale, difficultyRange } from '../../beatmap/difficultyRanges'
import { computeHyperDashTargets, type CatchObject as HyperDashCatchObject } from '../../modes/catch/convert'
import { catcherPlateWidth } from '../../modes/catch/geometry'
import type {
  CatchDifficultyAttributes,
  DifficultyAttributes,
  DifficultyCalculator,
  DifficultyCalculatorVersion,
  PerformanceCalculator,
  ScoreInput,
} from '../types'

// ---------------------------------------------------------------------------------------------
// Mod handling (minimal, local — no shared mods module exists yet at time of writing).
// ---------------------------------------------------------------------------------------------

function hasMod(mods: string[] | undefined, code: string): boolean {
  if (!mods) return false
  return mods.some((m) => m.toUpperCase() === code)
}

function clockRateFromMods(mods: string[] | undefined): number {
  if (hasMod(mods, 'DT') || hasMod(mods, 'NC')) return 1.5
  if (hasMod(mods, 'HT') || hasMod(mods, 'DC')) return 0.75
  return 1
}

function applyHrEzToCs(cs: number, mods: string[] | undefined): number {
  if (hasMod(mods, 'HR')) return Math.min(10, cs * 1.3)
  if (hasMod(mods, 'EZ')) return Math.max(0, cs * 0.5)
  return cs
}

function applyHrEzToAr(ar: number, mods: string[] | undefined): number {
  if (hasMod(mods, 'HR')) return Math.min(10, ar * 1.4)
  if (hasMod(mods, 'EZ')) return Math.max(0, ar * 0.5)
  return ar
}

// ---------------------------------------------------------------------------------------------
// CS -> catch width (docs/ALGORITHMS.md §2.6, §5.3.1).
// ---------------------------------------------------------------------------------------------

/** CatchWidth = 106.75 * catcherScale.X * 0.8, catcherScale.X = CalculateScaleFromCircleSize(CS) * 2. */
function catchWidthPx(cs: number): number {
  const catcherScaleX = csToScale(cs, false) * 2
  return 106.75 * catcherScaleX * 0.8
}

/** §5.3.1: catcher width used by the Movement skill is further shrunk above CS 5.5. Exported for
 *  tests/catch-movement-difficulty.spec.ts's direct regression coverage of `buildMovementSteps`. */
export function difficultyHalfCatcherWidth(cs: number): number {
  const width = catchWidthPx(cs) * (1 - Math.max(0, cs - 5.5) * 0.0625)
  return width / 2
}

// ---------------------------------------------------------------------------------------------
// Beatmap -> catchable-object stream (fruit/droplet X positions in time order).
//
// NOT specified in ALGORITHMS.md's catch section (out of scope of the difficulty-math research
// pass) — this is a reasonable, self-contained juice-stream expansion: hit circles become a
// single fruit; sliders expand into head/tick/repeat/tail events along their path, evenly spaced
// in time by `beatLength / sliderTickRate` per docs/FORMATS.md slider semantics. Tiny droplets
// and bananas are skipped, matching §5.3.1 ("Only fruits/hold-note ticks that count toward combo
// are considered"); spinners are skipped (they carry no catch-relevant X position in our model).
// This is a documented simplification — see summary.
// ---------------------------------------------------------------------------------------------

interface CatchObject {
  x: number
  time: number
}

function sortedTimingPoints(beatmap: Beatmap): TimingPoint[] {
  return [...beatmap.timingPoints].sort((a, b) => a.time - b.time)
}

function effectiveTimingAt(points: TimingPoint[], time: number): { beatLength: number; sliderVelocityMultiplier: number } {
  let beatLength = 500 // fallback: 120 BPM, matches osu!'s implicit default when no timing point precedes an object
  let sliderVelocityMultiplier = 1
  for (const tp of points) {
    if (tp.time > time) break
    if (tp.uninherited) beatLength = tp.beatLength
    else sliderVelocityMultiplier = tp.sliderVelocityMultiplier
  }
  return { beatLength, sliderVelocityMultiplier }
}

function extractCatchObjects(beatmap: Beatmap): CatchObject[] {
  const points = sortedTimingPoints(beatmap)
  const objects: CatchObject[] = []
  const sortedHitObjects = [...beatmap.hitObjects].sort((a, b) => a.time - b.time)

  for (const hitObject of sortedHitObjects) {
    if (hitObject.kind === 'circle') {
      objects.push({ x: hitObject.x, time: hitObject.time })
      continue
    }

    if (hitObject.kind !== 'slider') continue // spinners / mania holds carry no catch position

    const { beatLength, sliderVelocityMultiplier } = effectiveTimingAt(points, hitObject.time)
    const scoringDistancePerBeat = 100 * beatmap.difficulty.sliderMultiplier * sliderVelocityMultiplier
    const velocity = beatLength > 0 ? scoringDistancePerBeat / beatLength : 0 // px/ms

    const path = buildSliderPath(hitObject.curveType, hitObject.controlPoints, hitObject.length)
    const slideDuration = velocity > 0 ? hitObject.length / velocity : 0
    const totalDuration = slideDuration * hitObject.slides

    if (!(slideDuration > 0) || !Number.isFinite(slideDuration)) {
      // Degenerate slider (zero length/velocity): treat as a single fruit at the head.
      objects.push({ x: hitObject.x, time: hitObject.time })
      continue
    }

    const tickIntervalMs = beatmap.difficulty.sliderTickRate > 0 ? beatLength / beatmap.difficulty.sliderTickRate : Infinity
    const offsetsMs: number[] = [0] // head
    for (let slide = 0; slide < hitObject.slides; slide++) {
      const slideStart = slide * slideDuration
      if (Number.isFinite(tickIntervalMs) && tickIntervalMs > 0) {
        let k = 1
        while (slideStart + k * tickIntervalMs < slideStart + slideDuration - 1) {
          offsetsMs.push(slideStart + k * tickIntervalMs)
          k++
        }
      }
      offsetsMs.push((slide + 1) * slideDuration) // repeat point, or tail on the final slide
    }

    for (const offset of offsetsMs) {
      const progress = totalDuration > 0 ? offset / totalDuration : 0
      const pos = positionAtSlide(path, hitObject.slides, progress)
      objects.push({ x: pos.x, time: hitObject.time + offset })
    }
  }

  objects.sort((a, b) => a.time - b.time)
  return objects
}

/**
 * `CatchBeatmapProcessor.initialiseHyperDash`'s HyperDash flag, per catch object (index-aligned
 * with `objects`): whether that object is a hyperdash *source* to the very next one. Reuses
 * `computeHyperDashTargets` (the verified port of that same algorithm already used by gameplay in
 * modes/catch/convert.ts) against the *unshrunk* catcher half-width — matching official, where
 * HyperDash is baked in once at beatmap-processing time using the full catch width, independently
 * of the difficulty calculator's own further-shrunk-above-CS5.5 `halfCatcherWidth` (which only
 * scales normalized positions for the Movement skill, see `difficultyHalfCatcherWidth`).
 */
export function computeHyperDashFlags(objects: CatchObject[], cs: number): boolean[] {
  const asHyperDashObjects: HyperDashCatchObject[] = objects.map((o) => ({
    kind: 'fruit',
    time: o.time,
    x: o.x,
    affectsCombo: true,
    comboColourIndex: 0,
    hyperDashTarget: null,
  }))
  computeHyperDashTargets(asHyperDashObjects, catcherPlateWidth(cs) / 2)
  return asHyperDashObjects.map((o) => o.hyperDashTarget !== null)
}

// ---------------------------------------------------------------------------------------------
// Movement skill (docs/ALGORITHMS.md §5.3.1, `CatchDifficultyHitObject.setMovementState` +
// `MovementEvaluator.EvaluateDifficultyOf`).
//
// `DistanceMoved` is the normalized distance the *player* (not the object) actually has to move:
// each object's `PlayerPosition` is clamped to within `NORMALIZED_HALF_CATCHER_WIDTH -
// absolute_player_positioning_error` of the object's own normalized X, starting from wherever the
// player ended up catching the previous object — and forced exactly onto the object's X after a
// hyperdash ("we ARE in the correct position. Always!"). `ExactDistanceMoved` (the *unclamped*
// player-to-object distance) is tracked separately and used only for the buzz-slider cancellation
// check below, matching official's separate use of the two quantities. The edge-dash bonus term is
// still omitted entirely (always 0): it depends on `DistanceToHyperDash`, a continuous "how close
// to needing a hyperdash" measure this port doesn't compute (only the boolean HyperDash flag
// above). All other evaluator terms (core distance term, direction-change bonus, base streams
// bonus, linear spacing nerf, buzz slider cancellation) are implemented per the documented
// formulas.
// ---------------------------------------------------------------------------------------------

/** Best-effort normalization constant so raw pixel distances become CS-independent "catcher widths". */
export const NORMALIZED_HALF_CATCHER_WIDTH = 41
/** `CatchDifficultyHitObject.absolute_player_positioning_error`. */
export const ABSOLUTE_PLAYER_POSITIONING_ERROR = 16

const MOVEMENT_SKILL_MULTIPLIER = 1
const MOVEMENT_STRAIN_DECAY_BASE = 0.2
const MOVEMENT_SECTION_LENGTH_MS = 750
const MOVEMENT_DECAY_WEIGHT = 0.94
const STAR_RATING_MULTIPLIER = 4.59

export interface MovementStep {
  /** Clock-rate-scaled time of the *current* (later) object in this movement pair. */
  time: number
  strainTime: number
  weightedStrainTime: number
  /** DistanceMoved: signed normalized distance the *player* travels since the previous object,
   *  after clamping to the reachable range around the previous player position (and snapping
   *  fully onto the object after a hyperdash). */
  dist: number
  /** ExactDistanceMoved: signed normalized distance from the previous *player* position straight
   *  to this object's own normalized position, unclamped — used only for buzz-repeat detection. */
  exactDist: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function buildMovementSteps(objects: CatchObject[], hyperDash: boolean[], clockRate: number, halfCatcherWidth: number): MovementStep[] {
  const normalize = (x: number) => x * (NORMALIZED_HALF_CATCHER_WIDTH / halfCatcherWidth)
  const steps: MovementStep[] = []
  if (objects.length < 2) return steps

  let prevScaledTime = objects[0].time / clockRate
  // setMovementState's Index==0 case: the very first movement step's "last player position" is
  // simply the first object's own normalized position, unclamped (no earlier player position to
  // carry forward from).
  let playerPosition = normalize(objects[0].x)

  const margin = NORMALIZED_HALF_CATCHER_WIDTH - ABSOLUTE_PLAYER_POSITIONING_ERROR

  for (let i = 1; i < objects.length; i++) {
    const scaledTime = objects[i].time / clockRate
    // Every strain interval is hard capped at the equivalent of 375 BPM streaming speed.
    const strainTime = Math.max(40, scaledTime - prevScaledTime)
    const weightedStrainTime = strainTime + 13 + 3 / clockRate

    const lastPlayerPosition = playerPosition
    const normalizedPosition = normalize(objects[i].x)

    let nextPlayerPosition = clamp(lastPlayerPosition, normalizedPosition - margin, normalizedPosition + margin)

    const dist = nextPlayerPosition - lastPlayerPosition
    const exactDist = normalizedPosition - lastPlayerPosition

    // "After a hyperdash we ARE in the correct position. Always!" (setMovementState). `hyperDash[i
    // - 1]` is whether the *previous* object (LastObject, in this pair) is a hyperdash source.
    if (hyperDash[i - 1]) nextPlayerPosition = normalizedPosition

    steps.push({ time: scaledTime, strainTime, weightedStrainTime, dist, exactDist })

    prevScaledTime = scaledTime
    playerPosition = nextPlayerPosition
  }
  return steps
}

function computeLinearStreak(steps: MovementStep[], i: number): number {
  let streak = 0
  for (let back = 0; back < 10; back++) {
    const j = i - back
    const k = j - 1
    if (k < 0) break
    const dj = steps[j].dist
    const dk = steps[k].dist
    if (dj === 0 || dk === 0) break
    if (Math.sign(dj) !== Math.sign(dk)) break
    const spacingJ = Math.abs(dj) / steps[j].weightedStrainTime
    const spacingK = Math.abs(dk) / steps[k].weightedStrainTime
    const denom = Math.max(spacingJ, spacingK, 1e-9)
    if (Math.abs(spacingJ - spacingK) / denom > 0.05) break
    streak++
  }
  return streak
}

function isBuzzRepeat(steps: MovementStep[], i: number, catcherWidth: number): boolean {
  if (i < 2) return false
  const s0 = steps[i], s1 = steps[i - 1], s2 = steps[i - 2]
  const sameStrainTime = Math.abs(s0.strainTime - s1.strainTime) < 1e-6 && Math.abs(s1.strainTime - s2.strainTime) < 1e-6
  if (!sameStrainTime) return false
  // Buzz-repeat cancellation reads ExactDistanceMoved (unclamped), not DistanceMoved — official
  // explicitly tracks the "exact" distance for this exact check (MovementEvaluator's own comment:
  // "we need to store the exact distances ... ignoring absolute_player_positioning_error and
  // NORMALIZED_HALF_CATCHER_WIDTH offsets").
  if (s0.exactDist === 0 || s1.exactDist === 0) return false
  if (Math.sign(s0.exactDist) === Math.sign(s1.exactDist)) return false
  return Math.abs(s0.exactDist) < catcherWidth && Math.abs(s1.exactDist) < catcherWidth
}

function evaluateMovementStrains(steps: MovementStep[], halfCatcherWidth: number): number[] {
  const catcherWidth = 2 * halfCatcherWidth
  const values: number[] = []

  for (let i = 0; i < steps.length; i++) {
    const { dist, weightedStrainTime } = steps[i]
    let distanceAddition = Math.pow(Math.abs(dist), 1.3) / 510

    if (i >= 1) {
      const prev = steps[i - 1]
      if (dist !== 0 && prev.dist !== 0 && Math.sign(dist) !== Math.sign(prev.dist)) {
        const bonusFactor = Math.min(50, Math.abs(dist)) / 50
        const antiflowFactor = Math.max(Math.min(70, Math.abs(prev.dist)) / 70, 0.38)
        distanceAddition +=
          (21 / Math.sqrt(prev.strainTime + 16)) *
          bonusFactor *
          antiflowFactor *
          Math.max(1 - Math.pow(weightedStrainTime / 1000, 3), 0)
      }
    }

    distanceAddition += (12.5 * Math.min(Math.abs(dist), 2 * halfCatcherWidth)) / (6 * halfCatcherWidth) / Math.sqrt(weightedStrainTime)

    const streak = computeLinearStreak(steps, i)
    distanceAddition *= Math.pow(0.7, streak)

    // Edge-dash bonus intentionally omitted — see module doc comment (unverified geometry).

    if (isBuzzRepeat(steps, i, catcherWidth)) distanceAddition = 0

    values.push(distanceAddition / weightedStrainTime)
  }

  return values
}

/** Generic `StrainSkill`/`StrainDecaySkill` peak-bucketing-and-weighted-sum (ALGORITHMS.md §5.0/§5.3.1). */
function movementDifficultyValue(steps: MovementStep[], values: number[]): number {
  const peaks: number[] = []
  let currentStrain = 0
  let sectionPeak = 0
  let sectionEnd = 0
  let prevTime = 0
  let started = false

  for (let i = 0; i < steps.length; i++) {
    const t = steps[i].time
    if (!started) {
      sectionEnd = Math.ceil(t / MOVEMENT_SECTION_LENGTH_MS) * MOVEMENT_SECTION_LENGTH_MS
      prevTime = t - steps[i].strainTime
      started = true
    }

    while (t > sectionEnd) {
      peaks.push(sectionPeak)
      currentStrain *= Math.pow(MOVEMENT_STRAIN_DECAY_BASE, (sectionEnd - prevTime) / 1000)
      sectionPeak = currentStrain
      prevTime = sectionEnd
      sectionEnd += MOVEMENT_SECTION_LENGTH_MS
    }

    currentStrain = currentStrain * Math.pow(MOVEMENT_STRAIN_DECAY_BASE, steps[i].strainTime / 1000) + values[i] * MOVEMENT_SKILL_MULTIPLIER
    sectionPeak = Math.max(sectionPeak, currentStrain)
    prevTime = t
  }
  if (started) peaks.push(sectionPeak)

  const sortedPeaks = peaks.filter((p) => p > 0).sort((a, b) => b - a)
  let total = 0
  let weight = 1
  for (const peak of sortedPeaks) {
    total += peak * weight
    weight *= MOVEMENT_DECAY_WEIGHT
  }
  return total
}

// ---------------------------------------------------------------------------------------------
// Difficulty calculator
// ---------------------------------------------------------------------------------------------

class CatchDifficultyCalculatorImpl implements DifficultyCalculator {
  readonly mode = 'catch' as const

  constructor(public readonly version: DifficultyCalculatorVersion) {}

  calculate(beatmap: Beatmap, mods: string[] = []): CatchDifficultyAttributes {
    const clockRate = clockRateFromMods(mods)
    const cs = applyHrEzToCs(beatmap.difficulty.circleSize, mods)
    const ar = applyHrEzToAr(beatmap.difficulty.approachRate, mods)
    const halfCatcherWidth = difficultyHalfCatcherWidth(cs)

    const objects = extractCatchObjects(beatmap)
    const hyperDash = computeHyperDashFlags(objects, cs)
    const steps = buildMovementSteps(objects, hyperDash, clockRate, halfCatcherWidth)
    const values = evaluateMovementStrains(steps, halfCatcherWidth)
    const difficultyValue = movementDifficultyValue(steps, values)
    const starRating = Math.sqrt(Math.max(0, difficultyValue)) * STAR_RATING_MULTIPLIER

    return {
      starRating,
      maxCombo: objects.length,
      mode: 'catch',
      version: this.version,
      approachRate: ar,
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Performance calculator (docs/ALGORITHMS.md §5.3.3 — long-stable "classic" catch pp formula).
// ---------------------------------------------------------------------------------------------

class CatchPerformanceCalculatorImpl implements PerformanceCalculator {
  readonly mode = 'catch' as const

  constructor(public readonly version: DifficultyCalculatorVersion) {}

  calculate(attributes: DifficultyAttributes, score: ScoreInput): number {
    const catchAttributes = attributes as CatchDifficultyAttributes
    const mods = score.mods
    const clockRate = clockRateFromMods(mods)

    let value = Math.pow(5 * Math.max(1, catchAttributes.starRating / 0.0049) - 4, 2) / 100000

    // count300=fruit(Great), count100=droplet(LargeTickHit); count50/tiny-droplets excluded per §5.3.3.
    const numTotalHits = score.countMiss + score.countOk + score.countGreat
    let lengthBonus = 0.95 + 0.3 * Math.min(1, numTotalHits / 2500)
    if (numTotalHits > 2500) lengthBonus += Math.log10(numTotalHits / 2500) * 0.475
    value *= lengthBonus

    value *= Math.pow(0.97, score.countMiss)

    if (catchAttributes.maxCombo > 0) {
      value *= Math.min(Math.pow(score.maxCombo, 0.35) / Math.pow(catchAttributes.maxCombo, 0.35), 1)
    }

    const preempt = difficultyRange(catchAttributes.approachRate, 1800, 1200, 450) / clockRate
    const approachRate = preempt > 1200 ? -(preempt - 1800) / 120 : -(preempt - 1200) / 150 + 5
    let approachRateFactor = 1
    if (approachRate > 9) approachRateFactor += 0.1 * (approachRate - 9)
    if (approachRate > 10) approachRateFactor += 0.1 * (approachRate - 10)
    if (approachRate < 8) approachRateFactor += 0.025 * (8 - approachRate)
    value *= approachRateFactor

    if (hasMod(mods, 'HD')) {
      value *= approachRate <= 10 ? 1.05 + 0.075 * (10 - approachRate) : 1.01 + 0.04 * (11 - Math.min(11, approachRate))
    }
    if (hasMod(mods, 'FL')) {
      value *= 1.35 * lengthBonus
    }

    const accuracy = Math.max(0, Math.min(1, score.accuracy))
    value *= Math.pow(accuracy, 5.5)

    if (hasMod(mods, 'NF')) {
      value *= Math.max(0.9, 1 - 0.02 * score.countMiss)
    }

    return value
  }
}

// ---------------------------------------------------------------------------------------------
// Exports — classic and current share the identical implementation (see module doc comment).
// ---------------------------------------------------------------------------------------------

export const catchDifficultyCalculatorClassic: DifficultyCalculator = new CatchDifficultyCalculatorImpl('classic')
export const catchDifficultyCalculatorCurrent: DifficultyCalculator = new CatchDifficultyCalculatorImpl('current')

export const catchPerformanceCalculatorClassic: PerformanceCalculator = new CatchPerformanceCalculatorImpl('classic')
export const catchPerformanceCalculatorCurrent: PerformanceCalculator = new CatchPerformanceCalculatorImpl('current')

export function createCatchDifficultyCalculator(version: DifficultyCalculatorVersion): DifficultyCalculator {
  return version === 'classic' ? catchDifficultyCalculatorClassic : catchDifficultyCalculatorCurrent
}

export function createCatchPerformanceCalculator(version: DifficultyCalculatorVersion): PerformanceCalculator {
  return version === 'classic' ? catchPerformanceCalculatorClassic : catchPerformanceCalculatorCurrent
}
