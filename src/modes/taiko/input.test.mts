// 25c 号票验收条件 1：taiko `TaikoPlayfieldRenderer.attachInput()` 的鼠标"和弦"单测。
//
// `TaikoPlayfieldRenderer` 的构造函数是 `private` 且要求一个真实的 Pixi `Container`
// （`node --test` 没有渲染上下文，构造整个渲染器不现实）——但 `attachInput()` 方法体本身只读两个
// 实例字段（`this.inputEnabled`、`this.flashDrum()`），不触碰任何 Pixi 对象（见该方法正文）。
// 用 `Function.prototype.call()` 在一个最小桩对象上直接调用未绑定的原型方法，绕开构造函数——
// **这不是真实的 `attachInput` 调用路径**（真实路径经由 `registry.ts` 的
// `attachModeSpecificInput('taiko', ...)`，那条线的接线正确性由 `tests/gameplay-real-input.spec.ts`
// 的真实键盘端到端覆盖），这里只验证"和弦"追踪逻辑本身。

import test from 'node:test'
import assert from 'node:assert/strict'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'
import type { TaikoRuleset, TaikoInputEvent } from './TaikoRuleset.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'

function fakeClock() {
  return { getCurrentTimeMs: () => 0, currentRate: 1 }
}

function fakeEvent(type: string, fields: Record<string, unknown>): Event {
  const e = new Event(type)
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(e, key, { value, configurable: true })
  return e
}

function fakePointerEvent(type: string, buttons: number, timeStamp = 0, button = -1): Event {
  return fakeEvent(type, { buttons, timeStamp, button, clientX: 0, clientY: 0 })
}

/** 最小桩：`attachInput()` 正文只读 `inputEnabled`（门控按下）与 `flashDrum()`（纯副作用，
 *  与判定无关，这里不需要断言它被调用了几次）。 */
function stubHost(): { inputEnabled: boolean; flashDrum: () => void } {
  return { inputEnabled: true, flashDrum: () => {} }
}

test('TaikoPlayfieldRenderer.attachInput：鼠标左右键和弦——松开右键（rimLeft）后 rimLeft 退出激活', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const calls: Array<{ action: string; type: 'press' | 'release' }> = []
  const stubRuleset = { applyInput: ({ action, type }: TaikoInputEvent) => calls.push({ action, type }) } as unknown as TaikoRuleset

  const host = stubHost()
  const handle = TaikoPlayfieldRenderer.prototype.attachInput.call(host as never, fakeTarget, fakeClock() as never, stubRuleset)

  // `TAIKO_DEFAULTS`：centreLeft=[f, mouseleft]，rimLeft=[d, mouseright]（`keybinds.ts` 逐字核对）。
  // 左键按下（centreLeft）——target 内，真实 `pointerdown`。
  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 1, 1, 0))
  // 右键按下（rimLeft）——只来一次 move，buttons 从 1 变 3，`button`=2（这次变化的是右键）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 3, 2, 2))
  // 右键松开——同样只来一次 move，buttons 从 3 变 2（左键仍按着），`button`=2。
  // 修复前的实现（只看 `e.button`，`pointerup`/`pointercancel` 才会触发松开）在这一步完全收不到
  // 事件——rimLeft 会卡在"一直按住"，转盘/判定窗都会因此出问题（票面第 1 条描述的同一类 bug）。
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 3, 2))
  // 左键最后松开（`pointerup`，挂 window），`button`=0。
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 4, 0))

  assert.deepEqual(
    calls,
    [
      { action: 'centreLeft', type: 'press' },
      { action: 'rimLeft', type: 'press' },
      { action: 'rimLeft', type: 'release' },
      { action: 'centreLeft', type: 'release' },
    ],
    'rimLeft 必须在右键松开（第 3 步）就退出激活，不能等到左键也松开（第 4 步）才一起放出来',
  )

  handle.detach()
})

