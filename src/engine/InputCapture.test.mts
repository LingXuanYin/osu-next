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
import { HeldActionTracker, PointerButtonsTracker, attachInputCapture, type InputPress } from './InputCapture.ts'
import { chord, type Slot } from '../settings/keybinds.ts'
import { resetSettingsStoreForTest } from '../settings/store.ts'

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
  const released = tracker.release(TWO_KEY_BINDINGS, 'arrowleft')
  assert.deepEqual(released, [], '还有 z 绑定着 moveLeft 且仍按住，不能把它判定为松开')
  assert.equal(tracker.isAnyHeld, true, 'z 仍然按住')
})

test('HeldActionTracker.release: 两个绑定物理键都松开后才真正释放动作', () => {
  const tracker = new HeldActionTracker()
  tracker.press(TWO_KEY_BINDINGS, 'z')
  tracker.press(TWO_KEY_BINDINGS, 'arrowleft')
  tracker.release(TWO_KEY_BINDINGS, 'arrowleft')
  const released = tracker.release(TWO_KEY_BINDINGS, 'z')
  assert.deepEqual(released, ['moveLeft'])
  assert.equal(tracker.isAnyHeld, false)
})

test('HeldActionTracker.release: 松开一个从未按下的物理键是空操作，不抛错、不产出释放', () => {
  const tracker = new HeldActionTracker()
  assert.deepEqual(tracker.release(TWO_KEY_BINDINGS, 'z'), [])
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
  assert.deepEqual(tracker.release(bindings, 'z'), [])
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

// ---------------------------------------------------------------------------------------------
// 25c 号票第 3 条：组合键（chord）的松开语义——`release()` 现在接收 `bindings`，对每个仍激活的
// 动作重新核对"它绑定的组合里还有没有一个仍然完整按着"，而不是只记"谁触发了这次按下"。
// 验收条件 4：按 control → 按 x → 松开 control，动作已释放（精确断言返回值）。
// ---------------------------------------------------------------------------------------------
test('HeldActionTracker.release（chord）：按 control→x 触发组合键后，先松开 control（非触发键）也必须释放', () => {
  const bindings = new Map<string, readonly Slot[]>([['someAction', [chord('control', 'x')]]])
  const tracker = new HeldActionTracker()
  assert.deepEqual(tracker.press(bindings, 'control'), [], '只按住一个成员不够')
  assert.deepEqual(tracker.press(bindings, 'x'), ['someAction'], 'x 是触发键，组合满足')
  // 旧实现（contributors 只记触发键 'x'）松开 'control' 时,'someAction' 的 contributors 集合里
  // 根本没有 'control' 这一项,永远不会释放——这正是 25c 号票核实出的 bug。
  const released = tracker.release(bindings, 'control')
  assert.deepEqual(released, ['someAction'], '组合键里任意一个成员（哪怕不是触发键）松开，动作就必须释放')
  assert.equal(tracker.isAnyHeld, true, 'x 仍然按着（isAnyHeld 只看物理键，不看动作）')
})

// ---------------------------------------------------------------------------------------------
// 25c 号票第 1 条：`PointerButtonsTracker`——鼠标"和弦"（同时按住多个鼠标键）按位掩码对比，
// 出处见 `InputCapture.ts` 类头注释与 `settings/inputEvents.ts` 引用的 W3C 规范章节。
// ---------------------------------------------------------------------------------------------
test('PointerButtonsTracker: 依次按下左键、右键（一次 buttons=3 的 move），两次都报告为新按下', () => {
  const t = new PointerButtonsTracker()
  // `pressableBits` 取调用方传的 `buttonIndexToButtonsBit(e.button)`：pointerdown 左键 button=0 → 1；和弦 move 右键 button=2 → 2。
  assert.deepEqual(t.update(1, 1), { pressed: ['mouseleft'], released: [] })
  assert.deepEqual(t.update(3, 2), { pressed: ['mouseright'], released: [] }, '左键已经在 actedMask 里，只有右键是新增位')
})

test('PointerButtonsTracker: 和弦松开顺序与按下顺序无关——先松开的键先被报告', () => {
  const t = new PointerButtonsTracker()
  t.update(1, 1)
  t.update(3, 2)
  assert.deepEqual(t.update(2, 1), { pressed: [], released: ['mouseleft'] }, '左键先松开（buttons 从 3 变 2，这次 move 的 button=0）')
  assert.deepEqual(t.update(0, 0), { pressed: [], released: ['mouseright'] }, '右键最后松开（pointerup, buttons=0）')
})

test('PointerButtonsTracker: pressableBits=0 时,一个从未被承认过的按下位不会被报告为按下,它的"松开"也不会被吐出来', () => {
  const t = new PointerButtonsTracker()
  // target 外发生的按下：调用方只在 target 内传非零 pressableBits；这里模拟"window 侧先收到
  // 这个从未经过 target 的 buttons=1"——不应该产出按下。
  assert.deepEqual(t.update(1, 0), { pressed: [], released: [] })
  // 之后松开（buttons 变回 0），因为这个位从未进入 actedMask，也不应该产出松开。
  assert.deepEqual(t.update(0, 0), { pressed: [], released: [] })
})

test('PointerButtonsTracker: 左键在 target 外按下并拖入、再在 target 内按右键——只承认右键，左键不被顺带认下（25c 核实方复现）', () => {
  const t = new PointerButtonsTracker()
  assert.deepEqual(t.update(1, 0), { pressed: [], released: [] }, '拖入那一帧 button=-1 → pressableBits=0')
  assert.deepEqual(t.update(3, 2), { pressed: ['mouseright'], released: [] }, '只有这次 move 变化的右键（button=2 → 位 2）是新按下')
  assert.deepEqual(t.update(1, 2), { pressed: [], released: ['mouseright'] }, '松开右键：只吐出承认过的右键')
  assert.deepEqual(t.update(0, 0), { pressed: [], released: [] }, '左键最后松开：它从未被承认过，不产出松开')
})

test('PointerButtonsTracker.reset: 清空后不残留任何"已按下"状态', () => {
  const t = new PointerButtonsTracker()
  t.update(1, 1)
  t.reset()
  assert.deepEqual(t.update(0, 0), { pressed: [], released: [] }, '重置之后，松开不应该再报告任何东西')
})

// ---------------------------------------------------------------------------------------------
// `attachInputCapture()` 的端到端事件序列——出处：25c 号票的核实方法本身（node 24
// `--input-type=module`，把 `window`/`target` 桩成 `EventTarget`，直接喂事件序列）。
// ---------------------------------------------------------------------------------------------

/** 最小可用的 `AudioClock` 桩——只需要 `correctedTrackTimeMs` 用到的两个字段。 */
function fakeClock() {
  return { getCurrentTimeMs: () => 0, currentRate: 1 }
}

/** `PointerEvent`/`KeyboardEvent` 的字段（`buttons`/`button`/`clientX`/`clientY`/`timeStamp`/
 *  `code`/`repeat`）在浏览器里全部是**原型上只读的 getter**，Node 的 `Event` 基类同样如此——
 *  直接 `e.buttons = 1` 在严格模式（ESM 恒严格）下会因为"只有 getter 没有 setter"而抛错。
 *  用 `Object.defineProperty` 在实例自身定义同名属性覆盖原型的 getter（`configurable: true`，
 *  已用 `node --input-type=module` 实测确认可行）。 */
function fakeEvent(type: string, fields: Record<string, unknown>): Event {
  const e = new Event(type)
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(e, key, { value, configurable: true })
  return e
}

/** `button`：W3C Pointer Events §3.1.1.2——这次事件本身携带的按键状态变化索引，`-1` 表示"自上一次
 *  事件以来没有变化"（纯移动）。默认 `-1` 是刻意的：调用方必须为"这次事件确实代表一次按键变化"
 *  的用例显式传入真实索引，不能让 `undefined !== -1` 这种巧合帮断言蒙混过关
 *  （25c 号票复核：`onPointerMove` 现在只放行 `e.button` 对应的那一位，测试桩必须真实
 *  模拟这个字段，否则测不出"从 target 外拖入"那类回归）。 */
function fakePointerEvent(type: string, buttons: number, timeStamp = 0, clientX = 0, clientY = 0, button = -1): Event {
  return fakeEvent(type, { buttons, timeStamp, clientX, clientY, button })
}

test('attachInputCapture: 鼠标左右键和弦——osu! 默认键位下的精确事件序列', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const kinds: InputPress['kind'][] = []
  const handle = attachInputCapture(fakeTarget, fakeClock() as never, (press) => kinds.push(press.kind))

  // 按下左键（target 内）——`pointerdown` 本身恒代表一次真实变化，`button`=0（primary）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 1, 1, 0, 0, 0))
  // 按下右键——真实浏览器里这是"只来一次 move"，buttons 从 1 变 3，`button`=2（secondary，这次
  // 变化的是右键，票面原话）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 3, 2, 0, 0, 2))
  // 松开左键——同样只来一次 move，buttons 从 3 变 2，`button`=0（这次变化的是左键）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 2, 3, 0, 0, 0))
  // 松开右键——最后一个键松开，真正的 pointerup，挂在 window 上（`button`=2）。
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 4, 0, 0, 2))
  // 再连点两次左键
  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 1, 5, 0, 0, 0))
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 6, 0, 0, 0))
  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 1, 7, 0, 0, 0))
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 8, 0, 0, 0))

  // **不是票面插图给的 `[down,up,down,up,down,up]`**：那个 6 事件序列要求"已经有一个点击动作按着
  // 时，另一个点击动作新按下不再发一次 'down'"——但 `OsuRuleset.applyInput()` 把每一次 'down' 都
  // 当一次独立的命中尝试（`kind==='down'` 立即去找最近的未判定圆圈），这与官方
  // `DrawableHitCircle.HitReceptor.OnPressed` 同一形状：框架对每一个新变为按下的动作独立触发一次，
  // 不管这一刻还有没有别的按键已经按着（`git show
  // pinned-b11b274d:osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs` 只读核对）。
  // 如果吞掉"右键在左键按住时新按下"这次 'down'，"左键点上一个圈不放、紧接着右键点下一个圈"这个
  // 真实指法就会漏判——因此这里按查到的规范语义推出的精确序列（点击相关部分）是 7 个事件，
  // 多出来的第 2 个 'down' 正是"和弦按下"本身修复到位的证据（此前的 bug 是完全收不到这次按下）。
  // `onPointerMove` 对**每一次**指针移动都无条件 `emit('move')`（光标位置更新，与按键状态无关，
  // `InputCapture.ts` 正文），第 2/3 步的"和弦"变化正是通过 `pointermove` 携带的（票面原话），
  // 因此这两步的 'move' 排在同一事件触发的 down/up **之前**（`onPointerMove` 内 `emit('move')`
  // 先于 `handleButtonsDiff()`）——`修复前的实现（旧的 onPointerDown/onPointerUp 只读 e.button）
  // 在这条序列下压根不会调用 `onPointerMove`，'move' 数量/位置错了同样会让这条断言变红，
  // 不是"顺手放宽"。
  assert.deepEqual(kinds, ['down', 'move', 'down', 'move', 'up', 'down', 'up', 'down', 'up'])

  handle.detach()
})

