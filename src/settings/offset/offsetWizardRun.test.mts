// 09b 乙段：向导一次运行的状态（采样进度、何时结束、结果）。敲击分析本身（丢弃、预热、中位数、取整）在 `offsetWizard.test.mts`，
// 这里钉「运行中给什么、什么时候停、停在哪个终态」。期望值用 120 BPM 的拍表（首拍 2000 ms，间隔 500 ms，24 拍）手算：
// 拍 k 在 2000 + 500k；前 4 拍（k = 0..3）是预热；第 k 拍的 +e 敲击记成误差 e。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wizardRunState } from './offsetWizardRun.ts'
import { wizardBeatTimesMs } from './offsetWizard.ts'

const beats = wizardBeatTimesMs(24, 2000)
const beat = (k: number): number => 2000 + 500 * k
/** 对拍 k..k+n-1 各敲一次，都偏晚 e。 */
const tapsOn = (from: number, count: number, e: number): number[] => Array.from({ length: count }, (_, i) => beat(from + i) + e)

test('预热的敲击不计：拍 0..3 各敲一次，有效 0 次，仍在运行；最近一次的误差显示出来、标「未计入」', () => {
  const s = wizardRunState({ beatTimesMs: beats, tapTimesMs: tapsOn(0, 4, 10), readingMs: beat(3) + 60, currentOffsetMs: 0 })
  assert.equal(s.phase, 'running')
  if (s.phase !== 'running') return
  assert.equal(s.validTapCount, 0)
  assert.deepEqual(s.lastTap, { errorMs: 10, counted: false })
})

test('预热之后的敲击计入：拍 4..9 共 6 次 +10，有效 6 次，还在运行（没到 16 次、轨也没结束），最近一次标「已计入」', () => {
  const s = wizardRunState({ beatTimesMs: beats, tapTimesMs: tapsOn(4, 6, 10), readingMs: beat(9) + 60, currentOffsetMs: 0 })
  assert.equal(s.phase, 'running')
  if (s.phase !== 'running') return
  assert.equal(s.validTapCount, 6)
  assert.deepEqual(s.lastTap, { errorMs: 10, counted: true })
})

test('还没有任何敲击：运行中，有效 0 次，没有「最近一次」', () => {
  const s = wizardRunState({ beatTimesMs: beats, tapTimesMs: [], readingMs: 500, currentOffsetMs: 0 })
  assert.deepEqual(s, { phase: 'running', validTapCount: 0, lastTap: null })
})

test('采满 16 次立即结束：拍 4..19 各敲一次 +10，当前偏移 0 → 结果 −10（o′ = o − 中位数）；此刻轨还没放完', () => {
  const s = wizardRunState({ beatTimesMs: beats, tapTimesMs: tapsOn(4, 16, 10), readingMs: beat(19) + 20, currentOffsetMs: 0 })
  assert.equal(s.phase, 'done')
  if (s.phase !== 'done') return
  assert.equal(s.validTapCount, 16)
  assert.equal(s.medianErrorMs, 10)
  assert.equal(s.suggestedOffsetMs, -10)
})

test('结果以当前偏移为基准：当前偏移 20、敲击全部 +7 → 结果 13', () => {
  const s = wizardRunState({ beatTimesMs: beats, tapTimesMs: tapsOn(4, 16, 7), readingMs: beat(19) + 20, currentOffsetMs: 20 })
  assert.equal(s.phase, 'done')
  if (s.phase !== 'done') return
  assert.equal(s.suggestedOffsetMs, 13)
})

test('轨放完时有效次数够 6 次就给结果：拍 4..9 共 6 次 −4，读数越过末拍 + 250 ms → 完成，结果 0 − (−4) = 4', () => {
  const last = beat(23)
  const s = wizardRunState({ beatTimesMs: beats, tapTimesMs: tapsOn(4, 6, -4), readingMs: last + 251, currentOffsetMs: 0 })
  assert.equal(s.phase, 'done')
  if (s.phase !== 'done') return
  assert.equal(s.validTapCount, 6)
  assert.equal(s.suggestedOffsetMs, 4)
})

test('末拍 + 250 ms 当刻还不算放完（敲击窗口含边界）：读数正好 末拍 + 250 → 仍在运行', () => {
  const s = wizardRunState({ beatTimesMs: beats, tapTimesMs: tapsOn(4, 6, -4), readingMs: beat(23) + 250, currentOffsetMs: 0 })
  assert.equal(s.phase, 'running')
})

test('轨放完时有效不足 6 次：失败，带有效次数（只敲了 3 次）', () => {
  const s = wizardRunState({ beatTimesMs: beats, tapTimesMs: tapsOn(4, 3, 10), readingMs: beat(23) + 300, currentOffsetMs: 0 })
  assert.deepEqual(s, { phase: 'failed', validTapCount: 3 })
})

test('提前敲（负误差）显示为负数；偏离最近一拍超过半拍的敲击丢掉（末拍之后 300 ms 的一次不计）', () => {
  const s = wizardRunState({ beatTimesMs: beats, tapTimesMs: [...tapsOn(4, 3, -15), beat(23) + 300], readingMs: beat(23) + 310, currentOffsetMs: 0 })
  assert.equal(s.phase, 'failed')
  if (s.phase !== 'failed') return
  assert.equal(s.validTapCount, 3)
  const running = wizardRunState({ beatTimesMs: beats, tapTimesMs: tapsOn(4, 3, -15), readingMs: beat(6) + 10, currentOffsetMs: 0 })
  assert.equal(running.phase, 'running')
  if (running.phase !== 'running') return
  assert.deepEqual(running.lastTap, { errorMs: -15, counted: true })
})
