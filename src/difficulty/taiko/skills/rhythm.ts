// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Skills.Rhythm`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Skills/Rhythm.cs` 只读核对）。

import { logisticAt } from '../../mathUtils.ts'
import { StrainDecaySkill } from '../../strainDecaySkill.ts'
import { evaluateRhythmDifficultyOf } from '../evaluators/rhythm.ts'
import { evaluateStaminaDifficultyOf } from '../evaluators/stamina.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

export class Rhythm extends StrainDecaySkill<TaikoDifficultyHitObject> {
  protected readonly skillMultiplier = 1.0
  protected readonly strainDecayBase = 0.4

  protected strainValueOf(current: TaikoDifficultyHitObject): number {
    let difficulty = evaluateRhythmDifficultyOf(current)

    // 用体力难度作为节奏滥用长间隔的惩罚——避免刻意拉长间隔来"洗"出奇怪节奏难度。
    const staminaDifficulty = evaluateStaminaDifficultyOf(current) - 0.5 // 减掉基础 strain
    difficulty *= logisticAt(staminaDifficulty, 1 / 15.0, 50.0)

    return difficulty
  }
}
