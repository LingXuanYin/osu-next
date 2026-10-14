// 对照 `osu.Game.Rulesets.Osu.Difficulty.Skills.Flashlight`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Skills/Flashlight.cs`）。
//
// **范围裁剪**：TouchDevice/Magnetised/Deflate/Relax 四个 mod 分支未实现，理由同
// `aim.ts` 头注释；本仓库要求的 golden 用例集完全不含 FL mod（该 skill 本身按官方
// `CreateSkills` 逻辑只在选中 FL 时才会被构造，见 `calculator.ts`）。
// **Autopilot（×0.4，`Flashlight.cs:70-71`）已接（22c 号票，D114）**。FL 不在本仓 mod 面板上，
// 产品永远走不到这一支，oracle 也没有 FL+AP 的作业——这一支只按官方源码移植，没有数值验收。
// 另：官方 `calculateAdjustedDifficulty` 末尾还有 `difficulty *= 0.985 + Pow(max(0, OD), 2) / 4000`
// （`Flashlight.cs:73`），本文件没有——同样因为 FL 不可达而没有验收手段，22c 报告里登记给 leader。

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
    let difficulty = evaluateFlashlightDifficulty(current, this.modState, this.radius)
    if (this.hasMod('AP')) difficulty *= 0.4
    this.currentStrain += difficulty * skill_multiplier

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
