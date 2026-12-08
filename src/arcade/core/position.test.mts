// #160 Pair 2 prerequisite: position evaluation and the position track (pure).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_POSITION_ORIGIN, PositionTrack, positionOfInput, quantizeCoordinate } from './position.ts'
import type { ArcadePositionInput } from './types.ts'

function pos(timeMs: number, x: number, y = 0.5, glideTo?: { x: number; y: number; timeMs: number }): ArcadePositionInput {
  return glideTo === undefined ? { kind: 'position', x, y, timeMs } : { kind: 'position', x, y, timeMs, glideTo }
}

test('quantize: four decimals, no negative zero', () => {
  assert.equal(quantizeCoordinate(0.123456), 0.1235)
  assert.equal(quantizeCoordinate(1), 1)
  assert.ok(Object.is(quantizeCoordinate(-0.00001), 0))
})

test('positionOfInput: a plain position holds; a glide moves linearly and stops at its end', () => {
  assert.deepEqual(positionOfInput(pos(100, 0.2), 500), { x: 0.2, y: 0.5 })
  const glide = pos(1000, 0.2, 0.5, { x: 0.6, y: 0.5, timeMs: 2000 })
  assert.deepEqual(positionOfInput(glide, 900), { x: 0.2, y: 0.5 })
  assert.deepEqual(positionOfInput(glide, 1500), { x: 0.4, y: 0.5 })
  assert.deepEqual(positionOfInput(glide, 2000), { x: 0.6, y: 0.5 })
  assert.deepEqual(positionOfInput(glide, 9000), { x: 0.6, y: 0.5 })
})

test('track: origin before the first sample; the latest sample at or before t; later samples supersede a glide', () => {
  const track = new PositionTrack()
  assert.deepEqual(track.at(0), DEFAULT_POSITION_ORIGIN)
  track.push(pos(1000, 0.2, 0.5, { x: 1, y: 0.5, timeMs: 2000 }))
  track.push(pos(1250, 0.9))
  assert.deepEqual(track.at(999), DEFAULT_POSITION_ORIGIN)
  assert.equal(track.at(1100).x.toFixed(4), '0.2800')
  assert.equal(track.at(1250).x, 0.9)
  assert.equal(track.at(5000).x, 0.9)
  assert.equal(track.length, 2)
})

test('track: a sample delivered late (earlier timeMs) is placed in time order; current() is the last delivered one', () => {
  const track = new PositionTrack({ x: 0, y: 0 })
  track.push(pos(100, 0.1))
  track.push(pos(300, 0.3))
  track.push(pos(200, 0.2))
  assert.equal(track.at(250).x, 0.2)
  assert.deepEqual(track.samples().map((s) => s.timeMs), [100, 200, 300])
  assert.equal(track.current(250).x, 0.2, 'current() evaluates the last delivered sample')
  track.reset([pos(50, 0.7)])
  assert.equal(track.length, 1)
  assert.equal(track.at(60).x, 0.7)
  track.reset()
  assert.deepEqual(track.at(60), { x: 0, y: 0 })
})

test('extentDuring: the range covers the position at the window start, every sample inside, and glide ends', () => {
  const track = new PositionTrack()
  track.push(pos(0, 0.5))
  track.push(pos(100, 0.3))
  track.push(pos(200, 0.4, 0.5, { x: 0.9, y: 0.5, timeMs: 300 }))
  track.push(pos(400, 0.6, 0.2))
  const extent = (from: number, to: number): Record<string, number> =>
    Object.fromEntries(Object.entries(track.extentDuring(from, to)).map(([k, v]) => [k, Math.round(v * 1e9) / 1e9]))
  assert.deepEqual(extent(50, 150), { minX: 0.3, maxX: 0.5, minY: 0.5, maxY: 0.5 })
  assert.deepEqual(extent(210, 350), { minX: 0.45, maxX: 0.9, minY: 0.5, maxY: 0.5 })
  assert.deepEqual(extent(250, 260), { minX: 0.65, maxX: 0.7, minY: 0.5, maxY: 0.5 }, 'inside one glide: its two ends')
  assert.deepEqual(extent(350, 500), { minX: 0.6, maxX: 0.9, minY: 0.2, maxY: 0.5 })
})
