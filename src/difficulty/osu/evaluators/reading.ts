// 对照 `osu.Game.Rulesets.Osu.Difficulty.Evaluators.ReadingEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Evaluators/ReadingEvaluator.cs`）。

import { degToRad, lerp, norm, pow, reverseLerp, smootherstep } from '../../mathUtils.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { NORMALISED_DIAMETER, NORMALISED_RADIUS } from '../objectModel.ts'

const READING_WINDOW_SIZE = 3000
const DISTANCE_INFLUENCE_THRESHOLD = NORMALISED_DIAMETER * 1.5

function highBpmBonus(ms: number): number {
  return 1 / (1 - pow(0.8, ms / 1000))
}

function getTimeNerfFactor(deltaTime: number): number {
  return Math.min(1, Math.max(0, 2 - deltaTime / (READING_WINDOW_SIZE / 2)))
}

/** 官方 `retrievePastVisibleObjects`：向前扫描当前物件出现时刻仍留在屏幕上的物件。 */
function* retrievePastVisibleObjects(current: OsuDifficultyHitObject): Generator<OsuDifficultyHitObject> {
  for (let i = 0; i < current.index; i++) {
    const hitObject = current.previous(i)
    if (hitObject === null || current.startTime - hitObject.startTime > READING_WINDOW_SIZE || hitObject.startTime < current.startTime - current.preempt) break
    yield hitObject
  }
}

function getPastObjectDifficultyInfluence(currObj: OsuDifficultyHitObject): number {
  let pastObjectDifficultyInfluence = 0

  for (const loopObj of retrievePastVisibleObjects(currObj)) {
    let loopDifficulty = currObj.opacityAt(loopObj.baseObject.startTime, false)
    loopDifficulty *= smootherstep(loopObj.lazyJumpDistance, 15, DISTANCE_INFLUENCE_THRESHOLD)

    const timeBetweenCurrAndLoopObj = currObj.startTime - loopObj.startTime
    const timeNerfFactor = getTimeNerfFactor(timeBetweenCurrAndLoopObj)

    loopDifficulty *= timeNerfFactor
    pastObjectDifficultyInfluence += loopDifficulty
  }

  return pastObjectDifficultyInfluence
}

function retrieveCurrentVisibleObjectDensity(current: OsuDifficultyHitObject): number {
  let visibleObjectCount = 0
  let hitObject = current.next(0)

  while (hitObject !== null) {
    if (hitObject.startTime - current.startTime > READING_WINDOW_SIZE || current.startTime < hitObject.startTime - hitObject.preempt) break

    const timeBetweenCurrAndLoopObj = hitObject.startTime - current.startTime
    const timeNerfFactor = getTimeNerfFactor(timeBetweenCurrAndLoopObj)

    visibleObjectCount += hitObject.opacityAt(current.baseObject.startTime, false) * timeNerfFactor

    hitObject = hitObject.next(0)
  }

  return visibleObjectCount
}

function getConstantAngleNerfFactor(current: OsuDifficultyHitObject): number {
  const minimum_angle_relevancy_time = 2000
  const maximum_angle_relevancy_time = 200

  let constantAngleCount = 0
  let index = 0
  let currentTimeGap = 0

  let loopObjPrev0: OsuDifficultyHitObject | null = current
  let loopObjPrev1: OsuDifficultyHitObject | null = null
  let loopObjPrev2: OsuDifficultyHitObject | null = null

  while (currentTimeGap < minimum_angle_relevancy_time) {
    const loopObj = current.previous(index)
    if (loopObj === null) break

    const longIntervalFactor = 1 - reverseLerp(loopObj.adjustedDeltaTime, maximum_angle_relevancy_time, minimum_angle_relevancy_time)

    if (loopObj.angle !== null && current.angle !== null) {
      const angleDifference = Math.abs(current.angle - loopObj.angle)
      let angleDifferenceAlternating = Math.PI

      if (loopObjPrev0.angle !== null && loopObjPrev1?.angle != null && loopObjPrev2?.angle != null) {
        angleDifferenceAlternating = Math.abs(loopObjPrev1.angle - loopObj.angle)
        angleDifferenceAlternating += Math.abs(loopObjPrev2.angle - loopObjPrev0.angle)

        let weight = 1.0
        weight *= reverseLerp((Math.min(loopObj.angle, loopObjPrev0.angle) * 180) / Math.PI, 20, 5)
        weight *= reverseLerp((Math.max(loopObj.angle, loopObjPrev0.angle) * 180) / Math.PI, 60, 120)

        angleDifferenceAlternating = lerp(Math.PI, 0.1 * angleDifferenceAlternating, weight)
      }

      const stackFactor = smootherstep(loopObj.lazyJumpDistance, 0, NORMALISED_RADIUS)
      constantAngleCount += Math.cos(3 * Math.min(degToRad(30), Math.min(angleDifference, angleDifferenceAlternating) * stackFactor)) * longIntervalFactor
    }

    currentTimeGap = current.startTime - loopObj.startTime
    index++

    loopObjPrev2 = loopObjPrev1
    loopObjPrev1 = loopObjPrev0
    loopObjPrev0 = loopObj
  }

  return Math.min(1, Math.max(0.2, 2 / constantAngleCount))
}

