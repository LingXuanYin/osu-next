// #159：多指按区跟踪器（pointerZones.ts）的单测。跟踪器是纯状态机，直接喂坐标；attachPointerZones 用假元素派发假事件。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PointerZoneTracker, attachPointerZones } from './pointerZones.ts'
import type { PointerZoneEvent } from './pointerZones.ts'

/** 按 x 分列：每列 100 宽，x 在 [0, 400) 之外是区外（null）。 */
const byColumn = (x: number): number | null => (x < 0 || x >= 400 ? null : Math.floor(x / 100))

test('单指：按下在列 1 发 press，抬起发 release，之后没有区被按着', () => {
  const t = new PointerZoneTracker<number>(byColumn)
  assert.deepEqual(t.down(1, 150, 10, 100), [{ kind: 'press', zone: 1, pointerId: 1, time: 100 }])
  assert.equal(t.isPressed(1), true)
  assert.deepEqual(t.pressedZones(), [1])
  assert.equal(t.activePointerCount, 1)
  assert.deepEqual(t.up(1, 200), [{ kind: 'release', zone: 1, pointerId: 1, time: 200 }])
  assert.equal(t.isPressed(1), false)
  assert.deepEqual(t.pressedZones(), [])
  assert.equal(t.activePointerCount, 0)
})

test('两指同区：只在第一根按下时发 press；第一根抬起不发 release，第二根抬起才发', () => {
  const t = new PointerZoneTracker<number>(byColumn)
  assert.deepEqual(t.down(1, 110, 0, 0), [{ kind: 'press', zone: 1, pointerId: 1, time: 0 }])
  assert.deepEqual(t.down(2, 190, 0, 5), [])
  assert.equal(t.activePointerCount, 2)
  assert.deepEqual(t.up(1, 10), [])
  assert.equal(t.isPressed(1), true)
  assert.deepEqual(t.up(2, 20), [{ kind: 'release', zone: 1, pointerId: 2, time: 20 }])
  assert.equal(t.isPressed(1), false)
})

test('两指不同区：各自发 press，各自抬起发 release', () => {
  const t = new PointerZoneTracker<number>(byColumn)
  assert.deepEqual(t.down(1, 50, 0, 0), [{ kind: 'press', zone: 0, pointerId: 1, time: 0 }])
  assert.deepEqual(t.down(2, 350, 0, 1), [{ kind: 'press', zone: 3, pointerId: 2, time: 1 }])
  assert.deepEqual(t.pressedZones(), [0, 3])
  assert.deepEqual(t.up(2, 2), [{ kind: 'release', zone: 3, pointerId: 2, time: 2 }])
  assert.deepEqual(t.pressedZones(), [0])
  assert.deepEqual(t.up(1, 3), [{ kind: 'release', zone: 0, pointerId: 1, time: 3 }])
})

test('落点在区外：不发事件、不记录；之后抬起、滑进区都不产生事件', () => {
  const t = new PointerZoneTracker<number>(byColumn, { slideBetweenZones: true })
  assert.deepEqual(t.down(1, -20, 0, 0), [])
  assert.equal(t.activePointerCount, 0)
  assert.deepEqual(t.move(1, 150, 0, 1), [])
  assert.deepEqual(t.up(1, 2), [])
  assert.deepEqual(t.pressedZones(), [])
})

test('slideBetweenZones 为 true：手指从列 0 滑进列 1，先 release(0) 再 press(1)；同区内移动不产生事件', () => {
  const t = new PointerZoneTracker<number>(byColumn, { slideBetweenZones: true })
  t.down(1, 50, 0, 0)
  assert.deepEqual(t.move(1, 150, 0, 7), [
    { kind: 'release', zone: 0, pointerId: 1, time: 7 },
    { kind: 'press', zone: 1, pointerId: 1, time: 7 },
  ])
  assert.deepEqual(t.pressedZones(), [1])
  assert.deepEqual(t.move(1, 160, 0, 8), [])
  assert.equal(t.activePointerCount, 1)
})

