// 帧统计（Ctrl+F11）的纯逻辑单测：模式循环、单帧分段、刷新周期（rAF 时间戳）、掉帧判定与归属、窗口统计、
// 环形缓冲、关闭时零开销（注入的时钟一次都不读）、开关真正切换时才清空、GC 近似标记、收尾的 microtask 只建一次。
// 官方出处：`osu.Framework/Game.cs:423-437`（三态循环）、`FrameStatisticsDisplay.cs`（分段柱、20 ms 量程）。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DROP_BREAK_MS,
  FrameRing,
  FrameStatisticsRecorder,
  RefreshPeriodEstimator,
  WindowSummarizer,
  isDroppedFrame,
  newFrameRecord,
  nextFrameStatisticsMode,
  percentile,
  segmentInto,
  type FrameStatisticsClock,
} from './frameStatistics.ts'

/** 手动时钟：时间只在测试里推进，读它不改变时间（分段的数值因此与读的次数无关）。 */
function manualClock(): FrameStatisticsClock & { t: number } {
  return {
    t: 0,
    now() {
      return this.t
    },
    heapBytes: () => null,
  }
}

test('模式循环：off → minimal → full → off（官方 CycleFrameStatistics 同序）', () => {
  assert.equal(nextFrameStatisticsMode('off'), 'minimal')
  assert.equal(nextFrameStatisticsMode('minimal'), 'full')
  assert.equal(nextFrameStatisticsMode('full'), 'off')
})

test('单帧分段：判定推进、Pixi 渲染调用、帧内其余、HUD/DOM 由检查点相减得到，四段加起来等于总耗时', () => {
  const s = newFrameRecord()
  segmentInto(s, 100, 102, 105, 106, 107.5)
  assert.deepEqual([s.totalMs, s.judgementMs, s.pixiMs, s.restMs, s.hudMs], [7.5, 2, 3, 1, 1.5])
  assert.equal(s.judgementMs + s.pixiMs + s.restMs + s.hudMs, s.totalMs)
})

test('刷新周期：取 rAF 时间戳相邻差的低分位（p10），丢帧的两倍间隔不把它抬高；停顿与重复时间戳不进窗口', () => {
  const est = new RefreshPeriodEstimator()
  assert.equal(est.periodMs(), null, '样本不足时不给周期')
  let t = 0
  assert.ok(Number.isNaN(est.push(t)), '第一次没有上一帧，返回 NaN')
  for (let i = 0; i < 100; i++) {
    t += i % 10 === 9 ? 13.889 : 6.944 // 每 10 帧丢一帧
    est.push(t)
  }
  assert.ok(Math.abs(est.push(t + 1000) - 1000) < 1e-9, '返回原始差值，但停顿不进窗口')
  assert.ok(Math.abs(est.push(t + 1000)) < 1e-9, '重复的时间戳返回 0，不计')
  const p = est.periodMs()
  assert.ok(p !== null && Math.abs(p - 6.944) < 0.01, `周期应为 6.944，实际 ${p}`)
})

