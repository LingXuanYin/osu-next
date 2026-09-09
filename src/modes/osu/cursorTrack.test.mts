import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CursorTrack } from './cursorTrack.ts'

test('positionAt：已知采样点之间线性插值', () => {
  const t = new CursorTrack()
  t.recordMove(0, 0, 100)
  t.recordMove(100, 200, 200)
  const mid = t.positionAt(150)
  assert.equal(mid.x, 50)
  assert.equal(mid.y, 100)
})

test('positionAt：超出已知范围夹到最近端点，不外推', () => {
  const t = new CursorTrack()
  t.recordMove(10, 20, 100)
  t.recordMove(30, 40, 200)
  assert.deepEqual(t.positionAt(0), { x: 10, y: 20 })
  assert.deepEqual(t.positionAt(9999), { x: 30, y: 40 })
})

test('positionAt：没有任何采样时返回 null', () => {
  const t = new CursorTrack()
  assert.equal(t.positionAt(100), null)
})

test('isDownAt：按下区间内为真，区间外为假；未闭合的按下区间视为一直按到"现在"', () => {
  const t = new CursorTrack()
  t.recordDown(0, 0, 100)
  t.recordUp(0, 0, 200)
  t.recordDown(0, 0, 300)
  assert.equal(t.isDownAt(50), false)
  assert.equal(t.isDownAt(150), true)
  assert.equal(t.isDownAt(200), true) // 闭区间端点
  assert.equal(t.isDownAt(250), false)
  assert.equal(t.isDownAt(300), true)
  assert.equal(t.isDownAt(10_000), true) // 仍未 up，任意未来时刻都算按下
})

test('samplesBetween：返回 (from, to] 区间内的采样，边界严格按开闭区间', () => {
  const t = new CursorTrack()
  t.recordMove(1, 1, 100)
  t.recordMove(2, 2, 200)
  t.recordMove(3, 3, 300)
  const got = t.samplesBetween(100, 200)
  assert.equal(got.length, 1)
  assert.equal(got[0]!.timeMs, 200)
})

test('trim：丢弃早于阈值的历史采样与已闭合的按下区间，但保留至少一个锚点供 positionAt 继续工作', () => {
  const t = new CursorTrack()
  t.recordMove(1, 1, 100)
  t.recordMove(2, 2, 200)
  t.recordMove(3, 3, 300)
  t.recordDown(0, 0, 100)
  t.recordUp(0, 0, 150)
  t.trim(250)
  assert.equal(t.isDownAt(120), false) // 已闭合的旧按下区间被裁掉
  // 仍然能对裁剪点之后的时刻求值（没有整体报废）。
  const p = t.positionAt(300)
  assert.deepEqual(p, { x: 3, y: 3 })
})

test('recordMove：时间戳变小的样本被丢弃，不破坏有序前提', () => {
  const t = new CursorTrack()
  t.recordMove(0, 0, 100)
  t.recordMove(999, 999, 50) // 乱序，丢弃
  t.recordMove(10, 10, 200)
  assert.deepEqual(t.positionAt(150), { x: 5, y: 5 })
})
