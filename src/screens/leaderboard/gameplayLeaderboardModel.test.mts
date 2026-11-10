// 40：游玩内实时排行榜的数据模型。预期值都是手算的字面值（官方 `SoloGameplayLeaderboardProvider.cs` 的排序规则、名次规则、
// 每 1000 ms 重排一次），不 import 被测模块里的常量去推算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createGameplayLeaderboard, type LeaderboardHistoryScore } from './gameplayLeaderboardModel.ts'

function past(id: string, totalScore: number, playedAt: number): LeaderboardHistoryScore {
  return { id, totalScore, accuracy: 0.9, highestCombo: 100, playedAt }
}

const ZERO = { totalScore: 0, accuracy: 1, highestCombo: 0 }

test('开局：历史成绩按总分从高到低，本局排在最后，名次 = 下标 + 1', () => {
  const board = createGameplayLeaderboard(0)
  board.setHistory([past('b', 700_000, 2000), past('a', 900_000, 1000), past('c', 500_000, 3000)], 0)
  board.update(ZERO, 0)
  const rows = board.rows()
  assert.deepEqual(rows.map((r) => r.id), ['a', 'b', 'c', 'tracked'])
  assert.deepEqual(rows.map((r) => r.position), [1, 2, 3, 4])
  assert.deepEqual(rows.map((r) => r.tracked), [false, false, false, true])
})

test('没有历史成绩：只有本局一行，名次 1', () => {
  const board = createGameplayLeaderboard(0)
  board.update(ZERO, 0)
  assert.equal(board.rows().length, 1)
  assert.equal(board.rows()[0]!.id, 'tracked')
  assert.equal(board.rows()[0]!.position, 1)
})

test('平分：本局排在已有成绩之后；已有成绩之间早打的在前', () => {
  const board = createGameplayLeaderboard(0)
  board.setHistory([past('late', 700_000, 5000), past('early', 700_000, 1000)], 0)
  board.update({ totalScore: 700_000, accuracy: 1, highestCombo: 10 }, 0)
  assert.deepEqual(board.rows().map((r) => r.id), ['early', 'late', 'tracked'])
  assert.deepEqual(board.rows().map((r) => r.position), [1, 2, 3])
})

test('每 1000 ms 重排一次：分数读数马上变，名次与顺序要等到下一个整秒', () => {
  const board = createGameplayLeaderboard(0)
  board.setHistory([past('a', 900_000, 1000), past('b', 700_000, 2000)], 0)
  board.update(ZERO, 0)
  assert.deepEqual(board.rows().map((r) => r.id), ['a', 'b', 'tracked'])

  const climbed = { totalScore: 800_000, accuracy: 1, highestCombo: 50 }
  board.update(climbed, 300)
  // 读数是活的……
  assert.equal(board.rows().find((r) => r.tracked)!.totalScore, 800_000)
  // ……顺序与名次还是上一次重排的结果。
  assert.deepEqual(board.rows().map((r) => r.id), ['a', 'b', 'tracked'])
  assert.deepEqual(board.rows().map((r) => r.position), [1, 2, 3])

  board.update(climbed, 999)
  assert.deepEqual(board.rows().map((r) => r.id), ['a', 'b', 'tracked'])

  board.update(climbed, 1000)
  assert.deepEqual(board.rows().map((r) => r.id), ['a', 'tracked', 'b'])
  assert.deepEqual(board.rows().map((r) => r.position), [1, 2, 3])
})

test('整秒那一刻之后才变的分数，要等再下一个整秒', () => {
  const board = createGameplayLeaderboard(0)
  board.setHistory([past('a', 900_000, 1000)], 0)
  board.update(ZERO, 0)
  const climbed = { totalScore: 950_000, accuracy: 1, highestCombo: 50 }
  board.update(climbed, 1001)
  assert.deepEqual(board.rows().map((r) => r.id), ['a', 'tracked'])
  board.update(climbed, 1999)
  assert.deepEqual(board.rows().map((r) => r.id), ['a', 'tracked'])
  board.update(climbed, 2000)
  assert.deepEqual(board.rows().map((r) => r.id), ['tracked', 'a'])
  assert.deepEqual(board.rows().map((r) => r.position), [1, 2])
})

test('帧间隔很稀（一次跳过好几个整秒）：只按跳过之前的分数排一次，新分数等再下一个整秒', () => {
  const board = createGameplayLeaderboard(0)
  board.setHistory([past('a', 900_000, 1000)], 0)
  board.update(ZERO, 0)
  const climbed = { totalScore: 950_000, accuracy: 1, highestCombo: 50 }
  board.update(climbed, 3500)
  assert.deepEqual(board.rows().map((r) => r.id), ['a', 'tracked'])
  board.update(climbed, 4000)
  assert.deepEqual(board.rows().map((r) => r.id), ['tracked', 'a'])
})

test('历史成绩换了（官方 Scores 集合变化 → 清空重建 + 重排）：立刻重排，不等整秒', () => {
  const board = createGameplayLeaderboard(0)
  board.update({ totalScore: 600_000, accuracy: 1, highestCombo: 50 }, 0)
  board.setHistory([past('a', 900_000, 1000), past('b', 500_000, 2000)], 400)
  assert.deepEqual(board.rows().map((r) => r.id), ['a', 'tracked', 'b'])
  assert.deepEqual(board.rows().map((r) => r.position), [1, 2, 3])
})
