// 25b 号票：`HeldActionTracker` 的机制正确性测试——只测纯逻辑（`press`/`release`/`releaseAll`），
// 不测 `attachInputCapture()` 本身（那个函数内部引用 `window`/`HTMLElement`/`PointerEvent`，
// `node --test` 没有 DOM，真实事件接线走 Playwright 端到端，见 `tests/gameplay-*-input.spec.ts`）。
//
// 核心不变量出处：`osu.Framework/Input/Bindings/KeyBindingContainer.cs`
// `SimultaneousBindingMode.Unique`（`pinned-framework-2026.629.0` 只读 `git show` 核对，见
// `InputCapture.ts` `HeldActionTracker` 类头注释）——一个动作可能绑定多个物理键，**按下任意一个
// 绑定它的物理键就算按下（重复按下不重复触发），必须全部松开才算松开**。

import test from 'node:test'
import assert from 'node:assert/strict'
import { HeldActionTracker } from './InputCapture.ts'
import { chord, type Slot } from '../settings/keybinds.ts'

/** 一个动作绑两个物理键——catch `moveLeft = {Z, ←}` 同款形状。 */
const TWO_KEY_BINDINGS = new Map<string, readonly Slot[]>([['moveLeft', [chord('z'), chord('arrowleft')]]])

test('HeldActionTracker.press: 按下已绑定的物理键返回新激活的动作', () => {
  const tracker = new HeldActionTracker()
  const hits = tracker.press(TWO_KEY_BINDINGS, 'z')
  assert.deepEqual(hits, ['moveLeft'])
  assert.equal(tracker.isAnyHeld, true)
})

test('HeldActionTracker.press: 同一个物理键重复按下（未过滤 e.repeat 时的兜底）不重复触发', () => {
  const tracker = new HeldActionTracker()
  tracker.press(TWO_KEY_BINDINGS, 'z')
  const secondHits = tracker.press(TWO_KEY_BINDINGS, 'z')
  assert.deepEqual(secondHits, [])
})

test('HeldActionTracker.press: 另一个绑定同一动作的物理键按下，不重复触发这个已激活的动作', () => {
  const tracker = new HeldActionTracker()
  tracker.press(TWO_KEY_BINDINGS, 'z')
  const hits = tracker.press(TWO_KEY_BINDINGS, 'arrowleft')
  assert.deepEqual(hits, [], '同一个动作已经激活，第二个物理键按下不应该再产出一次"新激活"')
})

test('HeldActionTracker.release: 握着 Z 再按一下 ←，只松开 ← 不应该释放 moveLeft（框架 Unique 语义）', () => {
  const tracker = new HeldActionTracker()
  tracker.press(TWO_KEY_BINDINGS, 'z')
  tracker.press(TWO_KEY_BINDINGS, 'arrowleft')
  const released = tracker.release('arrowleft')
  assert.deepEqual(released, [], '还有 z 绑定着 moveLeft 且仍按住，不能把它判定为松开')
  assert.equal(tracker.isAnyHeld, true, 'z 仍然按住')
})

test('HeldActionTracker.release: 两个绑定物理键都松开后才真正释放动作', () => {
  const tracker = new HeldActionTracker()
  tracker.press(TWO_KEY_BINDINGS, 'z')
  tracker.press(TWO_KEY_BINDINGS, 'arrowleft')
  tracker.release('arrowleft')
  const released = tracker.release('z')
  assert.deepEqual(released, ['moveLeft'])
  assert.equal(tracker.isAnyHeld, false)
})

test('HeldActionTracker.release: 松开一个从未按下的物理键是空操作，不抛错、不产出释放', () => {
  const tracker = new HeldActionTracker()
  assert.deepEqual(tracker.release('z'), [])
})

test('HeldActionTracker.releaseAll: 清空所有持有状态并返回此刻仍激活的全部动作', () => {
  const bindings = new Map<string, readonly Slot[]>([
    ['moveLeft', [chord('z'), null]],
    ['moveRight', [chord('x'), null]],
  ])
  const tracker = new HeldActionTracker()
  tracker.press(bindings, 'z')
  tracker.press(bindings, 'x')
  const released = tracker.releaseAll()
  assert.deepEqual(released.sort(), ['moveLeft', 'moveRight'])
  assert.equal(tracker.isAnyHeld, false)
  // 清空之后再松开原本按住的键，不应该再产出任何释放（状态已经清空）。
  assert.deepEqual(tracker.release('z'), [])
})

test('HeldActionTracker.releaseAll: 当前无持有时返回空数组，不是"假装释放了什么"', () => {
  const tracker = new HeldActionTracker()
  assert.deepEqual(tracker.releaseAll(), [])
})

test('HeldActionTracker: chord（多键组合）只有全部成员都按住才触发', () => {
  const bindings = new Map<string, readonly Slot[]>([['resetKeyBindings', [chord('control', 'alt', 'r')]]])
  const tracker = new HeldActionTracker()
  assert.deepEqual(tracker.press(bindings, 'control'), [], '只按住一个成员不够')
  assert.deepEqual(tracker.press(bindings, 'alt'), [], '两个成员仍不够')
  assert.deepEqual(tracker.press(bindings, 'r'), ['resetKeyBindings'], '第三个成员按下，chord 全部满足')
})
