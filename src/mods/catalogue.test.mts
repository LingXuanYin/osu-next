import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CORE_MODS, EXCLUSION_GROUPS, coreModsForRuleset, toggleCoreMod } from './catalogue.ts'

test('核心集恰好是六个已接线的 mod，没有混进 novelty/未接线 mod', () => {
  const acronyms = CORE_MODS.map((m) => m.acronym).sort()
  assert.deepEqual(acronyms, ['DC', 'DT', 'EZ', 'HR', 'HT', 'NC'])
})

test('coreModsForRuleset 四个模式返回同一份六个 mod（全部已在 modScoreMultiplier.ts 四个 calculator 里注册）', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    assert.deepEqual(coreModsForRuleset(mode).map((m) => m.acronym).sort(), ['DC', 'DT', 'EZ', 'HR', 'HT', 'NC'])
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

test('EXCLUSION_GROUPS 覆盖两簇：难度反向 EZ/HR、速率整簇 DT/HT/NC/DC', () => {
  assert.equal(EXCLUSION_GROUPS.length, 2)
  assert.deepEqual([...EXCLUSION_GROUPS[0]!].sort(), ['EZ', 'HR'])
  assert.deepEqual([...EXCLUSION_GROUPS[1]!].sort(), ['DC', 'DT', 'HT', 'NC'])
})
