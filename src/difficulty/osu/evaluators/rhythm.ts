// 对照 `osu.Game.Rulesets.Osu.Difficulty.Evaluators.Speed.RhythmEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Evaluators/Speed/RhythmEvaluator.cs`）。

import { logisticAt, pow, reverseLerp, smoothstepBellCurveUnit } from '../../mathUtils.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { MIN_DELTA_TIME } from '../objectModel.ts'

/**
 * 官方私有内嵌类 `Island`：一段"delta time 相同"的连续物件。`Delta` 官方声明为 `int`——构造与
 * `AddDelta` 的入参在 C# 里都经过 `(int)currDelta` 截断，这里在类内部统一 `Math.trunc`，
 * 调用方不用每次都记得截断。
 */
class Island {
  delta: number
  deltaCount = 1
  occurrences = 1

  constructor(delta: number) {
    this.delta = Math.max(Math.trunc(delta), MIN_DELTA_TIME)
  }

  addDelta(delta: number): void {
    if (this.delta === UNINITIALISED_DELTA) this.delta = Math.max(Math.trunc(delta), MIN_DELTA_TIME)
    this.deltaCount++
  }

  isSimilarPolarity(other: Island, epsilon: number): boolean {
    if (this.deltaCount <= 1 || other.deltaCount <= 1) return false
    return Math.abs(this.delta - other.delta) < epsilon && this.deltaCount % 2 === other.deltaCount % 2
  }

  almostEquals(other: Island, epsilon: number): boolean {
    return Math.abs(this.delta - other.delta) < epsilon && this.deltaCount === other.deltaCount
  }
}

/** 官方用 `int.MaxValue` 当"尚未初始化"的哨兵值；`Island` 构造函数里的 `Math.Max` 会把它替换掉。 */
const UNINITIALISED_DELTA = Number.MAX_SAFE_INTEGER

function getEffectiveDifficulty(deltaDifferenceRatio: number): number {
  const rhythm_ratio_difficulty_multiplier = 26.0
  const deltaDifferenceFraction = deltaDifferenceRatio - Math.trunc(deltaDifferenceRatio)
  return 1.0 + rhythm_ratio_difficulty_multiplier * Math.min(0.5, smoothstepBellCurveUnit(deltaDifferenceFraction))
}

/**
 * 计算当前物件按键的节奏难度倍率——基于历史 delta time 模式（"island"）的变化。
 */
