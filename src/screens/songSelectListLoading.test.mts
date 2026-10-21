// 16b S4：选歌页列表加载层的时序状态机（官方 `BeatmapCarousel.Filter`，`BeatmapCarousel.cs:780-803`）。
// 期望值全部手写（250 / 0 / 1000 / 500 / 0.5 来自官方源码里的字面量，这里不 import 被测常量）；定时器是注入的手动时钟。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ListLoadingGate, LIST_DIM_BRIGHTNESS, LIST_DIM_IN_MS, LIST_DIM_OUT_MS, LOADING_LAYER_DEBOUNCE_MS, listDimBrightnessAt, loadingLayerDelayMs } from './songSelectListLoading.ts'

/** 手动时钟：`advance(ms)` 把时间推进 ms，期间到点的回调按时间顺序执行。 */
function manualTimers(): {
  schedule: (callback: () => void, delayMs: number) => unknown
  cancelScheduled: (handle: unknown) => void
  advance: (ms: number) => void
  readonly pendingCount: () => number
  readonly scheduledDelays: number[]
  readonly now: () => number
} {
  let now = 0
  let nextId = 1
  const entries = new Map<number, { at: number; callback: () => void }>()
  const scheduledDelays: number[] = []
  return {
    schedule: (callback, delayMs) => {
      const id = nextId++
      entries.set(id, { at: now + delayMs, callback })
      scheduledDelays.push(delayMs)
      return id
    },
    cancelScheduled: (handle) => {
      entries.delete(handle as number)
    },
    advance: (ms) => {
      const target = now + ms
      for (;;) {
        const due = [...entries.entries()].filter(([, entry]) => entry.at <= target).sort((x, y) => x[1].at - y[1].at)[0]
        if (!due) break
        entries.delete(due[0])
        now = due[1].at
        due[1].callback()
      }
      now = target
    },
    pendingCount: () => entries.size,
    scheduledDelays,
    now: () => now,
  }
}

function gateWith(timers: ReturnType<typeof manualTimers>): { gate: ListLoadingGate; shows: number[]; hides: boolean[]; shownFor: number[] } {
  const shows: number[] = []
  const hides: boolean[] = []
  const shownFor: number[] = []
  const gate = new ListLoadingGate({
    schedule: timers.schedule,
    cancelScheduled: timers.cancelScheduled,
    now: timers.now,
    onShow: () => shows.push(shows.length + 1),
    onHide: (wasShown, shownForMs) => {
      hides.push(wasShown)
      shownFor.push(shownForMs)
    },
  })
  return { gate, shows, hides, shownFor }
}

test('官方字面量：去抖 250 ms；压暗到 0.5，1000 ms 压下去、500 ms 恢复', () => {
  assert.equal(LOADING_LAYER_DEBOUNCE_MS, 250)
  assert.equal(LIST_DIM_BRIGHTNESS, 0.5)
  assert.equal(LIST_DIM_IN_MS, 1000)
  assert.equal(LIST_DIM_OUT_MS, 500)
})

test('loadingLayerDelayMs：选中有效 ⇒ 250；没有可恢复的选中 ⇒ 0（SongSelect.cs:882-884、BeatmapCarousel.cs:793）', () => {
  assert.equal(loadingLayerDelayMs(true), 250)
  assert.equal(loadingLayerDelayMs(false), 0)
})

test('有可恢复的选中（showImmediately = false）：249 ms 时层还没出现，250 ms 时出现', () => {
  const timers = manualTimers()
  const { gate, shows } = gateWith(timers)
  gate.begin(false)
  assert.deepEqual(timers.scheduledDelays, [250])
  timers.advance(249)
  assert.equal(gate.shown, false)
  assert.deepEqual(shows, [])
  timers.advance(1)
  assert.equal(gate.shown, true)
  assert.deepEqual(shows, [1])
})

test('没有可恢复的选中（showImmediately = true）：延迟 0，计时器一到就出现', () => {
  const timers = manualTimers()
  const { gate, shows } = gateWith(timers)
  gate.begin(true)
  assert.deepEqual(timers.scheduledDelays, [0])
  assert.equal(gate.shown, false, '还没到点（官方也是下一帧才执行延迟为 0 的计划）')
  timers.advance(0)
  assert.equal(gate.shown, true)
  assert.deepEqual(shows, [1])
})

