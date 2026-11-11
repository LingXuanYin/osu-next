// 16d：按住型快捷键（quickRetry / quickExit）的按下与松开跟踪。纯逻辑：不读时钟、不碰 DOM，键盘事件的物理键与「当前按住的键」由调用方传入。
// 官方出处：`HotkeyRetryOverlay.cs` / `HotkeyExitOverlay.cs`（`OnPressed` 开始确认、`OnReleased` 中止，`:20-35`）；匹配模式是修饰键精确相等
// （`GlobalActionContainer.cs:22`，本仓 `slotMatchesExactModifiers`）。键表缺省：quickRetry = ` 与 Ctrl+R，quickExit = Ctrl+`（`keybinds.ts:311-312`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey } from '../settings/keybinds.ts'
import { createHoldHotkeys, type HoldHotkeyAction } from './holdHotkey.ts'

type Overrides = Record<string, readonly (ReturnType<typeof chord> | null)[]>

function setup(overrides: Overrides = {}, actions: readonly HoldHotkeyAction[] = ['quickRetry', 'quickExit']) {
  const log: string[] = []
  const hotkeys = createHoldHotkeys({
    overrides: () => overrides,
    actions,
    onPress: (action) => log.push(`+${action}`),
    onRelease: (action) => log.push(`-${action}`),
  })
  return { hotkeys, log }
}

const keys = (...k: string[]): ReadonlySet<string> => new Set(k)

test('缺省键表：按下 ` 开始 quickRetry，松开结束；自动重复不再开始，但仍报告命中（调用方据此吞掉浏览器默认行为）', () => {
  const { hotkeys, log } = setup()
  assert.equal(hotkeys.keydown('backquote', keys('backquote'), false), 'quickRetry')
  assert.equal(hotkeys.keydown('backquote', keys('backquote'), true), 'quickRetry')
  assert.equal(hotkeys.keydown('backquote', keys('backquote'), true), 'quickRetry')
  assert.deepEqual(log, ['+quickRetry'])
  hotkeys.keyup('backquote')
  assert.deepEqual(log, ['+quickRetry', '-quickRetry'])
})

test('Ctrl+R 是 quickRetry 的第二个槽位：先按 Ctrl 无命中，再按 R 开始；松开其中任何一个都结束', () => {
  const a = setup()
  assert.equal(a.hotkeys.keydown('control', keys('control'), false), null)
  assert.equal(a.hotkeys.keydown('r', keys('control', 'r'), false), 'quickRetry')
  a.hotkeys.keyup('control')
  assert.deepEqual(a.log, ['+quickRetry', '-quickRetry'])

  const b = setup()
  b.hotkeys.keydown('control', keys('control'), false)
  b.hotkeys.keydown('r', keys('control', 'r'), false)
  b.hotkeys.keyup('r')
  assert.deepEqual(b.log, ['+quickRetry', '-quickRetry'])
})

test('Ctrl+` 是 quickExit，不会同时命中 quickRetry 的 `（修饰键精确相等）；Shift+` 两者都不命中', () => {
  const { hotkeys, log } = setup()
  assert.equal(hotkeys.keydown('backquote', keys('control', 'backquote'), false), 'quickExit')
  assert.deepEqual(log, ['+quickExit'])
  const other = setup()
  assert.equal(other.hotkeys.keydown('backquote', keys('shift', 'backquote'), false), null)
  assert.deepEqual(other.log, [])
})

test('actions 过滤：结算页只关心 quickRetry，Ctrl+` 不触发任何事', () => {
  const { hotkeys, log } = setup({}, ['quickRetry'])
  assert.equal(hotkeys.keydown('backquote', keys('control', 'backquote'), false), null)
  assert.equal(hotkeys.keydown('backquote', keys('backquote'), false), 'quickRetry')
  assert.deepEqual(log, ['+quickRetry'])
})

test('改键即时生效：quickRetry 改绑到 F9 后，` 不再命中，F9 命中（每次按下现取改键表）', () => {
  const overrides: Overrides = { [globalOverrideKey('inGame', 'quickRetry')]: [chord('f9'), chord('control', 'r')] }
  const { hotkeys, log } = setup(overrides)
  assert.equal(hotkeys.keydown('backquote', keys('backquote'), false), null)
  assert.equal(hotkeys.keydown('f9', keys('f9'), false), 'quickRetry')
  assert.deepEqual(log, ['+quickRetry'])
})

test('releaseAll（窗口失焦、卸载）：结束所有按着的动作；之后再 keyup 不重复结束', () => {
  const { hotkeys, log } = setup()
  hotkeys.keydown('backquote', keys('backquote'), false)
  hotkeys.releaseAll()
  hotkeys.keyup('backquote')
  assert.deepEqual(log, ['+quickRetry', '-quickRetry'])
})

test('无关键的 keyup 不动；同一动作松开后可以再次开始', () => {
  const { hotkeys, log } = setup()
  hotkeys.keydown('backquote', keys('backquote'), false)
  hotkeys.keyup('x')
  assert.deepEqual(log, ['+quickRetry'])
  hotkeys.keyup('backquote')
  hotkeys.keydown('backquote', keys('backquote'), false)
  assert.deepEqual(log, ['+quickRetry', '-quickRetry', '+quickRetry'])
})
