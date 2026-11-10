// 22f 段 B：DA / MR / RD 进面板目录——模式分桶、类型与名字、互斥、Ranked。期望值手写，出处是官方 pinned-b11b274d：
//   注册：`OsuRuleset.cs:184-193`（Conversion：TP、DA、CL、RD、MR、AL/SG）、`TaikoRuleset.cs:156-165`（RD、DA、CL、SW、SG、CS）、
//         `CatchRuleset.cs:135-141`（DA、CL、MR）、`ManiaRuleset.cs:260-283`（RD、DS、MR、DA、CL、IN、CS、HO、Key）
//   名字、缩写、类型：`ModDifficultyAdjust.cs:18-24`、`ModMirror.cs:11-14`、`ModRandom.cs:14-16`
//   互斥：`ModDifficultyAdjust.cs:32`（EZ、HR）、`ModEasy.cs:17`、`ModHardRock.cs:19`（互相列出）；`OsuModHardRock.cs:16`、`OsuModMirror.cs:18`（osu 的 HR↔MR）；
//         `TaikoModRandom.cs:18`、`TaikoModSwap.cs:23`（taiko 的 RD↔SW）
//   Ranked：`Mod.cs:117` 基类 false；三者在 osu、taiko、catch 都没有覆写；`ManiaModMirror.cs:17` 覆写为 `UsesDefaultConfiguration`
//   热键：`ClassicModHotkeyHandler.cs:19-28` 的表里没有这三个。
// 面板顺序：官方每个模式各自的顺序（osu DA、RD、MR；taiko RD、DA；mania RD、MR、DA；catch DA、MR）装不进模式无关的扁平目录，
// 本仓取 osu 与 catch 的相对次序（DA、RD、MR）——taiko、mania 的 RD 与 DA 的先后与官方相反，见 `catalogue.ts` 的注释。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RulesetId } from '../beatmap/types.ts'
import { CORE_MODS, EXCLUSION_GROUPS, anyModUnranked, coreModsForRuleset, isModRanked, toggleCoreMod } from './catalogue.ts'
import { challengeExclusionGroupsForRuleset, challengeModsForRuleset, toggleModWithGroups } from './challengeCatalogue.ts'
import { defaultModSettings, modSettingsViewFor, setModSetting } from './modSettings.ts'

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

const acronymsOf = (mode: RulesetId): string[] => coreModsForRuleset(mode).map((m) => m.acronym)

test('DA：四个模式都在面板里；名字、缩写、类型（Conversion）、没有 Classic 热键', () => {
  const da = CORE_MODS.find((m) => m.acronym === 'DA')
  assert.ok(da, '目录里有 DA')
  assert.equal(da.name, 'Difficulty Adjust')
  assert.equal(da.type, 'Conversion')
  assert.equal(da.classicHotkey, null)
  for (const mode of MODES) assert.ok(acronymsOf(mode).includes('DA'), `${mode} 有 DA`)
})

test('MR：osu、catch、mania 有；taiko 没有（官方 TaikoRuleset 没有注册 Mirror）', () => {
  const mr = CORE_MODS.find((m) => m.acronym === 'MR')
  assert.ok(mr)
  assert.equal(mr.name, 'Mirror')
  assert.equal(mr.type, 'Conversion')
  assert.equal(mr.classicHotkey, null)
  for (const mode of MODES) assert.equal(acronymsOf(mode).includes('MR'), mode !== 'taiko', `${mode} 的 MR`)
})

test('RD：osu、taiko、mania 有；catch 没有（官方 CatchRuleset 没有注册 Random）', () => {
  const rd = CORE_MODS.find((m) => m.acronym === 'RD')
  assert.ok(rd)
  assert.equal(rd.name, 'Random')
  assert.equal(rd.type, 'Conversion')
  assert.equal(rd.classicHotkey, null)
  for (const mode of MODES) assert.equal(acronymsOf(mode).includes('RD'), mode !== 'catch', `${mode} 的 RD`)
})

