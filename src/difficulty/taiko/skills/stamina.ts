// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Skills.Stamina`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Skills/Stamina.cs` 只读核对）。
//
// 直接继承共享的 `StrainSkill`（不是 `StrainDecaySkill`）——官方也是这样：Stamina 自己手写衰减
// （`strainDecay`），衰减基数与 SkillMultiplier 都不走 `StrainDecaySkill` 那层默认叠加顺序。

import { pow, reverseLerp, logistic } from '../../mathUtils.ts'
import { StrainSkill } from '../../skillBase.ts'
import { evaluateStaminaDifficultyOf } from '../evaluators/stamina.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

const SKILL_MULTIPLIER = 1.1
const STRAIN_DECAY_BASE = 0.4

export class Stamina extends StrainSkill<TaikoDifficultyHitObject> {
  readonly singleColourStamina: boolean
  /** 是否为跨模式转谱——本仓库范围内恒为 `false`（14 号票草稿 §跨模式转谱不做），
   *  见 `../calculator.ts` 头注释。 */
  private readonly isConvert: boolean

  private currentStrain = 0

  constructor(mods: readonly string[], singleColourStamina: boolean, isConvert: boolean) {
    super(mods)
    this.singleColourStamina = singleColourStamina
    this.isConvert = isConvert
  }

  private strainDecay(ms: number): number {
    return pow(STRAIN_DECAY_BASE, ms / 1000)
  }

  protected strainValueAt(current: TaikoDifficultyHitObject): number {
    this.currentStrain *= this.strainDecay(current.deltaTime)
    let staminaDifficulty = evaluateStaminaDifficultyOf(current) * SKILL_MULTIPLIER

    // 用一个稳定的下标（不随后续追加物件而漂移），保证之前算好的 strain 不会因为谱面继续解析而变化。
    const index = current.colourData.monoStreak?.hitObjects.indexOf(current) ?? 0

    const monoLengthBonus = this.isConvert ? 1.0 : 1.0 + 0.5 * reverseLerp(index, 5, 20)

    // mono 序列长度加成只用于"按颜色算"的体力（奖励同色序列打得更长），不适用于单色体力分项。
    if (!this.singleColourStamina) staminaDifficulty *= monoLengthBonus

    this.currentStrain += staminaDifficulty

    // 转谱图的难度经常整段来自没有颜色变化的长单色流——为避免单纯按体力过度加分，
    // 下标超过 10 之后用 logistic 压制单色体力的 strain 值。
    return this.singleColourStamina ? logistic(-(index - 10) / 2.0, this.currentStrain) : this.currentStrain
  }

  protected calculateInitialStrain(time: number, current: TaikoDifficultyHitObject): number {
    if (this.singleColourStamina) return 0
    const previous = current.previous(0)!
    return this.currentStrain * this.strainDecay(time - previous.startTime)
  }
}