// 25c 核实方复现：左键在 target 外按下、拖入 target，再在 target 内按右键。修复前左键（centreLeft）会跟着
// 右键一起被认下——玩家从没在鼓面上按过左键，却敲出一记 centre。
test('TaikoPlayfieldRenderer.attachInput：左键在 target 外按下并拖入后按右键——只有 rimLeft，centreLeft 不被顺带认下', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })

  const fakeTarget = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
  }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow

  const calls: Array<{ action: string; type: 'press' | 'release' }> = []
  const stubRuleset = { applyInput: ({ action, type }: TaikoInputEvent) => calls.push({ action, type }) } as unknown as TaikoRuleset
  const handle = TaikoPlayfieldRenderer.prototype.attachInput.call(stubHost() as never, fakeTarget, fakeClock() as never, stubRuleset)

  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 1, -1)) // 拖入，左键仍按着
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 3, 2, 2)) // target 内按右键
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 1, 3, 2)) // 松开右键
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 4, 0)) // 最后松开左键

  assert.deepEqual(
    calls,
    [
      { action: 'rimLeft', type: 'press' },
      { action: 'rimLeft', type: 'release' },
    ],
    '只有在 target 内按下的右键（rimLeft）产生按下与松开；在 target 外按下的左键不能敲出 centreLeft',
  )

  handle.detach()
})

// 修复轮 3（核实方 F2）：`mouseButtonsEnabledInGameplay` 关闭时，taiko 默认键位含鼠标左右键
// （centreLeft=mouseleft、rimLeft=mouseright），此前完全没读这个设置——镜像官方
// `RulesetInputManager.Handle()`（见 `TaikoPlayfieldRenderer.ts` 头注释新增段落）。
test('TaikoPlayfieldRenderer.attachInput：mouseButtonsEnabledInGameplay=false 时鼠标左右键完全不触发', (t) => {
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

  const calls: Array<{ action: string; type: 'press' | 'release' }> = []
  const stubRuleset = { applyInput: ({ action, type }: TaikoInputEvent) => calls.push({ action, type }) } as unknown as TaikoRuleset
  const handle = TaikoPlayfieldRenderer.prototype.attachInput.call(stubHost() as never, fakeTarget, fakeClock() as never, stubRuleset)

  fakeTarget.dispatchEvent(fakePointerEvent('pointerdown', 1, 1, 0)) // 左键（centreLeft）
  fakeTarget.dispatchEvent(fakePointerEvent('pointermove', 3, 2, 2)) // 右键（rimLeft）
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 3, 2))
  fakeWindow.dispatchEvent(fakePointerEvent('pointerup', 0, 4, 0))

  assert.deepEqual(calls, [], '设置关闭后鼠标左右键都不该产出任何按下/松开')

  handle.detach()
})

test('TaikoPlayfieldRenderer.attachInput：mouseButtonsEnabledInGameplay=false 时键盘仍正常触发（只拦鼠标）', (t) => {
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

  const calls: Array<{ action: string; type: 'press' | 'release' }> = []
  const stubRuleset = { applyInput: ({ action, type }: TaikoInputEvent) => calls.push({ action, type }) } as unknown as TaikoRuleset
  const handle = TaikoPlayfieldRenderer.prototype.attachInput.call(stubHost() as never, fakeTarget, fakeClock() as never, stubRuleset)

  // TAIKO_DEFAULTS centreLeft 键盘槽位是 'f'（`code: 'KeyF'`）——完全不经过 `PointerButtonsTracker`。
  fakeWindow.dispatchEvent(fakeEvent('keydown', { code: 'KeyF', key: 'f', repeat: false, timeStamp: 1 }))
  fakeWindow.dispatchEvent(fakeEvent('keyup', { code: 'KeyF', key: 'f', timeStamp: 2 }))

  assert.ok(calls.some((c) => c.action === 'centreLeft'), '键盘输入不该被 mouseButtonsEnabledInGameplay 影响')

  handle.detach()
})