// ---------------------------------------------------------------------------------------------
// 25c 号票复核（`advisor` 复审发现）：`onPointerMove` 按 `e.buttons` 位掩码认按下之后，出现了一个
// 25b 时代不存在的回归——鼠标键在 `target` **外**按下，拖着仍按住的指针进入 `target`，浏览器会在
// `target` 上补一次携带非零 `buttons` 的 `pointermove`；若这次事件放行 `buttons` 里所有未承认过的位，会把
// "拖入"误判成一次合法的 target 内按下，违反"按下只认发生在 target 内的事件"这条判据
// （25b 时代 `onPointerDown` 只在真实 `pointerdown` 上生效，`pointerdown` 不会在按键已经按住时
// 于 target 内补发，这个场景那时候完全触发不到）。修法：按 W3C §3.1.1.2，`button`=-1 表示
// "自上一次事件以来没有变化"，此时可认定为按下的位是 0（`buttonIndexToButtonsBit(-1)` = 0）。
// ---------------------------------------------------------------------------------------------
test('attachInputCapture: 鼠标键在 target 外按下、拖着仍按住的指针进入 target 不算一次新按下', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const kinds: InputPress['kind'][] = []
  const handle = attachInputCapture(fakeTarget, fakeClock() as never, (press) => kinds.push(press.kind))

  // 左键在 target 外按下——从未有任何 `pointerdown`/`pointermove` 落在 `fakeTarget` 上，只有
  // window 侧可能看到（这里连 window 都不模拟，因为按下发生的位置根本不在这两层监听器覆盖的元素
  // 树里，真实浏览器里也确实如此：`pointerdown` 只在指针所在的那个元素树上触发）。
  // 拖着仍按住的指针进入 target：这是本用例的关键事件——`buttons=1`（左键仍按着），
  // `button=-1`（这一帧本身没有发生任何按键状态变化，只是位置变化，W3C §3.1.1.2）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 1, 5, 5, -1))

  assert.deepEqual(kinds, ['move'], '只应该收到光标位置更新，绝不能把"拖入"认成一次新按下')

  handle.detach()
})

