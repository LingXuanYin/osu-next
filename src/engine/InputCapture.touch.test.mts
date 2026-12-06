// #159：`attachInputCapture` 的触屏选项。触摸指针交给 osu! 触点映射（`OsuTouchInputMapper`），吐出的光标与左 / 右键走与鼠标、键盘同一套
// 'down' / 'move' / 'up' 与 `onActionRelease`；不传选项时触摸指针照旧当鼠标左键（桌面不变）。假 DOM 写法同 `InputCapture.test.mts` 后半。

import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { attachInputCapture, type InputCaptureOptions, type InputPress } from './InputCapture.ts'
import { resetSettingsStoreForTest } from '../settings/store.ts'

function fakePointer(type: string, fields: { pointerId: number; pointerType: string; x?: number; y?: number; buttons?: number; button?: number; t?: number }): Event {
  const e = new Event(type)
  const values: Record<string, unknown> = {
    pointerId: fields.pointerId,
    pointerType: fields.pointerType,
    clientX: fields.x ?? 0,
    clientY: fields.y ?? 0,
    buttons: fields.buttons ?? (type === 'pointerup' ? 0 : 1),
    button: fields.button ?? (type === 'pointermove' ? -1 : 0),
    timeStamp: fields.t ?? 0,
  }
  for (const [k, v] of Object.entries(values)) Object.defineProperty(e, k, { value: v, configurable: true })
  return e
}

function setup(t: TestContext, options?: InputCaptureOptions) {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })
  const target = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1024, height: 768 }) as DOMRect,
  }) as unknown as HTMLElement
  const win = new EventTarget()
  ;(globalThis as { window?: unknown }).window = win
  const presses: InputPress[] = []
  const releases: string[] = []
  const clock = { getCurrentTimeMs: () => 0, currentRate: 1 }
  const handle = attachInputCapture(target, clock as never, (p) => presses.push({ ...p }), (a) => releases.push(a), options)
  const log = () => presses.map((p) => (p.kind === 'down' ? `down:${p.actionId}@${p.canvasX},${p.canvasY}` : `${p.kind}@${p.canvasX},${p.canvasY}`))
  return { target, win, presses, releases, handle, log }
}

const DIRECT_NOWHERE: InputCaptureOptions = { touch: { isDirectTouch: () => false } }

test('osu! 触屏：单指点按 → move 到触点、down(leftButton)、松开时 leftButton 单动作松开与合并 up', (t) => {
  const h = setup(t, DIRECT_NOWHERE)
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 5, pointerType: 'touch', x: 300, y: 200 }))
  h.win.dispatchEvent(fakePointer('pointerup', { pointerId: 5, pointerType: 'touch', x: 300, y: 200 }))
  assert.deepEqual(h.log(), ['move@300,200', 'down:leftButton@300,200', 'up@300,200'])
  assert.deepEqual(h.releases, ['leftButton'])
  h.handle.detach()
})

test('osu! 触屏：两指——第二指按右键；先抬第一指只松左键、不发合并 up；第二指抬起才发 up', (t) => {
  const h = setup(t, DIRECT_NOWHERE)
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 1, pointerType: 'touch', x: 100, y: 100 }))
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 2, pointerType: 'touch', x: 500, y: 100 }))
  h.win.dispatchEvent(fakePointer('pointerup', { pointerId: 1, pointerType: 'touch' }))
  assert.deepEqual(h.log(), ['move@100,100', 'down:leftButton@100,100', 'move@500,100', 'down:rightButton@500,100'])
  assert.deepEqual(h.releases, ['leftButton'])
  h.win.dispatchEvent(fakePointer('pointerup', { pointerId: 2, pointerType: 'touch' }))
  assert.equal(h.log().at(-1), 'up@500,100')
  assert.deepEqual(h.releases, ['leftButton', 'rightButton'])
  h.handle.detach()
})

test('osu! 触屏：拖动（滑条）只有带光标的触点挪光标；window 上的触摸移动不当鼠标松开', (t) => {
  const h = setup(t, DIRECT_NOWHERE)
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 1, pointerType: 'touch', x: 10, y: 10 }))
  h.target.dispatchEvent(fakePointer('pointermove', { pointerId: 1, pointerType: 'touch', x: 40, y: 10 }))
  h.win.dispatchEvent(fakePointer('pointermove', { pointerId: 1, pointerType: 'touch', x: 40, y: 10, buttons: 0 }))
  assert.deepEqual(h.log(), ['move@10,10', 'down:leftButton@10,10', 'move@40,10'])
  h.handle.detach()
})

test('osu! 触屏：直接触点判定用的是画布坐标与换算后的谱面时间', (t) => {
  const seen: Array<[number, number, number]> = []
  const h = setup(t, { touch: { isDirectTouch: (x, y, timeMs) => (seen.push([x, y, timeMs]), true) } })
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 1, pointerType: 'touch', x: 7, y: 9, t: performance.now() }))
  assert.equal(seen.length, 1)
  assert.equal(seen[0]![0], 7)
  assert.equal(seen[0]![1], 9)
  assert.ok(Math.abs(seen[0]![2]) < 50, `谱面时间应当是时钟读数（0）减排队延迟：${seen[0]![2]}`)
  h.handle.detach()
})

test('osu! 触屏：releaseAll（暂停）补发一次合并 up，之后触点抬起不再出任何事件', (t) => {
  const h = setup(t, DIRECT_NOWHERE)
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 1, pointerType: 'touch', x: 1, y: 1 }))
  h.handle.releaseAll()
  const n = h.presses.length
  assert.equal(h.presses.at(-1)!.kind, 'up')
  h.win.dispatchEvent(fakePointer('pointerup', { pointerId: 1, pointerType: 'touch' }))
  assert.equal(h.presses.length, n)
  h.handle.detach()
})

test("触屏选项 'ignore'：触摸指针完全不进管线；鼠标照旧", (t) => {
  const h = setup(t, { touch: 'ignore' })
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 1, pointerType: 'touch', x: 1, y: 1 }))
  h.win.dispatchEvent(fakePointer('pointerup', { pointerId: 1, pointerType: 'touch' }))
  assert.deepEqual(h.presses, [])
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 2, pointerType: 'mouse', x: 3, y: 4 }))
  assert.deepEqual(h.log(), ['down:leftButton@3,4'])
  h.handle.detach()
})

test('不传触屏选项（桌面）：触摸指针照旧当鼠标左键，第二根手指不另发按下', (t) => {
  const h = setup(t)
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 1, pointerType: 'touch', x: 1, y: 1 }))
  h.target.dispatchEvent(fakePointer('pointerdown', { pointerId: 2, pointerType: 'touch', x: 9, y: 9 }))
  assert.deepEqual(h.log(), ['down:leftButton@1,1'])
  h.handle.detach()
})
