import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RulesetId } from '../beatmap/types.ts'
import type { ModType } from './catalogue.ts'
import { EXCLUSION_GROUPS } from './catalogue.ts'
import { challengeExclusionGroupsForRuleset, panelModsForRuleset, toggleModWithGroups, withAutoplayMod } from './challengeCatalogue.ts'

// 49a：Mods 面板每个模式的每一栏，卡片次序 = 官方该模式 `GetModsFor(type)` 的次序（只保留本仓有的 mod）。
// 期望值手写自 pinned-b11b274d 的 `OsuRuleset.cs:160-234`、`TaikoRuleset.cs:132-190`、`CatchRuleset.cs:112-169`、`ManiaRuleset.cs:236-307`
// （`MultiMod` 按官方展开成它的成员，次序不变）；本仓没有的 mod（TP、CL、SR、Traceable……）不在表里。302 起 DS 与 1K–10K 在表里（mania 的 Conversion）。

type Columns = Readonly<Record<Exclude<ModType, 'System'>, readonly string[]>>

const OFFICIAL: Readonly<Record<RulesetId, Columns>> = {
  osu: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['DA', 'RD', 'MR', 'AL', 'SG'],
    Automation: ['AT', 'CN', 'RX', 'AP', 'SO'],
    Fun: ['WU', 'WD', 'MU', 'AS', 'SY'],
  },
  taiko: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['RD', 'DA', 'SW', 'SG', 'CS'],
    Automation: ['AT', 'CN', 'RX'],
    Fun: ['WU', 'WD', 'MU', 'AS'],
  },
  catch: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    // #158：RF 在 MR 之后（tag 2026.1204.0-tachyon 的 `CatchRuleset.cs:157-161`）。
    Conversion: ['DA', 'MR', 'RF'],
    Automation: ['AT', 'CN', 'RX'],
    Fun: ['WU', 'WD', 'MU', 'SY'],
  },
  mania: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC', 'NR'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'FI', 'HD', 'CO', 'FL', 'AC'],
    Conversion: ['RD', 'DS', 'MR', 'DA', 'IN', 'CS', 'HO', '1K', '2K', '3K', '4K', '5K', '6K', '7K', '8K', '9K', '10K'],
    Automation: ['AT', 'CN'],
    Fun: ['WU', 'WD', 'MU', 'AS'],
  },
}

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']
const TYPES = ['DifficultyReduction', 'DifficultyIncrease', 'Conversion', 'Automation', 'Fun'] as const

for (const mode of MODES) {
  for (const type of TYPES) {
    test(`panelModsForRuleset(${mode})：${type} 栏的次序等于官方 GetModsFor`, () => {
      const column = panelModsForRuleset(mode)
        .filter((m) => m.type === type)
        .map((m) => m.acronym)
      assert.deepEqual(column, OFFICIAL[mode][type])
    })
  }
}

test('panelModsForRuleset：每个模式的面板恰好是这些栏的并集，没有多出来或漏掉的 mod', () => {
  for (const mode of MODES) {
    const expected = TYPES.flatMap((type) => OFFICIAL[mode][type]).sort()
    assert.deepEqual(
      panelModsForRuleset(mode).map((m) => m.acronym).sort(),
      expected,
      mode,
    )
  }
})

test('toggleModWithGroups：选中列表的次序按传入的面板次序（taiko 的 RD 在 DA 之前：其余已选的整理成 RD、DA，新点的 SG 在最后）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('taiko')]
  const order = panelModsForRuleset('taiko').map((m) => m.acronym)
  assert.deepEqual(toggleModWithGroups(['DA', 'RD'], 'SG', groups, order), ['RD', 'DA', 'SG'])
})

test('toggleModWithGroups：mania 里取消选中后剩下的按面板次序（RD、MR、DA）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('mania')]
  const order = panelModsForRuleset('mania').map((m) => m.acronym)
  // 乱序给进去，取消一个无关的 mod 之后，其余的被整理成面板次序。
  assert.deepEqual(toggleModWithGroups(['DA', 'MR', 'RD', 'HO'], 'HO', groups, order), ['RD', 'MR', 'DA'])
})

test('withAutoplayMod：用本模式的面板次序整理其余已选的 mod（taiko：RD、DA 在 AT 之前）', () => {
  assert.deepEqual(withAutoplayMod('taiko', ['DA', 'RD']), ['RD', 'DA', 'AT'])
})