// ---------------------------------------------------------------------------------------------
// 25c 核实方复现：左键在 target 外按下、拖入 target，再在 target 内按右键。修复前那次携带和弦变化的
// `pointermove` 放行了 `buttons` 里所有尚未承认过的位，target 外按下的左键跟着右键一起被认下——
// osu! 默认键位下会多出一次 `leftButton` 的 'down'，也就是一次玩家从未在游玩区里做过的点击。
// ---------------------------------------------------------------------------------------------
test('attachInputCapture: 左键在 target 外按下并拖入，再在 target 内按右键——只认右键，左键不被顺带认下', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const kinds: InputPress['kind'][] = []
  const actions: string[] = []
  const handle = attachInputCapture(
    fakeTarget,
    fakeClock() as never,
    (press) => kinds.push(press.kind),
    (action) => actions.push(action),
  )

  // 拖入：左键仍按着（buttons=1），这一帧没有按键状态变化（button=-1）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 1, 5, 5, -1))
  // target 内按右键：buttons 从 1 变 3，这次变化的是右键（button=2）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 3, 2, 5, 5, 2))
  // 松开右键：buttons 从 3 变 1（左键仍按着），button=2。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 3, 5, 5, 2))
  // 最后松开左键：真正的 pointerup，挂 window。
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 4, 5, 5, 0))

  assert.deepEqual(actions, ['rightButton'], '只有在 target 内按下的右键算一次点击动作')
  assert.deepEqual(kinds, ['move', 'move', 'down', 'move', 'up'], "'up' 在右键松开时发出；左键的 pointerup 不产出任何东西")

  handle.detach()
})

