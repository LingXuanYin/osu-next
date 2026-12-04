// 13rk：结算页的 QuickExit 全局动作（官方 `ResultsScreen.cs:493-514`）。键位走改键表，不写死。
// 官方同一处的 Select（Space / Enter 切换统计面板）随「更多统计」抽屉一起拿掉：这里钉住它们不再被结算页当成动作接走。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey, type PhysicalKey, type Slot } from '../../settings/keybinds.ts'
import { gameplayKeyHit, globalShortcutHit, resultsKeyAction } from './resultsKeys.ts'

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

// #87 D4：自动下一张的倒数遇到此刻生效的全局快捷键就停（键照它原来的意思走）；Enter / Space / 上下（「选择」一类）不算，它们在结算页就是「下一张」。
test('#87 D4：全局快捷键（设置、音乐控制、音量）命中；Enter、Space、上下、普通字母不命中；改过的键位照改后的', () => {
  const g = (trigger: PhysicalKey, held: PhysicalKey[], overrides: Record<string, readonly Slot[]> = {}) => globalShortcutHit(trigger, new Set<PhysicalKey>([trigger, ...held]), overrides)
  assert.equal(g('o', ['control']), true, 'Ctrl+O 设置')
  assert.equal(g('f5', []), true, 'F5 下一首音乐')
  assert.equal(g('arrowup', ['alt']), true, 'Alt+↑ 音量')
  assert.equal(g('enter', []), false)
  assert.equal(g('space', []), false)
  assert.equal(g('arrowdown', []), false)
  assert.equal(g('a', []), false)
  assert.equal(g('a', [], { [globalOverrideKey('overlays', 'toggleSettings')]: [chord('a')] }), true)
})

test('#87 Q10：游玩键按模式认（osu! Z/X，taiko D/F/J/K，mania 任一键数的键）；改过的键位照改后的；Enter 不是', () => {
  assert.equal(gameplayKeyHit('osu', 'z', {}), true)
  assert.equal(gameplayKeyHit('osu', 'x', {}), true)
  assert.equal(gameplayKeyHit('osu', 'enter', {}), false)
  assert.equal(gameplayKeyHit('taiko', 'f', {}), true)
  assert.equal(gameplayKeyHit('taiko', 'z', {}), false)
  assert.equal(gameplayKeyHit('mania', 'space', {}), true, '奇数键位的中间列')
  assert.equal(gameplayKeyHit('mania', 'enter', {}), false)
  assert.equal(gameplayKeyHit('osu', 'q', {}), false)
})
