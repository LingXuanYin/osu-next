import type { Beatmap } from '../beatmap/types.ts'
import type { DifficultyAttributes } from '../difficulty/types.ts'
import { calculateDifficulty } from '../difficulty/workerClient.ts'

/** mania 的满分连击：与 `ManiaRuleset` 同口径，长条头尾各一次判定，其余物件各一次。 */
export function maniaAchievableCombo(beatmap: Beatmap): number {
  let combo = 0
  for (const object of beatmap.hitObjects) combo += object.kind === 'maniaHold' ? 2 : 1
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
