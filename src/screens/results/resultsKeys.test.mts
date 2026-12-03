// 13rk：结算页的 QuickExit 全局动作（官方 `ResultsScreen.cs:493-514`）。键位走改键表，不写死。
// 官方同一处的 Select（Space / Enter 切换统计面板）随「更多统计」抽屉一起拿掉：这里钉住它们不再被结算页当成动作接走。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey, type PhysicalKey, type Slot } from '../../settings/keybinds.ts'
import { resultsKeyAction } from './resultsKeys.ts'

const hit = (trigger: PhysicalKey, held: PhysicalKey[], overrides: Record<string, readonly Slot[]> = {}, repeat = false) =>
  resultsKeyAction(trigger, new Set<PhysicalKey>([trigger, ...held]), overrides, repeat)

test('缺省键位：Ctrl+` 是 QuickExit；Space / Enter / 小键盘 Enter 不再是结算页的动作', () => {
  assert.equal(hit('backquote', ['control']), 'quickExit')
  assert.equal(hit('space', []), null)
  assert.equal(hit('enter', []), null)
  assert.equal(hit('numpadenter', []), null)
})

test('别的键、修饰键不精确、按键重复都不触发（官方 `if (e.Repeat) return false`）', () => {
  assert.equal(hit('f1', []), null)
  assert.equal(hit('backquote', []), null, '裸 ` 是 quickRetry，不是 QuickExit')
  assert.equal(hit('backquote', ['control'], {}, true), null)
})

test('改键之后新键生效、旧键不再生效', () => {
  const quit: Record<string, readonly Slot[]> = { [globalOverrideKey('inGame', 'quickExit')]: [chord('f8')] }
  assert.equal(hit('f8', [], quit), 'quickExit')
  assert.equal(hit('backquote', ['control'], quit), null)
})