export function evaluateRhythmDifficulty(current: OsuDifficultyHitObject): number {
  if (current.baseObject.kind === 'spinner') return 0

  const history_time_max = 5 * 1000
  const history_objects_max = 32
  const rhythm_overall_multiplier = 0.95

  let rhythmComplexitySum = 0

  const deltaDifferenceEpsilon = current.hitWindowGreat * 0.3

  let island = new Island(UNINITIALISED_DELTA)
  let previousIsland = new Island(UNINITIALISED_DELTA)

  const islands: Island[] = []

  let startDifficulty = 0
  let firstDeltaSwitch = false

  const historicalNoteCount = Math.min(current.index, history_objects_max)

  let rhythmStart = 0
  while (rhythmStart < historicalNoteCount - 2 && current.startTime - current.previous(rhythmStart)!.startTime < history_time_max) rhythmStart++

  let prevObj = current.previous(rhythmStart)!
  let prevPrevObj = current.previous(rhythmStart + 1)!

  for (let i = rhythmStart; i > 0; i--) {
    const currObj = current.previous(i - 1)!

    if (currObj.baseObject.kind === 'spinner') continue

    const timeDecay = (history_time_max - (current.startTime - currObj.startTime)) / history_time_max
    const noteDecay = (historicalNoteCount - i) / historicalNoteCount
    const currHistoricalDecay = Math.min(noteDecay, timeDecay)

    const delta_min_value = 1e-7

    const currDelta = Math.max(currObj.deltaTime, delta_min_value)
    const prevDelta = Math.max(prevObj.deltaTime, delta_min_value)

    const deltaDifference = Math.abs(prevDelta - currDelta)

    if (island.delta === UNINITIALISED_DELTA) island = new Island(currDelta)

    const deltaDifferenceRatio = Math.max(prevDelta, currDelta) / Math.min(prevDelta, currDelta)
    const differenceMultiplier = Math.min(1.0, Math.max(0.0, 2.0 - deltaDifferenceRatio / 8.0))
    const windowPenalty = Math.min(1, Math.max(0, (deltaDifference - deltaDifferenceEpsilon) / deltaDifferenceEpsilon))

    let effectiveDifficulty = getEffectiveDifficulty(deltaDifferenceRatio) * windowPenalty * differenceMultiplier

    if (prevObj.baseObject.kind === 'slider') {
      const sliderLazyEndDelta = currObj.minimumJumpTime
      const sliderLazyDeltaDifferenceRatio = Math.max(sliderLazyEndDelta, currDelta) / Math.min(sliderLazyEndDelta, currDelta)

      const sliderRealEndDelta = currObj.lastObjectEndDeltaTime
      const sliderRealDeltaDifferenceRatio = Math.max(sliderRealEndDelta, currDelta) / Math.min(sliderRealEndDelta, currDelta)

      const sliderEffectiveDifficulty = Math.min(getEffectiveDifficulty(sliderLazyDeltaDifferenceRatio), getEffectiveDifficulty(sliderRealDeltaDifferenceRatio))
      effectiveDifficulty = Math.min(sliderEffectiveDifficulty, effectiveDifficulty)
    }

    if (deltaDifference < deltaDifferenceEpsilon) {
      island.addDelta(currDelta)
    }

    if (firstDeltaSwitch) {
      if (deltaDifference > deltaDifferenceEpsilon) {
        if (currObj.baseObject.kind === 'slider') effectiveDifficulty *= 0.5

        if (island.isSimilarPolarity(previousIsland, deltaDifferenceEpsilon)) effectiveDifficulty *= 0.5

        if (Math.max(prevPrevObj.deltaTime, delta_min_value) > prevDelta + deltaDifferenceEpsilon && prevDelta > currDelta + deltaDifferenceEpsilon) effectiveDifficulty *= 0.125

        if (previousIsland.deltaCount === island.deltaCount) effectiveDifficulty *= 0.5

        const isSpeedingUp = prevDelta > currDelta + deltaDifferenceEpsilon
        if (isSpeedingUp) effectiveDifficulty *= 0.65

        let found = false

        for (const existingIsland of islands) {
          if (existingIsland.almostEquals(island, deltaDifferenceEpsilon)) {
            if (previousIsland.almostEquals(island, deltaDifferenceEpsilon)) existingIsland.occurrences++

            const power = logisticAt(island.delta, 58.33, 0.24, 2.75)
            effectiveDifficulty *= Math.min(3.0 / existingIsland.occurrences, pow(1.0 / existingIsland.occurrences, power))

            found = true
            break
          }
        }

        if (!found && island.deltaCount > 0) islands.push(island)

        effectiveDifficulty *= 1 - prevObj.calculateDoubleTapFeasibility(currObj) * 0.75

        if (island.deltaCount > 1) {
          rhythmComplexitySum += Math.sqrt(effectiveDifficulty * startDifficulty) * currHistoricalDecay
        } else {
          rhythmComplexitySum += 0.7 * currHistoricalDecay
        }

        startDifficulty = effectiveDifficulty

        if (prevDelta + deltaDifferenceEpsilon < currDelta) firstDeltaSwitch = false

        previousIsland = island
        island = new Island(currDelta)
      }
    } else if (prevDelta > currDelta + deltaDifferenceEpsilon) {
      firstDeltaSwitch = true

      if (currObj.baseObject.kind === 'slider') effectiveDifficulty *= 0.6
      if (prevObj.baseObject.kind === 'slider') effectiveDifficulty *= 0.6

      startDifficulty = effectiveDifficulty

      island = new Island(currDelta)
    }

    prevPrevObj = prevObj
    prevObj = currObj
  }

  rhythmComplexitySum *= reverseLerp(island.deltaCount, 22, 3)

  return Math.sqrt(4 + rhythmComplexitySum * rhythm_overall_multiplier) / 2.0
}
