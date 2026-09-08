// 对照 `osu.Game.Rulesets.Osu.Difficulty.Evaluators.Speed.SpeedEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Evaluators/Speed/SpeedEvaluator.cs`）。

import { millisecondsToBPM, bpmToMilliseconds, pow } from '../../mathUtils.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'

function highBpmBonus(ms: number): number {
  return 1 / (1 - pow(0.3, ms / 1000))
}

/**
 * 评估按键难度：与上一次按键的间隔、以及能否被"双击 cheese"掉。
 */
export function evaluateSpeedDifficulty(current: OsuDifficultyHitObject): number {
  if (current.baseObject.kind === 'spinner') return 0

  const min_speed_bonus = 200
  const speed_balancing_factor = 40

  const osuCurrObj = current

  let strainTime = osuCurrObj.adjustedDeltaTime
  const doubleTapFeasibility = 1.0 - osuCurrObj.calculateDoubleTapFeasibility(osuCurrObj.next(0))

  strainTime /= Math.min(1, Math.max(0.92, strainTime / osuCurrObj.hitWindowGreat / 0.93))

  let speedBonus = 0.0

  if (millisecondsToBPM(strainTime) > min_speed_bonus) {
    speedBonus = 0.75 * pow((bpmToMilliseconds(min_speed_bonus) - strainTime) / speed_balancing_factor, 2)
  }

  let speedDifficulty = ((1 + speedBonus) * 1000) / strainTime

  speedDifficulty *= highBpmBonus(osuCurrObj.adjustedDeltaTime)

  return speedDifficulty * doubleTapFeasibility
}
