// 对照 `osu.Game.Rulesets.Osu.Difficulty.Evaluators.Aim.AgilityEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Evaluators/Aim/AgilityEvaluator.cs`）。

import { pow } from '../../mathUtils.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { NORMALISED_DIAMETER } from '../objectModel.ts'

function highBpmBonus(ms: number): number {
  return 1 / (1 - pow(0.2, ms / 1000))
}

/** 评估"快速甩键"（agility）的难度：不区分角度，只看短时间内的位移量。 */
export function evaluateAgilityDifficulty(current: OsuDifficultyHitObject): number {
  if (current.baseObject.kind === 'spinner') return 0

  const distance_cap = NORMALISED_DIAMETER * 1.2

  const osuCurrObj = current
  const osuPrevObj = current.index > 0 ? current.previous(0) : null

  const travelDistance = osuPrevObj !== null && osuPrevObj.baseObject.kind === 'slider' ? osuPrevObj.baseObject.lazyTravelDistance : 0
  const distance = travelDistance + osuCurrObj.lazyJumpDistance

  const distanceScaled = Math.min(distance, distance_cap) / distance_cap

  let agilityDifficulty = (distanceScaled * 1000) / osuCurrObj.adjustedDeltaTime

  agilityDifficulty *= pow(osuCurrObj.smallCircleBonus, 1.5)
  agilityDifficulty *= highBpmBonus(osuCurrObj.adjustedDeltaTime)

  return agilityDifficulty
}
