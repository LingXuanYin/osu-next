// 301：工具栏模式选择器的纯逻辑。官方 `ToolbarRulesetSelector.cs:156-168`（Ctrl+1–9）、`ToolbarRulesetTabButton.cs:32-33`（悬停标题 = `Ruleset.Description`）、
// `ResultsScreen.cs:45`、`PlayerLoader.cs:61`、`OsuScreen.cs:137`（禁用的来源），`ToolbarRulesetSelector.cs:99-102`（禁用时整块变灰）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RULESET_DESCRIPTION, rulesetHotkey, rulesetDisabledFor, rulesetLineLeftPx } from './rulesetSelector.ts'

test('悬停标题与官方 Ruleset.Description 一致（OsuRuleset.cs:255、TaikoRuleset.cs:195、CatchRuleset.cs:174、ManiaRuleset.cs:312）', () => {
  assert.deepEqual(RULESET_DESCRIPTION, { osu: 'osu!', taiko: 'osu!taiko', catch: 'osu!catch', mania: 'osu!mania' })
})

test('Ctrl+1..4 对应第 1..4 个模式（官方 AvailableRulesets 的次序）', () => {
  assert.deepEqual(rulesetHotkey('Digit1'), { mode: 'osu' })
  assert.deepEqual(rulesetHotkey('Digit2'), { mode: 'taiko' })
  assert.deepEqual(rulesetHotkey('Digit3'), { mode: 'catch' })
  assert.deepEqual(rulesetHotkey('Digit4'), { mode: 'mania' })
})

test('Ctrl+9 也是这组键：按了但没有对应模式，官方仍吞掉这个键（ToolbarRulesetSelector.cs:164-167 的 return true）', () => {
  assert.deepEqual(rulesetHotkey('Digit9'), { mode: null })
})

test('#160: Ctrl+5..8 select the arcade modes in switcher order; unshipped ones are swallowed like an empty slot', () => {
  assert.deepEqual(rulesetHotkey('Digit5'), { mode: 'trace' })
  assert.deepEqual(rulesetHotkey('Digit6'), { mode: 'dash' })
  assert.deepEqual(rulesetHotkey('Digit7'), { mode: null }, 'scanline is not shipped yet')
  assert.deepEqual(rulesetHotkey('Digit8'), { mode: null }, 'bounce is not shipped yet')
  assert.equal(rulesetHotkey('Digit5', { altGraph: true }), null)
})

test('不是顶排数字键的按键不属于这组（小键盘、字母、0 都不算）', () => {
  for (const code of ['Digit0', 'Numpad1', 'KeyA', 'Enter', '', 'digit1']) assert.equal(rulesetHotkey(code), null)
})

test('AltGr（Ctrl+Alt）与输入法组字中的数字键不算快捷键，交给输入（官方 TextBox.cs:1210-1211 组字时先吞键；1245 其余键照常往上传）', () => {
  assert.equal(rulesetHotkey('Digit2', { altKey: true }), null)
  assert.equal(rulesetHotkey('Digit2', { altGraph: true }), null)
  assert.equal(rulesetHotkey('Digit2', { composing: true }), null)
  assert.deepEqual(rulesetHotkey('Digit2', { altKey: false, altGraph: false, composing: false }), { mode: 'taiko' })
})

test('线的左边 = 第 i 个按钮中心减半条线宽（40·i + 11，单位 s1），由 s1 算，不量 DOM', () => {
  assert.equal(rulesetLineLeftPx(0, 1), 11)
  assert.equal(rulesetLineLeftPx(3, 2), 2 * (40 * 3 + 11))
  assert.equal(rulesetLineLeftPx(1, 1.40625), 1.40625 * 51)
})

test('禁用的屏是游玩（加载与游玩两个相位）和结算页；选歌、主菜单、Intro 不禁用', () => {
  assert.equal(rulesetDisabledFor('play'), true)
  assert.equal(rulesetDisabledFor('results'), true)
  for (const screen of ['intro', 'menu', 'select']) assert.equal(rulesetDisabledFor(screen), false)
})
