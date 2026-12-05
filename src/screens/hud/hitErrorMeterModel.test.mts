// 07b：判定误差条（官方 `BarHitErrorMeter.cs`，`pinned-b11b274d`）的模型。期望值是从官方常量与公式手算的字面数：
//   - 色条列表 = `HitWindows.GetAllAvailableWindows()` 里 `IsHit` 的各档（`:84`），按结果从低到高；最大窗 = 第一档的窗，至少 1（`:344`）。
//     osu OD 5：Meh 149.5、Ok 99.5、Great 49.5（`OsuHitWindows`：floor(范围插值) − 0.5，范围 (200, 150, 100) / (140, 100, 60) / (80, 50, 20)）。
//     taiko OD 5：Ok 79.5、Great 34.5（范围 (120, 80, 50) / (50, 35, 20)）。
//     mania OD 5 无 mod：Meh 136.5、Ok 112.5、Good 82.5、Great 49.5、Perfect 19.5（`floor(范围插值) + 0.5`）。
//     catch：判定窗恒为空，`EmptyHitWindows` 允许所有档、窗都是 0（`HitWindows.cs:111-118`）⇒ 五档、窗 0，最大窗取 1。
//   - 位置 = clamp((偏差 / 最大窗 + 1) / 2, 0, 1)（`:435`）。浮动平均 = 平均 × 0.9 + 偏差 × 0.1（`:431`）。
//   - 线条条数上限 50：已有的条数 > 50 时，把第一条「还要活 > 100 × 1.1 ms」的条改成 100 ms 内淡出（`:408-419`）。
//   - 只画命中且有判定窗的（`:402-406`）；seek 清空（`HitErrorMeter.cs:45-46`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { colourBarSpecs, FULL_LINE_CAP, HitErrorFeed, HitErrorMeterModel, hitWindowsForMeter, isMeterJudgement, JudgementRing, LINE_FADE_IN_MS, LINE_FADE_OUT_MS, relativePosition } from './hitErrorMeterModel.ts'

test('判定窗：四种模式 OD 5 的各档（独立手算）', () => {
  assert.deepEqual(hitWindowsForMeter('osu', 5), [
    { result: HitResult.Meh, lengthMs: 149.5 },
    { result: HitResult.Ok, lengthMs: 99.5 },
    { result: HitResult.Great, lengthMs: 49.5 },
  ])
  assert.deepEqual(hitWindowsForMeter('taiko', 5), [
    { result: HitResult.Ok, lengthMs: 79.5 },
    { result: HitResult.Great, lengthMs: 34.5 },
  ])
  assert.deepEqual(hitWindowsForMeter('mania', 5), [
    { result: HitResult.Meh, lengthMs: 136.5 },
    { result: HitResult.Ok, lengthMs: 112.5 },
    { result: HitResult.Good, lengthMs: 82.5 },
    { result: HitResult.Great, lengthMs: 49.5 },
    { result: HitResult.Perfect, lengthMs: 19.5 },
  ])
  assert.deepEqual(hitWindowsForMeter('catch', 5).map((w) => w.lengthMs), [0, 0, 0, 0, 0])
  assert.equal(hitWindowsForMeter('catch', 5).at(-1)?.result, HitResult.Perfect)
})

test('mania 的 HR（× 1.4）与速率（DT 1.5）乘进判定窗：floor(范围插值 × 速率 ÷ 难度乘数) + 0.5', () => {
  // OD 5：Great 范围值 49；HR：49 × 1 ÷ 1.4 = 35 → 35.5；DT：49 × 1.5 = 73.5 → 73.5 + … floor 73 + 0.5 = 73.5。
  const hr = hitWindowsForMeter('mania', 5, { difficultyMultiplier: 1.4, speedMultiplier: 1 })
  assert.equal(hr.find((w) => w.result === HitResult.Great)?.lengthMs, 35.5)
  const dt = hitWindowsForMeter('mania', 5, { difficultyMultiplier: 1, speedMultiplier: 1.5 })
  assert.equal(dt.find((w) => w.result === HitResult.Great)?.lengthMs, 73.5)
})

