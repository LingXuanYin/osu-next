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

/** §5.3.1: catcher width used by the Movement skill is further shrunk above CS 5.5. */
function difficultyHalfCatcherWidth(cs: number): number {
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

// ---------------------------------------------------------------------------------------------
// Movement skill (docs/ALGORITHMS.md §5.3.1).
//
// The exact catcher-width/hyperdash preprocessing geometry (`NORMALIZED_HALF_CATCHER_WIDTH`,
// hyperdash-triggered damping of DistanceMoved vs. ExactDistanceMoved) is explicitly flagged
// UNVERIFIED in ALGORITHMS.md's Open Questions. We approximate: DistanceMoved == ExactDistanceMoved
// (no hyperdash damping) and the edge-dash bonus term is omitted entirely (always 0) since it's
// purely a function of that unmodeled hyperdash-proximity geometry. All other evaluator terms
// (core distance term, direction-change bonus, base streams bonus, linear spacing nerf, buzz
// slider cancellation) are implemented exactly per the documented formulas.
// ---------------------------------------------------------------------------------------------

/** Best-effort normalization constant so raw pixel distances become CS-independent "catcher widths". */
const NORMALIZED_HALF_CATCHER_WIDTH = 41

const MOVEMENT_SKILL_MULTIPLIER = 1
const MOVEMENT_STRAIN_DECAY_BASE = 0.2
const MOVEMENT_SECTION_LENGTH_MS = 750
const MOVEMENT_DECAY_WEIGHT = 0.94
const STAR_RATING_MULTIPLIER = 4.59

interface MovementStep {
  /** Clock-rate-scaled time of the *current* (later) object in this movement pair. */
  time: number
  strainTime: number
  weightedStrainTime: number
  /** Signed normalized horizontal distance travelled since the previous catchable object. */
  dist: number
}

function buildMovementSteps(objects: CatchObject[], clockRate: number, halfCatcherWidth: number): MovementStep[] {
  const normalize = (x: number) => x * (NORMALIZED_HALF_CATCHER_WIDTH / halfCatcherWidth)
  const steps: MovementStep[] = []
  if (objects.length < 2) return steps

  let prevScaledTime = objects[0].time / clockRate
  let prevNormX = normalize(objects[0].x)

  for (let i = 1; i < objects.length; i++) {
    const scaledTime = objects[i].time / clockRate
    const strainTime = Math.max(1, scaledTime - prevScaledTime)
    const weightedStrainTime = strainTime + 13 + 3 / clockRate
    const normX = normalize(objects[i].x)
    const dist = normX - prevNormX

    steps.push({ time: scaledTime, strainTime, weightedStrainTime, dist })

    prevScaledTime = scaledTime
    prevNormX = normX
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
  if (s0.dist === 0 || s1.dist === 0) return false
  if (Math.sign(s0.dist) === Math.sign(s1.dist)) return false
  return Math.abs(s0.dist) < catcherWidth && Math.abs(s1.dist) < catcherWidth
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
    const steps = buildMovementSteps(objects, clockRate, halfCatcherWidth)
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
