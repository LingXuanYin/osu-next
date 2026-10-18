import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CORE_MODS, EXCLUSION_GROUPS, coreModsForRuleset, toggleCoreMod } from './catalogue.ts'

// 23b 号票：把 `rateModDefs.ts` 的 WU/WD/AS 合并进面板（票面第 4 条），核心集从六个扩到九个。
// 三者在 23b 号票里已经从死代码变成真的驱动时钟/HitEvent.gameplayRate 的 mod（`src/screens/Gameplay.svelte`），
// 不再是"可勾选但无效"。
// 22h-3（2026-10-18）：可见性类 FI/HD/CO/FL 进面板，核心集从九个扩到十三个；FI、CO 只在 mania。
// 期望值在这里独立手写（不 import 产品代码当期望值）；官方出处见 `catalogue.ts` 的 `CORE_MODS` 注释。
// mania 的 HD/FI/CO/FL 互斥与 HD+FL 共存的用例在 `challengeCatalogue.test.mts`（它们走 `toggleModWithGroups`）。

test('核心集恰好是十三个已接线的 mod（23b 增 WU/WD/AS；22h 增 FI/HD/CO/FL），没有混进未接线 mod', () => {
  const acronyms = CORE_MODS.map((m) => m.acronym).sort()
  assert.deepEqual(acronyms, ['AS', 'CO', 'DC', 'DT', 'EZ', 'FI', 'FL', 'HD', 'HR', 'HT', 'NC', 'WD', 'WU'])
})

test('coreModsForRuleset：mania 返回全部十三个；osu!/taiko 去掉 FI、CO（只在 mania 注册）；catch 再去掉 AS（官方没有注册 ModAdaptiveSpeed）', () => {
  assert.deepEqual(
    coreModsForRuleset('mania').map((m) => m.acronym).sort(),
    ['AS', 'CO', 'DC', 'DT', 'EZ', 'FI', 'FL', 'HD', 'HR', 'HT', 'NC', 'WD', 'WU'],
  )
  for (const mode of ['osu', 'taiko'] as const) {
    assert.deepEqual(coreModsForRuleset(mode).map((m) => m.acronym).sort(), ['AS', 'DC', 'DT', 'EZ', 'FL', 'HD', 'HR', 'HT', 'NC', 'WD', 'WU'], mode)
  }
  assert.deepEqual(coreModsForRuleset('catch').map((m) => m.acronym).sort(), ['DC', 'DT', 'EZ', 'FL', 'HD', 'HR', 'HT', 'NC', 'WD', 'WU'])
})

test('22h 目录：HD 与 FL 四个模式都有；FI 与 CO 只在 mania（U11）', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    const acronyms = coreModsForRuleset(mode).map((m) => m.acronym)
    assert.ok(acronyms.includes('HD'), `${mode} 应有 HD`)
    assert.ok(acronyms.includes('FL'), `${mode} 应有 FL`)
    assert.equal(acronyms.includes('FI'), mode === 'mania', `${mode} 的 FI`)
    assert.equal(acronyms.includes('CO'), mode === 'mania', `${mode} 的 CO`)
  }
})

test('22h classic 热键（U11）：FI、HD、CO 同落 F（mania 按 FI→HD→CO 的面板顺序，即官方 MultiMod(FI, HD, CO)）；FL 独占 G', () => {
  assert.deepEqual(
    coreModsForRuleset('mania').filter((m) => m.classicHotkey === 'F').map((m) => m.acronym),
    ['FI', 'HD', 'CO'],
  )
  for (const mode of ['osu', 'taiko', 'catch'] as const) {
    assert.deepEqual(coreModsForRuleset(mode).filter((m) => m.classicHotkey === 'F').map((m) => m.acronym), ['HD'], mode)
  }
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    assert.deepEqual(coreModsForRuleset(mode).filter((m) => m.classicHotkey === 'G').map((m) => m.acronym), ['FL'], mode)
  }
})

test('toggleCoreMod：点击未选中的 mod 加入集合', () => {
  assert.deepEqual(toggleCoreMod([], 'HR'), ['HR'])
})

test('toggleCoreMod：再点一次同一个 mod 移除', () => {
  assert.deepEqual(toggleCoreMod(['HR'], 'HR'), [])
})

test('toggleCoreMod：EZ/HR 互斥——选 HR 顶掉已选的 EZ', () => {
  assert.deepEqual(toggleCoreMod(['EZ'], 'HR'), ['HR'])
})

test('toggleCoreMod：DT/HT/NC/DC 整簇互斥——选 NC 顶掉已选的 DT', () => {
  assert.deepEqual(toggleCoreMod(['DT'], 'NC'), ['NC'])
})

test('toggleCoreMod：跨组的两个 mod 可以同时选中（HR + DT）', () => {
  assert.deepEqual(toggleCoreMod(['HR'], 'DT').sort(), ['DT', 'HR'])
})

test('toggleCoreMod：选了 DT 再点 WU，DT 自动取消（23b 号票验收条件 4——三簇速率 mod 是同一整簇，不是两组）', () => {
  assert.deepEqual(toggleCoreMod(['DT'], 'WU'), ['WU'])
})

test('toggleCoreMod：选了 WD 再点 AS，WD 自动取消', () => {
  assert.deepEqual(toggleCoreMod(['WD'], 'AS'), ['AS'])
})

test('EXCLUSION_GROUPS 覆盖两簇：难度反向 EZ/HR、速率整簇 DT/HT/NC/DC/WU/WD/AS（23b 号票扩容）', () => {
  assert.equal(EXCLUSION_GROUPS.length, 2)
  assert.deepEqual([...EXCLUSION_GROUPS[0]!].sort(), ['EZ', 'HR'])
  assert.deepEqual([...EXCLUSION_GROUPS[1]!].sort(), ['AS', 'DC', 'DT', 'HT', 'NC', 'WD', 'WU'])
})
