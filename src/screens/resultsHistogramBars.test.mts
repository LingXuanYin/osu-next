import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../scoring/hitResult.ts'
import {
  HISTOGRAM_LOAD_DURATION,
  HISTOGRAM_MINIMUM_HEIGHT,
  type HistogramBin,
  histogramBarHeightFraction,
  histogramGrowthAt,
  histogramOffsetFraction,
  histogramSegments,
} from './resultsHistogram.ts'

const MIN = 0.02

function bin(counts: Array<[HitResult, number]>): HistogramBin {
  const map = new Map<HitResult, number>(counts)
  let total = 0
  for (const v of map.values()) total += v
  return { counts: map, total }
}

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

test('上移量：0.98 × 累计值 / 最大值，最大值为 0 时为 0（:351）', () => {
  assert.equal(histogramOffsetFraction(5, 0), 0)
  assert.ok(Math.abs(histogramOffsetFraction(5, 10) - 0.98 * 0.5) < 1e-12)
  assert.equal(histogramOffsetFraction(0, 10), 0)
})

test('分段按判定显示顺序排（Perfect、Great、Good、Ok、Meh），与 Map 的插入顺序无关（HitResult.cs 的 [Order]）', () => {
  const segs = histogramSegments(bin([[HitResult.Good, 2], [HitResult.Perfect, 1], [HitResult.Great, 3]]), 6, false)
  assert.deepEqual(
    segs.map((s) => s.result),
    [HitResult.Perfect, HitResult.Great, HitResult.Good],
  )
  assert.deepEqual(
    segs.map((s) => s.count),
    [1, 3, 2],
  )
})

test('每段高 = 0.02 + 0.98 × 本段计数 / 最大值，上移量 = 0.98 × 前面各段的累计值 / 最大值（:319-335、:351-353）', () => {
  const max = 6
  const segs = histogramSegments(bin([[HitResult.Perfect, 1], [HitResult.Great, 3], [HitResult.Good, 2]]), max, false)
  const expectedHeights = [1, 3, 2].map((c) => MIN + (1 - MIN) * (c / max))
  const expectedOffsets = [0, (1 - MIN) * (1 / max), (1 - MIN) * (4 / max)]
  segs.forEach((s, i) => {
    assert.ok(Math.abs(s.heightFraction - expectedHeights[i]!) < 1e-12, `第 ${i} 段高`)
    assert.ok(Math.abs(s.offsetFraction - expectedOffsets[i]!) < 1e-12, `第 ${i} 段上移`)
  })
})

test('最大的柱子堆叠后顶端正好是图高', () => {
  const max = 6
  const segs = histogramSegments(bin([[HitResult.Perfect, 1], [HitResult.Great, 3], [HitResult.Good, 2]]), max, false)
  const top = segs.reduce((acc, s) => Math.max(acc, s.offsetFraction + s.heightFraction), 0)
  assert.ok(Math.abs(top - 1) < 1e-12)
})

test('正中那一桶的第一段是白色 --text-primary（:250），其余段用判定色；非正中的桶第一段也用判定色', () => {
  const b = bin([[HitResult.Great, 3], [HitResult.Good, 2]])
  const centre = histogramSegments(b, 5, true)
  assert.equal(centre[0]!.colourVar, '--text-primary')
  // Good 是 GreenLight（D386，20h 段 3）：官方直方图也用 `colours.ForHitResult`（HitEventTimingDistributionGraph.cs:250），Good 不与 Ok 合色。
  assert.equal(centre[1]!.colourVar, '--judgement-good')
  const side = histogramSegments(b, 5, false)
  assert.equal(side[0]!.colourVar, '--judgement-great')
  assert.equal(side[1]!.colourVar, '--judgement-good')
})

test('空桶只有一个灰点：高 2%、无上移；正中的是白点（:258-271）', () => {
  const side = histogramSegments(bin([]), 37, false)
  assert.equal(side.length, 1)
  assert.equal(side[0]!.result, null)
  assert.equal(side[0]!.heightFraction, 0.02)
  assert.equal(side[0]!.offsetFraction, 0)
  assert.equal(side[0]!.colourVar, '--gray-500')
  const centre = histogramSegments(bin([]), 0, true)
  assert.equal(centre[0]!.heightFraction, 0.02)
  assert.equal(centre[0]!.colourVar, '--text-primary')
})

test('载入动画：300 ms 的 OutQuint（1 - (1 - t)^5），终态为 1，挂载前为 0（:226、:329-330）', () => {
  assert.equal(HISTOGRAM_LOAD_DURATION, 300)
  assert.equal(histogramGrowthAt(0), 0)
  assert.ok(Math.abs(histogramGrowthAt(150) - (1 - 0.5 ** 5)) < 1e-12)
  assert.ok(Math.abs(histogramGrowthAt(300) - 1) < 1e-12)
  assert.equal(histogramGrowthAt(Number.POSITIVE_INFINITY), 1)
  assert.equal(histogramGrowthAt(-5), 0)
})
