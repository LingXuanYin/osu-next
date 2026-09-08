// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Evaluators.ColourEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ColourEvaluator.cs`
// 只读核对）。

import { logistic, smootherstep } from '../../mathUtils.ts'
import type { AlternatingMonoPattern, MonoStreak, RepeatingHitPatterns } from '../colour/data.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

/**
 * 基于最近若干个 RhythmData.Ratio 是否"过于一致"给出的削弱系数——一致意味着这段颜色变化其实
 * 是同一个节奏型的重复，难度没有听起来那么高。
 */
function consistentRatioPenalty(hitObject: TaikoDifficultyHitObject, threshold = 0.01, maxObjectsToCheck = 64): number {
  let consistentRatioCount = 0
  let totalRatioCount = 0.0

  const recentRatios: number[] = []
  let current = hitObject
  // `previousHitObject` 只在循环外求值一次，循环体内从未重新赋值——这看起来像是官方源码的一处
  // bug（`current` 每轮都在往前挪，但比较对象却钉死在同一个物件上，导致从第二轮起
  // `currentRatio === previousRatio` 恒成立、循环几乎总在第二轮就靠"一致"分支退出），但 parity
  // 要求逐字复刻包括这种行为在内的官方实现，不是"修正"成看起来更合理的版本。
  const previousHitObject = current.previous(1) as TaikoDifficultyHitObject | null

  for (let i = 0; i < maxObjectsToCheck; i++) {
    if (current.index <= 1) break

    const currentRatio = current.rhythmData.ratio
    const previousRatio = previousHitObject!.rhythmData.ratio

    recentRatios.push(currentRatio)

    if (Math.abs(1 - currentRatio / previousRatio) <= threshold) {
      consistentRatioCount++
      totalRatioCount += currentRatio
      break
    }

    current = previousHitObject!
  }

  if (consistentRatioCount > 0) return 1 - (totalRatioCount / (consistentRatioCount + 1)) * 0.8

  if (recentRatios.length <= 1) return 1.0

  const average = recentRatios.reduce((a, b) => a + b, 0) / recentRatios.length
  const maxRatioDeviation = Math.max(...recentRatios.map((r) => Math.abs(r - average)))

  return 0.7 + 0.3 * smootherstep(maxRatioDeviation, 0.0, 1.0)
}

export function evaluateColourDifficultyOf(hitObject: TaikoDifficultyHitObject): number {
  const colourData = hitObject.colourData
  let difficulty = 0.0

  if (colourData.monoStreak?.firstHitObject === hitObject) difficulty += evaluateMonoStreakDifficulty(colourData.monoStreak)
  if (colourData.alternatingMonoPattern?.firstHitObject === hitObject) difficulty += evaluateAlternatingMonoPatternDifficulty(colourData.alternatingMonoPattern)
  if (colourData.repeatingHitPattern?.firstHitObject === hitObject) difficulty += evaluateRepeatingHitPatternsDifficulty(colourData.repeatingHitPattern)

  difficulty *= consistentRatioPenalty(hitObject)

  return difficulty
}

function evaluateMonoStreakDifficulty(monoStreak: MonoStreak): number {
  return logistic(Math.E * monoStreak.index - 2 * Math.E) * evaluateAlternatingMonoPatternDifficulty(monoStreak.parent) * 0.5
}

function evaluateAlternatingMonoPatternDifficulty(alternatingMonoPattern: AlternatingMonoPattern): number {
  return logistic(Math.E * alternatingMonoPattern.index - 2 * Math.E) * evaluateRepeatingHitPatternsDifficulty(alternatingMonoPattern.parent)
}

function evaluateRepeatingHitPatternsDifficulty(repeatingHitPattern: RepeatingHitPatterns): number {
  return 2 * (1 - logistic(Math.E * repeatingHitPattern.repetitionInterval - 2 * Math.E))
}
