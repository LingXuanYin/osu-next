// 对照 `osu.Game.Rulesets.Mania.Difficulty.ManiaDifficultyCalculator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/Difficulty/ManiaDifficultyCalculator.cs` 只读核对）。
//
// 只做 current（16 号票 Note 6：不建 classic 分支）。HR/EZ 的 CS 调整（`DifficultyAdjustmentMods`）
// 与 Dual stage（8K+ 供有）不实现——官方三个 golden 用例（nomod + DT）都不触发这些分支，
// 13 号票范围内没有验证手段。

import type { Beatmap } from '../../beatmap/types.ts'
import { clockRateForMods } from '../rateMods.ts'
import { NEVER_YIELD_GATE, type ChunkGate } from '../chunkYield.ts'
import { buildManiaBeatmapModel } from './objectModel.ts'
import { buildManiaDifficultyHitObjects } from './preprocessing.ts'
import { Strain } from './skills/strain.ts'

/** `ManiaDifficultyCalculator.Version`。 */
export const MANIA_DIFFICULTY_VERSION = 20241007

/** `ManiaDifficultyCalculator.difficulty_multiplier`。 */
const DIFFICULTY_MULTIPLIER = 0.018

export interface ManiaDifficultyAttributes {
  readonly starRating: number
  readonly maxCombo: number
}

// 官方空谱面直接 `new ManiaDifficultyAttributes { Mods = mods }`，StarRating/MaxCombo 落在 C# double/int
// 默认值 0——与 osu!/taiko/catch 同款处理，见各自 calculator.ts 头注释。
const EMPTY_ATTRIBUTES: ManiaDifficultyAttributes = { starRating: 0, maxCombo: 0 }

export async function calculateManiaDifficulty(beatmap: Beatmap, mods: readonly string[] = [], gate: ChunkGate = NEVER_YIELD_GATE): Promise<ManiaDifficultyAttributes> {
  if (beatmap.hitObjects.length === 0) return EMPTY_ATTRIBUTES

  const model = buildManiaBeatmapModel(beatmap)
  const clockRate = clockRateForMods(mods)
  const hitObjects = buildManiaDifficultyHitObjects(model.objects, clockRate, model.totalColumns)

  const strain = new Strain(mods, model.totalColumns)

  for (const dho of hitObjects) {
    strain.process(dho)
    await gate.tick()
  }

  const starRating = strain.difficultyValue() * DIFFICULTY_MULTIPLIER

  return { starRating, maxCombo: model.maxCombo }
}
