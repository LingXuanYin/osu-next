// 301：工具栏模式选择器的纯逻辑。官方 `ToolbarRulesetSelector.cs:156-168`（Ctrl+1–9）、`ToolbarRulesetTabButton.cs:32-33`（悬停标题 = `Ruleset.Description`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RULESET_DESCRIPTION, rulesetHotkey } from './rulesetSelector.ts'

test('悬停标题与官方 Ruleset.Description 一致（OsuRuleset.cs:255、TaikoRuleset.cs:195、CatchRuleset.cs:174、ManiaRuleset.cs:312）', () => {
  assert.deepEqual(RULESET_DESCRIPTION, { osu: 'osu!', taiko: 'osu!taiko', catch: 'osu!catch', mania: 'osu!mania' })
})

test('Ctrl+1..4 对应第 1..4 个模式（官方 AvailableRulesets 的次序）', () => {
  assert.deepEqual(rulesetHotkey('Digit1'), { mode: 'osu' })
  assert.deepEqual(rulesetHotkey('Digit2'), { mode: 'taiko' })
  assert.deepEqual(rulesetHotkey('Digit3'), { mode: 'catch' })
  assert.deepEqual(rulesetHotkey('Digit4'), { mode: 'mania' })
})

test('Ctrl+5..9 也是这组键：按了但没有对应模式，官方仍吞掉这个键（ToolbarRulesetSelector.cs:164-167 的 return true）', () => {
  for (const code of ['Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9']) assert.deepEqual(rulesetHotkey(code), { mode: null })
})

test('不是顶排数字键的按键不属于这组（小键盘、字母、0 都不算）', () => {
  for (const code of ['Digit0', 'Numpad1', 'KeyA', 'Enter', '', 'digit1']) assert.equal(rulesetHotkey(code), null)
})
