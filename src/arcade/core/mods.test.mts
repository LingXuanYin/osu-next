// #160 S1: arcade mod whitelist (DT, HT, NF, AT, EZ), the filtered osu! panel and the EZ difficulty.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { get } from 'svelte/store'
import { activeModsStore, setActiveMods } from '../../mods/activeMods.ts'
import { panelModsForRuleset } from '../../mods/challengeCatalogue.ts'
import { ARCADE_MODS, arcadeDifficulty, arcadePanelMods, filterArcadeMods, isArcadeMod, syncActiveModsToArcade } from './mods.ts'

test('whitelist is exactly DT, HT, NF, AT, EZ', () => {
  assert.deepEqual([...ARCADE_MODS].sort(), ['AT', 'DT', 'EZ', 'HT', 'NF'])
  assert.equal(isArcadeMod('HR'), false)
  assert.equal(isArcadeMod('NC'), false)
  assert.deepEqual(filterArcadeMods(['HR', 'DT', 'HD', 'NF', 'FL', 'EZ']), ['DT', 'NF', 'EZ'])
})

test('panel: the osu! panel filtered to the five, in osu! panel order', () => {
  const acronyms = arcadePanelMods().map((m) => m.acronym)
  assert.equal(acronyms.length, 5)
  assert.deepEqual([...acronyms].sort(), ['AT', 'DT', 'EZ', 'HT', 'NF'])
  const osuOrder = panelModsForRuleset('osu').map((m) => m.acronym)
  assert.deepEqual(acronyms, osuOrder.filter((a) => acronyms.includes(a)))
})

test('switching to arcade drops everything outside the whitelist and keeps the order', () => {
  setActiveMods(['HR', 'DT', 'HD', 'NF'])
  syncActiveModsToArcade()
  const state = get(activeModsStore)
  assert.deepEqual(state.acronyms, ['DT', 'NF'])
  assert.equal(state.ruleset, 'osu')
  setActiveMods([])
})

test('EZ halves OD and HP of the raw difficulty; other values and other mods untouched', () => {
  const raw = { hpDrainRate: 6, circleSize: 4, overallDifficulty: 8, approachRate: 9, sliderMultiplier: 1.4, sliderTickRate: 1 }
  assert.deepEqual(arcadeDifficulty(raw, ['EZ']), { ...raw, overallDifficulty: 4, hpDrainRate: 3 })
  assert.equal(arcadeDifficulty(raw, ['DT', 'NF']), raw)
})
