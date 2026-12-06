// #160 Scanline: the line's phase is a pure function of the track time (zero drift), sweeps are whole beats, and timing
// changes join without jumps by the bridge rule of `timing.ts`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { beatmapOf } from './scanlineFixtures.mts'
import { beatAt, beatsPerSweepFor, buildScanTiming, directionAt, lineProgressAt, nextTurnAfter, sweepAt, timeOfSweep, DEFAULT_BEAT_LENGTH_MS } from './timing.ts'

function timingOf(points: readonly string[]) {
  return buildScanTiming(beatmapOf([], { timing: points }))
}

test('beats per sweep: meter * 2^j closest to 1.8 s by ratio', () => {
  assert.equal(beatsPerSweepFor(500, 4), 4) // 120 BPM: one bar, 2000 ms
  assert.equal(beatsPerSweepFor(400, 4), 4) // 150 BPM: 1600 ms
  assert.equal(beatsPerSweepFor(300, 4), 8) // 200 BPM: 2400 ms (1200 is further by ratio)
  assert.equal(beatsPerSweepFor(250, 4), 8) // 240 BPM: 2000 ms
  assert.equal(beatsPerSweepFor(1000, 4), 2) // 60 BPM: half a bar, 2000 ms
  assert.equal(beatsPerSweepFor(500, 3), 3) // 3/4 at 120 BPM: one bar, 1500 ms
  assert.equal(beatsPerSweepFor(200, 7), 7) // 7/8-like meters stay whole bars
})

test('one section: the line starts at the left edge on the timing point and turns on every sweep boundary', () => {
  const timing = timingOf(['1000,500,4,1,0,100,1,0'])
  assert.equal(timing.sections[0]!.sweepMs, 2000)
  assert.equal(lineProgressAt(timing, 1000), 0)
  assert.equal(lineProgressAt(timing, 2000), 0.5)
  assert.equal(directionAt(timing, 2000), 1)
  assert.equal(lineProgressAt(timing, 3000), 1)
  assert.equal(directionAt(timing, 3000), -1, 'at an exact turn the direction is the new sweep')
  assert.equal(lineProgressAt(timing, 4000), 0.5)
  assert.equal(lineProgressAt(timing, 5000), 0)
  // Before the first timing point the section extends backwards (still bouncing between the edges).
  assert.equal(lineProgressAt(timing, 0), 0.5)
  assert.equal(directionAt(timing, 0), -1)
  assert.equal(nextTurnAfter(timing, 2000), 3000)
  assert.equal(nextTurnAfter(timing, 3000), 5000)
})

test('zero drift: the phase only depends on t (any evaluation order, any frame grid, ten minutes in)', () => {
  const timing = timingOf(['37,333.333,4,1,0,100,1,0', '120000,428.571,4,1,0,100,1,0', '240000,300,3,1,0,100,1,0'])
  // A jittered 60 Hz frame sequence over ten minutes, and the same times in reverse and shuffled order.
  const times: number[] = []
  let t = 0
  let k = 1
  while (t < 600_000) {
    t += 16.6 + ((k * 7919) % 13) / 10
    k++
    times.push(t)
  }
  const forward = times.map((x) => sweepAt(timing, x))
  const backward = [...times].reverse().map((x) => sweepAt(timing, x)).reverse()
  assert.deepEqual(backward, forward)
  // Closed form inside the first section: exactly (t - offset) / sweep, no matter how many frames came before.
  const sweep = timing.sections[0]!.sweepMs
  for (const x of [37, 5000.25, 99_999.5]) assert.ok(Math.abs(sweepAt(timing, x) - (x - 37) / sweep) < 1e-9, String(x))
  // In the last section, after its bridge, every sweep boundary is an exact turn ten minutes in.
  const last = timing.sections[2]!
  const settled = timeOfSweep(timing, Math.ceil(sweepAt(timing, last.startMs + 2 * last.sweepMs)))
  for (let n = 0; n < 200; n++) {
    const p = lineProgressAt(timing, settled + n * last.sweepMs)
    assert.ok(p < 1e-6 || p > 1 - 1e-6, `boundary ${n}: ${p}`)
  }
})

test('timing change off the sweep grid: no jump, a bridge at 0.75..1.25 of the new speed, then whole beats again', () => {
  // 120 BPM from 0 (sweeps of 2000 ms); 150 BPM from 2500 (sweeps of 1600 ms): the line is a quarter into a sweep.
  const timing = timingOf(['0,500,4,1,0,100,1,0', '2500,400,4,1,0,100,1,0'])
  assert.equal(sweepAt(timing, 2500), 1.25)
  assert.ok(Math.abs(sweepAt(timing, 2500 - 1e-6) - sweepAt(timing, 2500 + 1e-6)) < 1e-6, 'continuous')
  // Candidates (m - 1.25) / n: n=1 -> 0.75, 1.75; n=2 -> 0.375, 0.875, 1.375. The closest to 1 is 0.875 (m = 3, n = 2).
  const bridgeEnd = 2500 + 2 * 1600
  assert.equal(sweepAt(timing, bridgeEnd), 3)
  const bridgeSpeed = (sweepAt(timing, bridgeEnd) - sweepAt(timing, 2500)) / (bridgeEnd - 2500)
  assert.ok(Math.abs(bridgeSpeed * 1600 - 0.875) < 1e-9)
  for (let n = 0; n < 10; n++) assert.equal(sweepAt(timing, bridgeEnd + n * 1600), 3 + n)
  // Turns on the new section's beats.
  assert.equal(beatAt(timing, bridgeEnd).frac, 0)
})

test('timing change on a sweep boundary: no bridge; a tiny re-timing barely changes the speed', () => {
  const aligned = timingOf(['0,500,4,1,0,100,1,0', '4000,400,4,1,0,100,1,0'])
  assert.equal(sweepAt(aligned, 4000), 2)
  assert.equal(sweepAt(aligned, 4000 + 1600), 3)
  // Offset nudged by 3 ms (same BPM): the line keeps its speed within 0.2 %.
  const nudged = timingOf(['0,500,4,1,0,100,1,0', '4003,500,4,1,0,100,1,0'])
  const speed = (sweepAt(nudged, 4003 + 1000) - sweepAt(nudged, 4003)) / 1000
  assert.ok(Math.abs(speed * 2000 - 1) < 0.002, String(speed * 2000))
  // A second timing point inside the bridge starts from wherever the line is.
  const chained = timingOf(['0,500,4,1,0,100,1,0', '2500,400,4,1,0,100,1,0', '3000,600,4,1,0,100,1,0'])
  assert.ok(Math.abs(sweepAt(chained, 3000 - 1e-6) - sweepAt(chained, 3000 + 1e-6)) < 1e-6)
})

test('timeOfSweep inverts sweepAt; no timing points falls back to one default section at 0', () => {
  const timing = timingOf(['0,500,4,1,0,100,1,0', '2500,400,4,1,0,100,1,0', '9000,700,3,1,0,100,1,0'])
  for (const t of [-1500, 0, 1234.5, 2500, 3300, 5700, 9000, 15000]) assert.ok(Math.abs(timeOfSweep(timing, sweepAt(timing, t)) - t) < 1e-6, String(t))
  const none = timingOf([])
  assert.equal(none.sections.length, 1)
  assert.equal(none.sections[0]!.beatLength, DEFAULT_BEAT_LENGTH_MS)
  assert.equal(lineProgressAt(none, 0), 0)
})
