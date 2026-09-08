// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Skills.Reading`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Skills/Reading.cs` 只读核对）。
//
// **两层 strain 叠加是官方原样如此，不是可以合并的冗余**：这个类自己维护一个私有 `innerStrain`
// 字段（本文件里的命名——官方叫 `currentStrain`，camelCase 字段，与基类 `StrainDecaySkill` 的
// `CurrentStrain`（PascalCase 属性）是两个完全不同的成员，只是概念相似、故意撞了个相近的名字）。
// `strainValueOf` 先按自己的节奏（一次判定序号相关的 logistic 调制 + 固定倍率 0.4 衰减，注意
// **不是** `Pow(0.4, deltaTime/1000)` 那种按时间衰减，是每个物件固定乘 0.4）滚自己的 `innerStrain`，
// 返回值再交给基类 `StrainValueAt`（`strainDecaySkill.ts`）按时间衰减叠加进真正的 `currentStrain`
// ——这是"strain 的 strain"，本仓库如果用同一个字段名会让两层坍缩成一层、结果完全不同。

import { logisticAt } from '../../mathUtils.ts'
import { StrainDecaySkill } from '../../strainDecaySkill.ts'
import { evaluateReadingDifficultyOf } from '../evaluators/reading.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

export class Reading extends StrainDecaySkill<TaikoDifficultyHitObject> {
  protected readonly skillMultiplier = 1.0
  protected readonly strainDecayBase = 0.4

  /** 官方 `Reading.currentStrain`——刻意不叫 `currentStrain`，见头注释。 */
  private innerStrain = 0

  protected strainValueOf(current: TaikoDifficultyHitObject): number {
    // 擂和转盘不参与 Reading。
    if (current.kind !== 'hit') return 0.0

    const index = current.colourData.monoStreak?.hitObjects.indexOf(current) ?? 0

    this.innerStrain *= logisticAt(index, 4, -1 / 25.0, 0.5) + 0.5

    this.innerStrain *= this.strainDecayBase
    this.innerStrain += evaluateReadingDifficultyOf(current) * this.skillMultiplier

    return this.innerStrain
  }
}
