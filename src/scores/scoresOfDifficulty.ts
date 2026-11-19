
import type { RulesetId } from '../beatmap/types.ts'
import type { StoredScoreRecord } from './types.ts'

export function scoresOfDifficulty(
  allScores: readonly StoredScoreRecord[],
  difficulty: { beatmapMd5: string; mode: RulesetId },
): StoredScoreRecord[] {
  return allScores.filter((score) => score.beatmapMd5 === difficulty.beatmapMd5 && score.mode === difficulty.mode)
}
