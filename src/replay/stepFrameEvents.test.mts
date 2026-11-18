import test from 'node:test'
import assert from 'node:assert/strict'
import { stepEventsFromFrames } from './stepFrameEvents.ts'

test('27-3b 逐帧：osu! 的指针移动不算重要事件，按下、松开、单键松开都算', () => {
  const frames = [
    { timeMs: 100, action: { kind: 'move', x: 1, y: 2, timeMs: 100 } },
    { timeMs: 120, action: { kind: 'down', x: 1, y: 2, timeMs: 120, action: 'primary' } },
    { timeMs: 130, action: { kind: 'move', x: 3, y: 4, timeMs: 130 } },
    { timeMs: 150, action: { kind: 'actionUp', action: 'primary', x: 0, y: 0, timeMs: 150 } },
    { timeMs: 160, action: { kind: 'up', x: 3, y: 4, timeMs: 160 } },
  ]
  assert.deepEqual(stepEventsFromFrames('osu', frames), [
    { timeMs: 100, important: false },
    { timeMs: 120, important: true },
    { timeMs: 130, important: false },
    { timeMs: 150, important: true },
    { timeMs: 160, important: true },
  ])
})

test('27-3b 逐帧：taiko、catch、mania 的每一帧都是按键变化，全部算重要事件', () => {
  const taiko = [{ timeMs: 10, action: { type: 'press', action: 'centreLeft', timeMs: 10 } }]
  const catchFrames = [{ timeMs: 20, action: { action: 'moveLeft', pressed: true, timeMs: 20 } }]
  const mania = [
    { timeMs: 30, action: { column: 0, action: 'press', timeMs: 30 } },
    { timeMs: 40, action: { column: 0, action: 'release', timeMs: 40 } },
  ]
  assert.deepEqual(stepEventsFromFrames('taiko', taiko), [{ timeMs: 10, important: true }])
  assert.deepEqual(stepEventsFromFrames('catch', catchFrames), [{ timeMs: 20, important: true }])
  assert.deepEqual(stepEventsFromFrames('mania', mania), [
    { timeMs: 30, important: true },
    { timeMs: 40, important: true },
  ])
})

test('249 逐帧：catch 的位置帧（Autoplay 的官方帧、Relax 的鼠标位置）不算重要事件，按下与松开算', () => {
  const frames = [
    { timeMs: 10, action: { action: 'position', x: 100, timeMs: 10, glideTo: { x: 200, timeMs: 500 } } },
    { timeMs: 20, action: { action: 'dash', pressed: true, timeMs: 20 } },
    { timeMs: 30, action: { action: 'position', x: 120, timeMs: 30 } },
    { timeMs: 40, action: { action: 'dash', pressed: false, timeMs: 40 } },
  ]
  assert.deepEqual(stepEventsFromFrames('catch', frames), [
    { timeMs: 10, important: false },
    { timeMs: 20, important: true },
    { timeMs: 30, important: false },
    { timeMs: 40, important: true },
  ])
})
