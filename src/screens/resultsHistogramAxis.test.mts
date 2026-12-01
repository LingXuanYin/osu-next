import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../scoring/hitResult.ts'
import type { HitEvent } from '../scoring/hitEvent.ts'
import { HISTOGRAM_AXIS_HEIGHT, histogramAxisLabels, histogramBinSizeMs } from './resultsHistogram.ts'

// 官方 `HitEventTimingDistributionGraph.cs:153`（轴行高）、`:162-204`（标签）：轴行高 `StatisticItem.FONT_SIZE`（13），正中一个 "0"，两侧各 5 个点，
// 值 = i × (50 × binSize / 5)，位置 = 值 / (50 × binSize) → X = ±位置 / 2（相对轴宽，锚点在正中），alpha = 1 − 位置 × 0.8。

test('轴行高 13（StatisticItem.cs:18 FONT_SIZE，HitEventTimingDistributionGraph.cs:153）', () => {
  assert.equal(HISTOGRAM_AXIS_HEIGHT, 13)
})

test('binSize = 1 ms：正中 "0" 加两侧各 5 个标签，文字是 -10…-50 / +10…+50', () => {
  const labels = histogramAxisLabels(1)
  assert.equal(labels.length, 11)
  assert.deepEqual(
    labels.map((l) => l.text),
    ['0', '-10', '+10', '-20', '+20', '-30', '+30', '-40', '+40', '-50', '+50'],
  )
})

test('正中的 "0" 在 X = 0、alpha = 1', () => {
  const zero = histogramAxisLabels(4)[0]!
  assert.equal(zero.text, '0')
  assert.equal(zero.offsetFraction, 0)
  assert.equal(zero.alpha, 1)
})

test('第 i 个点：位置 = i / 5，X = ∓位置 / 2，alpha = 1 − 位置 × 0.8（:176-201）', () => {
  const labels = histogramAxisLabels(1)
  for (let i = 1; i <= 5; i++) {
    const position = i / 5
    const minus = labels[2 * i - 1]!
    const plus = labels[2 * i]!
    assert.ok(Math.abs(minus.offsetFraction - -position / 2) < 1e-12, `-${i * 10}`)
    assert.ok(Math.abs(plus.offsetFraction - position / 2) < 1e-12, `+${i * 10}`)
    assert.ok(Math.abs(minus.alpha - (1 - position * 0.8)) < 1e-12)
    assert.ok(Math.abs(plus.alpha - (1 - position * 0.8)) < 1e-12)
  }
  // 最外一对在轴的两端（X = ±0.5），alpha 0.2。
  assert.ok(Math.abs(labels[9]!.alpha - 0.2) < 1e-12)
})

test('值随 binSize 放大：binSize = 7 ms 时最外一对是 ±350（50 × 7）', () => {
  const labels = histogramAxisLabels(7)
  assert.deepEqual(
    labels.map((l) => l.text),
    ['0', '-70', '+70', '-140', '+140', '-210', '+210', '-280', '+280', '-350', '+350'],
  )
})

function ev(timeOffsetMs: number, result: HitResult = HitResult.Great): HitEvent {
  return { timeOffsetMs, result, hasHitWindows: true, hitObject: {}, lastHitObject: null, position: null } as unknown as HitEvent
}

test('histogramBinSizeMs：与分箱同一个 binSize（ceil(max|offset| / 50)，下限 1），只看会进直方图的事件', () => {
  assert.equal(histogramBinSizeMs([]), 1)
  assert.equal(histogramBinSizeMs([ev(0)]), 1)
  assert.equal(histogramBinSizeMs([ev(-120), ev(30)]), 3) // ceil(120 / 50)
  // Miss 不进直方图，不抬高 binSize。
  assert.equal(histogramBinSizeMs([ev(10), ev(900, HitResult.Miss)]), 1)
})
