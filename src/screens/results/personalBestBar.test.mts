// #17 PR-B：个人最佳增量条的状态与位置。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { personalBestBar } from './personalBestBar.ts'

const base = { totalScore: 862_410, previousBest: 818_900, personalBest: true, hasFailed: false, known: true }

test('刷新最佳：底段到原最佳、增量从原最佳到本局，差值是本局 − 原最佳', () => {
  const b = personalBestBar(base)
  assert.equal(b.state, 'new-best')
  assert.equal(b.currentAt, 0.86241)
  assert.equal(b.bestAt, 0.8189)
  assert.equal(b.delta, 43_510)
})

test('没超过：状态 below，差值为负；同分：equal（以 buildScoreContext 的个人最佳判定为准）', () => {
  const below = personalBestBar({ ...base, totalScore: 700_000, personalBest: false })
  assert.equal(below.state, 'below')
  assert.equal(below.delta, -118_900)
  assert.ok(below.bestAt! > below.currentAt)
  assert.equal(personalBestBar({ ...base, totalScore: 818_900, personalBest: false }).state, 'equal')
})

test('第一条成绩：整条是本局，没有原最佳', () => {
  const b = personalBestBar({ ...base, previousBest: null })
  assert.equal(b.state, 'first')
  assert.equal(b.bestAt, null)
  assert.equal(b.delta, null)
})

test('失败的局与不知道的情形：不比较', () => {
  assert.equal(personalBestBar({ ...base, hasFailed: true }).state, 'failed')
  assert.equal(personalBestBar({ ...base, hasFailed: true }).delta, null)
  const unknown = personalBestBar({ ...base, known: false })
  assert.equal(unknown.state, 'unknown')
  assert.equal(unknown.bestAt, null)
})

test('超过一百万（经典计分、加分 mod）时尺子放大，位置不越过 1；负数与 NaN 当 0', () => {
  const b = personalBestBar({ ...base, totalScore: 1_250_000, previousBest: 1_000_000 })
  assert.equal(b.currentAt, 1)
  assert.equal(b.bestAt, 0.8)
  assert.equal(personalBestBar({ ...base, totalScore: Number.NaN }).currentAt, 0)
  assert.equal(personalBestBar({ ...base, totalScore: -5, previousBest: null }).currentAt, 0)
})
