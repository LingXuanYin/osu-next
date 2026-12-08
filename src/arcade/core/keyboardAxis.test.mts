// #160 Pair 2 prerequisite: the keyboard axis (pure). Frames are evaluated over time with `positionOfInput`, the same
// evaluation the judge's position track uses.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KeyboardAxis } from './keyboardAxis.ts'
import { positionOfInput } from './position.ts'
import type { ArcadePositionInput, KeyboardAxisSpec } from './types.ts'

const SPEC: KeyboardAxisSpec = {
  axis: 'x',
  negativeKeys: ['arrowleft', 'z'],
  positiveKeys: ['arrowright', 'x'],
  speed: 0.001,
  dashKeys: ['shift'],
  min: 0.1,
  max: 0.9,
}

function xAt(frame: ArcadePositionInput, t: number): number {
  return Math.round(positionOfInput(frame, t).x * 1e9) / 1e9
}

test('holding a direction moves at `speed` and stops at the bound; releasing stops in place', () => {
  const axis = new KeyboardAxis(SPEC)
  assert.equal(axis.press('arrowright'), true)
  assert.equal(axis.steering, true)
  const moving = axis.frameAt({ x: 0.5, y: 0.3 }, 1000)
  assert.deepEqual(moving, { kind: 'position', x: 0.5, y: 0.3, timeMs: 1000, glideTo: { x: 0.9, y: 0.3, timeMs: 1400 } })
  assert.equal(xAt(moving, 1100), 0.6)
  assert.equal(xAt(moving, 1400), 0.9)
  assert.equal(xAt(moving, 5000), 0.9, 'clamped at max')

  assert.equal(axis.release('arrowright'), true)
  assert.equal(axis.steering, false)
  const stopped = axis.frameAt(positionOfInput(moving, 1150), 1150)
  assert.equal(stopped.glideTo, undefined)
  assert.equal(xAt(stopped, 3000), 0.65)
})

test('dash multiplies the speed only while a direction is held; both directions cancel out', () => {
  const axis = new KeyboardAxis(SPEC)
  assert.equal(axis.press('shift'), false, 'dash alone does not move')
  assert.equal(axis.velocity, 0)
  assert.equal(axis.press('z'), true)
  assert.equal(axis.velocity, -0.002)
  const dashing = axis.frameAt({ x: 0.5, y: 0.5 }, 0)
  assert.deepEqual(dashing.glideTo, { x: 0.1, y: 0.5, timeMs: 200 })
  assert.equal(axis.release('shift'), true)
  assert.equal(axis.velocity, -0.001)
  assert.equal(axis.press('x'), true)
  assert.equal(axis.velocity, 0, 'left and right held: no movement')
  assert.equal(axis.steering, true, 'still steering: keys are held')
  assert.equal(axis.release('z'), true)
  assert.equal(axis.velocity, 0.001)
})

test('a second key of the same direction changes nothing; the direction ends when all its keys are up', () => {
  const axis = new KeyboardAxis(SPEC)
  axis.press('arrowleft')
  assert.equal(axis.press('z'), false)
  assert.equal(axis.release('arrowleft'), false)
  assert.equal(axis.velocity, -0.001)
  assert.equal(axis.release('z'), true)
  assert.equal(axis.velocity, 0)
  assert.equal(axis.press('q'), false, 'unbound keys are ignored')
  assert.equal(axis.handles('q'), false)
  assert.equal(axis.handles('shift'), true)
})

test('frames clamp the start into the bounds; at the bound a push towards it does not glide', () => {
  const axis = new KeyboardAxis(SPEC)
  axis.press('arrowleft')
  const outside = axis.frameAt({ x: 0, y: 0.5 }, 0)
  assert.deepEqual(outside, { kind: 'position', x: 0.1, y: 0.5, timeMs: 0 })
  axis.releaseAll()
  assert.equal(axis.velocity, 0)
  assert.equal(axis.steering, false)
})

test('a y axis moves y and keeps x; defaults are [0, 1] and dash x2', () => {
  const axis = new KeyboardAxis({ axis: 'y', negativeKeys: ['arrowup'], positiveKeys: ['arrowdown'], speed: 0.0005, dashKeys: ['shift'] })
  axis.press('arrowdown')
  axis.press('shift')
  const frame = axis.frameAt({ x: 0.25, y: 0.5 }, 100)
  assert.deepEqual(frame, { kind: 'position', x: 0.25, y: 0.5, timeMs: 100, glideTo: { x: 0.25, y: 1, timeMs: 600 } })
})
