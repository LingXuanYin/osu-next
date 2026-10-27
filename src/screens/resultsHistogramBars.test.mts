import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HISTOGRAM_MINIMUM_HEIGHT, histogramBarHeightFraction } from './resultsHistogram.ts'

test('柱子最矮 2%（HitEventTimingDistributionGraph.cs:213）', () => {
  assert.equal(HISTOGRAM_MINIMUM_HEIGHT, 0.02)
})

test('空桶的高度是 2% 的灰点，与最大值无关（:258-271、:351-353）', () => {
  assert.equal(histogramBarHeightFraction(0, 0), 0.02)
  assert.equal(histogramBarHeightFraction(0, 37), 0.02)
})

test('最大的柱子占满图高；其余按 0.02 + 0.98 × 比例（:351-353）', () => {
  assert.ok(Math.abs(histogramBarHeightFraction(37, 37) - 1) < 1e-12)
  assert.ok(Math.abs(histogramBarHeightFraction(1, 100) - (0.02 + 0.98 * 0.01)) < 1e-12)
})

test('非空的桶从不低于 2%', () => {
  assert.ok(histogramBarHeightFraction(1, 1000) >= 0.02)
})
