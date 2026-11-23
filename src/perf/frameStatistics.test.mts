// 帧统计（Ctrl+F11）的纯逻辑单测：模式循环、单帧分段、刷新周期（rAF 时间戳）、分位数、环形缓冲、
// 关闭时零开销（注入的时钟一次都不读）、GC 近似标记。
// 官方出处：`osu.Framework/Game.cs:423-437`（三态循环）、`FrameStatisticsDisplay.cs`（分段柱、20 ms 量程、超预算亮度）。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FrameRing,
  FrameStatisticsRecorder,
  RefreshPeriodEstimator,
  nextFrameStatisticsMode,
  percentile,
  segmentFrame,
  summarizeFrames,
  type FrameStatisticsClock,
} from './frameStatistics.ts'

test('模式循环：off → minimal → full → off（官方 CycleFrameStatistics 同序）', () => {
  assert.equal(nextFrameStatisticsMode('off'), 'minimal')
  assert.equal(nextFrameStatisticsMode('minimal'), 'full')
  assert.equal(nextFrameStatisticsMode('full'), 'off')
})

test('单帧分段：判定推进、Pixi 提交、帧内其余、HUD/DOM 由检查点相减得到，四段加起来等于总耗时', () => {
  const s = segmentFrame({ begin: 100, judgement: 102, pixi: 105, loopEnd: 106, flush: 107.5 })
  assert.deepEqual(s, { totalMs: 7.5, judgementMs: 2, pixiMs: 3, restMs: 1, hudMs: 1.5 })
  assert.equal(s.judgementMs + s.pixiMs + s.restMs + s.hudMs, s.totalMs)
})

test('刷新周期：取 rAF 时间戳相邻差的低分位（p10），丢帧产生的两倍间隔不把它抬高；过长的停顿与重复时间戳不计入', () => {
  const est = new RefreshPeriodEstimator()
  assert.equal(est.periodMs(), null, '样本不足时不给周期')
  let t = 0
  est.push(t)
  for (let i = 0; i < 100; i++) {
    t += i % 10 === 9 ? 13.889 : 6.944 // 每 10 帧丢一帧
    est.push(t)
  }
  est.push(t + 1000) // 停顿（切后台、加载）：不计
  est.push(t + 1000) // 重复的时间戳：不计
  const p = est.periodMs()
  assert.ok(p !== null && Math.abs(p - 6.944) < 0.01, `周期应为 6.944，实际 ${p}`)
})

test('平均帧间隔、帧率与抖动：平均间隔是 rAF 相邻差的均值，帧率是它的倒数，抖动是总体标准差（官方 FramedClock.Jitter 同口径）', () => {
  const est = new RefreshPeriodEstimator()
  assert.equal(est.meanIntervalMs(), null)
  assert.equal(est.jitterMs(), null)
  let t = 0
  est.push(t)
  for (let i = 0; i < 20; i++) {
    t += i % 2 === 0 ? 6 : 10 // 间隔交替 6、10 ms：均值 8，总体标准差 2
    est.push(t)
  }
  assert.ok(Math.abs(est.meanIntervalMs()! - 8) < 1e-9, `平均间隔应为 8，实际 ${est.meanIntervalMs()}`)
  assert.ok(Math.abs(est.fps()! - 125) < 1e-9, `帧率应为 125，实际 ${est.fps()}`)
  assert.ok(Math.abs(est.jitterMs()! - 2) < 1e-9, `抖动应为 2，实际 ${est.jitterMs()}`)
})

test('分位数用最近秩法；超预算占比 = 单帧耗时超过周期的帧数 / 总帧数；没有周期时不给占比', () => {
  const values = Array.from({ length: 100 }, (_, i) => i + 1)
  assert.equal(percentile(values, 50), 50)
  assert.equal(percentile(values, 95), 95)
  assert.equal(percentile(values, 99), 99)
  assert.equal(summarizeFrames(values, 50).overBudgetRatio, 0.5, '超过 50 ms 的是 51..100，共 50 帧')
  assert.equal(summarizeFrames(values, null).overBudgetRatio, null)
})

