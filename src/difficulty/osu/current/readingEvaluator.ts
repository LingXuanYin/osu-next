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

// Factor of how often the current object's angle has been repeated in a certain time frame.
function getConstantAngleNerfFactor(objects: OsuDifficultyHitObject[], i: number): number {
  const MIN_ANGLE_RELEVANCY_TIME = 2000 // 2 seconds
  const MAX_ANGLE_RELEVANCY_TIME = 200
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

/** Reading's per-object difficulty: Norm(1.5; preemptDifficulty, hiddenDifficulty, noteDensityDifficulty). */
export function readingDifficulty(objects: OsuDifficultyHitObject[], i: number, hidden: boolean): number {
  if (i === 0) return 0
  const current = objects[i]
  if (current.isSpinner) return 0

  const nextObj = i + 1 < objects.length ? objects[i + 1] : null

  const velocity = Math.max(1, current.lazyJumpDistance / current.adjustedDeltaTime) // Only allow velocity to buff.

  const currentVisibleObjectDensity = retrieveCurrentVisibleObjectDensity(objects, i)
  const pastObjectDifficultyInfluence = getPastObjectDifficultyInfluence(objects, i)

  const constantAngleNerfFactor = getConstantAngleNerfFactor(objects, i)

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

/**
 * Skill-level `Reading.calculateAdjustedDifficulty` wrapper: TouchDevice/Relax/Autopilot scaling
 * (Magnetised's attraction-strength float isn't available from our string[] mods representation,
 * same documented gap as Aim/Flashlight) plus the OD-based difficulty multiplier — previously
 * entirely absent from this port.
 */
function calculateAdjustedDifficulty(objects: OsuDifficultyHitObject[], i: number, hidden: boolean, mods: AppliedOsuMods): number {
  let difficulty = readingDifficulty(objects, i, hidden)

  if (mods.touchDevice) difficulty = Math.pow(difficulty, 0.89)
  if (mods.relax) difficulty *= 0.4
  if (mods.autopilot) difficulty *= 0.1

  difficulty *= 0.825 + Math.pow(Math.max(0, objects[i].overallDifficulty), 2.2) / 1125.0

  return difficulty
}

/** Reading skill EMA (§5.1.2c/§5.1.5): slow decay (0.8), skill_multiplier=2.5, HarmonicSkill-style. */
export function computeReadingObjectDifficulties(objects: OsuDifficultyHitObject[], hidden: boolean, mods: AppliedOsuMods): number[] {
  let currentStrain = 0
  const out: number[] = []
  for (let i = 0; i < objects.length; i++) {
    const decay = Math.pow(0.8, objects[i].adjustedDeltaTime / 1000)
    currentStrain = currentStrain * decay + calculateAdjustedDifficulty(objects, i, hidden, mods) * (1 - decay) * 2.5
    out.push(currentStrain)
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
