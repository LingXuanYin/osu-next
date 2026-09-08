// 对照 `osu.Game.Rulesets.Osu.Difficulty.Evaluators.Aim.FlowAimEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Evaluators/Aim/FlowAimEvaluator.cs`）。

import { pow, smoothstep, smootherstep } from '../../mathUtils.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { NORMALISED_DIAMETER, NORMALISED_RADIUS } from '../objectModel.ts'
import { calcAngleAcuteness } from './snapAim.ts'
import { distanceF } from '../vec2f.ts'

function overlapFactor(first: OsuDifficultyHitObject, second: OsuDifficultyHitObject, objectRadius: number): number {
  const distance = distanceF(first.baseObject.stackedPosition, second.baseObject.stackedPosition)
  return Math.min(1, Math.max(0, 1 - pow(Math.max(distance - objectRadius, 0) / objectRadius, 2)))
}

/**
 * 评估"流畅甩键"（flow）的难度：光标不在物件上停顿、连续划过一串物件的移动模式。
 * `radius` 是谱面级半径（`objectRadius` 官方读的是 `firstBase.Radius`，本仓库同一谱面内恒定）。
 */
export function evaluateFlowAimDifficulty(current: OsuDifficultyHitObject, withSliderTravelDistance: boolean, radius: number): number {
  if (current.baseObject.kind === 'spinner' || current.index <= 1 || current.previous(0)!.baseObject.kind === 'spinner') return 0

  const velocity_change_multiplier = 0.52

  const osuCurrObj = current
  const osuLastObj = current.previous(0)!
  const osuLastLastObj = current.previous(1)

  let currDistance = withSliderTravelDistance ? osuCurrObj.lazyJumpDistance : osuCurrObj.jumpDistance
  const prevDistance = withSliderTravelDistance ? osuLastObj.lazyJumpDistance : osuLastObj.jumpDistance

  let currVelocity = currDistance / osuCurrObj.adjustedDeltaTime

  if (osuLastObj.baseObject.kind === 'slider' && withSliderTravelDistance) {
    const sliderDistance = osuLastObj.baseObject.lazyTravelDistance + osuCurrObj.lazyJumpDistance
    currVelocity = Math.max(currVelocity, sliderDistance / osuCurrObj.adjustedDeltaTime)
  }

  const prevVelocity = prevDistance / osuLastObj.adjustedDeltaTime

  let flowDifficulty = currVelocity

  flowDifficulty *= Math.sqrt(osuCurrObj.smallCircleBonus)

  flowDifficulty *= 1 + Math.min(0.25, pow((Math.max(osuCurrObj.adjustedDeltaTime, osuLastObj.adjustedDeltaTime) - Math.min(osuCurrObj.adjustedDeltaTime, osuLastObj.adjustedDeltaTime)) / 50, 4))

  if (osuCurrObj.angle !== null && osuLastObj.angle !== null) {
    const angleDifference = Math.abs(osuCurrObj.angle - osuLastObj.angle)
    const angleDifferenceAdjusted = Math.sin(angleDifference / 2) * 180.0
    const angularVelocity = angleDifferenceAdjusted / (osuCurrObj.adjustedDeltaTime * 0.1)

    flowDifficulty *= 0.8 + Math.sqrt(angularVelocity / 270.0)
  }

  let overlappedNotesWeight = 1

  if (current.index > 2 && osuLastLastObj !== null) {
    const o1 = overlapFactor(osuCurrObj, osuLastObj, radius)
    const o2 = overlapFactor(osuCurrObj, osuLastLastObj, radius)
    const o3 = overlapFactor(osuLastObj, osuLastLastObj, radius)

    overlappedNotesWeight = 1 - o1 * o2 * o3
  }

  if (osuCurrObj.angle !== null) {
    flowDifficulty += currVelocity * calcAngleAcuteness(osuCurrObj.angle) * overlappedNotesWeight
  }

  if (Math.max(prevVelocity, currVelocity) !== 0) {
    if (withSliderTravelDistance) {
      currVelocity = currDistance / osuCurrObj.adjustedDeltaTime
    }

    const distRatio = smoothstep(Math.abs(prevVelocity - currVelocity) / Math.max(prevVelocity, currVelocity), 0, 1)
    const overlapVelocityBuff = Math.min((NORMALISED_DIAMETER * 1.25) / Math.min(osuCurrObj.adjustedDeltaTime, osuLastObj.adjustedDeltaTime), Math.abs(prevVelocity - currVelocity))

    flowDifficulty += overlapVelocityBuff * distRatio * overlappedNotesWeight * velocity_change_multiplier
  }

  if (osuCurrObj.baseObject.kind === 'slider' && withSliderTravelDistance) {
    flowDifficulty += osuCurrObj.travelDistance / osuCurrObj.travelTime
  }

  flowDifficulty = pow(flowDifficulty, 1.45)

  return flowDifficulty * smootherstep(currDistance, 0, NORMALISED_RADIUS)
}
