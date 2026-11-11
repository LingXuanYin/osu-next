// 对照 `osu.Game.Rulesets.Catch.Difficulty.CatchDifficultyCalculator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs` 只读核对）。
//
// 只做 current（16 号票 Note 6：不建 classic 分支）。
//
// **22c 号票：mods 在本函数内部按官方顺序施加**（`DifficultyCalculator.cs:183-186` 求
// `GetPlayableBeatmap(ruleset, mods)`，顺序见 `osu.Game/Beatmaps/WorkingBeatmap.cs:287-345`）。调用方传原谱：
// 转谱不读难度 → HR/EZ 的标量（`applyModsToDifficulty('catch', …)`，与游玩共用
// `src/mods/applyModsToBeatmap.ts`；按 catch 的公式施加，不看谱面自己的 `general.mode`——osu! 格式的谱也
// 走这里）→ `PostProcess` 的 HR 偏移（`catchHardRockOffsetsForMods`，偏移本身取游玩转谱的结果，见
// `objectModel.ts` 头注释）与 hyperdash（改后 CS）→ MR 的镜像（22f，P9，hyperdash 之后）→ 变速。

import type { Beatmap } from '../../beatmap/types.ts'
import { clockRateForMods } from '../rateMods.ts'
import type { SelectedModSettings } from '../../mods/modSettings.ts'
import { applyModsToDifficulty } from '../../mods/applyModsToBeatmap.ts'
import { catchHardRockOffsetsForMods } from '../../mods/catchHardRockOffset.ts'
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

export async function calculateCatchDifficulty(
  beatmap: Beatmap,
  mods: readonly string[] = [],
  gate: ChunkGate = NEVER_YIELD_GATE,
  settings?: SelectedModSettings,
): Promise<CatchDifficultyAttributes> {
  if (beatmap.hitObjects.length === 0) return EMPTY_ATTRIBUTES

  const playable = { ...beatmap, difficulty: applyModsToDifficulty('catch', beatmap.difficulty, mods, settings) }
  const model = buildCatchBeatmapModel(playable, { hardRockOffsets: catchHardRockOffsetsForMods(mods, settings), mirror: mods.includes('MR') })
  const clockRate = clockRateForMods(mods, settings)
  const hitObjects = buildCatchDifficultyHitObjects(model.objects, clockRate, model.halfCatcherWidthForDifficulty)

  const movement = new Movement(mods)

  for (const dho of hitObjects) {
    movement.process(dho)
    await gate.tick()
  }

  const starRating = Math.sqrt(movement.difficultyValue()) * DIFFICULTY_MULTIPLIER

  return { starRating, maxCombo: model.maxCombo }
}
