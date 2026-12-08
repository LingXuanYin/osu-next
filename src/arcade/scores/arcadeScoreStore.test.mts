// #160 S1: score isolation. Two in-memory stores stand for the official and the arcade IndexedDB databases.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Replay } from '../../replay/types.ts'
import { arcadeScoreStore, arcadeScoresOfDifficulty, scoreStoreFor } from './arcadeScoreStore.ts'
import { createScoreStore, listAllScores, saveScore, scoreStore, type SaveScoreInput, type ScoreStore } from '../../scores/scoreStore.ts'
import { scoresOfDifficulty } from '../../scores/scoresOfDifficulty.ts'
import type { StoredScoreRecord } from '../../scores/types.ts'
import type { KvStore } from '../../storage/kvStore.ts'
import { ScoreRank } from '../../scoring/rank.ts'

function memory<T>(): KvStore<T> {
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

function stores(): { official: ScoreStore; arcade: ScoreStore } {
  return { official: createScoreStore(memory<StoredScoreRecord>(), memory<Replay>()), arcade: createScoreStore(memory<StoredScoreRecord>(), memory<Replay>()) }
}

function input(over: Partial<SaveScoreInput>): SaveScoreInput {
  return {
    beatmapMd5: 'md5-a',
    mode: 'osu',
    title: 'T',
    artist: 'A',
    version: 'V',
    totalScore: 1,
    accuracy: 1,
    highestCombo: 1,
    rank: ScoreRank.X,
    mods: [],
    replay: { formatVersion: 2, mode: 'osu', mods: [], frames: [] },
    now: () => 0,
    ...over,
  }
}

test('an arcade score lands only in the arcade store; the official list and leaderboard never see it', async () => {
  const s = stores()
  const arcade = await saveScore(scoreStoreFor('trace', s), input({ arcade: 'trace', replay: { formatVersion: 2, mode: 'trace', mods: [], converterVersion: 1, frames: [] } }))
  const official = await saveScore(scoreStoreFor('osu', s), input({}))
  assert.equal(arcade.arcade, 'trace')
  assert.equal(arcade.mode, 'osu', 'arcade records keep the source mode')
  assert.equal('arcade' in official, false, 'official records never get the field')
  const officialAll = await listAllScores(s.official)
  assert.deepEqual(officialAll.map((r) => r.id), [official.id])
  assert.deepEqual(scoresOfDifficulty(officialAll, { beatmapMd5: 'md5-a', mode: 'osu' }).map((r) => r.id), [official.id])
  const arcadeAll = await listAllScores(s.arcade)
  assert.deepEqual(arcadeScoresOfDifficulty(arcadeAll, { beatmapMd5: 'md5-a', arcade: 'trace' }).map((r) => r.id), [arcade.id])
  assert.deepEqual(arcadeScoresOfDifficulty(arcadeAll, { beatmapMd5: 'md5-a', arcade: 'dash' }), [])
})

test('even when the two arrays get mixed, the official filter drops arcade records and the arcade filter drops official ones', async () => {
  const s = stores()
  await saveScore(s.arcade, input({ arcade: 'dash' }))
  await saveScore(s.official, input({}))
  const mixed = [...(await listAllScores(s.official)), ...(await listAllScores(s.arcade))]
  assert.equal(mixed.length, 2)
  assert.ok(scoresOfDifficulty(mixed, { beatmapMd5: 'md5-a', mode: 'osu' }).every((r) => r.arcade === undefined))
  assert.equal(scoresOfDifficulty(mixed, { beatmapMd5: 'md5-a', mode: 'osu' }).length, 1)
  assert.ok(arcadeScoresOfDifficulty(mixed, { beatmapMd5: 'md5-a', arcade: 'dash' }).every((r) => r.arcade === 'dash'))
  assert.equal(arcadeScoresOfDifficulty(mixed, { beatmapMd5: 'md5-a', arcade: 'dash' }).length, 1)
})

test('scoreStoreFor: the four official modes use the official store, the four arcade modes the arcade one', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) assert.equal(scoreStoreFor(mode), scoreStore, mode)
  for (const mode of ['trace', 'dash', 'scanline', 'bounce'] as const) assert.equal(scoreStoreFor(mode), arcadeScoreStore, mode)
  assert.notEqual(arcadeScoreStore, scoreStore)
  assert.notEqual(arcadeScoreStore.records, scoreStore.records)
  assert.notEqual(arcadeScoreStore.replays, scoreStore.replays)
})

test('#160 S2: "delete all scores" empties both stores', async () => {
  const { deleteAllScoresOfEveryMode } = await import('./arcadeScoreStore.ts')
  const s = stores()
  await saveScore(s.official, input({}))
  await saveScore(s.arcade, input({ arcade: 'trace' }))
  assert.equal(await deleteAllScoresOfEveryMode(s), true)
  assert.deepEqual(await listAllScores(s.official), [])
  assert.deepEqual(await listAllScores(s.arcade), [])
  assert.equal(await deleteAllScoresOfEveryMode(s), false)
})

test('#160 S2: an arcade record carries `arcade`, an official one never does', async () => {
  const { arcadeFieldOf } = await import('./arcadeScoreStore.ts')
  assert.deepEqual(arcadeFieldOf('dash'), { arcade: 'dash' })
  assert.deepEqual(arcadeFieldOf('osu'), {})
  assert.equal('arcade' in arcadeFieldOf('mania'), false)
})
