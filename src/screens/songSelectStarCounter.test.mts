import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STAR_COUNTER_COUNT, starCounterDisplay, starCounterDisplays } from './songSelectStarCounter.ts'

test('starCounterDisplay：整数值——前 n 颗满（1），其余在最小量 0.4（官方 StarCounter.cs:99,134-139）', () => {
  assert.deepEqual(starCounterDisplays(0), Array(10).fill(0.4))
  const three = starCounterDisplays(3)
  assert.deepEqual(three.slice(0, 3), [1, 1, 1])
  assert.deepEqual(three.slice(3), Array(7).fill(0.4))
  assert.deepEqual(starCounterDisplays(10), Array(10).fill(1))
})

test('starCounterDisplay：小数值——正在长的那一颗按小数部分线性（0.4 + 0.6 × 小数部分），不是向下取整也不是四舍五入', () => {
  const v = starCounterDisplays(4.52)
  assert.deepEqual(v.slice(0, 4), [1, 1, 1, 1])
  assert.ok(Math.abs(v[4]! - (0.4 + 0.6 * 0.52)) < 1e-12)
  assert.deepEqual(v.slice(5), Array(5).fill(0.4))
  assert.ok(Math.abs(starCounterDisplay(0, 0.25) - (0.4 + 0.6 * 0.25)) < 1e-12)
})

test('starCounterDisplay：超过 10 的值夹住（10 颗全满）；负数与 NaN 按 0；个数可以改', () => {
  assert.deepEqual(starCounterDisplays(12.7), Array(10).fill(1))
  assert.deepEqual(starCounterDisplays(-3), Array(10).fill(0.4))
  assert.deepEqual(starCounterDisplays(Number.NaN), Array(10).fill(0.4))
  assert.equal(starCounterDisplays(2, 5).length, 5)
  assert.equal(starCounterDisplays(2).length, STAR_COUNTER_COUNT)
})
