// 对照 `osu.Game.Rulesets.Mania.Difficulty.Skills.Strain`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/Difficulty/Skills/Strain.cs` 只读核对）。
//
// `SkillMultiplier = 1`、`StrainDecayBase = 1` 意味着 `StrainDecaySkill` 那层内建的衰减对本类是
// 恒等运算（`Pow(1, x) === 1`）——真正的衰减全部在这个类自己的 `individualStrains`/`overallStrain`
// 内部完成，`calculateInitialStrain` 也整个重写、不复用基类版本。`strainValueOf` 里读到的
// `this.currentStrain` 是"处理到上一个物件为止"的累计值（本物件的衰减在基类里是恒等运算，还没被
// 这次调用改变）——`highestIndividualStrain + overallStrain - currentStrain` 这个减法就是"只算本次
// 新增量，让基类紧接着的 `currentStrain += 返回值` 把 currentStrain 收敛回
// `highestIndividualStrain + overallStrain` 本身"，官方注释原文："By subtracting CurrentStrain,
// this skill effectively only considers the maximum strain of any one hitobject within each
// strain section."

import { pow } from '../../mathUtils.ts'
import { StrainDecaySkill } from '../../strainDecaySkill.ts'
import { evaluateIndividualStrainDifficultyOf } from '../evaluators/individualStrain.ts'
import { evaluateOverallStrainDifficultyOf } from '../evaluators/overallStrain.ts'
import type { ManiaDifficultyHitObject } from '../preprocessing.ts'

const INDIVIDUAL_DECAY_BASE = 0.125
const OVERALL_DECAY_BASE = 0.3

export class Strain extends StrainDecaySkill<ManiaDifficultyHitObject> {
  protected readonly skillMultiplier = 1
  protected readonly strainDecayBase = 1

  private readonly individualStrains: number[]
  private highestIndividualStrain = 0
  private overallStrain = 1

  constructor(mods: readonly string[], totalColumns: number) {
    super(mods)
    this.individualStrains = new Array(totalColumns).fill(0)
  }

  private applyDecay(value: number, deltaTime: number, decayBase: number): number {
    return value * pow(decayBase, deltaTime / 1000)
  }

  protected strainValueOf(current: ManiaDifficultyHitObject): number {
    this.individualStrains[current.column] = this.applyDecay(this.individualStrains[current.column], current.columnStrainTime, INDIVIDUAL_DECAY_BASE)
    this.individualStrains[current.column] += evaluateIndividualStrainDifficultyOf(current)

    // 同一时刻（和弦）的多个音符不应互相压低彼此的 highestIndividualStrain。
    this.highestIndividualStrain = current.deltaTime <= 1 ? Math.max(this.highestIndividualStrain, this.individualStrains[current.column]) : this.individualStrains[current.column]

    this.overallStrain = this.applyDecay(this.overallStrain, current.deltaTime, OVERALL_DECAY_BASE)
    this.overallStrain += evaluateOverallStrainDifficultyOf(current)

    return this.highestIndividualStrain + this.overallStrain - this.currentStrain
  }

  protected calculateInitialStrain(offset: number, current: ManiaDifficultyHitObject): number {
    const previous = current.previous(0)!
    return this.applyDecay(this.highestIndividualStrain, offset - previous.startTime, INDIVIDUAL_DECAY_BASE) + this.applyDecay(this.overallStrain, offset - previous.startTime, OVERALL_DECAY_BASE)
  }
}
