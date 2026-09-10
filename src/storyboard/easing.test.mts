import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyEasing } from './easing.ts'

test('easing: None(0) is linear', () => {
  assert.equal(applyEasing(0, 0), 0)
  assert.equal(applyEasing(0, 0.5), 0.5)
  assert.equal(applyEasing(0, 1), 1)
})

test('easing: In(2)/InQuad(3) are t^2', () => {
  assert.equal(applyEasing(2, 0.5), 0.25)
  assert.equal(applyEasing(3, 0.5), 0.25)
})

test('easing: Out(1)/OutQuad(4) are t(2-t)', () => {
  assert.equal(applyEasing(1, 0.5), 0.75)
  assert.equal(applyEasing(4, 0.5), 0.75)
})

test('easing: every curve starts at (0,0) and ends at (1,1) except the deliberately-offset elastic/back/bounce curves which still round-trip within tolerance', () => {
  // 0..35 是合法 easing 序号（对应 Easing 枚举 None..OutPow10）。
  for (let e = 0; e <= 35; e++) {
    const start = applyEasing(e, 0)
    const end = applyEasing(e, 1)
    assert.ok(Math.abs(start - 0) < 1e-6, `easing ${e} should start at 0, got ${start}`)
    assert.ok(Math.abs(end - 1) < 1e-6, `easing ${e} should end at 1, got ${end}`)
  }
})

test('easing: unknown index degrades to linear (None) rather than throwing', () => {
  assert.equal(applyEasing(999, 0.25), 0.25)
  assert.equal(applyEasing(-1, 0.75), 0.75)
})

test('easing: InOutQuad is continuous at the midpoint (both branches agree at t=0.5)', () => {
  // InOutQuad: t<0.5 分支在 t=0.5 处（开区间边界）应该与 t>=0.5 分支给出的值一致。
  const justBelow = applyEasing(5, 0.5 - 1e-9)
  const at = applyEasing(5, 0.5)
  assert.ok(Math.abs(justBelow - at) < 1e-6)
})

test('easing: OutBounce ends exactly at 1 and InBounce starts exactly at 0', () => {
  assert.equal(applyEasing(33, 1), 1)
  assert.equal(applyEasing(32, 0), 0)
})

test('easing: InOutBounce is built from OutBounce halves (matches DefaultEasingFunction.cs decomposition)', () => {
  const t = 0.2
  const expectedLow = 0.5 - 0.5 * applyEasing(33, 1 - t * 2)
  assert.equal(applyEasing(34, t), expectedLow)
})
