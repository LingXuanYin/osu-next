// #160 S1: the arcade hit window formula table and the boundary rule (`|offset| = great` is Great).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { arcadeHitWindows, arcadeMeterWindows, arcadeResultFor } from './hitWindows.ts'

test('OD 0 / 5 / 10: +-70/120/165, +-50/95/140, +-35/75/120', () => {
  assert.deepEqual(arcadeHitWindows(0), { great: 70, ok: 120, miss: 165 })
  assert.deepEqual(arcadeHitWindows(5), { great: 50, ok: 95, miss: 140 })
  assert.deepEqual(arcadeHitWindows(10), { great: 35, ok: 75, miss: 120 })
})

test('EZ halves OD; OD is clamped to 0..10', () => {
  assert.deepEqual(arcadeHitWindows(10, { easy: true }), arcadeHitWindows(5))
  assert.deepEqual(arcadeHitWindows(0, { easy: true }), arcadeHitWindows(0))
  assert.deepEqual(arcadeHitWindows(12), arcadeHitWindows(10))
  assert.deepEqual(arcadeHitWindows(-3), arcadeHitWindows(0))
})

test('windowScale multiplies every width (default 1)', () => {
  assert.deepEqual(arcadeHitWindows(5, { windowScale: 2 }), { great: 100, ok: 190, miss: 280 })
  assert.deepEqual(arcadeHitWindows(5, { windowScale: 1 }), arcadeHitWindows(5))
})

test('boundaries are inclusive; early miss zone consumes, earlier or later than ok does not', () => {
  const w = arcadeHitWindows(5)
  assert.equal(arcadeResultFor(0, w), HitResult.Great)
  assert.equal(arcadeResultFor(-50, w), HitResult.Great)
  assert.equal(arcadeResultFor(50, w), HitResult.Great)
  assert.equal(arcadeResultFor(50.5, w), HitResult.Ok)
  assert.equal(arcadeResultFor(-95, w), HitResult.Ok)
  assert.equal(arcadeResultFor(95, w), HitResult.Ok)
  assert.equal(arcadeResultFor(-95.5, w), HitResult.Miss)
  assert.equal(arcadeResultFor(-140, w), HitResult.Miss)
  assert.equal(arcadeResultFor(-140.5, w), null)
  assert.equal(arcadeResultFor(95.5, w), null)
  assert.equal(arcadeResultFor(140, w), null)
})

test('meter windows: Ok then Great at the effective OD', () => {
  assert.deepEqual(arcadeMeterWindows(5), [
    { result: HitResult.Ok, lengthMs: 95 },
    { result: HitResult.Great, lengthMs: 50 },
  ])
})
