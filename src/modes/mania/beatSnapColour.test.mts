import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closestBeatDivisor, divisorTint, PREDEFINED_DIVISORS } from './beatSnapColour.ts'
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
  assert.ok(seen.size >= 5) // 至少 5 种视觉可辨的颜色（1/2/3/4/6-12 同组/8/16/5-7-9 同组）
  assert.notEqual(divisorTint(1), divisorTint(2))
  assert.notEqual(divisorTint(2), divisorTint(3))
  assert.notEqual(divisorTint(3), divisorTint(4))
})

test('divisorTint 对未知除数回退到 5/7/9 同组色，不抛错', () => {
  assert.equal(divisorTint(999), divisorTint(5))
})
