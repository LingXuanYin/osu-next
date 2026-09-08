// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Evaluators.StaminaEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Evaluators/StaminaEvaluator.cs`
// 只读核对）。

import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

/** 官方叫 `EvaluateDifficultyOf`，这里加 `Stamina` 后缀避免与其他 evaluator 撞名（本仓库约定，
 *  见 osu! evaluators 的 `evaluateXxxDifficulty` 命名）。 */
export function evaluateStaminaDifficultyOf(current: TaikoDifficultyHitObject): number {
  if (current.kind !== 'hit') return 0.0

  const taikoPrevious = current.previous(1)
  const previousMono = current.previousMono(availableFingersFor(current) - 1)

  let objectStrain = 0.5
  if (taikoPrevious === null) return objectStrain

  if (previousMono !== null) {
    objectStrain += speedBonus(current.startTime - previousMono.startTime) + 0.5 * speedBonus(current.startTime - taikoPrevious.startTime)
  }

  return objectStrain
}

function speedBonus(intervalIn: number): number {
  const interval = Math.max(intervalIn, 1)
  return 20 / interval
}

/**
 * 判断当前物件有几根手指可用：距离最近一次颜色切换 300ms 以上时，视为可以用不止两根手指交替，
 * 给一个宽松上限（8）；否则只有两根手指可用。
 */
function availableFingersFor(hitObject: TaikoDifficultyHitObject): number {
  const previousColourChange = hitObject.colourData.previousColourChange
  const nextColourChange = hitObject.colourData.nextColourChange

  if (previousColourChange !== null && hitObject.startTime - previousColourChange.startTime < 300) return 2
  if (nextColourChange !== null && nextColourChange.startTime - hitObject.startTime < 300) return 2

  return 8
}
