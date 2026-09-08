// 对照 `osu.Game.Rulesets.Osu.Difficulty.Skills.Flashlight`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Skills/Flashlight.cs`）。
//
// **范围裁剪**：TouchDevice/Magnetised/Deflate/Relax/Autopilot 五个 mod 分支未实现，理由同
// `aim.ts` 头注释；本仓库要求的 golden 用例集完全不含 FL mod（该 skill 本身按官方
// `CreateSkills` 逻辑只在选中 FL 时才会被构造，见 `calculator.ts`）。

import { pow } from '../../mathUtils.ts'
import { StrainSkill } from '../../skillBase.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { evaluateFlashlightDifficulty, type FlashlightModState } from '../evaluators/flashlight.ts'

export class Flashlight extends StrainSkill<OsuDifficultyHitObject> {
  private readonly totalObjects: number
  private readonly radius: number
  private readonly modState: FlashlightModState
  private currentStrain = 0

  constructor(mods: readonly string[], totalObjects: number, radius: number, modState: FlashlightModState) {
    super(mods)
    this.totalObjects = totalObjects
    this.radius = radius
    this.modState = modState
  }

  private strainDecay(ms: number): number {
    return pow(0.15, ms / 1000)
  }

  protected calculateInitialStrain(time: number, current: OsuDifficultyHitObject): number {
    const previous = current.previous(0)!
    return this.currentStrain * this.strainDecay(time - previous.startTime)
  }

  protected strainValueAt(current: OsuDifficultyHitObject): number {
    const skill_multiplier = 0.058

    this.currentStrain *= this.strainDecay(current.deltaTime)
    this.currentStrain += evaluateFlashlightDifficulty(current, this.modState, this.radius) * skill_multiplier

    return this.currentStrain
  }

  override difficultyValue(): number {
    let sum = 0
    for (const peak of this.getCurrentStrainPeaks()) sum += peak

    sum *= 0.7 + 0.1 * Math.min(1.0, this.totalObjects / 200.0) + (this.totalObjects > 200 ? 0.2 * Math.min(1.0, (this.totalObjects - 200) / 200.0) : 0.0)

    return sum
  }

  static difficultyToPerformance(difficulty: number): number {
    return 25 * pow(difficulty, 2)
  }
}
