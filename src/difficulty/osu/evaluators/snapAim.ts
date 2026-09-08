// 对照 `osu.Game.Rulesets.Osu.Difficulty.Evaluators.Aim.SnapAimEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Evaluators/Aim/SnapAimEvaluator.cs`）。

import { degToRad, millisecondsToBPM, pow, reverseLerp, smoothstep, smootherstep } from '../../mathUtils.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { NORMALISED_DIAMETER, NORMALISED_RADIUS } from '../objectModel.ts'
import { lengthF, subF } from '../vec2f.ts'

function highBpmBonus(ms: number): number {
  return 1 / (1 - pow(0.03, pow(ms / 1000, 0.65)))
}

export function calcAngleWideness(angle: number): number {
  return smoothstep(angle, degToRad(40), degToRad(140))
}

export function calcAngleAcuteness(angle: number): number {
  return smoothstep(angle, degToRad(140), degToRad(40))
}

function vectorAngleRepetition(current: OsuDifficultyHitObject, previous: OsuDifficultyHitObject): number {
  if (current.angle === null || previous.angle === null) return 1

  const note_limit = 6
  const maximum_repetition_nerf = 0.15
  const maximum_vector_influence = 0.5

  let constantAngleCount = 0

  for (let index = 0; index < note_limit; index++) {
    const prevObj = current.previous(index)
    if (prevObj === null) break

    if (Math.max(current.adjustedDeltaTime, prevObj.adjustedDeltaTime) > 1.1 * Math.min(current.adjustedDeltaTime, prevObj.adjustedDeltaTime)) break

    if (prevObj.normalisedVectorAngle !== null && current.normalisedVectorAngle !== null) {
      const angleDifference = Math.abs(current.normalisedVectorAngle - prevObj.normalisedVectorAngle)
      constantAngleCount += Math.cos(8 * Math.min(degToRad(11.25), angleDifference))
    }
  }

  const vectorRepetition = pow(Math.min(0.5 / constantAngleCount, 1), 2)
  const stackFactor = smootherstep(current.lazyJumpDistance, 0, NORMALISED_DIAMETER)

  const currAngle = current.angle!
  const lastAngle = previous.angle!

  const angleDifferenceAdjusted = Math.cos(2 * Math.min(degToRad(45), Math.abs(currAngle - lastAngle) * stackFactor))

  const baseNerf = 1 - maximum_repetition_nerf * calcAngleAcuteness(lastAngle) * angleDifferenceAdjusted

  return pow(baseNerf + (1 - baseNerf) * vectorRepetition * maximum_vector_influence * stackFactor, 2)
}

/**
 * 评估"精准定点甩键"（snap）的难度：到当前物件的光标速度、角度难度、速度突变、滑条难度。
 */