test('环形缓冲：容量固定，覆盖最旧的帧；按年龄读，0 为最新', () => {
  const ring = new FrameRing(4)
  for (let i = 1; i <= 6; i++) {
    ring.push({ atMs: i * 10, totalMs: i, judgementMs: 0, pixiMs: 0, restMs: 0, hudMs: 0, gc: false })
  }
  assert.equal(ring.length, 4)
  assert.equal(ring.written, 6)
  assert.equal(ring.at(0).totalMs, 6)
  assert.equal(ring.at(3).totalMs, 3)
})

test('关闭时零开销：begin、检查点、收尾、microtask 都不读注入的时钟、不读堆，也不记帧', async () => {
  let reads = 0
  const clock: FrameStatisticsClock = {
    now: () => {
      reads++
      return 0
    },
    heapBytes: () => {
      reads++
      return 1
    },
  }
  const rec = new FrameStatisticsRecorder(clock)
  assert.equal(rec.enabled, false)
  assert.equal(rec.begin(16), false)
  rec.checkpoint('judgement')
  rec.checkpoint('pixi')
  rec.seal()
  await Promise.resolve()
  assert.equal(reads, 0, '关闭时注入的时钟一次都不该被读')
  assert.equal(rec.ring.length, 0)
  assert.equal(rec.open, false)
})

test('开启时：检查点都取同一时钟；收尾放在 microtask 里做（排在 Svelte 的 DOM 刷新之后）；收尾前不记帧，收尾后帧进环并算出分段', async () => {
  const times = [10, 12, 15, 16, 17.5] // begin、judgement、pixi、loopEnd（seal）、flush（收尾）
  let i = 0
  const clock: FrameStatisticsClock = { now: () => times[i++]!, heapBytes: () => null }
  const rec = new FrameStatisticsRecorder(clock)
  rec.enabled = true
  rec.begin(1000)
  rec.checkpoint('judgement')
  rec.checkpoint('pixi')
  rec.seal()
  assert.equal(rec.ring.length, 0, '收尾前不记帧')
  await Promise.resolve()
  assert.equal(i, 5, '每帧正好读五次时钟')
  assert.equal(rec.ring.length, 1)
  const f = rec.ring.at(0)
  assert.deepEqual([f.totalMs, f.judgementMs, f.pixiMs, f.restMs, f.hudMs], [7.5, 2, 3, 1, 1.5])
  assert.equal(rec.open, false)
})

test('同一个帧没收尾就又 begin（异常路径）：未收尾的半帧丢弃，只记收尾的那一帧', async () => {
  let t = 0
  const rec = new FrameStatisticsRecorder({ now: () => (t += 1), heapBytes: () => null })
  rec.enabled = true
  rec.begin(0)
  rec.checkpoint('judgement')
  rec.begin(16)
  rec.checkpoint('judgement')
  rec.checkpoint('pixi')
  rec.seal()
  await Promise.resolve()
  assert.equal(rec.ring.length, 1)
})

test('GC 近似：堆读数回落超过阈值的那一帧标 gc；增长或持平不标；读不到堆时 gcAvailable 为假', async () => {
  const heap = [10_000_000, 9_000_000, 9_000_000, 9_000_100]
  let h = 0
  let t = 0
  const rec = new FrameStatisticsRecorder(
    { now: () => (t += 1), heapBytes: () => heap[Math.min(h++, heap.length - 1)]! },
    { heapSampleIntervalMs: 0, gcDropBytes: 256 * 1024 },
  )
  rec.enabled = true
  for (let k = 0; k < 4; k++) {
    rec.begin(k * 16)
    rec.checkpoint('judgement')
    rec.checkpoint('pixi')
    rec.seal()
    await Promise.resolve()
  }
  assert.equal(rec.gcAvailable, true)
  assert.deepEqual([3, 2, 1, 0].map((age) => rec.ring.at(age).gc), [false, true, false, false])

  const none = new FrameStatisticsRecorder({ now: () => (t += 1), heapBytes: () => null }, { heapSampleIntervalMs: 0 })
  none.enabled = true
  none.begin(0)
  none.checkpoint('judgement')
  none.checkpoint('pixi')
  none.seal()
  await Promise.resolve()
  assert.equal(none.gcAvailable, false)
  assert.equal(none.ring.at(0).gc, false)
})
