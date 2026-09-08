// 对照 `osu.Game.Rulesets.Mania.Difficulty.Evaluators.IndividualStrainEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/Difficulty/Evaluators/IndividualStrainEvaluator.cs`
// 只读核对）。

import { definitelyBigger } from '../../precision.ts'
import type { ManiaDifficultyHitObject } from '../preprocessing.ts'

export function evaluateIndividualStrainDifficultyOf(current: ManiaDifficultyHitObject): number {
  const startTime = current.startTime
  const endTime = current.endTime

  // 若本物件在另一个仍按住的长条结束前开始且结束，给个加成。
  let holdFactor = 1.0
  for (const previous of current.previousHitObjects) {
    if (previous === null) continue
    if (definitelyBigger(previous.endTime, endTime, 1) && definitelyBigger(startTime, previous.startTime, 1)) {
      holdFactor = 1.25
      break
    }
  }

  return 2.0 * holdFactor
}
