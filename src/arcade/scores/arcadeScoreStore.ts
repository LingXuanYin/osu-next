// #160: arcade scores live in their own IndexedDB databases, physically apart from the official ones
// (`osu-web-scores` / `osu-web-scores-replays`, `src/scores/scoreStore.ts`). Records carry `arcade` (the arcade mode) and
// `mode` stores the source mode, so `(beatmapMd5, mode)` still names the difficulty row of song select. Official records
// never have `arcade`, and the official `scoresOfDifficulty` drops any record that has it as a second guard.
// `saveScore`, `listAllScores`, `getReplay`, `deleteScore(s)` and the leaderboard are reused as-is on this store.

import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'
import type { Replay } from '../../replay/types.ts'
import { createScoreStore, scoreStore, type ScoreStore } from '../../scores/scoreStore.ts'
import type { StoredScoreRecord } from '../../scores/types.ts'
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