function calculateDensityDifficulty(nextObj: OsuDifficultyHitObject | null, velocity: number, constantAngleNerfFactor: number, pastObjectDifficultyInfluence: number, currentVisibleObjectDensity: number): number {
  const density_multiplier = 2.4
  const density_difficulty_base = 2.5

  let futureObjectDifficultyInfluence = Math.sqrt(currentVisibleObjectDensity)

  if (nextObj !== null) {
    futureObjectDifficultyInfluence *= smootherstep(nextObj.lazyJumpDistance, 15, DISTANCE_INFLUENCE_THRESHOLD)
  }

  let noteDensityDifficulty = pow(pastObjectDifficultyInfluence + futureObjectDifficultyInfluence, 1.7) * 0.4 * constantAngleNerfFactor * velocity

  noteDensityDifficulty = Math.max(0, noteDensityDifficulty - density_difficulty_base)
  noteDensityDifficulty = pow(noteDensityDifficulty, 0.45) * density_multiplier

  return noteDensityDifficulty
}

function calculatePreemptDifficulty(velocity: number, constantAngleNerfFactor: number, preempt: number): number {
  const preempt_balancing_factor = 140000
  const preempt_starting_point = 500

  let preemptDifficulty = pow((preempt_starting_point - preempt + Math.abs(preempt - preempt_starting_point)) / 2, 2.5) / preempt_balancing_factor
  preemptDifficulty *= constantAngleNerfFactor * velocity

  return preemptDifficulty
}

function calculateHiddenDifficulty(currObj: OsuDifficultyHitObject, pastObjectDifficultyInfluence: number, currentVisibleObjectDensity: number, velocity: number, constantAngleNerfFactor: number): number {
  const hidden_multiplier = 0.28

  const preemptFactor = pow(currObj.preempt, 2.2) * 0.01
  const densityFactor = pow(currentVisibleObjectDensity + pastObjectDifficultyInfluence, 3.3) * 3

  let hiddenDifficulty = (preemptFactor + densityFactor) * constantAngleNerfFactor * velocity * 0.01
  hiddenDifficulty = pow(hiddenDifficulty, 0.4) * hidden_multiplier

  const previousObj = currObj.previous(0)!

  if (currObj.lazyJumpDistance === 0 && currObj.opacityAt(previousObj.baseObject.startTime, true) === 0 && previousObj.startTime > currObj.startTime - currObj.preempt) {
    hiddenDifficulty += (hidden_multiplier * 2500) / pow(currObj.adjustedDeltaTime, 1.5)
  }

  return hiddenDifficulty
}

/**
 * 评估"读图"难度：物件密度、AR 过高导致的短暂可见时间、HD mod 的额外遮挡。
 */
export function evaluateReadingDifficulty(current: OsuDifficultyHitObject, hidden: boolean): number {
  if (current.baseObject.kind === 'spinner' || current.index === 0) return 0

  const currObj = current
  const nextObj = current.next(0)

  const velocity = Math.max(1, currObj.lazyJumpDistance / currObj.adjustedDeltaTime)

  const currentVisibleObjectDensity = retrieveCurrentVisibleObjectDensity(currObj)
  const pastObjectDifficultyInfluence = getPastObjectDifficultyInfluence(currObj)

  const constantAngleNerfFactor = getConstantAngleNerfFactor(currObj)

  const noteDensityDifficulty = calculateDensityDifficulty(nextObj, velocity, constantAngleNerfFactor, pastObjectDifficultyInfluence, currentVisibleObjectDensity)

  const hiddenDifficulty = hidden ? calculateHiddenDifficulty(currObj, pastObjectDifficultyInfluence, currentVisibleObjectDensity, velocity, constantAngleNerfFactor) : 0

  const preemptDifficulty = calculatePreemptDifficulty(velocity, constantAngleNerfFactor, currObj.preempt)

  let readingDifficulty = norm(1.5, preemptDifficulty, hiddenDifficulty, noteDensityDifficulty)

  readingDifficulty *= highBpmBonus(currObj.adjustedDeltaTime)

  return readingDifficulty
}
