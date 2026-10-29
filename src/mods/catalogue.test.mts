import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CORE_MODS, EXCLUSION_GROUPS, coreModsForRuleset, toggleCoreMod } from './catalogue.ts'

// 23b 号票：把 `rateModDefs.ts` 的 WU/WD/AS 合并进面板（票面第 4 条），核心集从六个扩到九个。
// 三者在 23b 号票里已经从死代码变成真的驱动时钟/HitEvent.gameplayRate 的 mod（`src/screens/Gameplay.svelte`），
// 不再是"可勾选但无效"。
// 22h-3（2026-10-18）：可见性类 FI/HD/CO/FL 进面板，核心集从九个扩到十三个；FI、CO 只在 mania。
// 22e-2a（2026-10-28）：NF/SD/PF 进面板，核心集从十三个扩到十六个；NF 排在 EZ 之后、SD、PF 排在 HR 之后（官方 `GetModsFor`）。
// 期望值在这里独立手写（不 import 产品代码当期望值）；官方出处见 `catalogue.ts` 的 `CORE_MODS` 注释。
// mania 的 HD/FI/CO/FL 互斥与 HD+FL 共存的用例在 `challengeCatalogue.test.mts`（它们走 `toggleModWithGroups`）。

test('核心集恰好是十六个已接线的 mod（23b 增 WU/WD/AS；22h 增 FI/HD/CO/FL；22e 增 NF/SD/PF），没有混进未接线 mod', () => {
  const acronyms = CORE_MODS.map((m) => m.acronym).sort()
  assert.deepEqual(acronyms, ['AS', 'CO', 'DC', 'DT', 'EZ', 'FI', 'FL', 'HD', 'HR', 'HT', 'NC', 'NF', 'PF', 'SD', 'WD', 'WU'])
})


