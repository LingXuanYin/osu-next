// 对照 `osu.Game.Rulesets.Catch.Difficulty.Evaluators.MovementEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Catch/Difficulty/Evaluators/MovementEvaluator.cs`
// 只读核对）。

import { pow } from '../../mathUtils.ts'
import { NORMALIZED_HALF_CATCHER_WIDTH, type CatchDifficultyHitObject } from '../preprocessing.ts'

const DIRECTION_CHANGE_BONUS = 21.0

export function evaluateMovementDifficultyOf(current: CatchDifficultyHitObject): number {
  const catchLast = current.previous(0)
  const catchLastLast = current.previous(1)

  // catch 里变速 mod 不仅改物件时间，还改接住者移动速度，因此也影响难度。
  const catcherSpeedMultiplier = current.clockRate

  const weightedStrainTime = current.strainTime + 13 + 3 / catcherSpeedMultiplier

  let distanceAddition = pow(Math.abs(current.distanceMoved), 1.3) / 510
  const sqrtStrain = Math.sqrt(weightedStrainTime)

  let edgeDashBonus = 0

  // 变向加成。
  if (Math.abs(current.distanceMoved) > 0.1) {
    if (current.index >= 1 && catchLast !== null && Math.abs(catchLast.distanceMoved) > 0.1 && Math.sign(current.distanceMoved) !== Math.sign(catchLast.distanceMoved)) {
      const bonusFactor = Math.min(50, Math.abs(current.distanceMoved)) / 50
      const antiflowFactor = Math.max(Math.min(70, Math.abs(catchLast.distanceMoved)) / 70, 0.38)

      distanceAddition += (DIRECTION_CHANGE_BONUS / Math.sqrt(catchLast.strainTime + 16)) * bonusFactor * antiflowFactor * Math.max(1 - pow(weightedStrainTime / 1000, 3), 0)
    }

    // 每次移动的基础加成，给流串一点权重。
    distanceAddition += (12.5 * Math.min(Math.abs(current.distanceMoved), NORMALIZED_HALF_CATCHER_WIDTH * 2)) / (NORMALIZED_HALF_CATCHER_WIDTH * 6) / sqrtStrain
  }

  // 匀速直线移动的削弱。
  let linearSpacingCount = 0
  for (let i = 0; i < Math.min(current.index, 10); i++) {
    const catchPrevObj = current.previous(i)!

    // 只有同方向的移动才算数——它们不需要额外的输入调整。
    if (Math.sign(current.distanceMoved) !== Math.sign(catchPrevObj.distanceMoved) || current.distanceMoved === 0 || catchPrevObj.distanceMoved === 0) break

    const currentSpacing = Math.abs(current.distanceMoved / current.strainTime)
    const prevSpacing = Math.abs(catchPrevObj.distanceMoved / catchPrevObj.strainTime)

    const relativeDifference = Math.abs(currentSpacing / prevSpacing - 1)

    if (relativeDifference > 0.05) break

    linearSpacingCount++
  }

  distanceAddition *= pow(0.7, linearSpacingCount)

  // 擦边 hyperdash 加成。
  if (current.lastObject.distanceToHyperDash <= 20.0) {
    if (current.lastObject.hyperDashTarget === null) edgeDashBonus += 5.7

    distanceAddition *= 1.0 + edgeDashBonus * ((20 - current.lastObject.distanceToHyperDash) / 20) * pow(Math.min(current.strainTime * catcherSpeedMultiplier, 265) / 265, 1.5)
  }

  // "buzz" 模式：左右来回的距离小于接住者宽度但因为定位误差偏移量仍被判定为一次移动——只算第一次
  // 来回，后续全部清零。判据是用未经误差偏移的精确距离连续三次互为相反数且 strainTime 都相等。
  if (
    current.index >= 2 &&
    catchLast !== null &&
    catchLastLast !== null &&
    Math.abs(current.exactDistanceMoved) <= NORMALIZED_HALF_CATCHER_WIDTH * 2 &&
    current.exactDistanceMoved === -catchLast.exactDistanceMoved &&
    catchLast.exactDistanceMoved === -catchLastLast.exactDistanceMoved &&
    current.strainTime === catchLast.strainTime &&
    catchLast.strainTime === catchLastLast.strainTime
  )
    distanceAddition = 0

  return distanceAddition / weightedStrainTime
}
