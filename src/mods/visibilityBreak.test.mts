// 22h-2 单测：`visibilityIsBreakTime`（`visibility.ts` 追加）——官方 `BreakTracker.updateBreakTime` 的三支判定
// （`BreakTracker.cs:54-68`，`pinned-b11b274d`）：`IsInAny(t) || t < gameplayStartTime || HasCompleted`。
// 期望值手算：休息区间按 `isBreakTimeAt` 的收窄规则 [start, end − 325]（长度 < 650 的区间无效）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { visibilityIsBreakTime } from './visibility.ts'

const BREAKS = [{ startTime: 10_000, endTime: 15_000 }] // 有效区间 [10000, 14675]

test('第一支：落在休息区间内（闭区间，终点收窄 325 ms）', () => {
  assert.equal(visibilityIsBreakTime(BREAKS, 10_000, 0, false), true)
  assert.equal(visibilityIsBreakTime(BREAKS, 12_000, 0, false), true)
  assert.equal(visibilityIsBreakTime(BREAKS, 14_675, 0, false), true)
  assert.equal(visibilityIsBreakTime(BREAKS, 14_676, 0, false), false)
  assert.equal(visibilityIsBreakTime(BREAKS, 9_999, 0, false), false)
})

test('第一支：长度 < 650 ms 的休息无效', () => {
  assert.equal(visibilityIsBreakTime([{ startTime: 10_000, endTime: 10_600 }], 10_300, 0, false), false)
  assert.equal(visibilityIsBreakTime([{ startTime: 10_000, endTime: 10_650 }], 10_300, 0, false), true)
})

test('第二支：开局之前（t < gameplayStartTime）算休息，等于不算', () => {
  assert.equal(visibilityIsBreakTime([], 2_999, 3_000, false), true)
  assert.equal(visibilityIsBreakTime([], 3_000, 3_000, false), false)
  assert.equal(visibilityIsBreakTime([], -500, 3_000, false), true)
})

test('第二支：gameplayStartTimeMs 为 null（调用方还没给）时不成立', () => {
  assert.equal(visibilityIsBreakTime([], -500, null, false), false)
  assert.equal(visibilityIsBreakTime([], 0, null, false), false)
})

test('第三支：已完成（HasCompleted）恒为休息', () => {
  assert.equal(visibilityIsBreakTime([], 50_000, 3_000, true), true)
  assert.equal(visibilityIsBreakTime(BREAKS, 20_000, null, true), true)
})

test('三支都不成立才是游玩中', () => {
  assert.equal(visibilityIsBreakTime(BREAKS, 8_000, 3_000, false), false)
  assert.equal(visibilityIsBreakTime([], 3_000, 3_000, false), false)
})
