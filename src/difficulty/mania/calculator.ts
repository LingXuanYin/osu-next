// 对照 `osu.Game.Rulesets.Mania.Difficulty.ManiaDifficultyCalculator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/Difficulty/ManiaDifficultyCalculator.cs` 只读核对）。
//
// 只做 current（16 号票 Note 6：不建 classic 分支）。Dual stage（8K+ 供有）不实现——官方三个 golden
// 用例（nomod + DT）都不触发这个分支，13 号票范围内没有验证手段。
//
// **22k：难度路径上多了 HO、IN 两个物件变换**（`buildManiaBeatmapModel` 的第二个参数）：官方 `GetPlayableBeatmap` 在转谱之后施加
// `IApplicableAfterBeatmapConversion`，难度计算读的就是变换后的物件（oracle：HO 的最大连击 242 → 137、IN 242 → 839，星级也变）。
// NR、CS 不改物件，星级与无 mod 相同（oracle 逐行确认）。DS、1K–10K 在原生 mania 谱上也不改物件、星级与无 mod 相同
// （官方 `ManiaKeyMod.cs:24-25`、`ManiaModDualStages.cs:30-31` 在 `IsForCurrentRuleset` 时提前返回；oracle 原生谱行逐行一致）。
// osu! 谱转 mania 的行里它们会改物件、星级多数会变，但本仓难度代码没有转谱路径，这些行不进验收（`src/difficulty/oracle.test.mts` 的 `inAcceptance`）。
//
// **22c 号票：mods 的官方顺序在 mania 难度路径上只剩变速一项**（22k 之前；现在还有上面这一项）。调用方传原谱；列数是转谱时读的原谱 CS
// （`ManiaBeatmapConverter.cs:77-80`，`buildManiaBeatmapModel`），之后的星级计算不读任何难度字段
// （`ManiaDifficultyCalculator.cs` 里 `hitWindows.SetDifficulty` 的结果不参与星级），mania 的 HR/EZ
// 也只改判定窗乘数与 HP——所以不需要在这里施加 HR/EZ。官方 oracle 也确认 mania 星级不随 HR/EZ 变
// （`src/difficulty/fixtures/oracle/difficulty.json`，由 `difficulty/oracle.test.mts` 验收）。

import type { Beatmap } from '../../beatmap/types.ts'
import { clockRateForMods } from '../rateMods.ts'
import type { SelectedModSettings } from '../../mods/modSettings.ts'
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

export async function calculateManiaDifficulty(
  beatmap: Beatmap,
  mods: readonly string[] = [],
  gate: ChunkGate = NEVER_YIELD_GATE,
  settings?: SelectedModSettings,
): Promise<ManiaDifficultyAttributes> {
  if (beatmap.hitObjects.length === 0) return EMPTY_ATTRIBUTES

  const model = buildManiaBeatmapModel(beatmap, mods)
  const clockRate = clockRateForMods(mods, settings)
  const hitObjects = buildManiaDifficultyHitObjects(model.objects, clockRate, model.totalColumns)

  const strain = new Strain(mods, model.totalColumns)

  for (const dho of hitObjects) {
    strain.process(dho)
    await gate.tick()
  }

  const starRating = strain.difficultyValue() * DIFFICULTY_MULTIPLIER

  return { starRating, maxCombo: model.maxCombo }
}