test('slideBetweenZones 为 false（缺省）：滑进别的列不产生事件，仍算在按下时的区', () => {
  const t = new PointerZoneTracker<number>(byColumn)
  t.down(1, 50, 0, 0)
  assert.deepEqual(t.move(1, 150, 0, 7), [])
  assert.deepEqual(t.pressedZones(), [0])
  assert.deepEqual(t.up(1, 9), [{ kind: 'release', zone: 0, pointerId: 1, time: 9 }])
})

test('滑到区外：释放旧区、手指仍被跟踪；区外移动不产生事件；滑回某个区时再按下', () => {
  const t = new PointerZoneTracker<number>(byColumn, { slideBetweenZones: true })
  t.down(1, 50, 0, 0)
  assert.deepEqual(t.move(1, -30, 0, 1), [{ kind: 'release', zone: 0, pointerId: 1, time: 1 }])
  assert.deepEqual(t.pressedZones(), [])
  assert.equal(t.activePointerCount, 1)
  assert.deepEqual(t.move(1, -60, 0, 2), [])
  assert.deepEqual(t.move(1, 250, 0, 3), [{ kind: 'press', zone: 2, pointerId: 1, time: 3 }])
  assert.deepEqual(t.up(1, 4), [{ kind: 'release', zone: 2, pointerId: 1, time: 4 }])
  assert.equal(t.activePointerCount, 0)
})

test('滑到区外的手指，releaseAll 不再为它发 release', () => {
  const t = new PointerZoneTracker<number>(byColumn, { slideBetweenZones: true })
  t.down(1, 50, 0, 0)
  t.move(1, -30, 0, 1)
  assert.deepEqual(t.releaseAll(2), [])
  assert.equal(t.activePointerCount, 0)
})

test('同一 pointerId 重复按下：先按抬起处理旧的（释放旧区），再按新落点', () => {
  const t = new PointerZoneTracker<number>(byColumn)
  t.down(7, 50, 0, 0)
  assert.deepEqual(t.down(7, 250, 0, 1), [
    { kind: 'release', zone: 0, pointerId: 7, time: 1 },
    { kind: 'press', zone: 2, pointerId: 7, time: 1 },
  ])
  assert.equal(t.activePointerCount, 1)
  assert.deepEqual(t.pressedZones(), [2])
})

test('cancel 与抬起相同：释放该手指占的区，之后这根手指不再被跟踪', () => {
  const t = new PointerZoneTracker<number>(byColumn)
  t.down(1, 50, 0, 0)
  assert.deepEqual(t.cancel(1, 5), [{ kind: 'release', zone: 0, pointerId: 1, time: 5 }])
  assert.deepEqual(t.pressedZones(), [])
  assert.deepEqual(t.cancel(1, 6), [])
  assert.equal(t.activePointerCount, 0)
})

test('releaseAll：每个仍在按的区返回一次 release（同区多指只一次），之后 pressedZones 为空、没有手指被跟踪', () => {
  const t = new PointerZoneTracker<number>(byColumn)
  t.down(1, 50, 0, 0)
  t.down(2, 150, 0, 0)
  t.down(3, 160, 0, 0)
  assert.deepEqual(t.releaseAll(9), [
    { kind: 'release', zone: 0, pointerId: 1, time: 9 },
    { kind: 'release', zone: 1, pointerId: 3, time: 9 },
  ])
  assert.deepEqual(t.pressedZones(), [])
  assert.equal(t.isPressed(1), false)
  assert.equal(t.activePointerCount, 0)
  assert.deepEqual(t.up(2, 10), [])
})

type Listener = (event: unknown) => void

/** 最小的事件目标：记下监听；`dispatch` 按类型逐个调用；`count` 数当前挂着的监听。 */
function listenerTable() {
  const byType = new Map<string, Set<Listener>>()
  return {
    add(type: string, listener: Listener): void {
      const set = byType.get(type) ?? new Set<Listener>()
      set.add(listener)
      byType.set(type, set)
    },
    remove(type: string, listener: Listener): void {
      byType.get(type)?.delete(listener)
    },
    dispatch(type: string, event: unknown): void {
      for (const listener of [...(byType.get(type) ?? [])]) listener(event)
    },
    count(): number {
      let n = 0
      for (const set of byType.values()) n += set.size
      return n
    },
  }
}

