import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BAR_GROWTH_DURATION, barGrowthAt } from './barGrowth.ts'

test('载入 300 ms、OutQuint：起点 0、中点 1 - 0.5^5、终点与 Infinity 为 1、负时间钳到 0', () => {
  assert.equal(BAR_GROWTH_DURATION, 300)
  assert.equal(barGrowthAt(0), 0)
  assert.ok(Math.abs(barGrowthAt(150) - (1 - 0.5 ** 5)) < 1e-12)
  assert.ok(Math.abs(barGrowthAt(300) - 1) < 1e-12)
  assert.equal(barGrowthAt(Number.POSITIVE_INFINITY), 1)
  assert.equal(barGrowthAt(-5), 0)
})