test('清空窗口：clear 之后没有周期、没有平均，下一次 push 只记时间戳', () => {
  const est = new RefreshPeriodEstimator()
  for (let i = 0; i <= 20; i++) est.push(i * 16.7)
  assert.notEqual(est.periodMs(), null)
  est.clear()
  assert.equal(est.periodMs(), null)
  assert.equal(est.meanIntervalMs(), null)
  assert.ok(Number.isNaN(est.push(1000)))
  assert.equal(est.meanIntervalMs(), null)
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

test('掉帧判定：一帧的时长超过刷新周期的 1.5 倍才算；断开（超过 1000 ms）两边都不算；没有周期或没有间隔也不算', () => {
  assert.equal(DROP_BREAK_MS, 1000)
  assert.equal(isDroppedFrame(16.7, 16.67), false)
  assert.equal(isDroppedFrame(25, 16.67), false, '25 ms 还没超过 1.5 倍')
  assert.equal(isDroppedFrame(25.1, 16.67), true)
  assert.equal(isDroppedFrame(1000, 16.67), true, '正好 1000 ms 仍算')
  assert.equal(isDroppedFrame(1000.5, 16.67), false, '超过 1000 ms 是断开')
  assert.equal(isDroppedFrame(40, null), false)
  assert.equal(isDroppedFrame(Number.NaN, 16.67), false)
})

test('分位数用最近秩法；窗口统计：脚本超周期占比 = 脚本耗时超过周期的帧 / 总帧数；没有周期时不给占比', () => {
  const values = Array.from({ length: 100 }, (_, i) => i + 1)
  assert.equal(percentile(values, 50), 50)
  assert.equal(percentile(values, 95), 95)
  assert.equal(percentile(values, 99), 99)
  const ring = new FrameRing(128)
  values.forEach((v, i) => ring.push({ ...newFrameRecord(), atMs: i, totalMs: v, intervalMs: 16 }))
  const s = new WindowSummarizer(128).summarize(ring, 1e9, 50)
  assert.equal(s.count, 100)
  assert.equal(s.p50Ms, 50)
  assert.equal(s.p95Ms, 95)
  assert.equal(s.p99Ms, 99)
  assert.equal(s.scriptOverPeriodRatio, 0.5, '超过 50 ms 的是 51..100，共 50 帧')
  assert.equal(new WindowSummarizer(128).summarize(ring, 1e9, null).scriptOverPeriodRatio, null)
})

test('掉帧占比 = 间隔超过 1.5 倍周期的帧 / 进分母的帧（有间隔、不是断开）；断开的帧两边都不计；窗口之外的帧不计', () => {
  const ring = new FrameRing(16)
  const intervals = [16.7, 16.7, 33.4, 16.7, 2000, 16.7, 50] // 33.4 与 50 掉帧；2000 是断开
  intervals.forEach((iv, i) => ring.push({ ...newFrameRecord(), atMs: i * 10, totalMs: 3, intervalMs: iv }))
  const s = new WindowSummarizer(16).summarize(ring, 1e9, 16.7)
  assert.equal(s.intervalCount, 6)
  assert.equal(s.droppedCount, 2)
  assert.ok(Math.abs(s.droppedRatio! - 2 / 6) < 1e-9)
  assert.equal(s.scriptOverPeriodRatio, 0)
  assert.equal(new WindowSummarizer(16).summarize(ring, 1e9, null).droppedRatio, null)
  // 窗口 25 ms：最新帧在 60 ms，只留 40、50、60 三帧（i = 4, 5, 6）。
  assert.equal(new WindowSummarizer(16).summarize(ring, 25, 16.7).count, 3)
})

test('环形缓冲：容量固定，覆盖最旧的帧；按年龄读（0 为最新）；clear 清掉内容但 written 不回落', () => {
  const ring = new FrameRing(4)
  for (let i = 1; i <= 6; i++) ring.push({ ...newFrameRecord(), atMs: i * 10, totalMs: i })
  assert.equal(ring.length, 4)
  assert.equal(ring.written, 6)
  assert.equal(ring.at(0).totalMs, 6)
  assert.equal(ring.at(3).totalMs, 3)
  const out = newFrameRecord()
  ring.readInto(1, out)
  assert.equal(out.totalMs, 5)
  ring.clear()
  assert.equal(ring.length, 0)
  assert.equal(ring.written, 6)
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

test('开启时：收尾放在 microtask 里做（排在 Svelte 的 DOM 刷新之后）；收尾后的帧要等下一帧开始，才带着时长进环', async () => {
  const c = manualClock()
  const rec = new FrameStatisticsRecorder(c)
  rec.enabled = true
  c.t = 10
  rec.begin(1000)
  c.t = 11
  rec.checkpoint('judgement')
  c.t = 12
  rec.checkpoint('pixi')
  c.t = 13
  rec.seal()
  assert.equal(rec.ring.length, 0, '收尾前不记帧')
  c.t = 14
  await Promise.resolve()
  assert.equal(rec.ring.length, 0, '收尾了也还不进环：时长要等下一帧的时间戳')
  c.t = 15
  rec.begin(1016.7)
  assert.equal(rec.ring.length, 1)
  const f = rec.ring.at(0)
  assert.deepEqual([f.frameMs, f.totalMs, f.judgementMs, f.pixiMs, f.restMs, f.hudMs], [1000, 4, 1, 1, 1, 1])
  assert.ok(Math.abs(f.intervalMs - 16.7) < 1e-9, '这一帧的时长 = 下一帧时间戳 − 它自己的时间戳')
  assert.equal(rec.open, true, '新的一帧已经开着')
})

test('掉帧归属：一帧的时长记在它自己身上（它的 rAF 到下一帧的 rAF）；回调慢的那一帧就是掉帧，它的脚本段仍在周期以内', async () => {
  const c = manualClock()
  const rec = new FrameStatisticsRecorder(c)
  rec.enabled = true
  const stamps: number[] = []
  let ts = 0
  for (let i = 0; i < 20; i++) {
    stamps.push(ts)
    ts += i === 11 ? 50 : 16.7 // 第 11 帧之后的那一帧晚到：第 11 帧的时长是 50 ms
  }
  for (const stamp of stamps) {
    c.t = stamp
    rec.begin(stamp)
    c.t = stamp + 1
    rec.checkpoint('judgement')
    c.t = stamp + 2
    rec.checkpoint('pixi')
    c.t = stamp + 3
    rec.seal()
    await Promise.resolve()
  }
  assert.equal(rec.ring.length, 19, '最后一帧还没有下一帧，不进环')
  const late = Array.from({ length: rec.ring.length }, (_, age) => rec.ring.at(age)).find((f) => f.frameMs === stamps[11])!
  const before = Array.from({ length: rec.ring.length }, (_, age) => rec.ring.at(age)).find((f) => f.frameMs === stamps[10])!
  assert.ok(Math.abs(late.intervalMs - 50) < 1e-9, `第 11 帧的时长应为 50，实际 ${late.intervalMs}`)
  assert.ok(Math.abs(before.intervalMs - 16.7) < 1e-9, '前一帧的时长不被它的晚到影响')
  assert.equal(late.totalMs, 3, '脚本段照常，只有间隔变长')
  assert.equal(isDroppedFrame(late.intervalMs, 16.7), true)
})

test('开关：真正切换才清空（窗口、环、待收尾的帧、堆基线）；Minimal 与 Full 之间切换（true → true）保留窗口', async () => {
  const c = manualClock()
  const rec = new FrameStatisticsRecorder(c)
  rec.enabled = true
  for (let k = 0; k < 14; k++) {
    c.t = k * 16.7
    rec.begin(k * 16.7)
    c.t += 1
    rec.checkpoint('judgement')
    rec.checkpoint('pixi')
    rec.seal()
    await Promise.resolve()
  }
  assert.notEqual(rec.refresh.periodMs(), null)
  assert.ok(rec.ring.length > 0)
  rec.enabled = true
  assert.notEqual(rec.refresh.periodMs(), null, 'true → true 不清空')
  assert.ok(rec.ring.length > 0)
  rec.enabled = false
  assert.equal(rec.refresh.periodMs(), null)
  assert.equal(rec.ring.length, 0)
  rec.enabled = true
  assert.equal(rec.refresh.meanIntervalMs(), null, '重新打开时窗口从空开始')
  assert.equal(rec.ring.length, 0)
})

test('收尾的 microtask 只建一次：每帧 seal 排进去的是同一个函数（热路径不建闭包）', async () => {
  const seen: unknown[] = []
  const original = globalThis.queueMicrotask
  globalThis.queueMicrotask = (fn: VoidFunction) => {
    seen.push(fn)
    original(fn)
  }
  try {
    const c = manualClock()
    const rec = new FrameStatisticsRecorder(c)
    rec.enabled = true
    for (let k = 0; k < 3; k++) {
      c.t = k * 16
      rec.begin(k * 16)
      rec.checkpoint('judgement')
      rec.checkpoint('pixi')
      rec.seal()
    }
    await Promise.resolve()
  } finally {
    globalThis.queueMicrotask = original
  }
  assert.equal(seen.length, 3)
  assert.ok(seen.every((fn) => fn === seen[0]))
})

test('叠层成本：每次回调上报的耗时，加上记录器各入口（含收尾的堆读数）的耗时，除以回调次数', () => {
  let t = 0
  const rec = new FrameStatisticsRecorder({ now: () => (t += 0.01), heapBytes: () => null })
  assert.equal(rec.overlayCostMs(), 0)
  rec.enabled = true
  rec.begin(0)
  rec.noteOverlayTick(0)
  assert.ok(rec.overlayCostMs() > 0, '记录器自己的那一次 begin 也算进叠层成本')
  rec.noteOverlayTick(0.4)
  rec.noteOverlayTick(0.4)
  assert.ok(rec.overlayCostMs() > 0.25 && rec.overlayCostMs() < 0.35, `两次回调加起来 0.8、三次取平均，实际 ${rec.overlayCostMs()}`)
})

test('GC 近似：堆读数回落超过阈值的那一帧标 gc；增长或持平不标；读不到堆时 gcAvailable 为假', async () => {
  const heap = [10_000_000, 9_000_000, 9_000_000, 9_000_100]
  let h = 0
  const c = manualClock()
  const rec = new FrameStatisticsRecorder(
    { now: () => c.t, heapBytes: () => heap[Math.min(h++, heap.length - 1)]! },
    { heapSampleIntervalMs: 0, gcDropBytes: 256 * 1024 },
  )
  rec.enabled = true
  for (let k = 0; k < 5; k++) {
    c.t = k * 16
    rec.begin(k * 16)
    rec.checkpoint('judgement')
    rec.checkpoint('pixi')
    rec.seal()
    await Promise.resolve()
  }
  assert.equal(rec.gcAvailable, true)
  // 环里是前四帧（第五帧还没有下一帧）：年龄 0 是第四帧。第二帧的堆回落 1 MB，标在第二帧上。
  assert.deepEqual([0, 1, 2, 3].map((age) => rec.ring.at(age).gc), [false, false, true, false])

  const none = new FrameStatisticsRecorder({ now: () => 0, heapBytes: () => null }, { heapSampleIntervalMs: 0 })
  none.enabled = true
  none.begin(0)
  none.checkpoint('judgement')
  none.checkpoint('pixi')
  none.seal()
  await Promise.resolve()
  none.begin(16)
  assert.equal(none.gcAvailable, false)
  assert.equal(none.ring.at(0).gc, false)
})
