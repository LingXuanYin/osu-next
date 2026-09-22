// 25c 号票验收条件 1：catch 的鼠标"和弦"单测——`attachCatchInput` 用 `PointerButtonsTracker`
// （`InputCapture.ts` 导出，三处共用）替代旧的"只看 e.button"实现，见 `input.ts` 头注释
// 25c 号票第 1 条。这里直接用 `EventTarget` 桩 `window`/`target`，喂真实浏览器会产生的事件序列
// （第二个鼠标键的按下/松开经由 `pointermove` 携带，不是重叠的 `pointerdown`/`pointerup`——
// W3C Pointer Events Level 4 草案 §3.1.1.1 = Level 2 §5.1.1.1，`settings/inputEvents.ts` 头部同一处出处），
// 断言松开右键（`dash` 未绑定的那个键）之后，再松开左键，`dash` 确实退出激活。

import test from 'node:test'
import assert from 'node:assert/strict'
import { attachCatchInput } from './input.ts'
import type { CatchRuleset, CatchInputEvent } from './CatchRuleset.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'

function fakeClock() {
  return { getCurrentTimeMs: () => 0, currentRate: 1 }
}

/** 同 `InputCapture.test.mts` 的写法：`PointerEvent`/`KeyboardEvent` 字段在 Node 的 `Event`
 *  基类上是原型只读 getter，用 `Object.defineProperty` 覆盖实例自身属性。 */
function fakeEvent(type: string, fields: Record<string, unknown>): Event {
  const e = new Event(type)
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(e, key, { value, configurable: true })
  return e
}

/** `button` 默认 -1（"这一帧没有按键状态变化"），与 `InputCapture.test.mts` 同一约定——调用方
 *  必须为代表真实按键变化的事件显式传入索引。 */
function fakePointerEvent(type: string, buttons: number, timeStamp = 0, button = -1): Event {
  return fakeEvent(type, { buttons, timeStamp, button, clientX: 0, clientY: 0 })
}

test('attachCatchInput：鼠标左右键和弦——松开左键（dash）后 dash 退出激活，与右键松开顺序无关', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  // `dispatch()` 内部把 `timeStampMs` 经 `correctedTrackTimeMs()`（回推派发延迟，见
  // `InputCapture.ts` 头注释）换算成谱面时间——这里只关心 action/pressed 序列本身，
  // 不断言经过时钟换算的绝对时间值（那需要真实 `performance.now()`，不是本用例的验证目标）。
  const calls: Array<{ action: string; pressed: boolean }> = []
  const stubRuleset = { applyInput: ({ action, pressed }: CatchInputEvent) => calls.push({ action, pressed }) } as unknown as CatchRuleset

  const handle = attachCatchInput(fakeTarget, fakeClock() as never, stubRuleset)

  // 左键按下（target 内）——`dash` 默认第二槽位是 mouseleft（`CATCH_DEFAULTS`），newly active。
  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 1, 1, 0))
  // 右键按下——真实浏览器里这是"只来一次 move"，buttons 从 1 变 3，`button`=2（这次变化的是右键）。
  // 右键在 catch 里没有绑定任何动作，不应该产出任何 `applyInput` 调用。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 3, 2, 2))
  // 左键松开——同样只来一次 move，buttons 从 3 变 2，`button`=0（这次变化的是左键）。
  // 修复前的实现（只读 `e.button`，`pointerup`/`pointercancel` 才会触发松开）在这一步完全收不到
  // 任何事件——`dash` 会卡在"一直按住"，这正是 25c 号票第 1 条描述的 bug。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 2, 3, 0))
  // 右键最后松开（`pointerup`，挂 window）——同样不绑定任何动作。
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 4, 2))

  assert.deepEqual(
    calls,
    [
      { action: 'dash', pressed: true },
      { action: 'dash', pressed: false },
    ],
    '右键的按下/松开不绑定任何 catch 动作，唯二的调用必须是 dash 的按下与松开；' +
      '松开发生在第 3 步（左键松开），不是第 4 步（右键松开）——这正是"和弦"被正确拆开的证据',
  )

  handle.detach()
})

