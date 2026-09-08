// 对照 `osu.Game.Rulesets.Mania.Difficulty.Evaluators.OverallStrainEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/Difficulty/Evaluators/OverallStrainEvaluator.cs`
// 只读核对）。

import { logisticAt } from '../../mathUtils.ts'
import { definitelyBigger } from '../../precision.ts'
import type { ManiaDifficultyHitObject } from '../preprocessing.ts'

const RELEASE_THRESHOLD = 30

export function evaluateOverallStrainDifficultyOf(current: ManiaDifficultyHitObject): number {
  const startTime = current.startTime
  const endTime = current.endTime
  let isOverlapping = false

  let closestEndTime = Math.abs(endTime - startTime)
  let holdFactor = 1.0
  let holdAddition = 0

  for (const previous of current.previousHitObjects) {
    if (previous === null) continue

    // 若某个之前的物件（或它的结束）与当前物件本体重叠，当前物件视为被重叠。
    isOverlapping ||= definitelyBigger(previous.endTime, startTime, 1) && definitelyBigger(endTime, previous.endTime, 1) && definitelyBigger(startTime, previous.startTime, 1)

    // 若本物件在另一个仍按住的长条结束前开始且结束，给全体加成。
    if (definitelyBigger(previous.endTime, endTime, 1) && definitelyBigger(startTime, previous.startTime, 1)) holdFactor = 1.25

    closestEndTime = Math.min(closestEndTime, Math.abs(endTime - previous.endTime))
  }

  // 只有在重叠时才给"长条要在别处松手"的加成，且离得最近的释放点越远、加成越弱（sigmoid）。
  if (isOverlapping) holdAddition = logisticAt(closestEndTime, RELEASE_THRESHOLD, 0.27)

  return (1 + holdAddition) * holdFactor
}
