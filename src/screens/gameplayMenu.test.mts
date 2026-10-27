// 21b-1 号票：游戏内菜单的纯逻辑（按钮集合、键盘选择、返回键落点、键位映射、重试计数、歌曲进度）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey, resolveGlobalBindings, type Slot } from '../settings/keybinds.ts'
import {
  backButtonIndex,
  menuButtonsFor,
  menuCommandFor,
  menuSelectOutcome,
  nextMenuSelection,
  retryCountAfterRestart,
  songProgressPercent,
  type MenuBindings,
} from './gameplayMenu.ts'

/** 从 `keybinds.ts` 的 general 缺省表（或给定的覆盖）取出菜单用的四个槽，与 `Gameplay.svelte` 的 `currentMenuBindings()` 同一条路径。 */
function bindingsFrom(overrides: Record<string, readonly Slot[]> = {}): MenuBindings {
  const general = resolveGlobalBindings('general', overrides)
  return {
    selectPrevious: general.get('selectPrevious') ?? [],
    selectNext: general.get('selectNext') ?? [],
    select: general.get('select') ?? [],
    back: general.get('back') ?? [],
  }
}

test('暂停层按钮：继续 / 重试 / 退出，testid 沿用 pause-*（出处 Player.cs:522-525）', () => {
  const buttons = menuButtonsFor('pause')
  assert.deepEqual(
    buttons.map((b) => b.id),
    ['continue', 'retry', 'quit'],
  )
  assert.deepEqual(
    buttons.map((b) => b.testid),
    ['pause-resume', 'pause-restart', 'pause-quit'],
  )
})

test('失败层按钮：重试 / 退出，testid 为 fail-*（出处 Player.cs:323-325，没有继续）', () => {
  const buttons = menuButtonsFor('fail')
  assert.deepEqual(
    buttons.map((b) => b.id),
    ['retry', 'quit'],
  )
  assert.deepEqual(
    buttons.map((b) => b.testid),
    ['fail-retry', 'fail-quit'],
  )
})

test('键盘选择：无选中时下键落到第一个、上键落到最后一个（SelectionCycleFillFlowContainer.cs:23-37）', () => {
  assert.equal(nextMenuSelection(null, 3, 'next'), 0)
  assert.equal(nextMenuSelection(null, 3, 'previous'), 2)
})

test('键盘选择：两端循环（下键过末尾回到首个，上键过首个回到末尾）', () => {
  assert.equal(nextMenuSelection(2, 3, 'next'), 0)
  assert.equal(nextMenuSelection(0, 3, 'previous'), 2)
  assert.equal(nextMenuSelection(0, 3, 'next'), 1)
  assert.equal(nextMenuSelection(1, 3, 'previous'), 0)
  assert.equal(nextMenuSelection(1, 3, 'next'), 2)
})

test('键盘选择：越界的当前值按无选中处理；没有按钮时返回 null', () => {
  assert.equal(nextMenuSelection(7, 2, 'next'), 0)
  assert.equal(nextMenuSelection(-1, 2, 'previous'), 1)
  assert.equal(nextMenuSelection(0, 0, 'next'), null)
})

test('返回键落点：暂停层是第一个（继续），失败层是最后一个（退出）（GameplayMenuOverlay.cs:53-61；PauseOverlay.cs:17-23）', () => {
  assert.equal(backButtonIndex('pause', menuButtonsFor('pause').length), 0)
  assert.equal(backButtonIndex('fail', menuButtonsFor('fail').length), 1)
  assert.equal(menuButtonsFor('fail')[backButtonIndex('fail', menuButtonsFor('fail').length)]!.id, 'quit')
  assert.equal(menuButtonsFor('pause')[backButtonIndex('pause', menuButtonsFor('pause').length)]!.id, 'continue')
})

test('缺省键位：上下键、Enter/Space/小键盘 Enter、Escape 分别映射到 previous/next/select/back（keybinds.ts 的 general 缺省表）', () => {
  const bindings = bindingsFrom()
  const none = new Set<string>()
  assert.equal(menuCommandFor('arrowup', new Set(['arrowup']), bindings), 'previous')
  assert.equal(menuCommandFor('arrowdown', new Set(['arrowdown']), bindings), 'next')
  for (const key of ['space', 'enter', 'numpadenter']) {
    assert.equal(menuCommandFor(key, new Set([key]), bindings), 'select', `${key} 是确认键`)
  }
  assert.equal(menuCommandFor('escape', new Set(['escape']), bindings), 'back')
  assert.equal(menuCommandFor('f9', none, bindings), null, '没有绑定的键不是菜单命令')
})

