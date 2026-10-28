import type { Beatmap } from '../beatmap/types.ts'
import type { DifficultyAttributes } from '../difficulty/types.ts'
import { calculateDifficulty } from '../difficulty/workerClient.ts'
import { toColumnObjects } from '../modes/mania/columnObjects.ts'
import { effectiveTotalColumnsFromCircleSize } from '../modes/mania/columns.ts'

/**
 * mania 的满分连击：与 `ManiaRuleset.totalCount` 同口径——转谱后的每个长条头尾各一次判定，单点一次。
 * 列数只决定列号、不影响物件个数，这里传的列数与 `ManiaRuleset` 同一个函数算出（`effectiveTotalColumnsFromCircleSize`）。
 */
export function maniaAchievableCombo(beatmap: Beatmap): number {
  let combo = 0
  for (const object of toColumnObjects(beatmap, effectiveTotalColumnsFromCircleSize(beatmap.difficulty.circleSize))) {
    combo += object.kind === 'hold' ? 2 : 1
  }
  return combo
}

export type DifficultyCalculate = (beatmap: Beatmap, mode: Beatmap['general']['mode'], mods: readonly string[]) => Promise<DifficultyAttributes>

/** 一份谱面按其自身模式可达到的最大连击（官方 `GetMaximumAchievableCombo()` 的本站等价）。 */
export async function achievableMaxCombo(beatmap: Beatmap, calculate: DifficultyCalculate = calculateDifficulty): Promise<number> {
  const mode = beatmap.general.mode
  if (mode === 'mania') return maniaAchievableCombo(beatmap)
  const attributes = await calculate(beatmap, mode, [])
  return attributes.maxCombo
}