// ---------------------------------------------------------------------------------------------
// 验收条件 5：只按 C（`smoke`，`OSU_DEFAULTS` 里唯一不在 `CLICK_ACTIONS` 里的动作，见文件头注释）
// 再松开，不产出任何事件——精确断言空数组，不是"length 不大于某个数"这种放行式断言。
// ---------------------------------------------------------------------------------------------
test('attachInputCapture: 只按 C（smoke）再松开，不产出任何事件', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const kinds: InputPress['kind'][] = []
  const actions: string[] = []
  const handle = attachInputCapture(fakeTarget, fakeClock() as never, (press) => kinds.push(press.kind), (action) => actions.push(action))

  fakeWindow.dispatchEvent(fakeEvent('keydown', { code: 'KeyC', repeat: false, timeStamp: 1 }))
  fakeWindow.dispatchEvent(fakeEvent('keyup', { code: 'KeyC', timeStamp: 2 }))

  assert.deepEqual(kinds, [], 'smoke 不是点击动作，不应该产出任何 down/move/up')
  assert.deepEqual(actions, [], 'onAction 只在 CLICK_ACTIONS 命中时调用，smoke 不该触发它')

  handle.detach()
})

// ---------------------------------------------------------------------------------------------
// 24e 号票：`onActionRelease`——与合并 `'up'`（全部动作都松开才发一次）并行的独立信号，滑条头
// "打头键"规则需要知道"某一个具体动作单独松开了"，即使另一个动作仍按着（这正是 24e 要处理的场景：
// 打头键松开、另一个键还按着，`activeClickActions` 不会清空、合并 `'up'` 不会发，但打头键规则需要
// 知道打头键已经不再按着）。
// ---------------------------------------------------------------------------------------------
test('attachInputCapture: onActionRelease 在单个动作松开时立即调用，不等另一个动作也松开（24e 号票）', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const kinds: InputPress['kind'][] = []
  const releases: string[] = []
  const handle = attachInputCapture(
    fakeTarget,
    fakeClock() as never,
    (press) => kinds.push(press.kind),
    undefined,
    (actionId, timeMs) => {
      assert.equal(typeof timeMs, 'number')
      assert.ok(Number.isFinite(timeMs), 'onActionRelease 的 timeMs 必须是有限数（经过与 emit() 同一套 correctedTrackTimeMs 换算）')
      releases.push(actionId)
    },
  )

  // 左键按下（target 内）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 1, 1, 0, 0, 0))
  // 右键在左键仍按着时按下。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 3, 2, 0, 0, 2))
  // 松开右键——左键仍按着，activeClickActions 不会清空，合并 'up' 不应该发；onActionRelease
  // 应该精确报告 rightButton 松开了，不等左键也松开。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 3, 0, 0, 2))
  assert.deepEqual(releases, ['rightButton'], 'onActionRelease 应该在右键单独松开时立刻调用')
  assert.equal(kinds.includes('up'), false, '左键仍按着，这一步不应该出现合并 up')

  // 最后松开左键——这次才是真正的合并 up。
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 4, 0, 0, 0))
  assert.deepEqual(releases, ['rightButton', 'leftButton'])
  assert.equal(kinds[kinds.length - 1], 'up', '两个动作都松开之后，合并 up 才发出')

  handle.detach()
})

