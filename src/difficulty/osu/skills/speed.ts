// 对照 `osu.Game.Rulesets.Osu.Difficulty.Skills.Speed`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/Skills/Speed.cs`）。
//
// **范围裁剪**：官方 Relax（直接返回 0 难度）分支未实现——Relax 不在本仓 mod 面板上。
// **Autopilot（×0.5，`Speed.cs:59-66` 的 `calculateAdjustedDifficulty`）已接（22c 号票，D114）**。
// 另：官方 `RelevantObjectCount`/`CountTopWeightedSliders` 只喂 `OsuDifficultyAttributes` 里
// pp 专用的 `SpeedNoteCount`/`SpeedTopWeightedSliderFactor`，14 号票草稿 §2.1 与 19 号票 Q5=ii
// 已裁定 osu! 的 `DifficultyAttributes` 不含这两个字段，这里不移植（`sliderStrains` 因此也一并
// 不需要维护）。

import { pow } from '../../mathUtils.ts'
import { HarmonicSkill } from '../../skillBase.ts'
import type { OsuDifficultyHitObject } from '../preprocessing.ts'
import { evaluateSpeedDifficulty } from '../evaluators/speed.ts'
import { evaluateRhythmDifficulty } from '../evaluators/rhythm.ts'

export class Speed extends HarmonicSkill<OsuDifficultyHitObject> {
  protected override readonly harmonicScale = 20
  protected override readonly decayExponent = 0.9

  private currentStrain = 0

  private strainDecay(ms: number): number {
    return pow(0.3, ms / 1000)
  }

  protected objectDifficultyOf(current: OsuDifficultyHitObject): number {
    const skill_multiplier = 1.16

    const decay = this.strainDecay(current.adjustedDeltaTime)

    this.currentStrain *= decay
    this.currentStrain += this.calculateAdjustedDifficulty(current) * (1 - decay) * skill_multiplier

    const currentRhythm = evaluateRhythmDifficulty(current)

    return this.currentStrain * currentRhythm
  }

  /** `Speed.calculateAdjustedDifficulty`（`Speed.cs:59-66`）：AP 打 0.5 折，乘在 `(1 - decay) * skill_multiplier` 之前。 */
  private calculateAdjustedDifficulty(current: OsuDifficultyHitObject): number {
    let difficulty = evaluateSpeedDifficulty(current)
    if (this.hasMod('AP')) difficulty *= 0.5
    return difficulty
  }
}
