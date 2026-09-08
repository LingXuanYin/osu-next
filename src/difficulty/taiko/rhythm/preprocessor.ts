// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Preprocessing.Rhythm.TaikoRhythmDifficultyPreprocessor`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Preprocessing/Rhythm/TaikoRhythmDifficultyPreprocessor.cs`
// 只读核对）。

import { groupByInterval } from '../utils/intervalGrouping.ts'
import { SameRhythmHitObjectGrouping, SamePatternsGroupedHitObjects } from './data.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

export function processAndAssignRhythmData(hitObjects: readonly TaikoDifficultyHitObject[]): void {
  const rhythmGroups = createSameRhythmGroupedHitObjects(hitObjects)

  for (const rhythmGroup of rhythmGroups) {
    for (const hitObject of rhythmGroup.hitObjects) hitObject.rhythmData.sameRhythmGroupedHitObjects = rhythmGroup
  }

  const patternGroups = createSamePatternGroupedHitObjects(rhythmGroups)

  for (const patternGroup of patternGroups) {
    for (const hitObject of patternGroup.allHitObjects) hitObject.rhythmData.samePatternsGroupedHitObjects = patternGroup
  }
}

function createSameRhythmGroupedHitObjects(hitObjects: readonly TaikoDifficultyHitObject[]): SameRhythmHitObjectGrouping[] {
  const rhythmGroups: SameRhythmHitObjectGrouping[] = []
  for (const grouped of groupByInterval(hitObjects)) {
    rhythmGroups.push(new SameRhythmHitObjectGrouping(rhythmGroups[rhythmGroups.length - 1] ?? null, grouped))
  }
  return rhythmGroups
}

function createSamePatternGroupedHitObjects(rhythmGroups: readonly SameRhythmHitObjectGrouping[]): SamePatternsGroupedHitObjects[] {
  const patternGroups: SamePatternsGroupedHitObjects[] = []
  for (const grouped of groupByInterval(rhythmGroups)) {
    patternGroups.push(new SamePatternsGroupedHitObjects(patternGroups[patternGroups.length - 1] ?? null, grouped))
  }
  return patternGroups
}
