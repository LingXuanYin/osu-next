// #160 Pair 2 prerequisite: replay sampling of pointer positions (pure).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_POSITION_SAMPLING, PositionSampler } from './positionSampler.ts'
import type { ArcadePositionInput } from './types.ts'

function pos(timeMs: number, x: number, y = 0.5): ArcadePositionInput {
  return { kind: 'position', x, y, timeMs }
}

function xs(frames: readonly ArcadePositionInput[]): Array<[number, number]> {
  return frames.map((f) => [f.timeMs, f.x])
}

test('the default interval caps pointer frames at about 60 per second', () => {
  assert.equal(DEFAULT_POSITION_SAMPLING.minIntervalMs, 16)
})

test('a static pointer records nothing after its first frame; coordinates are quantised to four decimals', () => {
  const s = new PositionSampler()
  assert.deepEqual(xs(s.offer(pos(0, 0.123456))), [[0, 0.1235]])
  assert.deepEqual(s.offer(pos(20, 0.12351)), [], 'same position after quantisation')
  assert.deepEqual(s.offer(pos(40, 0.1235)), [])
  assert.equal(s.hasPending, false)
  assert.deepEqual(s.flush(), [])
})

test('moves closer than the interval are held back; the newest one is emitted once the interval has passed', () => {
  const s = new PositionSampler()
  s.offer(pos(0, 0.1))
  assert.deepEqual(s.offer(pos(8, 0.2)), [])
  assert.equal(s.hasPending, true)
  assert.deepEqual(xs(s.offer(pos(16, 0.3))), [[16, 0.3]], 'the monotonic intermediate (0.2) is dropped')
  assert.equal(s.hasPending, false)
  assert.deepEqual(s.offer(pos(24, 0.4)), [])
  assert.deepEqual(xs(s.flush()), [[24, 0.4]], 'flush emits the held-back sample with its own time (the resting position is never lost)')
  assert.deepEqual(s.flush(), [])
})

test('turning points are kept: a held-back sample where the direction reverses is emitted before the next one', () => {
  const s = new PositionSampler()
  s.offer(pos(0, 0.5))
  assert.deepEqual(s.offer(pos(8, 0.6)), [])
  assert.deepEqual(xs(s.offer(pos(12, 0.55))), [[8, 0.6]], 'x reversed at 0.6: emitted; 0.55 is still within the interval of it')
  assert.deepEqual(xs(s.flush()), [[12, 0.55]])

  const y = new PositionSampler()
  y.offer(pos(0, 0.5, 0.5))
  y.offer(pos(5, 0.5, 0.4))
  assert.deepEqual(y.offer(pos(10, 0.5, 0.45)).map((f) => [f.timeMs, f.y]), [[5, 0.4]], 'a reversal on y counts too')

  const back = new PositionSampler()
  back.offer(pos(0, 0.5))
  back.offer(pos(5, 0.7))
  assert.deepEqual(xs(back.offer(pos(10, 0.5))), [[5, 0.7]], 'moving away and back within the interval keeps the excursion')
  assert.deepEqual(xs(back.flush()), [[10, 0.5]])
})

test('force (pointer down / up, keyboard frames): flushes the held-back sample, then emits unless nothing changed', () => {
  const s = new PositionSampler()
  s.offer(pos(0, 0.1))
  s.offer(pos(5, 0.2))
  assert.deepEqual(xs(s.force(pos(9, 0.3))), [[5, 0.2], [9, 0.3]], 'forced frames ignore the interval')
  assert.deepEqual(s.force(pos(30, 0.3)), [], 'a forced frame at the same place is still deduplicated')
  const glide: ArcadePositionInput = { kind: 'position', x: 0.3, y: 0.5, timeMs: 40, glideTo: { x: 1, y: 0.5, timeMs: 740 } }
  assert.equal(s.force(glide).length, 1, 'a glide is never a duplicate')
  assert.equal(s.offer(pos(60, 0.3)).length, 1, 'after a glide, a pointer at the glide start is not a duplicate either')
})

test('a custom interval; reset forgets the last frame', () => {
  const s = new PositionSampler({ minIntervalMs: 50 })
  s.offer(pos(0, 0.1))
  assert.deepEqual(s.offer(pos(30, 0.2)), [])
  assert.deepEqual(xs(s.offer(pos(50, 0.3))), [[50, 0.3]])
  s.reset()
  assert.equal(s.hasPending, false)
  assert.deepEqual(xs(s.offer(pos(51, 0.3))), [[51, 0.3]])
})
