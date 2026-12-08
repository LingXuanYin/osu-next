// 40：游玩排行榜的历史成绩来源。官方 `SoloGameplayLeaderboardProvider` 取的是 `LeaderboardManager.Scores`——也就是选歌页当前那份排行榜
// （`SoloGameplayLeaderboardProvider.cs`，`pinned-b11b274d`）。本项目选歌页那份由 `scoresOfDifficulty`（同 md5、同模式，照官方
// `LeaderboardManager.cs:74-81`）加 `filterScoresBySelectedMods`（Selected Mods 开关）得出，这里从开局入口（集合、难度文件名、本局 mods）
// 用同一批函数再算一遍，清单与选歌页给出的一致；每次开局现读，所以打完一局点「重试」时，刚存下的那一条已经在里面。

import type { KvStore } from '../storage/kvStore.ts'
import type { StoredBeatmapSetMeta } from '../storage/library.ts'
import { listAllScores, type ScoreStore } from './scoreStore.ts'
import { scoresOfDifficultyFor } from '../arcade/scores/arcadeScoreStore.ts'
import type { PlayModeId } from '../modes/playMode.ts'
import { filterScoresBySelectedMods } from './scoreModFilter.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting } from '../settings/store.ts'
import type { StoredScoreRecord } from './types.ts'

export interface LeaderboardHistoryDeps {
  scores: ScoreStore
  /** 只按 id 读一集的 meta（#87：开局经 `setSource`，漫游缓存里的那一集也读得到）。 */
  library: Pick<KvStore<StoredBeatmapSetMeta>, 'get'>
}

export async function loadLeaderboardHistory(
  deps: LeaderboardHistoryDeps,
  input: { setId: string; difficultyFilename: string; mods: readonly string[]; playMode?: PlayModeId },
): Promise<StoredScoreRecord[]> {
  const [meta, allScores] = await Promise.all([deps.library.get(input.setId), listAllScores(deps.scores)])
  const filterBySelectedMods = getSetting(SETTINGS_SCHEMA.selectedModsFilter)
  const diff = meta?.sets.find((d) => d.difficultyFilename === input.difficultyFilename)
  if (!diff) return []
  // #160: an arcade run lists its own arcade board (`deps.scores` is then the arcade store); official runs are unchanged.
  const listed = scoresOfDifficultyFor(input.playMode ?? diff.mode, allScores, diff)
  return filterBySelectedMods ? filterScoresBySelectedMods(listed, input.mods) : listed
}