test('读得快（250 ms 之前完成）：层一次都不出现，onHide(false)，待决计划被取消', () => {
  const timers = manualTimers()
  const { gate, shows, hides } = gateWith(timers)
  gate.begin(false)
  timers.advance(120)
  gate.finish()
  assert.equal(timers.pendingCount(), 0, '待决的显示计划被取消')
  timers.advance(1000)
  assert.deepEqual(shows, [], '从头到尾没出现过')
  assert.deepEqual(hides, [false])
  assert.equal(gate.shown, false)
})

test('层出现之后读完：onHide(true)，层隐藏；之后可以开始下一轮加载', () => {
  const timers = manualTimers()
  const { gate, shows, hides } = gateWith(timers)
  gate.begin(false)
  timers.advance(400)
  assert.equal(gate.shown, true)
  gate.finish()
  assert.equal(gate.shown, false)
  assert.deepEqual(hides, [true])
  // 下一轮：又是一个完整的 250 ms。
  gate.begin(false)
  timers.advance(249)
  assert.deepEqual(shows, [1])
  timers.advance(1)
  assert.deepEqual(shows, [1, 2])
})

test('官方 ??=：已经有待决计划时再 begin 不重排、不改延迟（250 的计划不会被后来的 showImmediately 提前）', () => {
  const timers = manualTimers()
  const { gate, shows } = gateWith(timers)
  gate.begin(false)
  timers.advance(100)
  gate.begin(true)
  assert.deepEqual(timers.scheduledDelays, [250], '只排过一次')
  timers.advance(149)
  assert.deepEqual(shows, [], '仍按最初的 250 ms 算')
  timers.advance(1)
  assert.deepEqual(shows, [1])
})

test('层已出现后计划依然算待决（官方 loadingDebounce 到点后不置空）：再 begin 仍不重排，也不会重复出现', () => {
  const timers = manualTimers()
  const { gate, shows } = gateWith(timers)
  gate.begin(true)
  timers.advance(0)
  assert.equal(gate.isPending, true)
  gate.begin(true)
  timers.advance(500)
  assert.deepEqual(shows, [1])
  assert.deepEqual(timers.scheduledDelays, [0])
})

test('dispose：只取消待决计划，不触发 onShow / onHide', () => {
  const timers = manualTimers()
  const { gate, shows, hides } = gateWith(timers)
  gate.begin(false)
  gate.dispose()
  timers.advance(1000)
  assert.deepEqual(shows, [])
  assert.deepEqual(hides, [])
  assert.equal(timers.pendingCount(), 0)
})

test('层可见了多久，onHide 就报多久（恢复补间据此从当前亮度起步）；没出现过报 0', () => {
  const timers = manualTimers()
  const { gate, shownFor } = gateWith(timers)
  gate.begin(false)
  timers.advance(250) // 层在 250 ms 出现
  timers.advance(380) // 又过 380 ms 读完
  gate.finish()
  assert.deepEqual(shownFor, [380])
  gate.begin(false)
  timers.advance(100)
  gate.finish()
  assert.deepEqual(shownFor, [380, 0], '这一轮层没出现过：0')
})

test('listDimBrightnessAt：官方 FadeColour(Gray(0.5), 1000, OutQuint) 的亮度曲线，手算 5 个点', () => {
  // 亮度 = 1 − 0.5 × (1 − (1 − t)^5)，t = 已过毫秒 / 1000。
  assert.equal(listDimBrightnessAt(0), 1)
  // t = 0.1：0.9^5 = 0.59049 → 1 − 0.5 × 0.40951 = 0.795245
  assert.ok(Math.abs(listDimBrightnessAt(100) - 0.795245) < 1e-9)
  // t = 0.25：0.75^5 = 0.2373046875 → 1 − 0.5 × 0.7626953125 = 0.61865234375
  assert.ok(Math.abs(listDimBrightnessAt(250) - 0.61865234375) < 1e-9)
  // t = 0.5：0.5^5 = 0.03125 → 1 − 0.5 × 0.96875 = 0.515625
  assert.ok(Math.abs(listDimBrightnessAt(500) - 0.515625) < 1e-9)
  assert.equal(listDimBrightnessAt(1000), 0.5)
  assert.equal(listDimBrightnessAt(5000), 0.5, '压暗到位之后不再变')
  assert.equal(listDimBrightnessAt(-10), 1, '负时间按 0 算')
})
