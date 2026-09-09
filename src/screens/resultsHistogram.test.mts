import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../scoring/hitResult.ts'
import { createHitEvent, type HitEvent } from '../scoring/hitEvent.ts'
import {
  computeHistogramBins,
  computeBinSizeMs,
  histogramPeak,
  HISTOGRAM_CENTRE_BIN_INDEX,
  HISTOGRAM_TOTAL_BINS,
} from './resultsHistogram.ts'

function he(timeOffsetMs: number, result: HitResult = HitResult.Great, hasHitWindows = true): HitEvent {
  return createHitEvent({ timeOffsetMs, gameplayRate: 1, result, hitObject: null, lastHitObject: null, hasHitWindows })
}

test('总格数 = 50*2+1 = 101，正中格下标 = 50', () => {
  assert.equal(HISTOGRAM_TOTAL_BINS, 101)
  assert.equal(HISTOGRAM_CENTRE_BIN_INDEX, 50)
})

test('零偏移事件恒落入正中格', () => {
  const bins = computeHistogramBins([he(0)])
  assert.equal(bins[HISTOGRAM_CENTRE_BIN_INDEX]!.total, 1)
  assert.equal(bins[HISTOGRAM_CENTRE_BIN_INDEX]!.counts.get(HitResult.Great), 1)
  for (let i = 0; i < bins.length; i++) {
    if (i !== HISTOGRAM_CENTRE_BIN_INDEX) assert.equal(bins[i]!.total, 0)
  }
})

test('binSize = ceil(maxAbsOffset / 50)，下限钳到 1', () => {
  assert.equal(computeBinSizeMs([]), 1)
  assert.equal(computeBinSizeMs([he(25)]), 1) // ceil(25/50)=1
  assert.equal(computeBinSizeMs([he(51)]), 2) // ceil(51/50)=2
  assert.equal(computeBinSizeMs([he(100)]), 2) // ceil(100/50)=2
})

test('非 tie 情况按远离零取整，落在正确侧', () => {
  // maxAbs=100 → binSize=2；offset=+25 → binOffset=12.5 不是这里的重点，换成不落 .5 边界的值。
  // maxAbs=60 → binSize=ceil(60/50)=2；offset=+60 → binOffset=30 → index=center+30。
  const bins = computeHistogramBins([he(60), he(-60)])
  assert.equal(bins[HISTOGRAM_CENTRE_BIN_INDEX + 30]!.total, 1)
  assert.equal(bins[HISTOGRAM_CENTRE_BIN_INDEX - 30]!.total, 1)
})

test('恰好落在 .5 边界：同批次内在上舍入/下舍入间交替', () => {
  // 三个事件都是 +0.5ms 偏移，maxAbs=0.5 → binSize=max(1, ceil(0.5/50))=1 → binOffset=0.5 恰好是 tie。
  // 官方状态机：roundUp 初值 true → 第一次 tie 上舍入（+1）、翻转为 false → 第二次下舍入（+0）、
  // 翻转回 true → 第三次又上舍入（+1）。
  const bins = computeHistogramBins([he(0.5), he(0.5), he(0.5)])
  assert.equal(bins[HISTOGRAM_CENTRE_BIN_INDEX + 1]!.total, 2) // 第 1、3 个事件
  assert.equal(bins[HISTOGRAM_CENTRE_BIN_INDEX]!.total, 1) // 第 2 个事件
})

test('过滤：无时间窗（catch 语义）、miss、tick 类都不计入', () => {
  const bins = computeHistogramBins([
    he(0, HitResult.Great, false), // hasHitWindows=false
    he(0, HitResult.Miss), // miss
    he(0, HitResult.LargeTickHit), // tick，非 isBasic
  ])
  assert.equal(histogramPeak(bins), 0)
})

test('自定义 hitOffsetMs 把命中事件推出可视范围时安全丢弃、不抛错', () => {
  const bins = computeHistogramBins([he(0)], 100_000)
  assert.equal(histogramPeak(bins), 0)
})

test('空输入：全部格子都是 0，不产生 NaN/抛错', () => {
  const bins = computeHistogramBins([])
  assert.equal(bins.length, HISTOGRAM_TOTAL_BINS)
  assert.equal(histogramPeak(bins), 0)
})
