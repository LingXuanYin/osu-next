// 121（C-01、F-07）：结算页的返回键。官方 `GlobalActionContainer.cs:96-97` 把 Escape 与 ExtraMouseButton1（侧键「后退」）都绑到 `GlobalAction.Back`；
// `OsuGame.cs:1379-1386` 的 handleBackButton 在 `ResultsScreen.OnBackButton()` 返回 false 时退出结算页（`ResultsScreen.cs:427-436`：统计面板开着时先收面板）。
// 303 的先收面板随 2026-12-03（#17）的统计抽屉一起拿掉了，返回键直接退出（`Results.svelte` 的 `exitNow`）；本文件只管这一下按键是不是返回键。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey, type Slot } from '../../settings/keybinds.ts'
import { resultsBackHit } from './resultsBack.ts'

test('缺省键位：Esc 与侧键「后退」都退出结算页', () => {
  assert.equal(resultsBackHit('escape', new Set(['escape']), {}, false), true)
  assert.equal(resultsBackHit('mouseback', new Set(['mouseback']), {}, false), true)
})

test('别的键、带修饰键的 Esc、按键重复都不退出', () => {
  assert.equal(resultsBackHit('f1', new Set(['f1']), {}, false), false)
  assert.equal(resultsBackHit('mouseforward', new Set(['mouseforward']), {}, false), false, '侧键「前进」不是 Back')
  assert.equal(resultsBackHit('escape', new Set(['escape', 'control']), {}, false), false, '修饰键精确相等')
  assert.equal(resultsBackHit('escape', new Set(['escape']), {}, true), false, '按住不放的自动重复')
})

test('改键之后新键生效、Esc 不再退出', () => {
  const rebound: Record<string, readonly Slot[]> = { [globalOverrideKey('general', 'back')]: [chord('backspace')] }
  assert.equal(resultsBackHit('backspace', new Set(['backspace']), rebound, false), true)
  assert.equal(resultsBackHit('escape', new Set(['escape']), rebound, false), false)
})
