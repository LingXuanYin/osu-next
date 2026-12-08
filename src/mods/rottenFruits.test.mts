// #158：catch 的 Rotten Fruits（RF）进 mod 目录。期望值手写，出处是官方 tag 2026.1204.0-tachyon（ppy/osu #37065，提交 dfd406e7、8ae1f013）：
//   名字 / 缩写 / 类型：`osu.Game.Rulesets.Catch/Mods/CatchModRottenFruits.cs:24-29`（Rotten Fruits、RF、Conversion）；
//   注册：`osu.Game.Rulesets.Catch/CatchRuleset.cs:161`，Conversion 栏 DA、（CL）、MR 之后，只在 catch；
//   互斥：`CatchModRottenFruits.cs:28`（Autoplay、Cinema），反向 `CatchModAutoplay.cs:15`、`CatchModCinema.cs:16`；
//   倍率 0.1：`osu.Game.Rulesets.Catch/Scoring/CatchScoreMultiplierCalculator.cs:63`；
//   Ranked：没有覆写，沿用基类 `Mod.cs` 的 false；没有设置（全文无 SettingSource），没有 classic 热键。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RulesetId } from '../beatmap/types.ts'
import { translate } from '../i18n/core.ts'
import { CatchScoreMultiplierCalculator } from '../scoring/modScoreMultiplier.ts'
import { CORE_MODS, EXCLUSION_GROUPS, isModRanked } from './catalogue.ts'
import { challengeExclusionGroupsForRuleset, panelModsForRuleset, toggleModWithGroups, withAutoplayMod } from './challengeCatalogue.ts'
import { modDescriptionMessage } from './modDescriptions.ts'
import { settingRulesFor } from './modSettings.ts'

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']
const groups = (mode: RulesetId): (readonly string[])[] => [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]
const panel = (mode: RulesetId): string[] => panelModsForRuleset(mode).map((m) => m.acronym)

test('RF：目录条目的名字、缩写、类型（Conversion），没有 classic 热键，没有设置', () => {
  const rf = CORE_MODS.find((m) => m.acronym === 'RF')
  assert.deepEqual(rf, { acronym: 'RF', name: 'Rotten Fruits', type: 'Conversion', classicHotkey: null })
  assert.deepEqual(settingRulesFor('catch', 'RF'), [])
})

test('RF：只在 catch 的面板里，Conversion 栏排在 DA、MR 之后', () => {
  for (const mode of MODES) assert.equal(panel(mode).includes('RF'), mode === 'catch', mode)
  const conversion = panelModsForRuleset('catch').filter((m) => m.type === 'Conversion').map((m) => m.acronym)
  assert.deepEqual(conversion, ['DA', 'MR', 'RF'])
})

test('RF：与 AT、CN 互斥（两个方向），与其余 catch mod（HR、DT、HD、FL、MR、RX、SY…）共存', () => {
  const order = panel('catch')
  assert.deepEqual(toggleModWithGroups(['RF'], 'AT', groups('catch'), order), ['AT'])
  assert.deepEqual(toggleModWithGroups(['AT'], 'RF', groups('catch'), order), ['RF'])
  assert.deepEqual(toggleModWithGroups(['RF'], 'CN', groups('catch'), order), ['CN'])
  assert.deepEqual(toggleModWithGroups(['CN'], 'RF', groups('catch'), order), ['RF'])
  assert.deepEqual(toggleModWithGroups(['HR', 'DT', 'HD', 'FL', 'MR', 'RX', 'SY'], 'RF', groups('catch'), order), ['HR', 'DT', 'HD', 'FL', 'MR', 'RX', 'SY', 'RF'])
})

test('RF：Ctrl+Enter 追加 Autoplay 时把 RF 去掉（官方 CheckCompatibleSet）', () => {
  assert.deepEqual(withAutoplayMod('catch', ['HR', 'RF']), ['HR', 'AT'])
})

test('RF：不授予表现分（没有 Ranked 覆写，基类 false）', () => {
  assert.equal(isModRanked('RF', 'catch'), false)
})

test('RF：分数倍率 0.1；与 HR 相乘', () => {
  const calc = new CatchScoreMultiplierCalculator({ difficultyWithoutMods: { circleSize: 5, approachRate: 5, overallDifficulty: 5, drainRate: 5 } })
  const mod = (acronym: string) => ({ acronym, usesDefaultConfiguration: true })
  assert.ok(Math.abs(calc.calculateFor([mod('RF')]) - 0.1) < 1e-12)
  assert.ok(Math.abs(calc.calculateFor([mod('RF'), mod('HR')]) - 0.1 * 1.12) < 1e-12)
})

test('RF：说明文字英文照官方原文（CatchModRottenFruits.cs:25），zh / ja / ko 有译文', () => {
  const message = modDescriptionMessage('catch', 'RF')
  assert.ok(message)
  assert.equal(translate('en', message), 'The fruit has gone bad... dodge it!')
  for (const language of ['zh', 'ja', 'ko'] as const) {
    const text = translate(language, message)
    assert.notEqual(text, 'The fruit has gone bad... dodge it!', `${language} 有译文`)
    assert.ok(text.length > 0)
  }
})