test('目录顺序：DA、RD、MR 在 SW、IN、CS、HO 之前（Conversion 栏）', () => {
  const order = CORE_MODS.map((m) => m.acronym)
  assert.ok(order.indexOf('DA') < order.indexOf('RD') && order.indexOf('RD') < order.indexOf('MR'))
  assert.ok(order.indexOf('MR') < order.indexOf('SW'))
})

test('互斥：EZ、HR、DA 两两互斥，四个模式都一样（点其中一个，另外两个被顶掉）', () => {
  assert.ok(EXCLUSION_GROUPS.some((g) => ['EZ', 'HR', 'DA'].every((a) => g.includes(a))))
  assert.deepEqual(toggleCoreMod(['EZ'], 'DA'), ['DA'])
  assert.deepEqual(toggleCoreMod(['HR'], 'DA'), ['DA'])
  assert.deepEqual(toggleCoreMod(['DA'], 'EZ'), ['EZ'])
  assert.deepEqual(toggleCoreMod(['DA'], 'HR'), ['HR'])
  assert.deepEqual(toggleCoreMod(['DA', 'NF'], 'HR'), ['NF', 'HR'])
})

test('互斥：osu 的 HR 与 MR 互斥；catch、mania 的 MR 不与 HR 互斥（OsuModHardRock.cs:16 只在 osu）', () => {
  const groups = (mode: RulesetId): (readonly string[])[] => [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]
  assert.deepEqual(toggleModWithGroups(['HR'], 'MR', groups('osu')), ['MR'])
  assert.deepEqual(toggleModWithGroups(['MR'], 'HR', groups('osu')), ['HR'])
  for (const mode of ['catch', 'mania'] as const) {
    assert.deepEqual(toggleModWithGroups(['HR'], 'MR', groups(mode)).sort(), ['HR', 'MR'], `${mode} 的 HR 与 MR 共存`)
  }
})

test('互斥：taiko 的 RD 与 SW 互斥（TaikoModRandom.cs:18、TaikoModSwap.cs:23）；与 EZ、HR、DA 不冲突', () => {
  assert.deepEqual(toggleCoreMod(['SW'], 'RD'), ['RD'])
  assert.deepEqual(toggleCoreMod(['RD'], 'SW'), ['SW'])
  assert.deepEqual(toggleCoreMod(['EZ'], 'RD'), ['EZ', 'RD'])
  assert.deepEqual(toggleCoreMod(['RD'], 'DA'), ['RD', 'DA'])
})

test('Ranked：DA、RD 在四个模式都不是（Mod.cs:117）；MR 只有 mania 是（ManiaModMirror.cs:17，没有设置项所以恒为默认配置）', () => {
  for (const mode of MODES) {
    assert.equal(isModRanked('DA', mode), false, `${mode} 的 DA`)
    assert.equal(isModRanked('RD', mode), false, `${mode} 的 RD`)
    assert.equal(isModRanked('MR', mode), mode === 'mania', `${mode} 的 MR`)
  }
  assert.equal(anyModUnranked(['DA'], 'osu'), true)
  assert.equal(anyModUnranked(['MR'], 'mania'), false)
  assert.equal(anyModUnranked(['MR'], 'catch'), true)
})

test('Ranked：DA 即使每项取默认（等于没改）也是 Unranked——官方基类 false，不看设置', () => {
  const view = modSettingsViewFor('osu', 'DA', defaultModSettings('osu', 'DA'))
  assert.equal(view.usesDefaultConfiguration, true)
  assert.equal(isModRanked('DA', 'osu', view), false)
  const set = modSettingsViewFor('osu', 'DA', setModSetting('osu', 'DA', defaultModSettings('osu', 'DA'), 'approach_rate', 9))
  assert.equal(isModRanked('DA', 'osu', set), false)
})

test('挑战类目录不含这三个（它们属核心集）', () => {
  for (const mode of MODES) for (const a of ['DA', 'RD', 'MR']) assert.equal(challengeModsForRuleset(mode).some((m) => m.acronym === a), false)
})
