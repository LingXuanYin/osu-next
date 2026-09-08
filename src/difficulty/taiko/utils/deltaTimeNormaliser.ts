// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Utils.DeltaTimeNormaliser`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Utils/DeltaTimeNormaliser.cs`
// 只读核对）：把彼此接近（容差内）的 DeltaTime 值合并、各自替换成组内中位数，减少"没对齐到网格"的
// 谱面噪声对节奏分组的干扰。

import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

/** 对应 `DeltaTimeNormaliser.Normalise`：返回「物件 → 归一化后的 DeltaTime」映射。 */
export function normaliseDeltaTimes(hitObjects: readonly TaikoDifficultyHitObject[], marginOfError: number): Map<TaikoDifficultyHitObject, number> {
  const deltaTimes = [...new Set(hitObjects.map((h) => h.deltaTime))].sort((a, b) => a - b)

  const sets: number[][] = []
  let current: number[] | null = null

  for (const value of deltaTimes) {
    if (current !== null && Math.abs(value - current[0]) <= marginOfError) {
      current.push(value)
      continue
    }
    current = [value]
    sets.push(current)
  }

  const medianLookup = new Map<number, number>()
  for (const set of sets) {
    set.sort((a, b) => a - b)
    const mid = Math.floor(set.length / 2)
    const median = set.length % 2 === 1 ? set[mid] : (set[mid - 1] + set[mid]) / 2
    for (const v of set) medianLookup.set(v, median)
  }

  const result = new Map<TaikoDifficultyHitObject, number>()
  for (const h of hitObjects) result.set(h, medianLookup.get(h.deltaTime) ?? h.deltaTime)
  return result
}