test('色条：高度 = 窗 ÷ 最大窗；只有第一条带渐变；catch 的最大窗取 1、所有条高 0', () => {
  const bars = colourBarSpecs(hitWindowsForMeter('osu', 5))
  assert.deepEqual(bars.map((b) => b.result), [HitResult.Meh, HitResult.Ok, HitResult.Great])
  assert.deepEqual(bars.map((b) => b.gradient), [true, false, false])
  assert.equal(bars[0]!.height, 1)
  assert.ok(Math.abs(bars[1]!.height - 99.5 / 149.5) < 1e-12)
  assert.ok(Math.abs(bars[2]!.height - 49.5 / 149.5) < 1e-12)
  assert.deepEqual(colourBarSpecs(hitWindowsForMeter('catch', 5)).map((b) => b.height), [0, 0, 0, 0, 0])
})

test('位置：0 在正中，±最大窗在两端，超出夹住', () => {
  assert.equal(relativePosition(0, 149.5), 0.5)
  assert.equal(relativePosition(-149.5, 149.5), 0)
  assert.equal(relativePosition(149.5, 149.5), 1)
  assert.equal(relativePosition(74.75, 149.5), 0.75)
  assert.equal(relativePosition(1000, 149.5), 1)
  assert.equal(relativePosition(-1000, 149.5), 0)
  assert.equal(relativePosition(10, 0), 1) // 最大窗至少 1：10 / 1 = 10 → 夹到 1
})

test('哪些判定画线：命中的、有判定窗的', () => {
  assert.equal(isMeterJudgement({ result: HitResult.Great, hasHitWindows: true }), true)
  assert.equal(isMeterJudgement({ result: HitResult.Meh, hasHitWindows: true }), true)
  assert.equal(isMeterJudgement({ result: HitResult.Perfect, hasHitWindows: true }), true)
  assert.equal(isMeterJudgement({ result: HitResult.Miss, hasHitWindows: true }), false)
  assert.equal(isMeterJudgement({ result: HitResult.Great, hasHitWindows: false }), false)
  assert.equal(isMeterJudgement({ result: HitResult.LargeTickHit, hasHitWindows: true }), false)
})

test('模型：线条的位置与颜色档、浮动平均、5100 ms 后过期', () => {
  const m = new HitErrorMeterModel(hitWindowsForMeter('osu', 5))
  const a = m.push(74.75, HitResult.Ok, 1000)!
  assert.equal(a.y, 0.75)
  assert.equal(a.result, HitResult.Ok)
  assert.ok(Math.abs(m.average - 7.475) < 1e-12)
  m.push(74.75, HitResult.Ok, 1100)
  assert.ok(Math.abs(m.average - (7.475 * 0.9 + 7.475)) < 1e-12)
  assert.equal(m.lines.length, 2)
  // 淡入 100 + 淡出 5000：第一条在 1000 + 5100 = 6100 过期。
  m.prune(6099)
  assert.equal(m.lines.length, 2)
  m.prune(6100)
  assert.equal(m.lines.length, 1)
})

test('模型：超过 50 条时第一条仍会活很久的线被改成 100 ms 内淡出；已经在快淡的不再被选', () => {
  const m = new HitErrorMeterModel(hitWindowsForMeter('osu', 5))
  for (let i = 0; i < 51; i++) m.push(0, HitResult.Great, 0)
  assert.equal(m.lines.length, 51)
  // 第 52 条到来时已有 51 条 > 50：最早的一条改成 t + 100 ms 结束。
  m.push(0, HitResult.Great, 10)
  assert.equal(m.lines.length, 52)
  assert.equal(m.lines[0]!.endMs, 110)
  assert.equal(m.lines[1]!.endMs, 5100)
  // 再来一条：已有 52 条 > 50，第一条已经是快淡（结束时间不晚于现在 + 110），挑下一条。
  m.push(0, HitResult.Great, 20)
  assert.equal(m.lines[1]!.endMs, 120)
  m.prune(120)
  assert.equal(m.lines.length, 51)
})

test('模型：清空（seek）去掉所有线，平均不动', () => {
  const m = new HitErrorMeterModel(hitWindowsForMeter('osu', 5))
  m.push(100, HitResult.Ok, 0)
  const before = m.average
  m.clear()
  assert.equal(m.lines.length, 0)
  assert.equal(m.average, before)
})

// ---- 327：追帧中不建线（`HitErrorFeed`：`ArgonHud` 里数据流的纯函数版本） ----

const OSU_WINDOWS = hitWindowsForMeter('osu', 5)
const judgement = (timeOffsetMs: number, result: HitResult = HitResult.Great) => ({ timeOffsetMs, result, hasHitWindows: true })

