// #160: arcade scores live in their own IndexedDB databases, physically apart from the official ones
// (`osu-web-scores` / `osu-web-scores-replays`, `src/scores/scoreStore.ts`). Records carry `arcade` (the arcade mode) and
// `mode` stores the source mode, so `(beatmapMd5, mode)` still names the difficulty row of song select. Official records
// never have `arcade`, and the official `scoresOfDifficulty` drops any record that has it as a second guard.
// `saveScore`, `listAllScores`, `getReplay`, `deleteScore(s)` and the leaderboard are reused as-is on this store.

import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'
import type { Replay } from '../../replay/types.ts'
import { createScoreStore, deleteAllScores, scoreStore, type ScoreStore } from '../../scores/scoreStore.ts'
import type { StoredScoreRecord } from '../../scores/types.ts'
import { scoresOfDifficulty } from '../../scores/scoresOfDifficulty.ts'
import type { RulesetId } from '../../beatmap/types.ts'
import { createIdbStore } from '../../storage/kvStore.ts'
import type { ArcadeModeId } from '../core/types.ts'

export const arcadeScoreStore: ScoreStore = createScoreStore(
  createIdbStore<StoredScoreRecord>('osu-web-arcade-scores', 'records'),
  createIdbStore<Replay>('osu-web-arcade-replays', 'replays'),
)

/** Arcade leaderboard of one difficulty: same beatmap hash (which already fixes the source mode), same arcade mode. */
export function arcadeScoresOfDifficulty(allScores: readonly StoredScoreRecord[], difficulty: { beatmapMd5: string; arcade: ArcadeModeId }): StoredScoreRecord[] {
  return allScores.filter((score) => score.beatmapMd5 === difficulty.beatmapMd5 && score.arcade === difficulty.arcade)
}

/** Which store a play mode reads and writes. Injectable stores are for tests. */
export function scoreStoreFor(playMode: PlayModeId, stores: { official: ScoreStore; arcade: ScoreStore } = { official: scoreStore, arcade: arcadeScoreStore }): ScoreStore {
  return isArcadeMode(playMode) ? stores.arcade : stores.official
}

/**
 * Leaderboard of one difficulty row for a play mode: the official filter (same hash, same mode, no `arcade`) for official
 * modes, the arcade filter for arcade modes. Every leaderboard reader (song select, gameplay history, results context) goes
 * through this so an arcade board can never list official scores and the other way round.
 */
export function scoresOfDifficultyFor(
  playMode: PlayModeId,
  allScores: readonly StoredScoreRecord[],
  difficulty: { beatmapMd5: string; mode: RulesetId },
): StoredScoreRecord[] {
  return isArcadeMode(playMode) ? arcadeScoresOfDifficulty(allScores, { beatmapMd5: difficulty.beatmapMd5, arcade: playMode }) : scoresOfDifficulty(allScores, difficulty)
}

/** The `arcade` field a record of this play mode carries: present only for arcade modes (official records never have it). */
export function arcadeFieldOf(playMode: PlayModeId): { arcade?: ArcadeModeId } {
  return isArcadeMode(playMode) ? { arcade: playMode } : {}
}

/** Settings, "delete all scores": both stores are emptied. Resolves `true` when either had any record. */
export async function deleteAllScoresOfEveryMode(stores: { official: ScoreStore; arcade: ScoreStore } = { official: scoreStore, arcade: arcadeScoreStore }): Promise<boolean> {
  const official = await deleteAllScores(stores.official)
  const arcade = await deleteAllScores(stores.arcade)
  return official || arcade
}
