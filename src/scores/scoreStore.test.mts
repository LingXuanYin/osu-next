import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KvStore } from '../storage/kvStore.ts'
import { createScoreStore, saveScore, listAllScores, getReplay, deleteScore, deleteScores, deleteAllScores, type ScoreStore } from './scoreStore.ts'
import type { StoredScoreRecord } from './types.ts'
import type { Replay } from '../replay/types.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { HitResult } from '../scoring/hitResult.ts'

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

function makeStore(): ScoreStore {
  return createScoreStore(makeMemoryStore<StoredScoreRecord>(), makeMemoryStore<Replay>())
}

const REPLAY: Replay = { formatVersion: 1, mode: 'osu', mods: [], frames: [{ timeMs: 0, action: { x: 1, y: 2, timeMs: 0, kind: 'move' } }] }

test('saveScore: 写入 record 与 replay，两者用同一个 id 关联', async () => {
  const store = makeStore()
  const record = await saveScore(store, {
    beatmapMd5: 'md5-1',
    mode: 'osu',
    title: 'T',
    artist: 'A',
    version: 'Normal',
    totalScore: 985420,
    accuracy: 0.9642,
    highestCombo: 300,
    rank: ScoreRank.A,
    mods: ['HD'],
    replay: REPLAY,
    now: () => 12345,
  })

  assert.equal(record.beatmapMd5, 'md5-1')
  assert.equal(record.playedAt, 12345)
  assert.ok(record.id.length > 0)

  const all = await listAllScores(store)
  assert.equal(all.length, 1)
  assert.deepEqual(all[0], record)

  const replay = await getReplay(store, record.id)
  assert.deepEqual(replay, REPLAY)
})

// 48o（所有者 2026-11-14 裁定 C）：新成绩照官方 `ScoreInfo.Statistics` / `MaximumStatistics` 存每种判定结果的计数；没给就不加字段（旧形状）。
test('saveScore: 新成绩记录带判定计数（statistics）与满数（maximumStatistics），名字作键；读回来原样', async () => {
  const store = makeStore()
  const record = await saveScore(store, {
    beatmapMd5: 'md5-1',
    mode: 'osu',
    title: 'T',
    artist: 'A',
    version: 'Normal',
    totalScore: 985420,
    accuracy: 0.9642,
    highestCombo: 300,
    rank: ScoreRank.A,
    mods: [],
    replay: REPLAY,
    scoreResultCounts: new Map([
      [HitResult.Great, 5],
      [HitResult.Ok, 1],
      [HitResult.Miss, 2],
    ]),
    maximumResultCounts: new Map([[HitResult.Great, 8]]),
    now: () => 1,
  })
  assert.deepEqual(record.statistics, { Great: 5, Ok: 1, Miss: 2 })
  assert.deepEqual(record.maximumStatistics, { Great: 8 })
  const [stored] = await listAllScores(store)
  assert.deepEqual(stored?.statistics, { Great: 5, Ok: 1, Miss: 2 })
  assert.deepEqual(stored?.maximumStatistics, { Great: 8 })
})

test('saveScore: 没给判定计数（旧调用方）：记录里没有这两个字段，形状同改动之前', async () => {
  const store = makeStore()
  const record = await saveScore(store, {
    beatmapMd5: 'md5-1',
    mode: 'osu',
    title: 'T',
    artist: 'A',
    version: 'Normal',
    totalScore: 1,
    accuracy: 1,
    highestCombo: 1,
    rank: ScoreRank.X,
    mods: [],
    replay: REPLAY,
  })
  assert.equal('statistics' in record, false)
  assert.equal('maximumStatistics' in record, false)
})

test('deleteScore: 同时删除 record 与 replay', async () => {
  const store = makeStore()
  const record = await saveScore(store, {
    beatmapMd5: 'md5-1',
    mode: 'osu',
    title: 'T',
    artist: 'A',
    version: 'Normal',
    totalScore: 1,
    accuracy: 1,
    highestCombo: 1,
    rank: ScoreRank.X,
    mods: [],
    replay: REPLAY,
  })

  await deleteScore(store, record.id)

  assert.deepEqual(await listAllScores(store), [])
  assert.equal(await getReplay(store, record.id), undefined)
})

test('deleteScores: 批量删除只影响指定 id', async () => {
  const store = makeStore()
  const a = await saveScore(store, {
    beatmapMd5: 'md5-a',
    mode: 'osu',
    title: 'A',
    artist: 'A',
    version: 'A',
    totalScore: 1,
    accuracy: 1,
    highestCombo: 1,
    rank: ScoreRank.X,
    mods: [],
    replay: REPLAY,
  })
  const b = await saveScore(store, {
    beatmapMd5: 'md5-b',
    mode: 'osu',
    title: 'B',
    artist: 'B',
    version: 'B',
    totalScore: 2,
    accuracy: 1,
    highestCombo: 1,
    rank: ScoreRank.X,
    mods: [],
    replay: REPLAY,
  })

  await deleteScores(store, [a.id])

  const remaining = await listAllScores(store)
  assert.deepEqual(
    remaining.map((s) => s.id),
    [b.id],
  )
})

test('deleteAllScores（300 设置页「删除全部成绩」）：成绩记录与回放都清空，之后列表为空、按 id 取回放也取不到', async () => {
  const store = makeStore()
  const a = await saveScore(store, {
    beatmapMd5: 'md5-a',
    mode: 'osu',
    title: 'A',
    artist: 'X',
    version: 'v',
    totalScore: 1,
    accuracy: 1,
    highestCombo: 1,
    rank: ScoreRank.X,
    mods: [],
    replay: REPLAY,
  })
  await saveScore(store, {
    beatmapMd5: 'md5-b',
    mode: 'osu',
    title: 'B',
    artist: 'X',
    version: 'v',
    totalScore: 2,
    accuracy: 1,
    highestCombo: 1,
    rank: ScoreRank.X,
    mods: [],
    replay: REPLAY,
  })

  await deleteAllScores(store)

  assert.deepEqual(await listAllScores(store), [])
  assert.deepEqual(await store.replays.keys(), [])
  assert.equal(await getReplay(store, a.id), undefined)
})

test('deleteAllScores：没有成绩时什么都不做，不报错，返回 false（给「没有可删」提示用）', async () => {
  const store = makeStore()
  assert.equal(await deleteAllScores(store), false)
  assert.deepEqual(await listAllScores(store), [])
})
