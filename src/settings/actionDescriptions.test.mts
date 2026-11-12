// 32 号票 D254 前半：改键行的动作描述。单测断言两件事（票面要求）：每个动作都有描述；描述不等于 id。
// 夹具：`keybinds.ts` 的默认动作表（逐个规则集、逐个 mania 键数、双舞台），不手抄列表。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allGlobalDefaults, maniaDualStageVariant, maniaSingleStageDefaults, rulesetDefaults, type RulesetScope } from './keybinds.ts'
import { UNKNOWN_ACTION_DESCRIPTION, actionDescription } from './actionDescriptions.ts'
import { t } from '../i18n/index.ts'

function assertDescribed(id: string): void {
  const text = actionDescription(id)
  assert.notEqual(text, id, `动作 ${id} 的描述不能等于它的内部 id`)
  assert.notEqual(text, t(UNKNOWN_ACTION_DESCRIPTION), `动作 ${id} 没有描述（落到了兜底文字）`)
  assert.ok(text.length > 0, `动作 ${id} 的描述为空`)
}

test('游玩动作：osu! / taiko / catch 的每个默认动作都有描述，且描述不等于 id', () => {
  for (const ruleset of ['osu', 'taiko', 'catch'] as const) {
    const scope: RulesetScope = { ruleset, variant: 1 }
    const defaults = rulesetDefaults(scope)
    assert.ok(defaults.length > 0, `${ruleset} 的默认动作表不应为空`)
    for (const d of defaults) assertDescribed(d.action)
  }
})

test('mania：单舞台 1K–10K 的每一列都有描述，并且是官方 "Key {0}" 的 1 起编号', () => {
  for (let columns = 1; columns <= 10; columns++) {
    const defaults = maniaSingleStageDefaults(columns)
    assert.equal(defaults.length, columns, `${columns}K 应有 ${columns} 个动作`)
    defaults.forEach((d, index) => {
      assertDescribed(d.action)
      assert.equal(actionDescription(d.action), `按键 ${index + 1}`, `${columns}K 第 ${index} 列`)
    })
  }
})

test('mania：双舞台的每一列都有描述（variant = 1000 + 2×每舞台列数）', () => {
  for (let perStage = 1; perStage <= 9; perStage++) {
    const variant = maniaDualStageVariant(perStage)
    const defaults = rulesetDefaults({ ruleset: 'mania', variant })
    assert.equal(defaults.length, perStage * 2, `双舞台每舞台 ${perStage} 列应有 ${perStage * 2} 个动作`)
    for (const d of defaults) assertDescribed(d.action)
  }
})

test('全局快捷键：六个分类的每个默认动作都有描述，且描述不等于 id', () => {
  const globals = allGlobalDefaults()
  assert.ok(globals.length > 0)
  for (const d of globals) assertDescribed(d.action)
})

test('未登记的 id 落到兜底文字，不回显 id', () => {
  assert.equal(actionDescription('no-such-action'), t(UNKNOWN_ACTION_DESCRIPTION))
  assert.notEqual(actionDescription('no-such-action'), 'no-such-action')
})