test('attachCatchInput：鼠标键在 target 外按下、拖着仍按住的指针进入 target 不算一次新按下', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const calls: Array<{ action: string; pressed: boolean }> = []
  const stubRuleset = { applyInput: ({ action, pressed }: CatchInputEvent) => calls.push({ action, pressed }) } as unknown as CatchRuleset
  const handle = attachCatchInput(fakeTarget, fakeClock() as never, stubRuleset)

  // 左键在 target 外按下（从未有任何事件落在 fakeTarget 上），拖着仍按住的指针进入 target：
  // `buttons=1`，`button=-1`（这一帧本身没有发生按键状态变化，W3C §3.1.1.2）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 1, -1))

  assert.deepEqual(calls, [], '拖入不应该被认成一次合法的 target 内按下')

  handle.detach()
})

// 25c 核实方复现：左键在 target 外按下、拖入 target，再在 target 内按右键。修复前那次携带和弦变化的
// `pointermove` 放行了 `buttons` 里所有尚未承认过的位，target 外按下的左键（dash）被顺带认下。
test('attachCatchInput：左键在 target 外按下并拖入，再在 target 内按右键——dash 不被顺带认成按下', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const calls: Array<{ action: string; pressed: boolean }> = []
  const stubRuleset = { applyInput: ({ action, pressed }: CatchInputEvent) => calls.push({ action, pressed }) } as unknown as CatchRuleset
  const handle = attachCatchInput(fakeTarget, fakeClock() as never, stubRuleset)

  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 1, -1)) // 拖入，左键仍按着
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 3, 2, 2)) // target 内按右键
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 3, 2)) // 松开右键
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 4, 0)) // 最后松开左键

  assert.deepEqual(calls, [], '右键在 catch 里没有绑定；左键是在 target 外按下的——dash 既不该按下，也不该松开')

  handle.detach()
})

// 修复轮 3（核实方 F2）：`mouseButtonsEnabledInGameplay` 关闭时，鼠标来源的按键必须一个都不能
// 触发动作——镜像官方 `RulesetInputManager.Handle()` 整个拦下 `MouseDownEvent`（见 `input.ts`
// 头注释新增段落）。修复前这条设置在 catch 里完全没被读过，此前不存在任何测试能证伪。
test('attachCatchInput：mouseButtonsEnabledInGameplay=false 时鼠标左键（dash）完全不触发', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  setSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, false)

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const calls: Array<{ action: string; pressed: boolean }> = []
  const stubRuleset = { applyInput: ({ action, pressed }: CatchInputEvent) => calls.push({ action, pressed }) } as unknown as CatchRuleset
  const handle = attachCatchInput(fakeTarget, fakeClock() as never, stubRuleset)

  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 1, 1, 0))
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 2, 0))

  assert.deepEqual(calls, [], '设置关闭后鼠标左键不该产出任何 dash 按下/松开')

  handle.detach()
})

test('attachCatchInput：mouseButtonsEnabledInGameplay=false 时键盘仍正常触发（只拦鼠标）', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  setSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, false)

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const calls: Array<{ action: string; pressed: boolean }> = []
  const stubRuleset = { applyInput: ({ action, pressed }: CatchInputEvent) => calls.push({ action, pressed }) } as unknown as CatchRuleset
  const handle = attachCatchInput(fakeTarget, fakeClock() as never, stubRuleset)

  // CATCH_DEFAULTS 里键盘左移默认键位之一——用 keydown/keyup 走 `physicalKeyFromKeyboardEvent`
  // 路径，完全不经过 `PointerButtonsTracker`，因此不受这条设置影响。
  fakeWindow.dispatchEvent(fakeEvent('keydown', { code: 'ArrowLeft', key: 'ArrowLeft', repeat: false, timeStamp: 1 }))
  fakeWindow.dispatchEvent(fakeEvent('keyup', { code: 'ArrowLeft', key: 'ArrowLeft', timeStamp: 2 }))

  assert.ok(calls.length > 0, '键盘输入不该被 mouseButtonsEnabledInGameplay 影响')

  handle.detach()
})
