import test from 'node:test'
import assert from 'node:assert/strict'
import { chord } from './keybinds.ts'
import { ChordCapture, evaluateBinding, formatSlot, withSlotCleared, withSlotReplaced } from './keybindEditorLogic.ts'

test('formatSlot：空槽位与组合键的展示文本', () => {
  assert.equal(formatSlot(null), '(空)')
  assert.equal(formatSlot(chord('z')), 'Z')
  assert.equal(formatSlot(chord('control', 'f4')), 'Control+F4')
})

test('evaluateBinding：与当前值相同——unchanged', () => {
  const bindings = new Map([['leftButton', [chord('z'), chord('mouseleft')]]])
  const outcome = evaluateBinding('ruleset', bindings, 'leftButton', 0, chord('z'))
  assert.deepEqual(outcome, { kind: 'unchanged' })
})

test('evaluateBinding：滚轮绑给游玩动作——invalid', () => {
  const bindings = new Map([['leftButton', [chord('z'), chord('mouseleft')]]])
  const outcome = evaluateBinding('ruleset', bindings, 'leftButton', 0, chord('wheelup'))
  assert.deepEqual(outcome, { kind: 'invalid', reason: 'wheel-banned' })
})

test('evaluateBinding：主鼠标键绑给全局快捷键——invalid', () => {
  const bindings = new Map([['toggleMute', [chord('control', 'f4')]]])
  const outcome = evaluateBinding('global', bindings, 'toggleMute', 0, chord('mouseleft'))
  assert.deepEqual(outcome, { kind: 'invalid', reason: 'main-mouse-banned' })
})

test('evaluateBinding：撞上另一个动作已有的绑定——conflict', () => {
  const bindings = new Map([
    ['leftButton', [chord('z'), chord('mouseleft')]],
    ['rightButton', [chord('x'), chord('mouseright')]],
  ])
  const outcome = evaluateBinding('ruleset', bindings, 'leftButton', 0, chord('x'))
  assert.deepEqual(outcome, { kind: 'conflict', conflict: { action: 'rightButton', slotIndex: 0 } })
})

test('evaluateBinding：合法且不冲突——applied', () => {
  const bindings = new Map([['leftButton', [chord('z'), chord('mouseleft')]]])
  const outcome = evaluateBinding('ruleset', bindings, 'leftButton', 0, chord('q'))
  assert.deepEqual(outcome, { kind: 'applied' })
})

test('withSlotReplaced：只改目标动作的目标槽位，其余原样拷贝', () => {
  const bindings = new Map([
    ['leftButton', [chord('z'), chord('mouseleft')]],
    ['rightButton', [chord('x'), chord('mouseright')]],
  ])
  const next = withSlotReplaced(bindings, 'leftButton', 0, chord('q'))
  assert.deepEqual(next.get('leftButton'), [chord('q'), chord('mouseleft')])
  assert.deepEqual(next.get('rightButton'), [chord('x'), chord('mouseright')])
  assert.notEqual(next, bindings, '应该返回新的 Map，不是原地修改')
})

test('withSlotCleared：把目标槽位清空为 null', () => {
  const bindings = new Map([['rightButton', [chord('x'), chord('mouseright')]]])
  const next = withSlotCleared(bindings, 'rightButton', 0)
  assert.deepEqual(next.get('rightButton'), [null, chord('mouseright')])
})

test('ChordCapture：单键——按下再释放捕获出单键 chord', () => {
  const capture = new ChordCapture()
  capture.press('z')
  assert.deepEqual(capture.release(), chord('z'))
})

test('ChordCapture：纯修饰键——按住 Control 再松开，捕获出修饰键单独的 chord', () => {
  const capture = new ChordCapture()
  capture.press('control')
  assert.deepEqual(capture.release(), chord('control'))
})

test('ChordCapture：多键——按住 Control 不放、再按 F4，捕获出两键 chord', () => {
  const capture = new ChordCapture()
  capture.press('control')
  capture.press('f4')
  assert.deepEqual(capture.release(), chord('control', 'f4'))
})

test('ChordCapture：第一次释放即完成，之后的按键不再计入这次捕获', () => {
  const capture = new ChordCapture()
  capture.press('control')
  capture.press('f4')
  assert.deepEqual(capture.release(), chord('control', 'f4'))
  // 完成一次捕获之后，state 已清空——同一个实例可以复用来捕获下一次。
  capture.press('z')
  assert.deepEqual(capture.release(), chord('z'))
})

test('ChordCapture：从未按过键就释放——返回 null，不产出空 chord', () => {
  const capture = new ChordCapture()
  assert.equal(capture.release(), null)
})

test('ChordCapture：鼠标点击可以复用同一套按下/释放语义', () => {
  const capture = new ChordCapture()
  capture.press('mouseleft')
  assert.deepEqual(capture.release(), chord('mouseleft'))
})
