import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KvStore } from '../storage/kvStore.ts'
import { createScoreStore, saveScore, listAllScores, getReplay, deleteScore, deleteScores, type ScoreStore } from './scoreStore.ts'
import type { StoredScoreRecord } from './types.ts'
import type { Replay } from '../replay/types.ts'
import { ScoreRank } from '../scoring/rank.ts'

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
