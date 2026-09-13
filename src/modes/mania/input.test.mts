// 25b 号票：mania 键位构造的纯函数层测试。`attachManiaInput()` 本身需要 `window`/`KeyboardEvent`，
// `node --test` 没有 DOM，真实按键接线走 Playwright 端到端（`tests/gameplay-real-input.spec.ts`——
// 25c 号票第 8 条修正：此前这里写的 `tests/gameplay-mania-input.spec.ts` 从来不存在，四个模式的
// 真实输入端到端合并在同一个文件里）。这里只测"给定列数/舞台拆分，构造出的绑定表是不是官方那份
// 常量表"——出处见 `input.ts`/`keybinds.ts` 头注释。
//
// 25c 号票第 7 条：双舞台改成走 `keybinds.ts` 的 `resolveRulesetBindings`（可重绑），不再是本文件
// 硬编码的不可重绑默认值——下面"双舞台...不可重绑"一组测试已按新行为重写，并新增一条改键测试。

import test from 'node:test'
import assert from 'node:assert/strict'
import { stageKeyLayoutSlots, buildBindings, columnFromAction } from './input.ts'
import type { ManiaStageSplit } from './columns.ts'
import { chord, maniaDualStageVariant, rulesetOverrideKey, type RulesetScope } from '../../settings/keybinds.ts'
import { resetSettingsStoreForTest } from '../../settings/store.ts'

test('columnFromAction: 解析 key${n} 形式的动作 id', () => {
  assert.equal(columnFromAction('key0'), 0)
  assert.equal(columnFromAction('key7'), 7)
  assert.equal(columnFromAction('notAColumn'), -1)
})

test('stageKeyLayoutSlots: 4K（半=2）只从左右手末尾/开头各取 2 个，不含特殊键', () => {
  const layout = stageKeyLayoutSlots(4, ['q', 'w', 'e', 'r'], ['i', 'o', 'p', 'bracketleft'], 'v')
  assert.deepEqual(layout, ['e', 'r', 'i', 'o'])
})

test('stageKeyLayoutSlots: 奇数列数在中间插入特殊键', () => {
  const layout = stageKeyLayoutSlots(5, ['q', 'w', 'e', 'r'], ['i', 'o', 'p', 'bracketleft'], 'v')
  assert.deepEqual(layout, ['e', 'r', 'v', 'i', 'o'])
})

test('stageKeyLayoutSlots: 9 列（本仓双舞台可达的最大每舞台列数）用满左右手 4 个键 + 1 个特殊键', () => {
  const layout = stageKeyLayoutSlots(9, ['q', 'w', 'e', 'r'], ['i', 'o', 'p', 'bracketleft'], 'v')
  assert.deepEqual(layout, ['q', 'w', 'e', 'r', 'v', 'i', 'o', 'p', 'bracketleft'])
})

test('buildBindings: 单舞台走 resolveRulesetBindings（可重绑），产出官方 4K 默认键位', (t) => {
  t.after(() => resetSettingsStoreForTest())
  const split: ManiaStageSplit = { perStageColumns: 4, stageCount: 1, effectiveTotalColumns: 4 }
  const bindings = buildBindings(split, {})
  assert.deepEqual(bindings.get('key0'), [{ keys: ['d'] }, null])
  assert.deepEqual(bindings.get('key1'), [{ keys: ['f'] }, null])
  assert.deepEqual(bindings.get('key2'), [{ keys: ['j'] }, null])
  assert.deepEqual(bindings.get('key3'), [{ keys: ['k'] }, null])
})

test('buildBindings: 双舞台（18K，每舞台 9 列）按 DualStageVariantGenerator 常量铺满全局列号', (t) => {
  t.after(() => resetSettingsStoreForTest())
  const split: ManiaStageSplit = { perStageColumns: 9, stageCount: 2, effectiveTotalColumns: 18 }
  const bindings = buildBindings(split, {})
  // 舞台 0：全局列 0..8
  assert.deepEqual(bindings.get('key0'), [{ keys: ['q'] }, null])
  assert.deepEqual(bindings.get('key4'), [{ keys: ['v'] }, null], '奇数列数 9 的中间特殊键')
  assert.deepEqual(bindings.get('key8'), [{ keys: ['bracketleft'] }, null], '舞台 0 最后一列')
  // 舞台 1：全局列 9..17（偏移量等于 perStageColumns）
  assert.deepEqual(bindings.get('key9'), [{ keys: ['s'] }, null], '舞台 1 第一列，全局列号已加上舞台 0 的 9 列偏移')
  assert.deepEqual(bindings.get('key17'), [{ keys: ['semicolon'] }, null], '舞台 1 最后一列')
})

// 25c 号票第 7 条：双舞台不再是"硬编码、不可重绑"——它现在走 `resolveRulesetBindings`，与单舞台
// 同一条改键通路，`SETTINGS_SCHEMA.rulesetKeyBindingOverrides` 里存的差量键必须命中。
test('buildBindings: 双舞台改绑某一列后，新键命中、旧键不再出现在该动作的槽位里', (t) => {
  t.after(() => resetSettingsStoreForTest())
  const split: ManiaStageSplit = { perStageColumns: 9, stageCount: 2, effectiveTotalColumns: 18 }
  const scope: RulesetScope = { ruleset: 'mania', variant: maniaDualStageVariant(9) }
  const overrides = { [rulesetOverrideKey(scope, 'key8')]: [chord('k'), null] }
  const bindings = buildBindings(split, overrides)
  assert.deepEqual(bindings.get('key8'), [{ keys: ['k'] }, null], '改绑后的新键（K）必须命中')
  // 未被改绑的列继续是默认值——改键是逐动作差量，不应该影响同一舞台的其它列。
  assert.deepEqual(bindings.get('key0'), [{ keys: ['q'] }, null], '未改绑的列不受影响')
})

test('buildBindings: 双舞台没有第 19 个键（超出 2*perStageColumns 的列号未定义）', () => {
  const split: ManiaStageSplit = { perStageColumns: 9, stageCount: 2, effectiveTotalColumns: 18 }
  const bindings = buildBindings(split, {})
  assert.equal(bindings.has('key18'), false)
})
