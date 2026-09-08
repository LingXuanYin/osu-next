// 对照 `osu.Game.Rulesets.Catch.Difficulty.CatchDifficultyCalculator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs` 只读核对）。
//
// 只做 current（16 号票 Note 6：不建 classic 分支）。HR/EZ 的 CS 调整不实现——官方两个 golden 用例
// （nomod + DT）都不触发；HR 的位置扰动（`ApplyPositionOffsets`）与它依赖的 `LegacyRandom` 同理，
// 见 `objectModel.ts` 头注释与本票报告里"catch 转换夹具核实"一节。

import type { Beatmap } from '../../beatmap/types.ts'
import { clockRateForMods } from '../rateMods.ts'
import { NEVER_YIELD_GATE, type ChunkGate } from '../chunkYield.ts'
import { buildCatchBeatmapModel } from './objectModel.ts'
import { buildCatchDifficultyHitObjects } from './preprocessing.ts'
import { Movement } from './skills/movement.ts'

/** `CatchDifficultyCalculator.Version`。 */
export const CATCH_DIFFICULTY_VERSION = 20260706

/** `CatchDifficultyCalculator.difficulty_multiplier`。 */
const DIFFICULTY_MULTIPLIER = 4.59

export interface CatchDifficultyAttributes {
  readonly starRating: number
  readonly maxCombo: number
}

// 官方空谱面直接 `new CatchDifficultyAttributes { Mods = mods }`，同 osu!/mania 的处理。
const EMPTY_ATTRIBUTES: CatchDifficultyAttributes = { starRating: 0, maxCombo: 0 }

export async function calculateCatchDifficulty(beatmap: Beatmap, mods: readonly string[] = [], gate: ChunkGate = NEVER_YIELD_GATE): Promise<CatchDifficultyAttributes> {
  if (beatmap.hitObjects.length === 0) return EMPTY_ATTRIBUTES

  const model = buildCatchBeatmapModel(beatmap)
  const clockRate = clockRateForMods(mods)
  const hitObjects = buildCatchDifficultyHitObjects(model.objects, clockRate, model.halfCatcherWidthForDifficulty)

  const movement = new Movement(mods)

  for (const dho of hitObjects) {
    movement.process(dho)
    await gate.tick()
  }

  const starRating = Math.sqrt(movement.difficultyValue()) * DIFFICULTY_MULTIPLIER

  return { starRating, maxCombo: model.maxCombo }
}
