// 对照 `osu.Game.Rulesets.Osu.Difficulty.Evaluators.FlashlightEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Evaluators/FlashlightEvaluator.cs`）。

import { pow } from '../../mathUtils.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { distanceF } from '../vec2f.ts'

export interface FlashlightModState {
  readonly hidden: boolean
  /** HD 的 `OnlyFadeApproachCircles` 设置——为真时不额外遮挡物件本体，`OpacityAt`/加成计算据此调整。 */
  readonly hiddenOnlyFadeApproachCircles: boolean
}

/**
 * 评估 Flashlight mod 下记忆/命中当前物件的难度：与若干个历史物件的距离、当前物件的可见度、角度、
 * 滑条长度与速度。半径统一走谱面级 `radius` 常量（官方读 `osuHitObject.Radius`，本仓库同谱面内恒定）。
 */
export function evaluateFlashlightDifficulty(current: OsuDifficultyHitObject, mods: FlashlightModState, radius: number): number {
  if (current.baseObject.kind === 'spinner') return 0

  const max_opacity_bonus = 0.4
  const hidden_bonus = 0.2

  const min_velocity = 0.5
  const slider_multiplier = 1.3

  const min_angle_multiplier = 0.2

  const osuCurrent = current

  const scalingFactor = 52.0 / radius
  let smallDistNerf = 1.0
  let cumulativeStrainTime = 0.0

  let flashlightDifficulty = 0.0

  let lastObj = osuCurrent

  let angleRepeatCount = 0.0

  const hiddenAffectsObjectItself = mods.hidden && !mods.hiddenOnlyFadeApproachCircles

  for (let i = 0; i < Math.min(current.index, 10); i++) {
    const currentObj = current.previous(i)!

    cumulativeStrainTime += lastObj.adjustedDeltaTime

    if (currentObj.baseObject.kind !== 'spinner') {
      const currentEndPosition = currentObj.baseObject.kind === 'slider' ? currentObj.baseObject.tailStackedPosition : currentObj.baseObject.stackedPosition
      const jumpDistance = distanceF(osuCurrent.baseObject.stackedPosition, currentEndPosition)

      if (i === 0) smallDistNerf = Math.min(1.0, jumpDistance / 75.0)

      const stackNerf = Math.min(1.0, currentObj.lazyJumpDistance / scalingFactor / 25.0)

      const opacityBonus = 1.0 + max_opacity_bonus * (1.0 - osuCurrent.opacityAt(currentObj.baseObject.startTime, hiddenAffectsObjectItself))

      flashlightDifficulty += (stackNerf * opacityBonus * scalingFactor * jumpDistance) / cumulativeStrainTime

      if (currentObj.angle !== null && osuCurrent.angle !== null) {
        if (Math.abs(currentObj.angle - osuCurrent.angle) < 0.02) angleRepeatCount += Math.max(1.0 - 0.1 * i, 0.0)
      }
    }

    lastObj = currentObj
  }

  flashlightDifficulty = pow(smallDistNerf * flashlightDifficulty, 2)

  if (mods.hidden) flashlightDifficulty *= 1.0 + hidden_bonus

  flashlightDifficulty *= min_angle_multiplier + (1.0 - min_angle_multiplier) / (angleRepeatCount + 1.0)

  let sliderBonus = 0.0

  if (osuCurrent.baseObject.kind === 'slider') {
    const pixelTravelDistance = osuCurrent.baseObject.lazyTravelDistance / scalingFactor

    sliderBonus = pow(Math.max(0.0, pixelTravelDistance / osuCurrent.travelTime - min_velocity), 0.5)
    sliderBonus *= pixelTravelDistance

    if (osuCurrent.baseObject.repeatCount > 0) sliderBonus /= osuCurrent.baseObject.repeatCount + 1
  }

  flashlightDifficulty += sliderBonus * slider_multiplier

  return flashlightDifficulty
}
