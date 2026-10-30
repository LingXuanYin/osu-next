// 27-3a-1：playbackRate.ts 的单测。期望值手算写死，出处见注释。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampUserRate, combinePlaybackRate, createFastForward, USER_RATE_MAX, USER_RATE_MIN, USER_RATE_PRECISION } from './playbackRate.ts'

test('常量：MasterGameplayClockContainer.cs:38-40', () => {
  assert.equal(USER_RATE_MIN, 0.05)
  assert.equal(USER_RATE_MAX, 2)
  assert.equal(USER_RATE_PRECISION, 0.01)
})

test('clampUserRate：钳位到 [0.05, 2]（下限、上限）', () => {
  assert.equal(clampUserRate(0.01), 0.05)
  assert.equal(clampUserRate(0), 0.05)
  assert.equal(clampUserRate(0.05), 0.05)
  assert.equal(clampUserRate(2), 2)
  assert.equal(clampUserRate(2.4), 2)
  assert.equal(clampUserRate(3), 2)
})

test('clampUserRate：0.01 精度。非半格的输入按最近的格舍入', () => {
  assert.equal(clampUserRate(1.5), 1.5)
  assert.equal(clampUserRate(1.234), 1.23)
  assert.equal(clampUserRate(1.2351), 1.24)
})

test('clampUserRate：恰在半格上时向偶数舍入（decimal 上的 Math.Round，BindableNumber.cs:84）', () => {
  assert.equal(clampUserRate(1.245), 1.24) // 124.5 → 124
  assert.equal(clampUserRate(0.125), 0.12) // 12.5 → 12；0.125 在 double 中精确
})

test('clampUserRate：1.015 → 1.02（推断：依赖 double → decimal 的 15 位有效数字，未回源核，见报告第 5 节）', () => {
  // double(1.015) = 1.01499999999999990…；按 15 位有效数字得 1.01500000000000，再 ToEven 舍到 101.5 → 102
  assert.equal(clampUserRate(1.015), 1.02)
})

test('快进：1.5 按下到 2.0，松开回 1.5（ReplayPlayer.cs:197-202、:230-238）', () => {
  const ff = createFastForward()
  assert.equal(ff.press(1.5), 2)
  assert.equal(ff.release(), 1.5)
})

test('快进：未触顶时 ×2，松开回按下前的值', () => {
  const ff = createFastForward()
  assert.equal(ff.press(0.6), 1.2)
  assert.equal(ff.release(), 0.6)
})

test('快进：按住期间改过倍速，松开仍回按下前的值（:230-238 无条件恢复）', () => {
  const ff = createFastForward()
  assert.equal(ff.press(1.5), 2)
  // 期间倍速被改成别的值（由调用方直接写入，不经快进）；松开仍恢复到按下前的 1.5
  assert.equal(ff.release(), 1.5)
})

test('快进：没有按下就松开返回 null（调用方不改倍速）', () => {
  assert.equal(createFastForward().release(), null)
})

test('combinePlaybackRate：mod 速率 × 用户倍速（裁定 8）', () => {
  assert.equal(combinePlaybackRate(1.5, 2), 3)
  assert.equal(combinePlaybackRate(1, 0.5), 0.5)
  assert.equal(combinePlaybackRate(0.75, 1), 0.75)
})
