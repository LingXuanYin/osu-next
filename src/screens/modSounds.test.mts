// 44 段 C：Mods 定制区与预设列的界面音效公式（纯函数 / 小状态机）。期望值取自官方 `.cs` 里的常量与公式（出处写在断言旁），
// 手写字面量，不用被测函数重算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CLICK_DRAG_DISTANCE_PX,
  NOTCH_TICK_DEBOUNCE_MS,
  NotchTicker,
  clickBlockedByDrag,
  notchTickPitch,
  presetStateSounds,
} from './modSounds.ts'

const close = (actual: number, want: number, label: string): void => assert.ok(Math.abs(actual - want) < 1e-9, `${label}：应为 ${want}，实际 ${actual}`)

test('常量照官方：滑条刻度音节流 30 ms（OsuSliderBar.cs:66）、点击与拖动的分界 10 px（MouseButtonEventManager.cs:58）', () => {
  assert.equal(NOTCH_TICK_DEBOUNCE_MS, 30)
  assert.equal(CLICK_DRAG_DISTANCE_PX, 10)
})

// OsuSliderBar.cs:77-81：0.99 + RNG.NextDouble(0.02) + NormalizedValue * 0.2；NormalizedValue 为 0 或 1 时再 -0.5。
test('notchTickPitch：0.99 + 随机[0, 0.02) + 归一化值 × 0.2，在 0 与 1 上再降 0.5', () => {
  close(notchTickPitch(0.5, () => 0), 1.09, '中间值、随机 0')
  close(notchTickPitch(0.5, () => 0.5), 1.1, '中间值、随机 0.5')
  close(notchTickPitch(0.25, () => 0), 1.04, '四分之一')
  close(notchTickPitch(0, () => 0), 0.49, '最小值：0.99 - 0.5')
  close(notchTickPitch(1, () => 0), 0.69, '最大值：0.99 + 0.2 - 0.5')
  assert.ok(notchTickPitch(0.5, () => 0.999999) < 1.11, '随机项是开区间 [0, 0.02)')
})

test('NotchTicker：第一次改值响；30 ms 内（含 30）不响，超过 30 ms 才响；跳过的那次不更新时间', () => {
  const ticker = new NotchTicker()
  assert.notEqual(ticker.attempt(3, 0.5, 1000, () => 0), null, '第一次')
  assert.equal(ticker.attempt(4, 0.5, 1029, () => 0), null, '+29 ms 不响')
  assert.equal(ticker.attempt(4, 0.5, 1030, () => 0), null, '+30 ms 不响（官方 <= 30 跳过，含等号）')
  assert.notEqual(ticker.attempt(4, 0.5, 1031, () => 0), null, '+31 ms 响')
  // 1031 才是最近一次播放的时间：它之后 30 ms 内仍然不响（跳过的 1030 没有顺延时间戳）。
  assert.equal(ticker.attempt(5, 0.5, 1061, () => 0), null, '距 1031 只有 30 ms')
  assert.notEqual(ticker.attempt(5, 0.5, 1062, () => 0), null, '距 1031 有 31 ms')
})

test('NotchTicker：值与上一次播放时的值相同不响（OsuSliderBar.cs:69）；初始的「上一次值」是 0，所以第一次就改成 0 也不响', () => {
  const ticker = new NotchTicker()
  assert.equal(ticker.attempt(0, 0, 1000, () => 0), null, '默认值 0：第一次改成 0 不响')
  assert.notEqual(ticker.attempt(2, 0.2, 1000, () => 0), null)
  assert.equal(ticker.attempt(2, 0.2, 2000, () => 0), null, '同值、时间够久：仍不响')
  assert.notEqual(ticker.attempt(3, 0.3, 2000, () => 0), null, '换了值就响')
  // 同值被跳过时不更新时间：2000 响过之后 2031 的新值照样响。
  assert.notEqual(ticker.attempt(4, 0.4, 2031, () => 0), null)
})

test('NotchTicker：响时返回的音高就是 notchTickPitch（含 0 与 1 上的降调）', () => {
  const ticker = new NotchTicker()
  close(ticker.attempt(1, 1, 5000, () => 0)!, 0.69, '最大值')
  close(ticker.attempt(2, 0, 6000, () => 0)!, 0.49, '最小值')
})

// 框架 MouseButtonEventManager.cs:92：移动距离 > ClickDragDistance（10）才算拖动；拖动之后控件不收到点击（`DragBlocksClick`，Drawable 缺省 true）。
test('clickBlockedByDrag：距离 > 10 才算拖动，正好 10 仍是点击', () => {
  assert.equal(clickBlockedByDrag(0), false)
  assert.equal(clickBlockedByDrag(10), false)
  assert.equal(clickBlockedByDrag(10.01), true)
  assert.equal(clickBlockedByDrag(300), true)
})

// ModSelectPanel.cs:187-191、197-215：Active 值变化时响；新出现的卡 Active 从 false 起（`ModPresetPanel` 载入时才算出 Active）；不在场（搜索过滤掉）的不响。
test('presetStateSounds：只列状态变了且在场的卡，亮起响开音、熄灭响关音', () => {
  const prev = new Map([['a', false], ['b', true], ['c', true]])
  const next = new Map([['a', true], ['b', false], ['c', true]])
  assert.deepEqual(presetStateSounds(prev, next, () => true), ['checkOn', 'checkOff'])
})

test('presetStateSounds：新出现的卡按「之前是 false」算——已亮的新卡响开音，未亮的新卡不响', () => {
  const prev = new Map([['a', false]])
  const next = new Map([['a', false], ['new-lit', true], ['new-dark', false]])
  assert.deepEqual(presetStateSounds(prev, next, () => true), ['checkOn'])
})

test('presetStateSounds：不在场（被搜索词过滤掉）的卡变了也不响', () => {
  const prev = new Map([['a', false], ['b', false]])
  const next = new Map([['a', true], ['b', true]])
  assert.deepEqual(presetStateSounds(prev, next, (id) => id === 'b'), ['checkOn'])
})

test('presetStateSounds：没有变化不响；被删掉的卡不响', () => {
  const prev = new Map([['a', true], ['gone', true]])
  const next = new Map([['a', true]])
  assert.deepEqual(presetStateSounds(prev, next, () => true), [])
})