test('coreModsForRuleset：mania 返回全部十六个；osu!/taiko 去掉 FI、CO（只在 mania 注册）；catch 再去掉 AS（官方没有注册 ModAdaptiveSpeed）', () => {
  assert.deepEqual(
    coreModsForRuleset('mania').map((m) => m.acronym).sort(),
    ['AS', 'CO', 'DC', 'DT', 'EZ', 'FI', 'FL', 'HD', 'HR', 'HT', 'NC', 'NF', 'PF', 'SD', 'WD', 'WU'],
  )
  for (const mode of ['osu', 'taiko'] as const) {
    assert.deepEqual(coreModsForRuleset(mode).map((m) => m.acronym).sort(), ['AS', 'DC', 'DT', 'EZ', 'FL', 'HD', 'HR', 'HT', 'NC', 'NF', 'PF', 'SD', 'WD', 'WU'], mode)
  }
  assert.deepEqual(coreModsForRuleset('catch').map((m) => m.acronym).sort(), ['DC', 'DT', 'EZ', 'FL', 'HD', 'HR', 'HT', 'NC', 'NF', 'PF', 'SD', 'WD', 'WU'])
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

test('EXCLUSION_GROUPS 覆盖三簇：难度反向 EZ/HR、速率整簇 DT/HT/NC/DC/WU/WD/AS（23b 号票扩容）、失败条件 NF/SD/PF（22e 号票）', () => {
  assert.equal(EXCLUSION_GROUPS.length, 3)
  assert.deepEqual([...EXCLUSION_GROUPS[0]!].sort(), ['EZ', 'HR'])
  assert.deepEqual([...EXCLUSION_GROUPS[1]!].sort(), ['AS', 'DC', 'DT', 'HT', 'NC', 'WD', 'WU'])
  assert.deepEqual([...EXCLUSION_GROUPS[2]!].sort(), ['NF', 'PF', 'SD'])
})

test('22e 面板顺序照官方 GetModsFor：减难 EZ、NF；加难 HR、SD、PF（SD 在 PF 前）', () => {
  const order = CORE_MODS.map((m) => m.acronym)
  assert.ok(order.indexOf('NF') === order.indexOf('EZ') + 1, 'NF 紧跟 EZ（HT/DC 之前）')
  assert.ok(order.indexOf('SD') === order.indexOf('HR') + 1, 'SD 紧跟 HR')
  assert.ok(order.indexOf('PF') === order.indexOf('SD') + 1, 'PF 紧跟 SD')
})

test('22e 经典热键：NF 独占 W；SD、PF 同落 S，SD 在前（官方 ClassicModHotkeyHandler.cs:22、:25）', () => {
  assert.deepEqual(coreModsForRuleset('osu').filter((m) => m.classicHotkey === 'W').map((m) => m.acronym), ['NF'])
  assert.deepEqual(coreModsForRuleset('osu').filter((m) => m.classicHotkey === 'S').map((m) => m.acronym), ['SD', 'PF'])
})

test('toggleCoreMod（22e）：NF 与 SD、PF 两两顶掉', () => {
  assert.deepEqual(toggleCoreMod(['NF'], 'SD'), ['SD'])
  assert.deepEqual(toggleCoreMod(['SD'], 'PF'), ['PF'])
  assert.deepEqual(toggleCoreMod(['PF'], 'NF'), ['NF'])
})

test('toggleCoreMod（22e）：SD 与 HR 同开（SD 不与 HR 成组）；SD 与 EZ 同开', () => {
  assert.deepEqual(toggleCoreMod(['HR'], 'SD').sort(), ['HR', 'SD'])
  assert.deepEqual(toggleCoreMod(['EZ'], 'SD').sort(), ['EZ', 'SD'])
})

test('toggleCoreMod（22e）：已选的 NF 再点一次是取消', () => {
  assert.deepEqual(toggleCoreMod(['NF'], 'NF'), [])
})

test('toggleCoreMod（22e）：选 PF 顶掉同组的 NF，组外的已选 mod（EZ、DT）原样保留', () => {
  assert.deepEqual(toggleCoreMod(['EZ', 'NF', 'DT'], 'PF').sort(), ['DT', 'EZ', 'PF'])
})

// ---- 22e-2b：选中列表的顺序照官方 ----
// 期望值手写：官方 `UserModSelectOverlay.ComputeNewModsFromSelection`（UserModSelectOverlay.cs:32-51）把面板顺序的候选
// 交给「新加的先移除、再 Append」的算法，所以加入后是「其余按面板顺序，新加的在最后」，移除后是纯面板顺序。
// 面板顺序（CORE_MODS）：EZ、NF、HT、DC、HR、SD、PF、DT、NC、FI、HD、CO、FL、WU、WD、AS。

test('顺序（22e-2b）：NF 后点 EZ → [NF, EZ]：新加的在最后（EZ 在面板上排在前面，但它是新加的）', () => {
  assert.deepEqual(toggleCoreMod(['NF'], 'EZ'), ['NF', 'EZ'])
})

test('顺序（22e-2b）：先 NF、再 EZ、再 HT → [EZ, NF, HT]：其余（NF、EZ）按面板顺序，HT 在最后（点击先后不算）', () => {
  let selected = toggleCoreMod([], 'NF')
  selected = toggleCoreMod(selected, 'EZ')
  assert.deepEqual(selected, ['NF', 'EZ'])
  selected = toggleCoreMod(selected, 'HT')
  assert.deepEqual(selected, ['EZ', 'NF', 'HT'])
})

test('顺序（22e-2b）：先 HT、再 NF、再 EZ → [NF, HT, EZ]：每点一次，其余按面板顺序重排，新加的在最后', () => {
  let selected = toggleCoreMod([], 'HT')
  selected = toggleCoreMod(selected, 'NF')
  assert.deepEqual(selected, ['HT', 'NF'])
  selected = toggleCoreMod(selected, 'EZ')
  assert.deepEqual(selected, ['NF', 'HT', 'EZ'])
})

test('顺序（22e-2b）：EZ 与 HR 互斥（EXCLUSION_GROUPS），先 NF、再 EZ、再 HR → [NF, HR]：HR 顶掉 EZ，其余按面板顺序，HR 在最后', () => {
  let selected = toggleCoreMod([], 'NF')
  selected = toggleCoreMod(selected, 'EZ')
  selected = toggleCoreMod(selected, 'HR')
  assert.deepEqual(selected, ['NF', 'HR'])
})

test('顺序（22e-2b）：移除后回到面板顺序：[NF, HT, EZ] 点 NF 取消 → [EZ, HT]（不是点击先后剩下的 [HT, EZ]）', () => {
  assert.deepEqual(toggleCoreMod(['NF', 'HT', 'EZ'], 'NF'), ['EZ', 'HT'])
})

