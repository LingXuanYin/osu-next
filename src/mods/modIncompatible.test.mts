// 308：mod 卡悬停提示里的「Incompatible with:」列表（`modIncompatible.ts`）。
// 列表与切换 mod 时用的互斥组是同一份数据，所以这里的期望值从 `catalogue.ts` / `challengeCatalogue.ts` 的组手算：
//   · EZ↔HR↔DA（`EXCLUSION_GROUPS`）；EZ↔AC 在非 taiko 的模式（`challengeExclusionGroupsForRuleset`），官方依据是
//     `ModEasyWithExtraLives.cs:35`：osu、catch、mania 的 EZ 继承它，taiko 的 EZ（`TaikoModEasy : ModEasy`）不继承；
//   · DT 等 7 个速率类是一组（`EXPANDED_RATE_EXCLUSION_GROUP`，对应官方 `ModRateAdjust.IncompatibleMods` 的类型继承）；
//   · osu 的 HR↔MR 只在 osu；mania 的 HO、IN、NR 两两互斥。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RulesetId } from '../beatmap/types.ts'
import { panelModsForRuleset } from './challengeCatalogue.ts'
import { incompatibleModsOf, isModDimmedBySelection } from './modIncompatible.ts'

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

test('EZ 在 osu：列出 HR、DA（EZ 的互斥组）与 AC（官方 ModEasyWithExtraLives.cs:35 继承的 EZ↔AC）', () => {
  assert.deepEqual(new Set(incompatibleModsOf('osu', 'EZ')), new Set(['HR', 'DA', 'AC']))
})

test('EZ 在 taiko：没有 EZ↔AC（TaikoModEasy 直接继承 ModEasy，不继承 ModEasyWithExtraLives），所以不列 AC', () => {
  assert.deepEqual(new Set(incompatibleModsOf('taiko', 'EZ')), new Set(['HR', 'DA']))
})

test('DT 在 osu：速率类整组互斥（HT、NC、DC、WU、WD、AS），不列自己', () => {
  assert.deepEqual(new Set(incompatibleModsOf('osu', 'DT')), new Set(['HT', 'NC', 'DC', 'WU', 'WD', 'AS']))
})

test('HR 的 MR 互斥只在 osu：osu 的 HR 列 MR，taiko 的 HR 不列（taiko 面板里没有 MR）', () => {
  assert.ok(incompatibleModsOf('osu', 'HR').includes('MR'))
  assert.deepEqual(new Set(incompatibleModsOf('taiko', 'HR')), new Set(['EZ', 'DA']))
})

test('mania 的 NR：与 HO、IN 两两互斥，按官方次序列出', () => {
  assert.deepEqual(incompatibleModsOf('mania', 'NR'), ['IN', 'HO'])
})

test('没有互斥对象的 mod：列表为空（卡片显示「Compatible with all mods」）', () => {
  assert.deepEqual(incompatibleModsOf('osu', 'MU'), [])
})

test('列表只含本模式面板上有的 mod，且列出的每一条都能反过来在对方的列表里找到自己', () => {
  for (const mode of MODES) {
    const panel = new Set(panelModsForRuleset(mode).map((m) => m.acronym))
    for (const { acronym } of panelModsForRuleset(mode)) {
      const partners = incompatibleModsOf(mode, acronym)
      assert.ok(!partners.includes(acronym), `${mode} ${acronym} 不该列自己`)
      for (const other of partners) {
        assert.ok(panel.has(other), `${mode} ${acronym} 列了面板外的 ${other}`)
        assert.ok(incompatibleModsOf(mode, other).includes(acronym), `${mode}：${acronym} 列了 ${other}，但 ${other} 没列 ${acronym}`)
      }
    }
  }
})

// 322：选中的 mod 与某张卡互斥时那张卡变灰（官方 `IncompatibilityDisplayingModPanel.cs:50-56`）：
// 已选集合非空、已选里没有这张卡自己的 mod（同一个 mod 的卡不灰）、且加上它之后集合不兼容。
test('322 变灰：选了 HR，EZ 与 DA 的卡灰；HR 自己、与 HR 兼容的卡不灰', () => {
  assert.equal(isModDimmedBySelection('osu', 'EZ', ['HR']), true)
  assert.equal(isModDimmedBySelection('osu', 'DA', ['HR']), true)
  assert.equal(isModDimmedBySelection('osu', 'HR', ['HR']), false)
  assert.equal(isModDimmedBySelection('osu', 'HD', ['HR']), false)
})

test('322 变灰：什么都没选时没有卡灰（官方 selectedMods.Count > 0）', () => {
  for (const mod of panelModsForRuleset('osu')) assert.equal(isModDimmedBySelection('osu', mod.acronym, []), false)
})

test('322 变灰：选了 DT，速率类整组的卡都灰（HT、NC、DC…），已选的 DT 本身不灰', () => {
  for (const other of ['HT', 'NC', 'DC', 'WU', 'WD', 'AS']) assert.equal(isModDimmedBySelection('osu', other, ['DT']), true, other)
  assert.equal(isModDimmedBySelection('osu', 'DT', ['DT']), false)
})

test('322 变灰：互斥只在本模式生效：osu 选 HR 时 MR 灰，taiko 选 HR 时 EZ 灰', () => {
  assert.equal(isModDimmedBySelection('osu', 'MR', ['HR']), true)
  assert.equal(isModDimmedBySelection('taiko', 'EZ', ['HR']), true)
})
