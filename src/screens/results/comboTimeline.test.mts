// #17 PR-B：全曲连击条：断连切段、最长段、失败收在失败时刻、休息段不断连、没有命中、缺时刻时按序号均分。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { createHitEvent, type HitEvent } from '../../scoring/hitEvent.ts'
import { comboTimeline, formatSongTime, mapTimelineOf, type MapTimeline } from './comboTimeline.ts'

function ev(timeMs: number | undefined, result: HitResult = HitResult.Great): HitEvent {
  return createHitEvent({ timeOffsetMs: 0, gameplayRate: 1, result, hitObject: null, lastHitObject: null, endTimeMs: timeMs })
}

const MAP: MapTimeline = { startMs: 0, endMs: 10_000, breaks: [] }

function assertFinite(model: unknown): void {
  const text = JSON.stringify(model, (_k, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? `BAD:${v}` : v))
  assert.ok(!text.includes('BAD:'), text)
}

test('一次 miss 把条切成两段，最长的一段标出来；miss 落在它的物件时刻', () => {
  const events = [ev(1000), ev(2000), ev(3000), ev(4000, HitResult.Miss), ev(5000), ev(6000)]
  const t = comboTimeline(events, MAP, null)
  assert.equal(t.timeBased, true)
  assert.deepEqual(
    t.runs.map((r) => [r.from, r.to, r.combo, r.best]),
    [
      [0, 0.4, 3, true],
      [0.4, 1, 2, false],
    ],
  )
  assert.deepEqual(t.breaks, [{ at: 0.4, timeMs: 4000, kind: 'miss' }])
  assert.equal(t.bestCombo, 3)
  assert.equal(t.failAt, null)
})

test('滑条 tick miss 也断连（官方 `BreaksCombo`），标成 tick；不计连击的判定（小 tick、奖励）不影响', () => {
  const events = [ev(1000), ev(2000, HitResult.LargeTickMiss), ev(3000, HitResult.SmallTickMiss), ev(4000, HitResult.LargeBonus), ev(5000)]
  const t = comboTimeline(events, MAP, null)
  assert.deepEqual(t.breaks.map((b) => b.kind), ['tick'])
  assert.deepEqual(t.runs.map((r) => r.combo), [1, 1])
  assert.deepEqual(t.runs.map((r) => r.best), [true, false], '同长取最早')
})

test('失败的局：最后一段收在失败时刻，后面不画段', () => {
  const events = [ev(1000), ev(2000), ev(3000, HitResult.Miss), ev(3500, HitResult.Miss)]
  const t = comboTimeline(events, MAP, 3600)
  assert.equal(t.failAt, 0.36)
  const last = t.runs.at(-1)!
  assert.equal(last.to, 0.36)
  assert.ok(t.runs.every((r) => r.to <= 0.36))
  assertFinite(t)
})

test('失败时没有任何判定：一段空的段从 0 到失败时刻，不出 NaN', () => {
  const t = comboTimeline([], MAP, 2500)
  assert.equal(t.failAt, 0.25)
  assert.deepEqual(t.runs.map((r) => [r.from, r.to, r.combo, r.best]), [[0, 0.25, 0, false]])
  assert.equal(t.bestCombo, 0)
  assertFinite(t)
})

test('没有命中、没有谱面：条为空也不出 NaN', () => {
  const t = comboTimeline([], null, null)
  assert.equal(t.timeBased, false)
  assert.deepEqual(t.runs.map((r) => [r.from, r.to, r.combo]), [[0, 1, 0]])
  assert.deepEqual(t.pauses, [])
  assertFinite(t)
})

test('休息段不切断连击，在条上单独标出；超出两端的休息段被截在条内', () => {
  const map: MapTimeline = { startMs: 0, endMs: 10_000, breaks: [{ startMs: 3000, endMs: 6000 }, { startMs: 9500, endMs: 12_000 }, { startMs: 5, endMs: 5 }] }
  const events = [ev(1000), ev(2000), ev(7000), ev(8000)]
  const t = comboTimeline(events, map, null)
  assert.deepEqual(t.runs.map((r) => r.combo), [4], '休息不断连')
  assert.deepEqual(t.pauses, [
    { from: 0.3, to: 0.6 },
    { from: 0.95, to: 1 },
  ])
})

test('谱面时间轴从第一个物件起：起点不在 0 时按真实时刻换算', () => {
  const t = comboTimeline([ev(20_000), ev(25_000, HitResult.Miss), ev(30_000)], { startMs: 20_000, endMs: 40_000, breaks: [] }, null)
  assert.equal(t.startMs, 20_000)
  assert.equal(t.breaks[0]!.at, 0.25)
  assert.equal(formatSongTime(t.endMs!), '0:40')
  assert.equal(formatSongTime(138_400), '2:18')
  assert.equal(formatSongTime(-5), '0:00')
})

test('事件缺物件时刻（旧构造点）：整条按序号均分，不画休息段', () => {
  const t = comboTimeline([ev(undefined), ev(undefined, HitResult.Miss), ev(undefined), ev(undefined)], { ...MAP, breaks: [{ startMs: 3000, endMs: 6000 }] }, null)
  assert.equal(t.timeBased, false)
  assert.equal(t.breaks[0]!.at, 0.375)
  assert.equal(t.breaks[0]!.timeMs, null)
  assert.deepEqual(t.pauses, [])
})

test('乱序的事件按物件时刻排好再走（同一时刻保持原序）', () => {
  const t = comboTimeline([ev(3000), ev(1000, HitResult.Miss), ev(2000)], MAP, null)
  assert.deepEqual(t.runs.map((r) => r.combo), [0, 2])
})

test('谱面时间轴：第一个物件起、最晚的结束止（转盘、长条取结束时刻），休息段原样带上；没有物件为 null', () => {
  const tl = mapTimelineOf([{ time: 500 }, { time: 1000, endTime: 4000 }, { time: 3000 }], [{ startTime: 1500, endTime: 2500 }])
  assert.deepEqual(tl, { startMs: 500, endMs: 4000, breaks: [{ startMs: 1500, endMs: 2500 }] })
  assert.equal(mapTimelineOf([], []), null)
})

test('20 万个命中事件：不因展开参数抛 RangeError，时间轴与断连位置照常', () => {
  const N = 200_000
  const events: HitEvent[] = []
  for (let i = 0; i < N; i++) events.push(ev(i, i === 100_000 ? HitResult.Miss : HitResult.Great))
  const t = comboTimeline(events, { startMs: 0, endMs: N, breaks: [] }, null)
  assert.equal(t.timeBased, true)
  assert.equal(t.startMs, 0)
  assert.equal(t.endMs, N)
  assert.equal(t.breaks.length, 1)
  assert.equal(t.bestCombo, 100_000)
  // 没有谱面时间轴时也一样（极值取自事件本身）
  const noMap = comboTimeline(events, null, null)
  assert.equal(noMap.startMs, 0)
  assert.equal(noMap.endMs, N - 1)
})
