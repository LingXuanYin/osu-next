// 对照 `osu.Game.Rulesets.Osu.Difficulty.Skills.Flashlight`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Skills/Flashlight.cs`）。
//
// **范围裁剪**：TouchDevice/Magnetised/Deflate 三个 mod 分支未实现（Relax ×0.7 已接，22g 号票），理由同
// `aim.ts` 头注释；本仓库要求的 golden 用例集完全不含 FL mod（该 skill 本身按官方
// `CreateSkills` 逻辑只在选中 FL 时才会被构造，见 `calculator.ts`）。
// **Autopilot（×0.4，`Flashlight.cs:70-71`）已接（22c 号票，D114）**。FL 不在本仓 mod 面板上，
// 产品永远走不到这一支，oracle 也没有 FL+AP 的作业——这一支只按官方源码移植，没有数值验收。
// **D116（22h-1）已接**：官方 `calculateAdjustedDifficulty` 末尾的 `difficulty *= 0.985 + Pow(max(0, OD), 2) / 4000`
// （`Flashlight.cs:73`）。位置与官方一致：在 AP 之后、累加进 strain 之前。它只作用于 osu! 的 FL 难度技能，不改显示难度（FL 不改 CS、AR、OD、HP）。
// 面板上还没有 FL，产品走不到这一支；验证靠 `flashlight.test.mts` 的 OD 单测，以及 oracle 加入 FL 之后的行（22h-3）。

import { pow } from '../../mathUtils.ts'
import { StrainSkill } from '../../skillBase.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { evaluateFlashlightDifficulty, type FlashlightModState } from '../evaluators/flashlight.ts'

export class Flashlight extends StrainSkill<OsuDifficultyHitObject> {
  private readonly totalObjects: number
  private readonly radius: number
  private readonly modState: FlashlightModState
  private currentStrain = 0

  /**
   * @param totalObjects 谱面的物件数（官方 `beatmap.HitObjects.Count`，`OsuDifficultyCalculator.cs:174`），
   * 不是难度物件数：后者少 1（第一个物件不产生难度物件）。`calculator.ts` 的 `createFlashlight` 是唯一的构造点。
   */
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
    if (this.hasMod('RX')) difficulty *= 0.7 // Flashlight.cs:67-68（22g）
    if (this.hasMod('AP')) difficulty *= 0.4
    difficulty *= 0.985 + pow(Math.max(0, current.overallDifficulty), 2) / 4000 // Flashlight.cs:73（D116）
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
