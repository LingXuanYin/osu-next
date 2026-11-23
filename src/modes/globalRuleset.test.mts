// 301：全局模式（ruleset）状态。官方 `OsuGame.cs:420-436`：启动时从配置恢复（找不到就取第一个可用的，即 osu!），变化时写回配置；
// `OsuGameBase.cs:743-756`：切换时已选 mod 按 acronym 转到新模式，新模式没有的丢掉。

import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { get } from 'svelte/store'
import type { RulesetId } from '../beatmap/types.ts'
import { resetSettingsStoreForTest, getSetting, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { activeModsStore, setActiveMods } from '../mods/activeMods.ts'
import { DEFAULT_RULESET, RULESET_IDS, globalRuleset, isRulesetId, readStoredRuleset, setGlobalRuleset } from './globalRuleset.ts'

beforeEach(() => {
  resetSettingsStoreForTest()
  activeModsStore.set({ acronyms: [], ruleset: null, settings: {} })
})

test('缺省是 osu!，次序与官方 `Rulesets.AvailableRulesets`（OnlineID 0–3）一致', () => {
  assert.equal(DEFAULT_RULESET, 'osu')
  assert.deepEqual([...RULESET_IDS], ['osu', 'taiko', 'catch', 'mania'])
  assert.equal(get(globalRuleset), 'osu')
})

test('isRulesetId 只认四个模式的字面量', () => {
  for (const id of ['osu', 'taiko', 'catch', 'mania']) assert.equal(isRulesetId(id), true)
  for (const bad of ['', 'OSU', 'standard', 'fruits', 'mania ', null, undefined, 3, {}]) assert.equal(isRulesetId(bad), false)
})

test('readStoredRuleset：四个模式原样返回，其它值一律按缺省 osu!（官方 OsuGame.cs:429-433 的回落）', () => {
  for (const id of ['osu', 'taiko', 'catch', 'mania']) assert.equal(readStoredRuleset(id), id)
  for (const bad of ['', 'OSU', 'standard', null, undefined, 3, {}]) assert.equal(readStoredRuleset(bad), 'osu')
})

test('setGlobalRuleset 写进设置单例（持久化的唯一入口），订阅者随之看到新值', () => {
  setGlobalRuleset('mania')
  assert.equal(getSetting(SETTINGS_SCHEMA.globalRuleset), 'mania')
  assert.equal(get(globalRuleset), 'mania')
})

test('设置里存的是非法值时读回 osu!，不抛错', () => {
  setSetting(SETTINGS_SCHEMA.globalRuleset, 'bogus' as unknown as RulesetId)
  assert.equal(get(globalRuleset), 'osu')
})

test('切换模式时已选 mod 按 acronym 转到新模式：新模式面板里没有的丢掉（AP 只在 osu；HD 四个模式都有）', () => {
  setActiveMods(['AP', 'HD'])
  setGlobalRuleset('taiko')
  const state = get(activeModsStore)
  assert.deepEqual(state.acronyms, ['HD'])
  assert.equal(state.ruleset, 'taiko')
})

test('同一模式再设一次不动已选 mod', () => {
  setActiveMods(['AP', 'HD'])
  setGlobalRuleset('osu')
  assert.deepEqual(get(activeModsStore).acronyms, ['AP', 'HD'])
})
