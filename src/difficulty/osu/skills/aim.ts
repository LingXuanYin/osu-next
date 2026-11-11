// 对照 `osu.Game.Rulesets.Osu.Difficulty.Skills.Aim`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Skills/Aim.cs`）。
//
// **范围裁剪**：官方为 Autopilot/Magnetised/TouchDevice/Relax 四个 mod 分支特判（`StrainValueAt`
// 里 Autopilot 直接返回 0、`calculateAdjustedDifficulty` 里 Magnetised 按吸附强度打折、
// `calculateTotalValue` 里 TouchDevice 与 Relax 各自调整曲线）。**Autopilot 已接（22c 号票，D114）**：
// AP 在本仓 mod 面板上（`src/mods/challengeCatalogue.ts`），`Aim.cs:54-55` 在衰减之前直接返回 0，
// 由 `difficulty/oracle.test.mts` 对照官方 oracle 验收。**Relax 已接（22g 号票）**：`Aim.cs:111-115`
// 在 `calculateTotalValue` 里折减 snap 与 flow，同样由 oracle 验收。Magnetised/TouchDevice 不在本仓 mod 面板上，
// 仍未实现（等价于"未选中时的默认路径"）。

import { lerp, logistic, norm, pow } from '../../mathUtils.ts'
import { VariableLengthStrainSkill, type StrainPeak } from '../../skillBase.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { evaluateSnapAimDifficulty } from '../evaluators/snapAim.ts'
import { evaluateAgilityDifficulty } from '../evaluators/agility.ts'
import { evaluateFlowAimDifficulty } from '../evaluators/flowAim.ts'

const SKILL_MULTIPLIER_SNAP = 70.9
const SKILL_MULTIPLIER_AGILITY = 2.35
const SKILL_MULTIPLIER_FLOW = 242.0
const SKILL_MULTIPLIER_TOTAL = 1.12
const COMBINED_SNAP_NORM_EXPONENT = 1.2
const REDUCED_STRAIN_BASELINE = 0.727
const REDUCED_SECTION_TIME = 4000

function calculateSnapFlowProbability(ratio: number): number {
  const k = 7.27
  if (ratio === 0) return 0
  if (Number.isNaN(ratio)) return 1
  return logistic(-k * Math.log(ratio))
}

export class Aim extends VariableLengthStrainSkill<OsuDifficultyHitObject> {
  readonly includeSliders: boolean
  private readonly radius: number
  private currentStrain = 0

  constructor(mods: readonly string[], includeSliders: boolean, radius: number) {
    super(mods)
    this.includeSliders = includeSliders
    this.radius = radius
  }

  private strainDecay(ms: number): number {
    return pow(0.2, ms / 1000)
  }

  protected calculateInitialStrain(time: number, current: OsuDifficultyHitObject): number {
    const previous = current.previous(0)!
    return this.currentStrain * this.strainDecay(time - previous.startTime)
  }

  protected strainValueAt(current: OsuDifficultyHitObject): number {
    // `Aim.cs:54-55`：AP 在任何应变更新之前直接返回 0（`currentStrain` 因此恒为 0）。
    if (this.hasMod('AP')) return 0

    const decay = this.strainDecay(current.adjustedDeltaTime)

    this.currentStrain *= decay
    this.currentStrain += this.calculateAdjustedDifficulty(current) * (1 - decay)

    return this.currentStrain
  }

  private calculateAdjustedDifficulty(current: OsuDifficultyHitObject): number {
    const snapDifficulty = evaluateSnapAimDifficulty(current, this.includeSliders) * SKILL_MULTIPLIER_SNAP
    const agilityDifficulty = evaluateAgilityDifficulty(current) * SKILL_MULTIPLIER_AGILITY
    const flowDifficulty = evaluateFlowAimDifficulty(current, this.includeSliders, this.radius) * SKILL_MULTIPLIER_FLOW

    let totalDifficulty = this.calculateTotalValue(snapDifficulty, agilityDifficulty, flowDifficulty)

    totalDifficulty *= 0.985 + pow(Math.max(0, current.overallDifficulty), 2) / 4000

    return totalDifficulty
  }

  private calculateTotalValue(snapDifficulty: number, agilityDifficulty: number, flowDifficulty: number): number {
    let combinedSnapDifficulty = norm(COMBINED_SNAP_NORM_EXPONENT, snapDifficulty, agilityDifficulty)

    const pSnap = calculateSnapFlowProbability(flowDifficulty / combinedSnapDifficulty)
    const pFlow = 1 - pSnap

    // `Aim.cs:111-115`：RX 在 pSnap 算完之后才折减（概率按折减前的比值），位置在合成之前。
    if (this.hasMod('RX')) {
      combinedSnapDifficulty *= 0.75
      flowDifficulty *= 0.6
    }

    const totalDifficulty = combinedSnapDifficulty * pSnap + flowDifficulty * pFlow

    return totalDifficulty * SKILL_MULTIPLIER_TOTAL
  }

  // 注：官方 `Aim` 还有 `GetDifficultSliders`/`CountTopWeightedSliders` 两个方法，只喂给
  // `OsuDifficultyAttributes.AimDifficultSliderCount`/`AimTopWeightedSliderFactor`——这两个字段
  // 只有 `OsuPerformanceCalculator` 消费（14 号票草稿 §2.1：本区域 osu! 的 `DifficultyAttributes`
  // 只保留 aimRating/speedRating/flashlightRating/readingRating/sliderFactor 五个扩展字段）。
  // 19 号票 Q5=ii 明确"不需要实现或保留"这类只喂 pp 的中间结构，这里不移植，`sliderStrains`
  // 因此也只在 `strainValueAt` 里累积、不对外暴露。

  /**
   * 覆盖基类 `DifficultyValue`：先对最高强度的若干秒做"降权"处理（避免极端难度尖峰主导整体评分），
   * 再按区间长度加权求和。逐字对照 `Aim.DifficultyValue`/`getReducedStrainPeaks`。
   */
  override difficultyValue(): number {
    let difficulty = 0
    let time = 0

    const strains = this.getReducedStrainPeaks()

    for (const strain of strains) {
      const startTime = time
      const endTime = time + strain.sectionLength / this.maxSectionLength

      const weight = pow(this.decayWeight, startTime) - pow(this.decayWeight, endTime)

      difficulty += strain.value * weight
      time = endTime
    }

    return difficulty / (1 - this.decayWeight)
  }

  private getReducedStrainPeaks(): StrainPeak[] {
    const strains = this.getCurrentStrainPeaks()
      .filter((p) => p.value > 0)
      .slice()

    const chunk_size = 20
    let time = 0
    let skipCount = 0

    while (strains.length > skipCount && time < REDUCED_SECTION_TIME) {
      const strain = strains[skipCount]

      for (let addedTime = 0; addedTime < strain.sectionLength; addedTime += chunk_size) {
        const scale = Math.log10(lerp(1, 10, Math.min(1, Math.max(0, (time + addedTime) / REDUCED_SECTION_TIME))))

        strains.push({
          value: strain.value * lerp(REDUCED_STRAIN_BASELINE, 1.0, scale),
          sectionLength: Math.min(chunk_size, strain.sectionLength - addedTime),
        })
      }

      time += strain.sectionLength
      skipCount++
    }

    return strains.slice(skipCount).sort((a, b) => b.value - a.value)
  }
}
