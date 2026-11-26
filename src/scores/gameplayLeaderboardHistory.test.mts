// 40：游玩排行榜的历史成绩 = 选歌页那份排行榜（同一批纯函数：同 md5、同模式的成绩（官方 `LeaderboardManager.cs:74-81`），再按 Selected Mods 开关过滤）。
// 这里从开局入口（setId + 难度文件名 + 本局 mods）出发，用内存仓库验这份清单与选歌页给出的一致。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KvStore } from '../storage/kvStore.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import { createScoreStore, type ScoreStore } from './scoreStore.ts'
import { ScoreRank } from '../scoring/rank.ts'
import type { StoredScoreRecord } from './types.ts'
import type { Replay } from '../replay/types.ts'
import { loadLeaderboardHistory } from './gameplayLeaderboardHistory.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'

function memoryStore<T>(): KvStore<T> {
  const map = new Map<string, T>()
  return {
    get: async (key) => map.get(key),
    set: async (key, value) => {
      map.set(key, value)
    },
    del: async (key) => {
      map.delete(key)
    },
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
}

function difficulty(filename: string, version: string, beatmapMd5: string): StoredDifficultyMeta {
  return { difficultyFilename: filename, title: 'Song', artist: 'Artist', version, mode: 'osu', beatmapMd5 } as StoredDifficultyMeta
}

function setMeta(id: string, sets: StoredDifficultyMeta[]): StoredBeatmapSetMeta {
  return { id, addedAt: 0, filename: `${id}.osz`, contentHash: `hash-${id}`, sets }
}

function record(id: string, over: Partial<StoredScoreRecord>): StoredScoreRecord {
  return { id, beatmapMd5: 'md5-hard', mode: 'osu', title: 'Song', artist: 'Artist', version: 'Hard', totalScore: 1, accuracy: 1, highestCombo: 1, rank: ScoreRank.A, mods: [], playedAt: 1, ...over }
}

async function world(options: { scores: StoredScoreRecord[]; sets: StoredBeatmapSetMeta[]; modsFilter?: boolean }) {
  resetSettingsStoreForTest()
  const scores: ScoreStore = createScoreStore(memoryStore<StoredScoreRecord>(), memoryStore<Replay>())
  for (const s of options.scores) await scores.records.set(s.id, s)
  const library = memoryStore<StoredBeatmapSetMeta>()
  for (const s of options.sets) await library.set(s.id, s)
  // 51 R2（P2-45）：Selected Mods 开关的来源是设置键 `selectedModsFilter`，不再有独立的存储。
  if (options.modsFilter !== undefined) setSetting(SETTINGS_SCHEMA.selectedModsFilter, options.modsFilter)
  return { scores, library }
}

const HARD = difficulty('hard.osu', 'Hard', 'md5-hard')
const EASY = difficulty('easy.osu', 'Easy', 'md5-easy')
const idsOf = (list: readonly StoredScoreRecord[]): string[] => list.map((s) => s.id).sort()

test('只取这份难度的成绩：别的难度、别的歌的不进来', async () => {
  const deps = await world({
    sets: [setMeta('set1', [HARD, EASY])],
    scores: [record('hard-1', {}), record('hard-2', {}), record('easy-1', { beatmapMd5: 'md5-easy', version: 'Easy' }), record('other-song', { title: 'Other', beatmapMd5: 'md5-other' })],
  })
  const history = await loadLeaderboardHistory(deps, { setId: 'set1', difficultyFilename: 'hard.osu', mods: [] })
  assert.deepEqual(idsOf(history), ['hard-1', 'hard-2'])
})

test('旧版本的成绩（标题 / 艺术家 / 难度名相同、md5 已不在库里）不进游玩排行榜，与选歌页一致', async () => {
  const deps = await world({ sets: [setMeta('set1', [HARD])], scores: [record('now', {}), record('replaced', { beatmapMd5: 'md5-gone' })] })
  const history = await loadLeaderboardHistory(deps, { setId: 'set1', difficultyFilename: 'hard.osu', mods: [] })
  assert.deepEqual(idsOf(history), ['now'])
})

test('Selected Mods 开关打开：只留 mods 集合与本局完全相等的；没选 mod 时只留无 mod 的', async () => {
  const scores = [record('nomod', {}), record('hd', { mods: ['HD'] }), record('hddt', { mods: ['HD', 'DT'] }), record('dthd', { mods: ['DT', 'HD'] })]
  const deps = await world({ sets: [setMeta('set1', [HARD])], scores, modsFilter: true })
  assert.deepEqual(idsOf(await loadLeaderboardHistory(deps, { setId: 'set1', difficultyFilename: 'hard.osu', mods: [] })), ['nomod'])
  assert.deepEqual(idsOf(await loadLeaderboardHistory(deps, { setId: 'set1', difficultyFilename: 'hard.osu', mods: ['HD', 'DT'] })), ['dthd', 'hddt'])
})

test('Selected Mods 开关没设过（官方默认关）：不按 mods 过滤', async () => {
  const deps = await world({ sets: [setMeta('set1', [HARD])], scores: [record('nomod', {}), record('hd', { mods: ['HD'] })] })
  assert.deepEqual(idsOf(await loadLeaderboardHistory(deps, { setId: 'set1', difficultyFilename: 'hard.osu', mods: ['DT'] })), ['hd', 'nomod'])
})

test('谱面库里找不到这个集合或难度：没有历史成绩，不抛', async () => {
  const deps = await world({ sets: [setMeta('set1', [HARD])], scores: [record('hard-1', {})] })
  assert.deepEqual(await loadLeaderboardHistory(deps, { setId: 'nope', difficultyFilename: 'hard.osu', mods: [] }), [])
  assert.deepEqual(await loadLeaderboardHistory(deps, { setId: 'set1', difficultyFilename: 'nope.osu', mods: [] }), [])
})
