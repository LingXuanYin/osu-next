// 对照 `osu.Game.Rulesets.Catch.Difficulty.Skills.Movement`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Catch/Difficulty/Skills/Movement.cs` 只读核对）。

import { StrainDecaySkill } from '../../strainDecaySkill.ts'
import { evaluateMovementDifficultyOf } from '../evaluators/movement.ts'
import type { CatchDifficultyHitObject } from '../preprocessing.ts'

export class Movement extends StrainDecaySkill<CatchDifficultyHitObject> {
  protected readonly skillMultiplier = 1
  protected readonly strainDecayBase = 0.2

  protected override readonly decayWeight = 0.94
  protected override readonly sectionLength = 750

  protected strainValueOf(current: CatchDifficultyHitObject): number {
    return evaluateMovementDifficultyOf(current)
  }
}
