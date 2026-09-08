// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Evaluators.ReadingEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ReadingEvaluator.cs`
// 只读核对）。

import { logisticAt } from '../../mathUtils.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

interface VelocityRange {
  readonly min: number
  readonly max: number
}

function center(range: VelocityRange): number {
  return (range.max + range.min) / 2
}

function rangeSpan(range: VelocityRange): number {
  return range.max - range.min
}

const HIGH_VELOCITY: VelocityRange = { min: 480, max: 640 }
const MID_VELOCITY: VelocityRange = { min: 360, max: 480 }

export function evaluateReadingDifficultyOf(noteObject: TaikoDifficultyHitObject): number {
  const effectiveBPM = Math.max(1.0, noteObject.effectiveBPM)

  const midVelocityDifficulty = 0.5 * logisticAt(effectiveBPM, center(MID_VELOCITY), 1.0 / (rangeSpan(MID_VELOCITY) / 10))

  // "期望 DeltaTime"：以基准滑条速度打 1/4 拍音符时，等距间隔应有的 DeltaTime。
  const expectedDeltaTime = 21000.0 / effectiveBPM
  const objectDensity = expectedDeltaTime / Math.max(1.0, noteObject.deltaTime)

  // 高密度在高速时会被削弱——普遍认为更容易读谱。见官方注释链接的 Desmos 图。
  const densityPenalty = logisticAt(objectDensity, 0.925, 15)

  const highVelocityDifficulty =
    (1.0 - 0.33 * densityPenalty) * logisticAt(effectiveBPM, center(HIGH_VELOCITY) + 8 * densityPenalty, (1.0 + 0.5 * densityPenalty) / (rangeSpan(HIGH_VELOCITY) / 10))

  return midVelocityDifficulty + highVelocityDifficulty
}
