// #160 S2: the shell's play mode = the official global ruleset, or the arcade mode selected on top of it.

import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { get } from 'svelte/store'
import { activeModsStore, setActiveMods } from '../../mods/activeMods.ts'
import { globalRuleset } from '../../modes/globalRuleset.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { ARCADE_MODE_IDS, type ArcadeModeId } from '../core/types.ts'
import { arcadeModeDef } from '../registry.ts'
import { globalArcadeMode, playMode, readStoredArcadeMode, selectArcadeMode, selectOfficialRuleset, selectPlayMode } from './playModeStore.ts'
import { playModeLabel } from './playModeLabel.ts'

beforeEach(() => {
  resetSettingsStoreForTest()
  activeModsStore.set({ acronyms: [], ruleset: null, settings: {} })
})

test('default: no arcade mode, the play mode is the official global ruleset', () => {
  assert.equal(getSetting(SETTINGS_SCHEMA.globalArcadeMode), null)
  assert.equal(get(globalArcadeMode), null)
  assert.equal(get(playMode), 'osu')
})

test('stored values read back as an arcade mode only when they name a shipped one', () => {
  assert.equal(readStoredArcadeMode('trace'), 'trace')
  assert.equal(readStoredArcadeMode('dash'), 'dash')
  assert.equal(readStoredArcadeMode('scanline'), 'scanline')
  assert.equal(readStoredArcadeMode('bounce'), 'bounce')
  for (const bad of ['osu', '', 'TRACE', null, undefined, 3, {}]) assert.equal(readStoredArcadeMode(bad), null, String(bad))
  setSetting(SETTINGS_SCHEMA.globalArcadeMode, 'bogus' as unknown as ArcadeModeId)
  assert.equal(get(playMode), 'osu')
})

test('selecting an arcade mode keeps the official ruleset underneath and persists the choice', () => {
  selectOfficialRuleset('taiko')
  selectArcadeMode('trace')
  assert.equal(get(playMode), 'trace')
  assert.equal(get(globalRuleset), 'taiko', 'the official ruleset is untouched')
  assert.equal(getSetting(SETTINGS_SCHEMA.globalArcadeMode), 'trace')
})

test('selecting an arcade mode moves mods to the osu! host and cuts them to the whitelist', () => {
  selectOfficialRuleset('osu')
  setActiveMods(['HD', 'DT', 'EZ', 'AP'])
  selectArcadeMode('dash')
  const state = get(activeModsStore)
  assert.deepEqual(state.acronyms, ['DT', 'EZ'])
  assert.equal(state.ruleset, 'osu')
})

test('unshipped arcade modes are ignored', (t) => {
  const unshipped = ARCADE_MODE_IDS.find((m) => !arcadeModeDef(m).available)
  if (!unshipped) {
    t.skip('every arcade mode ships')
    return
  }
  selectArcadeMode(unshipped)
  assert.equal(get(playMode), 'osu')
  assert.equal(getSetting(SETTINGS_SCHEMA.globalArcadeMode), null)
})

test('selecting an official ruleset clears the arcade mode, including the ruleset that was already underneath', () => {
  selectOfficialRuleset('mania')
  selectArcadeMode('trace')
  selectOfficialRuleset('mania')
  assert.equal(get(playMode), 'mania')
  assert.equal(getSetting(SETTINGS_SCHEMA.globalArcadeMode), null)
})

test('playMode emits once per switch: arcade to official goes straight to the new ruleset', () => {
  const seen: string[] = []
  const unsub = playMode.subscribe((m) => seen.push(m))
  selectPlayMode('trace')
  selectPlayMode('taiko')
  selectPlayMode('taiko')
  selectPlayMode('dash')
  selectPlayMode('osu')
  unsub()
  assert.deepEqual(seen, ['osu', 'trace', 'taiko', 'dash', 'osu'])
})

test('labels: official brand names stay as they are, arcade names come from i18n (unit tests pin zh-CN)', () => {
  assert.equal(playModeLabel('osu'), 'osu!')
  assert.equal(playModeLabel('mania'), 'osu!mania')
  assert.equal(playModeLabel('trace'), '律动轨线')
  assert.equal(playModeLabel('dash'), '双轨疾驰')
  assert.equal(playModeLabel('scanline'), '扫描节拍')
  assert.equal(playModeLabel('bounce'), '节奏弹砖')
})
