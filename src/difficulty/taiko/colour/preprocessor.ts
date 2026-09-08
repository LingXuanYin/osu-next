// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Preprocessing.Colour.TaikoColourDifficultyPreprocessor`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Preprocessing/Colour/TaikoColourDifficultyPreprocessor.cs`
// 只读核对）。

import { AlternatingMonoPattern, MonoStreak, RepeatingHitPatterns } from './data.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

/** 对应 `ProcessAndAssign`：编码 + 把结果写回每个物件的 `colourData`。 */
export function processAndAssignColourData(hitObjects: readonly TaikoDifficultyHitObject[]): void {
  const hitPatterns = encode(hitObjects)

  for (const repeatingHitPattern of hitPatterns) {
    for (let i = 0; i < repeatingHitPattern.alternatingMonoPatterns.length; i++) {
      const monoPattern = repeatingHitPattern.alternatingMonoPatterns[i]
      monoPattern.parent = repeatingHitPattern
      monoPattern.index = i

      for (let j = 0; j < monoPattern.monoStreaks.length; j++) {
        const monoStreak = monoPattern.monoStreaks[j]
        monoStreak.parent = monoPattern
        monoStreak.index = j

        for (const hitObject of monoStreak.hitObjects) {
          hitObject.colourData.repeatingHitPattern = repeatingHitPattern
          hitObject.colourData.alternatingMonoPattern = monoPattern
          hitObject.colourData.monoStreak = monoStreak
        }
      }
    }
  }
}

function encode(data: readonly TaikoDifficultyHitObject[]): RepeatingHitPatterns[] {
  const monoStreaks = encodeMonoStreak(data)
  const alternatingMonoPatterns = encodeAlternatingMonoPattern(monoStreaks)
  return encodeRepeatingHitPattern(alternatingMonoPatterns)
}

function encodeMonoStreak(data: readonly TaikoDifficultyHitObject[]): MonoStreak[] {
  const monoStreaks: MonoStreak[] = []
  let currentMonoStreak: MonoStreak | null = null

  for (const taikoObject of data) {
    // 这里忽略所有非 Hit 的物件（DrumRoll/Swell）——`previousNote` 天然跳过它们，
    // 是否有意为之官方注释自己也留了个问号，照抄。
    const previousObject = taikoObject.previousNote(0)

    if (currentMonoStreak === null || previousObject === null || taikoObject.hitType !== previousObject.hitType) {
      currentMonoStreak = new MonoStreak()
      monoStreaks.push(currentMonoStreak)
    }

    currentMonoStreak.hitObjects.push(taikoObject)
  }

  return monoStreaks
}

function encodeAlternatingMonoPattern(data: readonly MonoStreak[]): AlternatingMonoPattern[] {
  const monoPatterns: AlternatingMonoPattern[] = []
  let currentMonoPattern: AlternatingMonoPattern | null = null

  for (let i = 0; i < data.length; i++) {
    if (currentMonoPattern === null || data[i].runLength !== data[i - 1].runLength) {
      currentMonoPattern = new AlternatingMonoPattern()
      monoPatterns.push(currentMonoPattern)
    }
    currentMonoPattern.monoStreaks.push(data[i])
  }

  return monoPatterns
}

function encodeRepeatingHitPattern(data: readonly AlternatingMonoPattern[]): RepeatingHitPatterns[] {
  const hitPatterns: RepeatingHitPatterns[] = []
  let currentHitPattern: RepeatingHitPatterns | null = null

  for (let i = 0; i < data.length; i++) {
    currentHitPattern = new RepeatingHitPatterns(currentHitPattern)

    let isCoupled = i < data.length - 2 && data[i].isRepetitionOf(data[i + 2])

    if (!isCoupled) {
      currentHitPattern.alternatingMonoPatterns.push(data[i])
    } else {
      while (isCoupled) {
        currentHitPattern.alternatingMonoPatterns.push(data[i])
        i++
        isCoupled = i < data.length - 2 && data[i].isRepetitionOf(data[i + 2])
      }

      currentHitPattern.alternatingMonoPatterns.push(data[i])
      currentHitPattern.alternatingMonoPatterns.push(data[i + 1])
      i++
    }

    hitPatterns.push(currentHitPattern)
  }

  for (const hitPattern of hitPatterns) hitPattern.findRepetitionInterval()

  return hitPatterns
}
