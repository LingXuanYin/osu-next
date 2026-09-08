// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Skills.Colour`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Skills/Colour.cs` 只读核对）。
//
// `StrainDecayBase = 0.8` 比其他 skill 慢，官方注释原文：只有每个编码类的第一个物件才有非零难度值，
// 需要更慢的衰减才能让 colour 难度在慢速图上也能积累起来。

import { StrainDecaySkill } from '../../strainDecaySkill.ts'
import { evaluateColourDifficultyOf } from '../evaluators/colour.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

export class Colour extends StrainDecaySkill<TaikoDifficultyHitObject> {
  protected readonly skillMultiplier = 0.12
  protected readonly strainDecayBase = 0.8

  protected strainValueOf(current: TaikoDifficultyHitObject): number {
    return evaluateColourDifficultyOf(current)
  }
}
