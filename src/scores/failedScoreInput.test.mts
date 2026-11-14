// 21b-2 号票：保存失败的一局时写进成绩库的那份输入。等级恒为 F（Q5：官方失败局的等级恒为 F，`ScoreProcessor.cs:510` 的 `FailScore`），
// 不看 `state.rank`——失败局的计算等级是按准确率算的，保存下来必须是 F，选歌页的本地成绩才显示 F。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScoreStore, getReplay, listAllScores, saveScore } from './scoreStore.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { StoredScoreRecord } from './types.ts'
import type { Replay } from '../replay/types.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { HitResult } from '../scoring/hitResult.ts'
import { failedScoreInput } from './failedScoreInput.ts'

function makeMemoryStore<T>(): KvStore<T> {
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

const REPLAY: Replay = { formatVersion: 1, mode: 'taiko', mods: ['DT'], frames: [{ timeMs: 900, action: { timeMs: 900, kind: 'down' } }] }

test('失败局入库的输入：等级恒为 F，即使 state.rank 按准确率算出来是 B；带回放、mods、分数、准确率、最大连击与游玩时间', () => {
  const input = failedScoreInput({
    beatmapMd5: 'md5-fail',
    beatmap: { general: { mode: 'taiko' }, metadata: { title: 'Song', artist: 'Artist', version: 'Hard' } },
    mods: ['DT'],
    state: { totalScore: 4321, accuracy: 0.87, highestCombo: 12, rank: ScoreRank.B },
    replay: REPLAY,
    playedAt: 1_700_000_000_000,
  })
  assert.equal(input.rank, ScoreRank.F)
  assert.equal(input.beatmapMd5, 'md5-fail')
  assert.equal(input.mode, 'taiko')
  assert.equal(input.title, 'Song')
  assert.equal(input.artist, 'Artist')
  assert.equal(input.version, 'Hard')
  assert.equal(input.totalScore, 4321)
  assert.equal(input.accuracy, 0.87)
  assert.equal(input.highestCombo, 12)
  assert.deepEqual(input.mods, ['DT'])
  assert.equal(input.replay, REPLAY)
  assert.equal(input.now?.(), 1_700_000_000_000)
})

// 48o：失败局保存下来的成绩也带判定计数（与通过局的入库口径相同）。
test('失败局入库的输入带判定计数与满数；state 里没有时不带（旧形状）', () => {
  const base = {
    beatmapMd5: 'm',
    beatmap: { general: { mode: 'osu' as const }, metadata: { title: 't', artist: 'a', version: 'v' } },
    mods: [],
    replay: REPLAY,
    playedAt: 1,
  }
  const counts = new Map([[HitResult.Great, 4], [HitResult.Miss, 3]])
  const maximum = new Map([[HitResult.Great, 12]])
  const withCounts = failedScoreInput({ ...base, state: { totalScore: 1, accuracy: 0.5, highestCombo: 2, rank: ScoreRank.D, scoreResultCounts: counts, maximumResultCounts: maximum } })
  assert.equal(withCounts.scoreResultCounts, counts)
  assert.equal(withCounts.maximumResultCounts, maximum)
  const without = failedScoreInput({ ...base, state: { totalScore: 1, accuracy: 0.5, highestCombo: 2, rank: ScoreRank.D } })
  assert.equal(without.scoreResultCounts, undefined)
})

test('mods 是原生数组的副本（`$state` 的 Proxy 数组进 IndexedDB 会 DataCloneError，同 App.svelte 的 handleFinish）', () => {
  const live = ['HD']
  const input = failedScoreInput({
    beatmapMd5: 'm',
    beatmap: { general: { mode: 'osu' }, metadata: { title: 't', artist: 'a', version: 'v' } },
    mods: live,
    state: { totalScore: 0, accuracy: 0, highestCombo: 0, rank: ScoreRank.D },
    replay: REPLAY,
    playedAt: 1,
  })
  assert.notEqual(input.mods, live)
  assert.deepEqual(input.mods, ['HD'])
})

test('走 saveScore 之后：库里恰有一条，等级 F，带回放与 mods', async () => {
  const records = makeMemoryStore<StoredScoreRecord>()
  const store = createScoreStore(records, makeMemoryStore<Replay>())
  const saved = await saveScore(
    store,
    failedScoreInput({
      beatmapMd5: 'md5-fail',
      beatmap: { general: { mode: 'taiko' }, metadata: { title: 'Song', artist: 'Artist', version: 'Hard' } },
      mods: ['DT'],
      state: { totalScore: 4321, accuracy: 0.87, highestCombo: 12, rank: ScoreRank.B },
      replay: REPLAY,
      playedAt: 5,
    }),
  )
  const all = await listAllScores(store)
  assert.equal(all.length, 1)
  assert.equal(all[0]!.rank, ScoreRank.F)
  assert.deepEqual(all[0]!.mods, ['DT'])
  assert.equal(all[0]!.playedAt, 5)
  assert.deepEqual(await getReplay(store, saved.id), REPLAY)
})
