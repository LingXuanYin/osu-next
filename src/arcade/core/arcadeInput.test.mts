// #160 S1: the pure parts of the arcade input layer (DOM listeners are covered end to end by the shell PR).
// Pair 2 prerequisite: position input on a fake DOM (`positionFixture.mts`).

import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { HeldActionTracker } from '../../engine/InputCapture.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import { attachArcadeInput, KEYBOARD_SOURCE, keyBindingSlots, lowestFreeSlot, type ArcadeInputHandle } from './arcadeInput.ts'
import { FakeClock, FakeEventTarget, FakeTarget, fakeRenderer, installFakeWindow, keyEvent, pointerEvent } from './positionFixture.mts'
import type { ArcadeInput, ArcadePositionConfig, ArcadeRenderer } from './types.ts'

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

// ---- position input (#160 Pair 2 prerequisite) -----------------------------------------------------------------------

interface Rig {
  readonly inputs: ArcadeInput[]
  readonly target: FakeTarget
  readonly window: FakeEventTarget
  readonly clock: FakeClock
  readonly handle: ArcadeInputHandle
  at(timeMs: number): Rig
  fire(on: 'target' | 'window', type: string, event: object): Rig
  /** `[timeMs, x, y]` of the position inputs, and `kind:action:source@timeMs` of the buttons, in call order. */
  log(): Array<string | [number, number, number]>
  done(): void
}

function rig(renderer: ArcadeRenderer, config?: ArcadePositionConfig, keyBindings: Readonly<Record<string, readonly string[]>> = {}): Rig {
  const installed = installFakeWindow()
  const target = new FakeTarget()
  const clock = new FakeClock()
  const inputs: ArcadeInput[] = []
  const ruleset = { applyInput: (input: unknown) => inputs.push(input as ArcadeInput) } as unknown as ModeRuleset
  const handle = attachArcadeInput(target as unknown as HTMLElement, clock.asAudioClock(), ruleset, renderer, keyBindings, config)
  const self: Rig = {
    inputs,
    target,
    window: installed.window,
    clock,
    handle,
    at(timeMs) {
      clock.nowMs = timeMs
      return self
    },
    fire(on, type, event) {
      ;(on === 'target' ? target : installed.window).fire(type, event)
      return self
    },
    log() {
      return inputs.map((i) => (i.kind === 'position' ? [i.timeMs, i.x, i.y] : `${i.kind}:${i.action}:${i.source}@${i.timeMs}`))
    },
    done() {
      handle.detach()
      installed.uninstall()
    },
  }
  return self
}

const touch = (pointerId: number, clientX: number, clientY: number): object => pointerEvent({ pointerId, clientX, clientY })

test('position: pointer down, moves (held drag) and up each send the normalised position at the corrected time', () => {
  const r = rig(fakeRenderer())
  r.at(1000).fire('target', 'pointerdown', touch(1, 100, 250))
  r.at(1020).fire('window', 'pointermove', touch(1, 200, 250))
  r.at(1040).fire('window', 'pointermove', touch(1, 200, 100))
  r.at(1060).fire('window', 'pointerup', touch(1, 300, 100))
  assert.deepEqual(r.log(), [
    [1000, 0.1, 0.5],
    [1020, 0.2, 0.5],
    [1040, 0.2, 0.2],
    [1060, 0.3, 0.2],
  ])
  r.done()
})

test('position: nothing is sent where positionAt returns null, nor by renderers without positionAt', () => {
  const r = rig(fakeRenderer())
  r.at(0).fire('target', 'pointerdown', touch(1, 2000, 100))
  r.at(20).fire('window', 'pointermove', touch(1, 2100, 100))
  assert.deepEqual(r.log(), [], 'down outside the playable area: not tracked at all')
  r.at(40).fire('target', 'pointerdown', touch(2, 500, 250))
  r.at(60).fire('window', 'pointermove', touch(2, 1500, 250))
  r.at(80).fire('window', 'pointerup', touch(2, 1600, 250))
  assert.deepEqual(r.log(), [[40, 0.5, 0.5]], 'leaving the area sends nothing; up outside keeps the last position')
  r.done()

  const buttons = rig(fakeRenderer({ action: 'tap', position: false }))
  buttons.at(0).fire('target', 'pointerdown', touch(1, 100, 100))
  buttons.at(20).fire('window', 'pointermove', touch(1, 200, 100))
  buttons.at(40).fire('window', 'pointerup', touch(1, 200, 100))
  assert.deepEqual(buttons.log(), ['press:tap:0@0', 'release:tap:0@40'], 'button modes are unchanged')
  buttons.done()
})

test('position + buttons: the position is sent before the press and before the release of the same pointer', () => {
  const r = rig(fakeRenderer({ action: 'tap' }))
  r.at(0).fire('target', 'pointerdown', touch(1, 100, 250))
  r.at(30).fire('window', 'pointerup', touch(1, 400, 250))
  assert.deepEqual(r.log(), [[0, 0.1, 0.5], 'press:tap:0@0', [30, 0.4, 0.5], 'release:tap:0@30'])
  r.done()
})

test('multi-finger: only the tracking finger moves the position; when it lifts, the earliest other finger takes over', () => {
  const r = rig(fakeRenderer({ action: 'tap' }))
  r.at(0).fire('target', 'pointerdown', touch(1, 100, 250))
  r.at(20).fire('target', 'pointerdown', touch(2, 800, 250))
  r.at(40).fire('window', 'pointermove', touch(2, 900, 250))
  r.at(60).fire('window', 'pointermove', touch(1, 150, 250))
  r.at(80).fire('window', 'pointerup', touch(1, 150, 250))
  r.at(100).fire('window', 'pointermove', touch(2, 700, 250))
  r.at(120).fire('window', 'pointerup', touch(2, 700, 250))
  assert.deepEqual(r.log(), [
    [0, 0.1, 0.5],
    'press:tap:0@0',
    'press:tap:1@20',
    [60, 0.15, 0.5],
    'release:tap:0@80',
    [80, 0.9, 0.5],
    [100, 0.7, 0.5],
    'release:tap:1@120',
  ])
  r.done()
})

