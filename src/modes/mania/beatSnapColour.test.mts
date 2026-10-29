import { test } from 'node:test'
import assert from 'node:assert/strict'
import { beatSnapTimeFor, closestBeatDivisor, divisorTint, PREDEFINED_DIVISORS } from './beatSnapColour.ts'
import type { TimingControlPoint } from '../../beatmap/controlPoints.ts'

function timingPoint(time: number, beatLength: number): TimingControlPoint {
  return { kind: 'timing', time, beatLength, timeSignature: 4, omitFirstBarLine: false }
}

test('主拍（整数倍 beatLength）识别为 divisor=1', () => {
  const tp = timingPoint(0, 500)
  assert.equal(closestBeatDivisor(tp, 0), 1)
  assert.equal(closestBeatDivisor(tp, 500), 1)
  assert.equal(closestBeatDivisor(tp, 1000), 1)
})

test('1/2 拍识别为 divisor=2，1/4 拍识别为 divisor=4', () => {
  const tp = timingPoint(0, 500)
  assert.equal(closestBeatDivisor(tp, 250), 2)
  assert.equal(closestBeatDivisor(tp, 125), 4)
})

test('1/3 拍（三连）识别为 divisor=3', () => {
  const tp = timingPoint(0, 600)
  assert.equal(closestBeatDivisor(tp, 200), 3) // 600/3=200
})

test('负时间（timingPoint 之前）也能正确识别，不抛错', () => {
  const tp = timingPoint(1000, 500)
  const divisor = closestBeatDivisor(tp, -500)
  assert.ok(PREDEFINED_DIVISORS.includes(divisor))
})

test('divisorTint 覆盖全部 PREDEFINED_DIVISORS，且 1/2/3/4 互不相同', () => {
  const seen = new Set<number>()
  for (const d of PREDEFINED_DIVISORS) seen.add(divisorTint(d))
  // 1/2/3/4/6/8/12/16 各自一组，5/7/9 同组：共 9 种颜色。
  assert.equal(seen.size, 9)
  assert.notEqual(divisorTint(1), divisorTint(2))
  assert.notEqual(divisorTint(2), divisorTint(3))
  assert.notEqual(divisorTint(3), divisorTint(4))
})

test('divisorTint 对未知除数回退到 5/7/9 同组色，不抛错', () => {
  assert.equal(divisorTint(999), divisorTint(5))
})

test('12 与 6 不同色（官方 YellowDarker 与 YellowDark 分属不同组，BindableBeatDivisor.cs:126-130）', () => {
  assert.notEqual(divisorTint(12), divisorTint(6))
})

test('12 与 5/7/9 不同色，12 与 8 不同色', () => {
  assert.notEqual(divisorTint(12), divisorTint(5))
  assert.notEqual(divisorTint(12), divisorTint(8))
})

test('beatSnapTimeFor：单键用 time', () => {
  assert.equal(beatSnapTimeFor('tap', { kind: 'tap', time: 1234 }), 1234)
})

test('beatSnapTimeFor：长条头用 headTime', () => {
  assert.equal(beatSnapTimeFor('holdHead', { kind: 'hold', headTime: 1000, tailTime: 1500 }), 1000)
})

test('beatSnapTimeFor：长条尾用结束时刻 tailTime（HoldNote.cs:37、:52）', () => {
  assert.equal(beatSnapTimeFor('holdTail', { kind: 'hold', headTime: 1000, tailTime: 1500 }), 1500)
})

test('beatSnapTimeFor：长条身不上色，返回 null（DrawableHoldNoteBody 没有染色代码）', () => {
  assert.equal(beatSnapTimeFor('holdBody', { kind: 'hold', headTime: 1000, tailTime: 1500 }), null)
})