test('327 缓冲：只留最近 51 条，按加入的顺序取出，取出后为空', () => {
  assert.equal(FULL_LINE_CAP, 51)
  const ring = new JudgementRing()
  for (let i = 0; i < 60; i++) ring.add({ timeOffsetMs: i, result: HitResult.Great })
  assert.equal(ring.size, 51)
  const out = ring.drain()
  assert.equal(out.length, 51)
  assert.equal(out[0]!.timeOffsetMs, 9)
  assert.equal(out[50]!.timeOffsetMs, 59)
  assert.equal(ring.size, 0)
})

test('327 平均与建线分开：noteAverage 只动平均，push 的平均逐位相同', () => {
  const a = new HitErrorMeterModel(OSU_WINDOWS)
  const b = new HitErrorMeterModel(OSU_WINDOWS)
  for (const off of [12.5, -40, 7, 99]) {
    a.push(off, HitResult.Great, 0)
    b.noteAverage(off)
  }
  assert.equal(b.average, a.average)
  assert.equal(b.lines.length, 0)
  assert.equal(a.lines.length, 4)
})

test('327 追帧中：屏上没有线，平均逐条累加，判定攒进缓冲', () => {
  const f = new HitErrorFeed(OSU_WINDOWS)
  const events = Array.from({ length: 10 }, (_, i) => judgement(i * 3 - 10))
  assert.equal(f.feed(events, 1000, true), true)
  assert.equal(f.meter.lines.length, 0)
  const ref = new HitErrorMeterModel(OSU_WINDOWS)
  for (const e of events) ref.push(e.timeOffsetMs, e.result, 0)
  assert.equal(f.meter.average, ref.average)
})

test('327 追上那一帧：缓冲一次建成线，与判定逐个到来（不追帧）的线和平均一致', () => {
  const events = Array.from({ length: 120 }, (_, i) => judgement(((i * 37) % 80) - 40))
  const normal = new HitErrorFeed(OSU_WINDOWS)
  for (let i = 1; i <= events.length; i++) normal.feed(events.slice(0, i), i * 50, false)
  const catchUp = new HitErrorFeed(OSU_WINDOWS)
  for (let i = 25; i <= 100; i += 25) catchUp.feed(events.slice(0, i), i, true)
  assert.equal(catchUp.meter.lines.length, 0)
  catchUp.feed(events, 9999, false)
  // 完整的线（不含快淡中的）：条数、结果档、位置逐项一致；寿命从各自的建线时刻起算，不比较时间。
  const full = (m: HitErrorMeterModel) => m.lines.filter((l) => l.endMs - l.startMs >= LINE_FADE_IN_MS + LINE_FADE_OUT_MS).map((l) => [l.result, l.y])
  assert.equal(full(catchUp.meter).length, FULL_LINE_CAP)
  assert.deepEqual(full(catchUp.meter), full(normal.meter))
  assert.equal(catchUp.meter.average, normal.meter.average)
})

test('327 seek（清空）：清线与缓冲，平均不动；之后没有攒下的判定冒出来', () => {
  const f = new HitErrorFeed(OSU_WINDOWS)
  f.feed([judgement(10), judgement(-5)], 0, false)
  f.feed([judgement(10), judgement(-5), judgement(30)], 10, true)
  const before = f.meter.average
  f.clear()
  assert.equal(f.meter.lines.length, 0)
  assert.equal(f.meter.average, before)
  f.feed([], 20, false)
  assert.equal(f.meter.lines.length, 0)
})

test('327 倒带（判定列表变短）：清线与缓冲，平均不动', () => {
  const f = new HitErrorFeed(OSU_WINDOWS)
  const events = [judgement(10), judgement(-5), judgement(30)]
  f.feed(events, 0, false)
  assert.equal(f.meter.lines.length, 3)
  const before = f.meter.average
  f.feed(events.slice(0, 1), 100, false)
  assert.equal(f.meter.lines.length, 0)
  assert.equal(f.meter.average, before)
})

test('#121 倒带计数：判定列表每变短一次加一（血条据此收掉失误显示）；失误、命中计数照旧不减', () => {
  const f = new HitErrorFeed(OSU_WINDOWS)
  const events = [judgement(10), judgement(0, HitResult.Miss), judgement(30)]
  f.feed(events, 0, false)
  assert.equal(f.reverts, 0)
  assert.equal(f.misses, 1)
  f.feed(events.slice(0, 1), 100, false)
  assert.equal(f.reverts, 1)
  assert.equal(f.misses, 1)
  f.feed(events.slice(0, 1), 200, false)
  assert.equal(f.reverts, 1, '长度没变短不算')
  f.feed([], 300, false)
  assert.equal(f.reverts, 2)
})