export function evaluateSnapAimDifficulty(current: OsuDifficultyHitObject, withSliderTravelDistance: boolean): number {
  if (current.baseObject.kind === 'spinner' || current.index <= 1 || current.previous(0)!.baseObject.kind === 'spinner') return 0

  const wide_angle_multiplier = 9.67
  const acute_angle_multiplier = 2.41
  const slider_multiplier = 1.5
  const velocity_change_multiplier = 0.9
  const wiggle_multiplier = 1.02

  const osuCurrObj = current
  const osuLastObj = current.previous(0)!
  const osuLast2Obj = current.previous(2)

  const radius = NORMALISED_RADIUS
  const diameter = NORMALISED_DIAMETER

  let currDistance = withSliderTravelDistance ? osuCurrObj.lazyJumpDistance : osuCurrObj.jumpDistance
  let currVelocity = currDistance / osuCurrObj.adjustedDeltaTime

  if (osuLastObj.baseObject.kind === 'slider' && withSliderTravelDistance) {
    const sliderDistance = osuLastObj.baseObject.lazyTravelDistance + osuCurrObj.lazyJumpDistance
    currVelocity = Math.max(currVelocity, sliderDistance / osuCurrObj.adjustedDeltaTime)
  }

  const prevDistance = withSliderTravelDistance ? osuLastObj.lazyJumpDistance : osuLastObj.jumpDistance
  const prevVelocity = prevDistance / osuLastObj.adjustedDeltaTime

  let snapDifficulty = currVelocity

  snapDifficulty *= vectorAngleRepetition(osuCurrObj, osuLastObj)

  if (osuCurrObj.angle !== null && osuLastObj.angle !== null) {
    const currAngle = osuCurrObj.angle
    const lastAngle = osuLastObj.angle

    const velocityInfluence = Math.min(currVelocity, prevVelocity)

    let acuteAngleBonus = 0

    if (Math.max(osuCurrObj.adjustedDeltaTime, osuLastObj.adjustedDeltaTime) < 1.25 * Math.min(osuCurrObj.adjustedDeltaTime, osuLastObj.adjustedDeltaTime)) {
      acuteAngleBonus = calcAngleAcuteness(currAngle)
      acuteAngleBonus *= 0.08 + 0.92 * (1 - Math.min(acuteAngleBonus, pow(calcAngleAcuteness(lastAngle), 3)))
      acuteAngleBonus *=
        velocityInfluence * smootherstep(millisecondsToBPM(osuCurrObj.adjustedDeltaTime, 2), 300, 400) * smootherstep(currDistance, 0, diameter * 2)
    }

    let wideAngleBonus = calcAngleWideness(currAngle)
    wideAngleBonus *= 0.25 + 0.75 * (1 - Math.min(wideAngleBonus, pow(calcAngleWideness(lastAngle), 3)))

    const wide_angle_time_scale = 1.45
    let wideAngleCurrVelocity = currDistance / pow(osuCurrObj.adjustedDeltaTime, wide_angle_time_scale)
    const wideAnglePrevVelocity = prevDistance / pow(osuLastObj.adjustedDeltaTime, wide_angle_time_scale)

    if (osuLastObj.baseObject.kind === 'slider' && withSliderTravelDistance) {
      const sliderDistance = osuLastObj.baseObject.lazyTravelDistance + osuCurrObj.lazyJumpDistance
      wideAngleCurrVelocity = Math.max(wideAngleCurrVelocity, sliderDistance / pow(osuCurrObj.adjustedDeltaTime, wide_angle_time_scale))
    }

    wideAngleBonus *= Math.min(wideAngleCurrVelocity, wideAnglePrevVelocity)

    if (osuLast2Obj !== null) {
      const distance = lengthF(subF(osuLast2Obj.baseObject.stackedPosition, osuLastObj.baseObject.stackedPosition))

      if (distance < 1) {
        wideAngleBonus *= 1 - 0.55 * (1 - distance)
      }
    }

    snapDifficulty += Math.max(acuteAngleBonus * acute_angle_multiplier, wideAngleBonus * wide_angle_multiplier)

    const wiggleBonus =
      velocityInfluence *
      smootherstep(currDistance, radius, diameter) *
      pow(reverseLerp(currDistance, diameter * 3, diameter), 1.8) *
      smootherstep(currAngle, degToRad(110), degToRad(60)) *
      smootherstep(prevDistance, radius, diameter) *
      pow(reverseLerp(prevDistance, diameter * 3, diameter), 1.8) *
      smootherstep(lastAngle, degToRad(110), degToRad(60))

    snapDifficulty += wiggleBonus * wiggle_multiplier
  }

  if (Math.max(prevVelocity, currVelocity) !== 0) {
    if (withSliderTravelDistance) {
      currVelocity = currDistance / osuCurrObj.adjustedDeltaTime
    }

    const distRatio = smoothstep(Math.abs(prevVelocity - currVelocity) / Math.max(prevVelocity, currVelocity), 0, 1)
    const overlapVelocityBuff = Math.min((diameter * 1.25) / Math.min(osuCurrObj.adjustedDeltaTime, osuLastObj.adjustedDeltaTime), Math.abs(prevVelocity - currVelocity))
    let velocityChangeBonus = overlapVelocityBuff * distRatio
    velocityChangeBonus *= pow(Math.min(osuCurrObj.adjustedDeltaTime, osuLastObj.adjustedDeltaTime) / Math.max(osuCurrObj.adjustedDeltaTime, osuLastObj.adjustedDeltaTime), 2)

    snapDifficulty += velocityChangeBonus * velocity_change_multiplier
  }

  if (osuCurrObj.baseObject.kind === 'slider' && withSliderTravelDistance) {
    const sliderBonus = osuCurrObj.travelDistance / osuCurrObj.travelTime
    snapDifficulty += (sliderBonus < 1 ? sliderBonus : pow(sliderBonus, 0.75)) * slider_multiplier
  }

  snapDifficulty *= osuCurrObj.smallCircleBonus
  snapDifficulty *= highBpmBonus(osuCurrObj.adjustedDeltaTime)

  return snapDifficulty
}