test('hover: mouse moves without a button drive the position only when the mode asks for it; touch never hovers', () => {
  const on = rig(fakeRenderer(), { hover: true })
  on.at(0).fire('window', 'pointermove', pointerEvent({ pointerId: 1, clientX: 100, clientY: 250, pointerType: 'mouse', buttons: 0 }))
  on.at(20).fire('window', 'pointermove', pointerEvent({ pointerId: 2, clientX: 900, clientY: 250, pointerType: 'touch', buttons: 0 }))
  on.at(40).fire('window', 'pointermove', pointerEvent({ pointerId: 1, clientX: 300, clientY: 250, pointerType: 'mouse', buttons: 1 }))
  assert.deepEqual(on.log(), [[0, 0.1, 0.5]], 'a mouse dragged in from outside the canvas (button down, no pointerdown here) is not hover')
  on.done()

  const off = rig(fakeRenderer())
  off.at(0).fire('window', 'pointermove', pointerEvent({ pointerId: 1, clientX: 100, clientY: 250, pointerType: 'mouse', buttons: 0 }))
  assert.deepEqual(off.log(), [])
  off.done()
})

const AXIS: ArcadePositionConfig = {
  hover: true,
  keyboardAxis: { axis: 'x', negativeKeys: ['arrowleft'], positiveKeys: ['arrowright'], speed: 0.001, dashKeys: ['shift'] },
}

test('keyboard axis: key changes send glide frames from the current position (origin before any input)', () => {
  const r = rig(fakeRenderer(), AXIS)
  r.at(1000).fire('window', 'keydown', keyEvent('ArrowRight'))
  r.at(1100).fire('window', 'keydown', keyEvent('ShiftLeft'))
  r.at(1150).fire('window', 'keydown', keyEvent('ArrowRight', true))
  r.at(1200).fire('window', 'keyup', keyEvent('ArrowRight'))
  assert.deepEqual(r.inputs, [
    { kind: 'position', x: 0.5, y: 0.5, timeMs: 1000, glideTo: { x: 1, y: 0.5, timeMs: 1500 } },
    { kind: 'position', x: 0.6, y: 0.5, timeMs: 1100, glideTo: { x: 1, y: 0.5, timeMs: 1300 } },
    { kind: 'position', x: 0.8, y: 0.5, timeMs: 1200 },
  ])
  r.done()
})

test('priority: a pressed pointer beats the keyboard, the keyboard beats hover; lifting the pointer hands back to held keys', () => {
  const r = rig(fakeRenderer(), AXIS)
  r.at(0).fire('window', 'keydown', keyEvent('ArrowLeft'))
  r.at(20).fire('window', 'pointermove', pointerEvent({ pointerId: 1, clientX: 900, clientY: 250, pointerType: 'mouse', buttons: 0 }))
  assert.equal(r.inputs.length, 1, 'hover is ignored while a direction key is held')
  r.at(100).fire('target', 'pointerdown', pointerEvent({ pointerId: 1, clientX: 700, clientY: 250, pointerType: 'mouse', buttons: 1 }))
  r.at(120).fire('window', 'keydown', keyEvent('ShiftLeft'))
  r.at(140).fire('window', 'pointermove', pointerEvent({ pointerId: 1, clientX: 800, clientY: 250, pointerType: 'mouse', buttons: 1 }))
  r.at(160).fire('window', 'pointerup', pointerEvent({ pointerId: 1, clientX: 800, clientY: 250, pointerType: 'mouse', buttons: 0 }))
  assert.deepEqual(r.inputs.slice(1), [
    { kind: 'position', x: 0.7, y: 0.5, timeMs: 100 },
    { kind: 'position', x: 0.8, y: 0.5, timeMs: 140 },
    { kind: 'position', x: 0.8, y: 0.5, timeMs: 160, glideTo: { x: 0, y: 0.5, timeMs: 560 } },
  ])
  r.done()
})

test('held-back samples are flushed by a timer one interval later, with their own time', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const r = rig(fakeRenderer())
    r.at(0).fire('target', 'pointerdown', touch(1, 100, 250))
    r.at(8).fire('window', 'pointermove', touch(1, 150, 250))
    assert.equal(r.inputs.length, 1)
    mock.timers.tick(15)
    assert.equal(r.inputs.length, 1)
    mock.timers.tick(1)
    assert.deepEqual(r.log(), [[0, 0.1, 0.5], [8, 0.15, 0.5]])
    r.at(12).fire('window', 'pointermove', touch(1, 160, 250))
    r.done()
    mock.timers.tick(100)
    assert.equal(r.inputs.length, 2, 'detach cancels the pending flush')
  } finally {
    mock.timers.reset()
  }
})

test('releaseAll stops a keyboard glide; detach removes every listener', () => {
  const r = rig(fakeRenderer({ action: 'tap' }), AXIS)
  r.at(0).fire('window', 'keydown', keyEvent('ArrowRight'))
  r.clock.nowMs = 250
  r.handle.releaseAll()
  assert.equal(r.inputs.length, 2)
  const stop = r.inputs[1]!
  assert.equal(stop.kind, 'position')
  assert.equal(stop.kind === 'position' && stop.glideTo, undefined)
  assert.equal(stop.kind === 'position' && Math.round(stop.x * 100), 75)
  r.done()
  assert.equal(r.target.listenerCount(), 0)
  assert.equal(r.window.listenerCount(), 0)
})
