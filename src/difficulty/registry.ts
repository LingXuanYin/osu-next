// 难度计算器注册表：`mode → DifficultyCalculator`，唯一构造点。13 号票（taiko/catch/mania）落地后
// 在这里补上另外三个模式；本票只注册 osu!。

import type { DifficultyCalculator, RulesetId } from './types.ts'
import { calculateOsuDifficulty, OSU_DIFFICULTY_VERSION, type OsuDifficultyAttributes } from './osu/calculator.ts'

const osuCalculator: DifficultyCalculator<OsuDifficultyAttributes> = {
  mode: 'osu',
  version: OSU_DIFFICULTY_VERSION,
  calculate: (beatmap, mods = []) => calculateOsuDifficulty(beatmap, mods),
}

const REGISTRY: Partial<Record<RulesetId, DifficultyCalculator>> = {
  osu: osuCalculator,
}

/** 唯一构造点：不得在别处 `new` 具体的难度计算器实现。 */
export function getDifficultyCalculator(mode: RulesetId): DifficultyCalculator {
  const calculator = REGISTRY[mode]
  if (!calculator) throw new Error(`no difficulty calculator registered for mode "${mode}" yet`)
  return calculator
}