test('修饰键精确相等：Ctrl+Escape 不是返回键（缺省 back 槽是裸 Escape）', () => {
  const bindings = bindingsFrom()
  assert.equal(menuCommandFor('escape', new Set(['control', 'escape']), bindings), null)
})

test('返回键改键：back 槽改成 F9 之后 F9 生效、Escape 不再生效（裁定 Q1，票面「把 back 槽改成别的键之后，新键生效、Escape 不再生效」）', () => {
  const bindings = bindingsFrom({ [globalOverrideKey('general', 'back')]: [chord('f9')] })
  assert.equal(menuCommandFor('f9', new Set(['f9']), bindings), 'back')
  assert.equal(menuCommandFor('escape', new Set(['escape']), bindings), null)
})

test('键位命中顺序：同一键同时在 back 与 select 里时，返回键优先（游戏中的返回键必须总能暂停或退出）', () => {
  const bindings = bindingsFrom({
    [globalOverrideKey('general', 'back')]: [chord('enter')],
    [globalOverrideKey('general', 'select')]: [chord('enter')],
  })
  assert.equal(menuCommandFor('enter', new Set(['enter']), bindings), 'back')
})

test('重试次数：每重开一次加一，第一局是 0（PlayerLoader.cs:554-556）', () => {
  let retries = 0
  assert.equal(retries, 0, '第一局是 0')
  retries = retryCountAfterRestart(retries)
  assert.equal(retries, 1)
  retries = retryCountAfterRestart(retries)
  assert.equal(retries, 2)
})

test('歌曲进度：(时钟 − 第一个物件开始) / (最后一个物件结束 − 第一个物件开始)，截断为整数百分比，钳到 0..100（GameplayMenuOverlay.cs:270-279）', () => {
  const bounds = { startMs: 1000, endMs: 3000 }
  assert.equal(songProgressPercent(1000, bounds), 0)
  assert.equal(songProgressPercent(2000, bounds), 50)
  assert.equal(songProgressPercent(3000, bounds), 100)
  assert.equal(songProgressPercent(2999, bounds), 99, '截断不四舍五入：99.95 → 99')
  assert.equal(songProgressPercent(2500.9, bounds), 75, '75.045 → 75')
  assert.equal(songProgressPercent(4000, bounds), 100, '超过末物件钳到 100')
  assert.equal(songProgressPercent(500, bounds), 0, '早于第一个物件钳到 0')
})

test('歌曲进度：区间长为 0（没有物件或只有一个瞬间的物件）时为 0，不除零（官方 playableLength == 0 → 0）', () => {
  assert.equal(songProgressPercent(0, { startMs: 0, endMs: 0 }), 0)
  assert.equal(songProgressPercent(5000, { startMs: 1000, endMs: 1000 }), 0)
})

test('确认键（裁定 g）：有选中时触发选中项一次，并吞掉这次按下，免得焦点按钮再收一次原生点击', () => {
  assert.deepEqual(menuSelectOutcome(1, false), { activate: 1, preventDefault: true })
})

test('确认键（裁定 g）：自动重复的按下（按住不放）吞掉但不触发，按住的 Enter 不会连续确认', () => {
  assert.deepEqual(menuSelectOutcome(1, true), { activate: null, preventDefault: true })
})

test('确认键（裁定 g）：没有选中时什么都不做，也不吞（原生行为照旧）', () => {
  assert.deepEqual(menuSelectOutcome(null, false), { activate: null, preventDefault: false })
})

test('侧键（裁定 f）：缺省 back 槽里有 mouseback，侧键后退命中返回键；侧键前进不是菜单键', () => {
  const bindings = bindingsFrom()
  assert.equal(menuCommandFor('mouseback', new Set(['mouseback']), bindings), 'back')
  assert.equal(menuCommandFor('mouseforward', new Set(['mouseforward']), bindings), null)
})

test('侧键（裁定 f）：改了 back 的第一个槽（Escape → F9）之后，第二个槽（缺省 mouseback）仍生效：按槽位逐个覆盖（keybinds.ts 的 reconcileSlots）', () => {
  const bindings = bindingsFrom({ [globalOverrideKey('general', 'back')]: [chord('f9')] })
  assert.equal(menuCommandFor('f9', new Set(['f9']), bindings), 'back')
  assert.equal(menuCommandFor('escape', new Set(['escape']), bindings), null)
  assert.equal(menuCommandFor('mouseback', new Set(['mouseback']), bindings), 'back')
})