/**
 * 假元素：记录 addEventListener 的监听；`getBoundingClientRect` 返回固定的左上角；`setPointerCapture` 记下捕获的指针，
 * `captureThrows` 为 true 时抛错；`ownerDocument.defaultView` 是假 window，它的监听记在 `win` 里。
 */
function fakeElement(origin: { left: number; top: number }, options: { captureThrows?: boolean } = {}) {
  const own = listenerTable()
  const win = listenerTable()
  const captures: number[] = []
  const el = {
    addEventListener: own.add,
    removeEventListener: own.remove,
    getBoundingClientRect: () => origin,
    setPointerCapture(pointerId: number): void {
      if (options.captureThrows) throw new DOMException('指针已不存在', 'NotFoundError')
      captures.push(pointerId)
    },
    ownerDocument: { defaultView: { addEventListener: win.add, removeEventListener: win.remove } },
  }
  return { el: el as unknown as HTMLElement, own, win, captures }
}

/** 假指针事件：只带用到的字段；`prevented` 记下是否调用过 preventDefault。 */
function pointerEvent(pointerId: number, clientX: number, clientY: number, timeStamp: number, pointerType = 'touch') {
  const state = { prevented: false }
  return {
    pointerId,
    pointerType,
    clientX,
    clientY,
    timeStamp,
    preventDefault: (): void => {
      state.prevented = true
    },
    get prevented(): boolean {
      return state.prevented
    },
  }
}

test('attachPointerZones：坐标换算成相对元素的 CSS 像素；pointerdown 捕获指针并 preventDefault；移动按区换算', () => {
  const fake = fakeElement({ left: 100, top: 50 })
  const hits: Array<[number, number]> = []
  const tracker = new PointerZoneTracker<number>(
    (x, y) => {
      hits.push([x, y])
      return byColumn(x)
    },
    { slideBetweenZones: true },
  )
  const batches: PointerZoneEvent<number>[][] = []
  attachPointerZones(fake.el, tracker, (events) => batches.push(events))

  const down = pointerEvent(1, 150, 80, 10) // 相对元素是 (50, 30)，列 0
  fake.own.dispatch('pointerdown', down)
  assert.deepEqual(hits, [[50, 30]])
  assert.deepEqual(batches, [[{ kind: 'press', zone: 0, pointerId: 1, time: 10 }]])
  assert.equal(down.prevented, true)
  assert.deepEqual(fake.captures, [1])

  fake.own.dispatch('pointermove', pointerEvent(1, 260, 80, 20)) // 相对元素是 (160, 30)，列 1：先放旧区，再按新区
  assert.deepEqual(batches[1], [
    { kind: 'release', zone: 0, pointerId: 1, time: 20 },
    { kind: 'press', zone: 1, pointerId: 1, time: 20 },
  ])

  fake.own.dispatch('pointerup', pointerEvent(1, 260, 80, 30))
  assert.deepEqual(batches[2], [{ kind: 'release', zone: 1, pointerId: 1, time: 30 }])
  assert.equal(batches.length, 3)
})

test('attachPointerZones：只处理 touch 与 pen；鼠标默认忽略（不查区、不捕获、不 preventDefault）；includeMouse 为 true 时鼠标也处理', () => {
  const fake = fakeElement({ left: 0, top: 0 })
  let hitTests = 0
  const tracker = new PointerZoneTracker<number>((x) => {
    hitTests += 1
    return byColumn(x)
  })
  const batches: PointerZoneEvent<number>[][] = []
  attachPointerZones(fake.el, tracker, (events) => batches.push(events))

  const mouse = pointerEvent(9, 50, 10, 1, 'mouse')
  fake.own.dispatch('pointerdown', mouse)
  fake.own.dispatch('pointerup', pointerEvent(9, 50, 10, 2, 'mouse'))
  assert.equal(hitTests, 0)
  assert.equal(mouse.prevented, false)
  assert.deepEqual(fake.captures, [])
  assert.deepEqual(batches, [])

  fake.own.dispatch('pointerdown', pointerEvent(4, 50, 10, 3, 'pen'))
  assert.deepEqual(batches, [[{ kind: 'press', zone: 0, pointerId: 4, time: 3 }]])

  const withMouse = fakeElement({ left: 0, top: 0 })
  const mouseBatches: PointerZoneEvent<number>[][] = []
  attachPointerZones(withMouse.el, new PointerZoneTracker<number>(byColumn), (events) => mouseBatches.push(events), {
    includeMouse: true,
  })
  withMouse.own.dispatch('pointerdown', pointerEvent(9, 250, 10, 4, 'mouse'))
  assert.deepEqual(mouseBatches, [[{ kind: 'press', zone: 2, pointerId: 9, time: 4 }]])
})

