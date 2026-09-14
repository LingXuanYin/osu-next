import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sortScores } from './scoreSort.ts'
import type { StoredScoreRecord } from './types.ts'
import { ScoreRank } from '../scoring/rank.ts'

function makeRecord(id: string, totalScore: number, playedAt: number): StoredScoreRecord {
  return {
    id,
    beatmapMd5: 'md5',
    mode: 'osu',
    title: 'T',
    artist: 'A',
    version: 'V',
    totalScore,
    accuracy: 1,
    highestCombo: 1,
    rank: ScoreRank.X,
    mods: [],
    playedAt,
  }
}

test('sortScores(date): 更晚打完的排前面', () => {
  const a = makeRecord('a', 500000, 1000)
  const b = makeRecord('b', 900000, 3000)
  const c = makeRecord('c', 100000, 2000)
  const sorted = sortScores([a, b, c], 'date')
  assert.deepEqual(
    sorted.map((s) => s.id),
    ['b', 'c', 'a'],
  )
})

test('sortScores(score): 分数更高的排前面，分数相同按更晚日期兜底', () => {
  const a = makeRecord('a', 900000, 1000)
  const b = makeRecord('b', 900000, 5000)
  const c = makeRecord('c', 500000, 9999)
  const sorted = sortScores([a, b, c], 'score')
  assert.deepEqual(
    sorted.map((s) => s.id),
    ['b', 'a', 'c'],
  )
})

test('sortScores: 不修改原数组（纯函数）', () => {
  const a = makeRecord('a', 1, 1)
  const b = makeRecord('b', 2, 2)
  const input = [a, b]
  const sorted = sortScores(input, 'score')
  assert.notEqual(sorted, input)
  assert.deepEqual(input, [a, b])
})
