import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CORE_MODS, EXCLUSION_GROUPS, coreModsForRuleset, toggleCoreMod } from './catalogue.ts'

// 23b 号票：把 `rateModDefs.ts` 的 WU/WD/AS 合并进面板（票面第 4 条），核心集从六个扩到九个——
// 见下面两条更新过的断言，与 `catalogue.ts` 头注释「面板渲染这九个」对应。三者在 23b 号票里
// 已经从死代码变成真的驱动时钟/HitEvent.gameplayRate 的 mod（`src/screens/Gameplay.svelte`），
// 不再是"可勾选但无效"。

test('核心集恰好是九个已接线的 mod（23b 号票新增 WU/WD/AS），没有混进 novelty/未接线 mod', () => {
  const acronyms = CORE_MODS.map((m) => m.acronym).sort()
  assert.deepEqual(acronyms, ['AS', 'DC', 'DT', 'EZ', 'HR', 'HT', 'NC', 'WD', 'WU'])
})

test('coreModsForRuleset：osu!/taiko/mania 返回全部九个，catch 排除 AS（官方没有注册 ModAdaptiveSpeed）', () => {
  for (const mode of ['osu', 'taiko', 'mania'] as const) {
    assert.deepEqual(coreModsForRuleset(mode).map((m) => m.acronym).sort(), ['AS', 'DC', 'DT', 'EZ', 'HR', 'HT', 'NC', 'WD', 'WU'])
  }
  assert.deepEqual(coreModsForRuleset('catch').map((m) => m.acronym).sort(), ['DC', 'DT', 'EZ', 'HR', 'HT', 'NC', 'WD', 'WU'])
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