test('attachPointerZones：pointercancel 与 lostpointercapture 都当作取消，释放该手指占的区', () => {
  const fake = fakeElement({ left: 0, top: 0 })
  const batches: PointerZoneEvent<number>[][] = []
  attachPointerZones(fake.el, new PointerZoneTracker<number>(byColumn), (events) => batches.push(events))

  fake.own.dispatch('pointerdown', pointerEvent(1, 50, 0, 0))
  fake.own.dispatch('pointercancel', pointerEvent(1, 50, 0, 5))
  assert.deepEqual(batches[1], [{ kind: 'release', zone: 0, pointerId: 1, time: 5 }])

  fake.own.dispatch('pointerdown', pointerEvent(2, 250, 0, 6))
  fake.own.dispatch('lostpointercapture', pointerEvent(2, 250, 0, 7))
  assert.deepEqual(batches[3], [{ kind: 'release', zone: 2, pointerId: 2, time: 7 }])
  assert.equal(batches.length, 4)
})

test('attachPointerZones：setPointerCapture 抛错时忽略，按下照常处理', () => {
  const fake = fakeElement({ left: 0, top: 0 }, { captureThrows: true })
  const batches: PointerZoneEvent<number>[][] = []
  attachPointerZones(fake.el, new PointerZoneTracker<number>(byColumn), (events) => batches.push(events))
  fake.own.dispatch('pointerdown', pointerEvent(1, 50, 0, 0))
  assert.deepEqual(batches, [[{ kind: 'press', zone: 0, pointerId: 1, time: 0 }]])
})

test('attachPointerZones：所属窗口失焦（blur）时 releaseAll，释放所有仍在按的区', () => {
  const fake = fakeElement({ left: 0, top: 0 })
  const tracker = new PointerZoneTracker<number>(byColumn)
  const batches: PointerZoneEvent<number>[][] = []
  attachPointerZones(fake.el, tracker, (events) => batches.push(events))
  fake.own.dispatch('pointerdown', pointerEvent(1, 50, 0, 0))
  fake.own.dispatch('pointerdown', pointerEvent(2, 250, 0, 0))
  fake.win.dispatch('blur', { timeStamp: 42 })
  assert.deepEqual(batches[2], [
    { kind: 'release', zone: 0, pointerId: 1, time: 42 },
    { kind: 'release', zone: 2, pointerId: 2, time: 42 },
  ])
  assert.equal(tracker.activePointerCount, 0)
})

test('attachPointerZones：detach 移除全部监听并 releaseAll，但不回调', () => {
  const fake = fakeElement({ left: 0, top: 0 })
  const tracker = new PointerZoneTracker<number>(byColumn)
  const batches: PointerZoneEvent<number>[][] = []
  const attached = attachPointerZones(fake.el, tracker, (events) => batches.push(events))
  assert.equal(fake.own.count(), 5)
  assert.equal(fake.win.count(), 1)

  fake.own.dispatch('pointerdown', pointerEvent(1, 50, 0, 0))
  attached.detach()
  assert.equal(fake.own.count(), 0)
  assert.equal(fake.win.count(), 0)
  assert.equal(tracker.activePointerCount, 0)
  assert.deepEqual(tracker.pressedZones(), [])

  fake.own.dispatch('pointerup', pointerEvent(1, 50, 0, 1)) // 监听已移除，不会再有回调
  assert.equal(batches.length, 1) // 只有 detach 之前的那次 press
})
