// 对照 `osu.Game.Rulesets.Osu.Difficulty.Skills.Reading`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Skills/Reading.cs`）。
//
// **范围裁剪**：TouchDevice/Magnetised 两个 mod 分支未实现（不在本仓 mod 面板上）。
// **Relax（×0.4，`Reading.cs:61-62`）已接（22g 号票）**，位置在 AP 之前，与官方同序。
// **Autopilot（×0.1，`Reading.cs:64-65`）已接（22c 号票，D114）**，位置在 OD 系数之前，与官方同序。

import { lerp, pow } from '../../mathUtils.ts'
import { HarmonicSkill } from '../../skillBase.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { evaluateReadingDifficulty } from '../evaluators/reading.ts'

export class Reading extends HarmonicSkill<OsuDifficultyHitObject> {
  private readonly hasHiddenMod: boolean
  private readonly objectList: OsuDifficultyHitObject[] = []
  private currentStrain = 0

  constructor(mods: readonly string[], hasHiddenMod: boolean) {
    super(mods)
    this.hasHiddenMod = hasHiddenMod
  }

  private strainDecay(ms: number): number {
    return pow(0.8, ms / 1000)
  }

  protected objectDifficultyOf(current: OsuDifficultyHitObject): number {
    const skill_multiplier = 2.5

    this.objectList.push(current)

    const decay = this.strainDecay(current.deltaTime)

    this.currentStrain *= decay
    this.currentStrain += this.calculateAdjustedDifficulty(current) * (1 - decay) * skill_multiplier

    return this.currentStrain
  }

  private calculateAdjustedDifficulty(current: OsuDifficultyHitObject): number {
    let difficulty = evaluateReadingDifficulty(current, this.hasHiddenMod)
    if (this.hasMod('RX')) difficulty *= 0.4 // Reading.cs:61-62（22g）
    if (this.hasMod('AP')) difficulty *= 0.1
    difficulty *= 0.825 + pow(Math.max(0, current.overallDifficulty), 2.2) / 1125.0
    return difficulty
  }

  protected override getTransformedDifficulties(difficulties: number[]): number[] {
    const positive = difficulties.filter((v) => v > 0)

    const reduced_difficulty_base_line = 0.0
    const reducedNoteCount = this.calculateReducedNoteCount()

    for (let i = 0; i < Math.min(positive.length, reducedNoteCount); i++) {
      const scale = Math.log10(lerp(1, 10, Math.min(1, Math.max(0, i / reducedNoteCount))))
      positive[i] *= lerp(reduced_difficulty_base_line, 1.0, scale)
    }

    return positive
  }

  private calculateReducedNoteCount(): number {
    const reduced_difficulty_duration = 60 * 1000

    if (this.objectList.length === 0) return 0

    const reducedDuration = this.objectList[0].startTime + reduced_difficulty_duration

    let reducedNoteCount = 0
    for (const hitObject of this.objectList) {
      if (hitObject.startTime > reducedDuration) break
      reducedNoteCount++
    }

    return reducedNoteCount
  }

  // 注：官方 `Reading.CountTopWeightedObjectDifficulties` 只喂
  // `OsuDifficultyAttributes.ReadingDifficultNoteCount`——同 `speed.ts` 头注释的理由，这个字段
  // 不在本区域裁定保留的 osu! `DifficultyAttributes` 扩展字段里，这里不移植。
}