test('attachInputCapture: 同一次松开触发的合并 up 与 onActionRelease 必须共用同一个 correctedTrackTimeMs 结果，不重新计算（24e 号票修复轮 2）', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  // 强制 `performance.now()` 每次调用都跳变一大截——旧实现（`onActionRelease` 与 `emit('up')`
  // 内部各自独立调用一次 `correctedTrackTimeMs`）在这种桩下必然产出两个不同的值；只算一次、
  // 两处共用同一个结果时，不管 `performance.now()` 走了多远，两个值天然相等。核实方在真实
  // 浏览器负载下核出过约 0.1ms 的确定性顺序差（`.tmp/24e-verify-r1.md` 第 4 节），这里用桩把
  // 这个"算了几次"的差异放大成必然可观测的量，不依赖真实调度抖动能不能撞上。
  const realNow = performance.now.bind(performance)
  let callCount = 0
  performance.now = (() => {
    callCount++
    return realNow() + callCount * 1000
  }) as typeof performance.now
  t.after(() => {
    performance.now = realNow
  })

  let upTimeMs: number | null = null
  let actionReleaseTimeMs: number | null = null
  const handle = attachInputCapture(
    fakeTarget,
    fakeClock() as never,
    (press) => {
      if (press.kind === 'up') upTimeMs = press.timeMs
    },
    undefined,
    (actionId, timeMs) => {
      if (actionId === 'leftButton') actionReleaseTimeMs = timeMs
    },
  )

  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 1, 1, 0, 0, 0)) // 按下左键（唯一持有的动作）
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 2, 0, 0, 0)) // 松开左键——同一次 handleRelease 里合并 up 与 onActionRelease 都会发

  assert.notEqual(upTimeMs, null, '前提：应该发出了合并 up')
  assert.notEqual(actionReleaseTimeMs, null, '前提：应该发出了 onActionRelease')
  assert.equal(upTimeMs, actionReleaseTimeMs, '同一次松开触发的合并 up 与 onActionRelease 必须是完全相同的 correctedTrackTimeMs 结果')

  handle.detach()
})

// ---------------------------------------------------------------------------------------------
// 25c 号票复核（advisor 2026-09-13）：`inputEvents.ts` 的 `buttonIndexToButtonsBit` 兜底
// （`onPointerDown` 里 `e.buttons !== 0 ? e.buttons : buttonIndexToButtonsBit(e.button)`）此前只有
// 推理、没有单测直接盯着这一行——而它是 `gameplay-osu-tracer`/`gameplay-rate-wiring`/
// `local-scores`/`results-screen` 四个不属于本票所有权的既有 e2e 文件（历史上都用
// `new PointerEvent('pointerdown', { button: 0 })` 只填 `button` 不填 `buttons`）继续能通过的
// 唯一原因。这里直接模拟这类"只填 button，buttons 恒 0"的合成事件，断言兜底确实把它当成一次
// 真实按下（而不是被 `buttons` 位掩码判定为"没有任何键"从而静默吞掉）。
// ---------------------------------------------------------------------------------------------
test('attachInputCapture: pointerdown 的 buttons 为 0 时按 button 索引兜底（历史合成事件兼容）', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const kinds: InputPress['kind'][] = []
  const handle = attachInputCapture(fakeTarget, fakeClock() as never, (press) => kinds.push(press.kind))

  // `buttons: 0`（真实 pointerdown 不可能出现，只有"只填 button 的旧合成事件"才会是这样）、
  // `button: 0`（primary/左键）——兜底应该把这当成 buttons 位 1（mouseleft）的一次按下。
  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 0, 1, 0, 0, 0))
  // 松开同样只填 button/buttons=0——`onPointerUp` 不做这个兜底（松开的语义是"回到 0"，
  // `buttons=0` 本来就是松开该有的样子，不需要靠 `button` 猜）。
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 2, 0, 0, 0))

  assert.deepEqual(kinds, ['down', 'up'], 'buttons=0/button=0 的合成 pointerdown 应该被兜底认成一次左键按下，而不是被静默吞掉')

  handle.detach()
})
