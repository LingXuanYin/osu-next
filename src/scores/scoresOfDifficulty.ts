// 本地榜列哪些成绩（官方 `pinned-b11b274d` `Online/Leaderboards/LeaderboardManager.cs:74-81`）。
//
// 官方本地榜只取「成绩记的谱面哈希等于这张难度现在的哈希」且同一 ruleset 的成绩；打在本地已没有的版本上的成绩
// 不关联任何难度（`Scoring/ScoreInfo.cs:36-41`），榜上不出现，记录本身留在库里。
// 选歌页排行榜、「清该难度全部成绩」的目标集合、游玩排行榜的历史成绩三处共用这一个过滤。

import type { RulesetId } from '../beatmap/types.ts'
import type { StoredScoreRecord } from './types.ts'

export function scoresOfDifficulty(
  allScores: readonly StoredScoreRecord[],
  difficulty: { beatmapMd5: string; mode: RulesetId },
): StoredScoreRecord[] {
  // #160: `score.arcade === undefined` keeps arcade records out even if they ever get mixed into the official array.
  return allScores.filter((score) => score.beatmapMd5 === difficulty.beatmapMd5 && score.mode === difficulty.mode && score.arcade === undefined)
}
