// #160 S1: the pure parts of the arcade input layer (DOM listeners are covered end to end by the shell PR).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HeldActionTracker } from '../../engine/InputCapture.ts'
import { KEYBOARD_SOURCE, keyBindingSlots, lowestFreeSlot } from './arcadeInput.ts'

test('pointer slots: the lowest free non-negative integer, so lifted fingers are reused', () => {
  assert.equal(lowestFreeSlot([]), 0)
  assert.equal(lowestFreeSlot([0, 1, 2]), 3)
  assert.equal(lowestFreeSlot([0, 2]), 1)
  assert.equal(lowestFreeSlot([1]), 0)
  assert.ok(KEYBOARD_SOURCE < 0, 'keyboard never collides with a pointer slot')
})

test('key bindings: one single-key slot per key; an action is released only when all its keys are up', () => {
  const bindings = keyBindingSlots({ lane0: ['d', 'f'], lane1: ['j'] })
  assert.deepEqual(bindings.get('lane0'), [{ keys: ['d'] }, { keys: ['f'] }])
  const tracker = new HeldActionTracker()
  assert.deepEqual(tracker.press(bindings, 'd'), ['lane0'])
  assert.deepEqual(tracker.press(bindings, 'f'), [])
  assert.deepEqual(tracker.release(bindings, 'd'), [])
  assert.deepEqual(tracker.release(bindings, 'f'), ['lane0'])
  assert.deepEqual(tracker.press(bindings, 'x'), [])
})
