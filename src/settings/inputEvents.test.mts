import test from 'node:test'
import assert from 'node:assert/strict'
import { physicalKeyFromKeyboardEvent, physicalKeyFromMouseButton, physicalKeyFromWheelEvent } from './inputEvents.ts'

test('physicalKeyFromKeyboardEvent：字母/数字/功能键', () => {
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'KeyZ' }), 'z')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'KeyA' }), 'a')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'Digit5' }), '5')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'F1' }), 'f1')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'F12' }), 'f12')
})

test('physicalKeyFromKeyboardEvent：特殊键与命名映射', () => {
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'Semicolon' }), 'semicolon')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'Backquote' }), 'backquote')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'NumpadEnter' }), 'numpadenter')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'Space' }), 'space')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'ArrowLeft' }), 'arrowleft')
})

test('physicalKeyFromKeyboardEvent：左右修饰键归一到同一个不分侧的物理键', () => {
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'ControlLeft' }), 'control')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'ControlRight' }), 'control')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'AltLeft' }), 'alt')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'ShiftRight' }), 'shift')
})

test('physicalKeyFromKeyboardEvent：识别不了的 code 返回 null', () => {
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'NumpadDecimal' }), null)
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'IntlBackslash' }), null)
})

test('physicalKeyFromMouseButton：0-4 五个按钮', () => {
  assert.equal(physicalKeyFromMouseButton(0), 'mouseleft')
  assert.equal(physicalKeyFromMouseButton(1), 'mousemiddle')
  assert.equal(physicalKeyFromMouseButton(2), 'mouseright')
  assert.equal(physicalKeyFromMouseButton(3), 'mouseback')
  assert.equal(physicalKeyFromMouseButton(4), 'mouseforward')
  assert.equal(physicalKeyFromMouseButton(5), null)
})

test('physicalKeyFromWheelEvent：竖直优先，四方向', () => {
  assert.equal(physicalKeyFromWheelEvent({ deltaX: 0, deltaY: -10 }), 'wheelup')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: 0, deltaY: 10 }), 'wheeldown')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: -10, deltaY: 0 }), 'wheelleft')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: 10, deltaY: 0 }), 'wheelright')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: -5, deltaY: 3 }), 'wheeldown', '对角滚动竖直分量优先')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: 0, deltaY: 0 }), null)
})
