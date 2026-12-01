// 13rk：结算页的 QuickExit / Select 两个全局动作（官方 `ResultsScreen.cs:493-514`）。键位走改键表，不写死。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey, type PhysicalKey, type Slot } from '../../settings/keybinds.ts'
import { resultsKeyAction, resultsSelectYieldsTo } from './resultsKeys.ts'

const hit = (trigger: PhysicalKey, held: PhysicalKey[], overrides: Record<string, readonly Slot[]> = {}, repeat = false) =>
  resultsKeyAction(trigger, new Set<PhysicalKey>([trigger, ...held]), overrides, repeat)

test('缺省键位：Space / Enter / 小键盘 Enter 是 Select，Ctrl+` 是 QuickExit', () => {
  assert.equal(hit('space', []), 'select')
  assert.equal(hit('enter', []), 'select')
  assert.equal(hit('numpadenter', []), 'select')
  assert.equal(hit('backquote', ['control']), 'quickExit')
})

test('别的键、修饰键不精确、按键重复都不触发（官方 `if (e.Repeat) return false`）', () => {
  assert.equal(hit('f1', []), null)
  assert.equal(hit('space', ['control']), null, '修饰键精确相等')
  assert.equal(hit('backquote', []), null, '裸 ` 是 quickRetry，不是 QuickExit')
  assert.equal(hit('space', [], {}, true), null)
  assert.equal(hit('backquote', ['control'], {}, true), null)
})

test('改键之后新键生效、旧键不再生效', () => {
  const select: Record<string, readonly Slot[]> = { [globalOverrideKey('general', 'select')]: [chord('f7'), null, null] }
  assert.equal(hit('f7', [], select), 'select')
  assert.equal(hit('space', [], select), null)
  assert.equal(hit('enter', [], select), null)
  const quit: Record<string, readonly Slot[]> = { [globalOverrideKey('inGame', 'quickExit')]: [chord('f8')] }
  assert.equal(hit('f8', [], quit), 'quickExit')
  assert.equal(hit('backquote', ['control'], quit), null)
})

test('Select 在文本框、下拉、真正的按钮 / 链接上让路；成绩卡自己（role=button 的 div）与 body 不让', () => {
  assert.equal(resultsSelectYieldsTo({ tagName: 'INPUT', type: 'text' }, false), true)
  assert.equal(resultsSelectYieldsTo({ tagName: 'TEXTAREA' }, false), true)
  assert.equal(resultsSelectYieldsTo({ tagName: 'SELECT' }, false), true)
  assert.equal(resultsSelectYieldsTo({ tagName: 'BUTTON' }, false), true)
  assert.equal(resultsSelectYieldsTo({ tagName: 'DIV', role: 'button' }, true), false)
  assert.equal(resultsSelectYieldsTo({ tagName: 'BODY' }, false), false)
  assert.equal(resultsSelectYieldsTo(null, false), false)
})
