// 301：切换音（官方 `ToolbarRulesetSelector.cs:115-139`）：`Current.ValueChanged` 上发，首次设值不发，换模式即发——自动切换（导入后、选中别的模式的谱面）同样发。

import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetSettingsStoreForTest } from '../settings/store.ts'
import { setGlobalRuleset } from '../modes/globalRuleset.ts'
import { subscribeRulesetSwitchSound, RULESET_SWITCH_DUCK_MS } from './rulesetSwitchSound.ts'
import { RULESET_SWITCH_SAMPLE_MS } from '../audio/ui/uiSamples.ts'

beforeEach(() => resetSettingsStoreForTest())

test('压低音乐的时长 = 切换音样本时长加一点余量，四个模式同一个值（官方 500/750 是压低后保持的时长，与采样无关；本仓只有一个样本，不照抄）', () => {
  const duck = RULESET_SWITCH_DUCK_MS
  const sample = RULESET_SWITCH_SAMPLE_MS
  assert.ok(duck > sample, '压低要比样本长，样本放完才回来')
  assert.ok(duck - sample <= 100, '余量不超过 100 ms')
})

test('订阅的瞬间不发（首次设值不发）', () => {
  let plays = 0
  const unsub = subscribeRulesetSwitchSound(() => plays++)
  assert.equal(plays, 0)
  unsub()
})

test('模式变化即发一次，同一模式再设不发', () => {
  let plays = 0
  const unsub = subscribeRulesetSwitchSound(() => plays++)
  setGlobalRuleset('taiko')
  setGlobalRuleset('taiko')
  setGlobalRuleset('mania')
  assert.equal(plays, 2)
  unsub()
})

test('取消订阅后不再发', () => {
  let plays = 0
  const unsub = subscribeRulesetSwitchSound(() => plays++)
  unsub()
  setGlobalRuleset('catch')
  assert.equal(plays, 0)
})

test('回调拿到的是切到的新模式（调用方据此发声）', () => {
  const seen: string[] = []
  const unsub = subscribeRulesetSwitchSound((next) => seen.push(next))
  setGlobalRuleset('mania')
  setGlobalRuleset('osu')
  assert.deepEqual(seen, ['mania', 'osu'])
  unsub()
})

test('#160: switching into, between and out of arcade modes sounds once per switch', async () => {
  const { selectArcadeMode, selectOfficialRuleset } = await import('../arcade/shell/playModeStore.ts')
  const heard: string[] = []
  const unsub = subscribeRulesetSwitchSound((next) => heard.push(next))
  selectArcadeMode('trace')
  selectArcadeMode('trace')
  selectArcadeMode('dash')
  selectOfficialRuleset('mania')
  selectOfficialRuleset('mania')
  assert.deepEqual(heard, ['trace', 'dash', 'mania'], 'leaving an arcade mode goes straight to the new ruleset, no intermediate value')
  unsub()
})
