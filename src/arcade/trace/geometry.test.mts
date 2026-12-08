// #160 Trace geometry: the look-ahead follows the beat length, the scroll is continuous across timing changes, the line
// passes through every node and follows hold curves, and the beat grid is where the timing says.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { convertTrace } from './convert.ts'
import { TraceBeatClock, TracePath, TraceScroll, traceBeatsBetween, tracePreemptMs } from './geometry.ts'
import { traceShapesBeatmap } from './traceFixtures.mts'

test('look-ahead: three beats, clamped to [800, 1800] ms', () => {
  assert.equal(tracePreemptMs(500), 1500)
  assert.equal(tracePreemptMs(300), 900)
  assert.equal(tracePreemptMs(240), 800)
  assert.equal(tracePreemptMs(1000), 1800)
})

test('scroll: one look-ahead unit per preempt inside a section, continuous and increasing across sections', () => {
  const scroll = new TraceScroll([
    { time: 0, beatLength: 500, meter: 4 },
    { time: 3000, beatLength: 300, meter: 4 },
  ])
  assert.equal(scroll.pos(0), 0)
  assert.ok(Math.abs(scroll.pos(1500) - 1) < 1e-12, 'a node 1500 ms ahead at 120 BPM is exactly at the top')
  assert.ok(Math.abs(scroll.pos(3000) - 2) < 1e-12)
  assert.ok(Math.abs(scroll.pos(3900) - 3) < 1e-12, 'after the change a unit is 900 ms')
  assert.ok(Math.abs(scroll.pos(-1500) + 1) < 1e-12, 'extends backwards before the first section')
  assert.equal(scroll.preemptAt(100), 1500)
  assert.equal(scroll.preemptAt(3100), 900)
  let prev = Number.NEGATIVE_INFINITY
  for (let t = -2000; t < 6000; t += 37) {
    const p = scroll.pos(t)
    assert.ok(p > prev, `increasing at ${t}`)
    prev = p
  }
})

test('path: through every node head, along hold curves, smoothstep between nodes', () => {
  const chart = convertTrace({ beatmap: traceShapesBeatmap(), difficulty: traceShapesBeatmap().difficulty })
  const path = new TracePath(chart.objects)
  for (const o of chart.objects) assert.equal(path.lateralAt(o.time), o.lateral, `head at ${o.time}`)
  const hold = chart.objects[8]!
  const curve = hold.curve!
  for (let i = 0; i < curve.length; i++) {
    const t = hold.time + ((hold.endTime - hold.time) * i) / (curve.length - 1)
    assert.ok(Math.abs(path.lateralAt(t) - curve[i]!) < 1e-12, `curve sample ${i}`)
  }
  // Between samples the curve has no corners: the slope just before an inner sample equals the slope just after it.
  const step = (hold.endTime - hold.time) / (curve.length - 1)
  const slope = (t: number): number => (path.lateralAt(t + 1e-3) - path.lateralAt(t - 1e-3)) / 2e-3
  for (let i = 1; i < curve.length - 1; i++) {
    const t = hold.time + step * i
    const before = (path.lateralAt(t) - path.lateralAt(t - step * 0.01)) / (step * 0.01)
    const after = (path.lateralAt(t + step * 0.01) - path.lateralAt(t)) / (step * 0.01)
    if (Math.abs(curve[i + 1]! - curve[i]! - (curve[i]! - curve[i - 1]!)) > 1e-6) {
      assert.ok(Math.abs(before - after) < Math.abs(slope(t)) * 0.1 + 1e-6, `smooth at curve sample ${i}: ${before} vs ${after}`)
    }
  }
  const a = chart.objects[0]!
  const b = chart.objects[1]!
  const mid = path.lateralAt((a.time + b.time) / 2)
  assert.ok(Math.abs(mid - (a.lateral + b.lateral) / 2) < 1e-12, 'smoothstep is symmetric at the midpoint')
  const early = path.lateralAt(a.time + (b.time - a.time) * 0.1)
  assert.ok(Math.abs(early - a.lateral) < Math.abs(b.lateral - a.lateral) * 0.05, 'and leaves the node gently')
  assert.equal(path.lateralAt(-10_000), chart.objects[0]!.lateral)
  assert.equal(path.lateralAt(100_000), chart.objects.at(-1)!.lateral)
  const samples = path.sampleTimes(900, 2100, 20)
  assert.equal(samples[0], 900)
  assert.equal(samples.at(-1), 2100)
  for (let i = 1; i < samples.length; i++) assert.ok(samples[i]! > samples[i - 1]! && samples[i]! - samples[i - 1]! <= 20 + 1e-9)
})

test('beats: grid per section (extended backwards before the first), downbeats on the measure, phase at a time', () => {
  const timing = [
    { time: 1000, beatLength: 500, meter: 4 },
    { time: 3000, beatLength: 400, meter: 3 },
  ]
  const beats = traceBeatsBetween(timing, 0, 4300)
  assert.deepEqual(
    beats.map((b) => [b.time, b.downbeat]),
    [
      [0, false],
      [500, false],
      [1000, true],
      [1500, false],
      [2000, false],
      [2500, false],
      [3000, true],
      [3400, false],
      [3800, false],
      [4200, true],
    ],
  )
  const clock = new TraceBeatClock(timing)
  const b = clock.beatAt(3500)
  assert.equal(b.index, 1)
  assert.ok(Math.abs(b.phase - 0.25) < 1e-12)
  assert.equal(b.downbeat, false)
  assert.equal(clock.beatAt(4200).downbeat, true)
  assert.equal(clock.beatAt(1000).phase, 0)
})
