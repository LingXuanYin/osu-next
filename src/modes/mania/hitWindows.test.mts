import { test } from 'node:test'
import assert from 'node:assert/strict'
import { odToManiaHitWindows, resultForMania, canBeHitMania } from './hitWindows.ts'
import { HitResult } from '../../scoring/hitResult.ts'

test('odToManiaHitWindows OD=5（DifficultyRange 中点）核对官方六档 mid 常量', () => {
  const w = odToManiaHitWindows(5)
  assert.equal(w.perfect, 19.5) // floor(19.4)+0.5
  assert.equal(w.great, 49.5) // floor(49)+0.5
  assert.equal(w.good, 82.5)
  assert.equal(w.ok, 112.5)
  assert.equal(w.meh, 136.5)
  assert.equal(w.miss, 173.5)
})

test('odToManiaHitWindows OD=0/10 核对 DifficultyRange 两端常量', () => {
  const w0 = odToManiaHitWindows(0)
  assert.equal(w0.perfect, 22.5) // floor(22.4)+0.5
  assert.equal(w0.miss, 188.5)

  const w10 = odToManiaHitWindows(10)
  assert.equal(w10.perfect, 13.5) // floor(13.9)+0.5
  assert.equal(w10.miss, 158.5)
})

test('resultForMania 六档由紧到松，且比 osu! 的四档多两档', () => {
  const w = odToManiaHitWindows(5)
  assert.equal(resultForMania(0, w), HitResult.Perfect)
  assert.equal(resultForMania(w.perfect + 1, w), HitResult.Great)
  assert.equal(resultForMania(w.great + 1, w), HitResult.Good)
  assert.equal(resultForMania(w.good + 1, w), HitResult.Ok)
  assert.equal(resultForMania(w.ok + 1, w), HitResult.Meh)
  assert.equal(resultForMania(w.meh + 1, w), HitResult.Miss)
  assert.equal(resultForMania(w.miss + 1, w), HitResult.None)
  // 对称：负偏移（提前按下）走同一套窗口。
  assert.equal(resultForMania(-(w.perfect - 1), w), HitResult.Perfect)
})

test('canBeHitMania 用 meh 窗口做自动判 Miss 的截止点，不是更松的 miss 窗口', () => {
  const w = odToManiaHitWindows(5)
  assert.equal(canBeHitMania(w.meh, w), true)
  assert.equal(canBeHitMania(w.meh + 0.001, w), false)
  // meh 与 miss 窗口不相等（否则这条断言测不出"用错窗口"这类回归）。
  assert.notEqual(w.meh, w.miss)
})
