// 本地榜列哪些成绩——官方 `LeaderboardManager.cs:74-81` 的口径：成绩记的谱面哈希等于这张难度现在的哈希、同一模式。
// 打在旧版本上的成绩（标题 / 艺术家 / 难度名都一样，只有 md5 不同）不列出，记录本身不动。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../scoring/rank.ts'
import type { StoredScoreRecord } from './types.ts'
import { scoresOfDifficulty } from './scoresOfDifficulty.ts'

function record(id: string, over: Partial<StoredScoreRecord> = {}): StoredScoreRecord {
  return { id, beatmapMd5: 'md5-now', mode: 'osu', title: 'Song', artist: 'Artist', version: 'Hard', totalScore: 1, accuracy: 1, highestCombo: 1, rank: ScoreRank.A, mods: [], playedAt: 1, ...over }
}

const HARD_NOW = { beatmapMd5: 'md5-now', mode: 'osu' as const }

test('同 md5、同模式的成绩列出', () => {
  const listed = scoresOfDifficulty([record('a'), record('b')], HARD_NOW)
  assert.deepEqual(
    listed.map((s) => s.id),
    ['a', 'b'],
  )
})

test('标题 / 艺术家 / 难度名都相同、只有 md5 不同的旧版本成绩不列出', () => {
  const listed = scoresOfDifficulty([record('now'), record('old-version', { beatmapMd5: 'md5-before-reimport' })], HARD_NOW)
  assert.deepEqual(
    listed.map((s) => s.id),
    ['now'],
  )
})

test('同 md5、不同模式（转谱）的成绩不列出', () => {
  const listed = scoresOfDifficulty([record('std'), record('taiko-convert', { mode: 'taiko' })], HARD_NOW)
  assert.deepEqual(
    listed.map((s) => s.id),
    ['std'],
  )
})

test('保持入参顺序，不改入参', () => {
  const input = [record('c'), record('other', { beatmapMd5: 'md5-other' }), record('a'), record('b')]
  const snapshot = structuredClone(input)
  const listed = scoresOfDifficulty(input, HARD_NOW)
  assert.deepEqual(
    listed.map((s) => s.id),
    ['c', 'a', 'b'],
  )
  assert.deepEqual(input, snapshot)
  assert.notEqual(listed, input)
})
