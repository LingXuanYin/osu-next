// 难度计算器注册表：`mode → DifficultyCalculator`，唯一构造点。

import type { DifficultyCalculator, RulesetId } from './types.ts'
import { calculateOsuDifficulty, OSU_DIFFICULTY_VERSION, type OsuDifficultyAttributes } from './osu/calculator.ts'
import { calculateTaikoDifficulty, TAIKO_DIFFICULTY_VERSION, type TaikoDifficultyAttributes } from './taiko/calculator.ts'
import { calculateCatchDifficulty, CATCH_DIFFICULTY_VERSION, type CatchDifficultyAttributes } from './catch/calculator.ts'
import { calculateManiaDifficulty, MANIA_DIFFICULTY_VERSION, type ManiaDifficultyAttributes } from './mania/calculator.ts'

const osuCalculator: DifficultyCalculator<OsuDifficultyAttributes> = {
  mode: 'osu',
  version: OSU_DIFFICULTY_VERSION,
  calculate: (beatmap, mods = [], settings) => calculateOsuDifficulty(beatmap, mods, undefined, settings),
}

const taikoCalculator: DifficultyCalculator<TaikoDifficultyAttributes> = {
  mode: 'taiko',
  version: TAIKO_DIFFICULTY_VERSION,
  calculate: (beatmap, mods = [], settings) => calculateTaikoDifficulty(beatmap, mods, undefined, settings),
}

const catchCalculator: DifficultyCalculator<CatchDifficultyAttributes> = {
  mode: 'catch',
  version: CATCH_DIFFICULTY_VERSION,
  calculate: (beatmap, mods = [], settings) => calculateCatchDifficulty(beatmap, mods, undefined, settings),
}

const maniaCalculator: DifficultyCalculator<ManiaDifficultyAttributes> = {
  mode: 'mania',
  version: MANIA_DIFFICULTY_VERSION,
  calculate: (beatmap, mods = [], settings) => calculateManiaDifficulty(beatmap, mods, undefined, settings),
}

const REGISTRY: Partial<Record<RulesetId, DifficultyCalculator>> = {
  osu: osuCalculator,
  taiko: taikoCalculator,
  catch: catchCalculator,
  mania: maniaCalculator,
}

/** 唯一构造点：不得在别处 `new` 具体的难度计算器实现。 */
export function getDifficultyCalculator(mode: RulesetId): DifficultyCalculator {
  const calculator = REGISTRY[mode]
  if (!calculator) throw new Error(`no difficulty calculator registered for mode "${mode}" yet`)
  return calculator
}
