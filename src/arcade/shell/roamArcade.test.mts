// #160 S3: entering an arcade mode from the roam stage (pure decisions; `App.svelte` and the roam stage only call them).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { panelModsForRuleset } from '../../mods/challengeCatalogue.ts'
import { playModeLabel } from './playModeLabel.ts'
import { roamChannelLabel, roamModsPanel, roamRadioAutoOffered, roamResultsHandoff, roamStartPlan } from './roamArcade.ts'

test('roam start payload: an arcade play mode carries arcadeMode, an official one does not', () => {
  assert.equal(roamStartPlan('trace', [], false).arcadeMode, 'trace')
  assert.equal(roamStartPlan('dash', ['DT'], false).arcadeMode, 'dash')
  assert.equal('arcadeMode' in roamStartPlan('osu', [], false), false)
  assert.equal('arcadeMode' in roamStartPlan('mania', ['AT'], false), false)
})

test('roam start, official: AT (without CN) becomes a live run with radio auto on, exactly as before', () => {
  assert.deepEqual(roamStartPlan('osu', ['HD', 'AT'], false), { initialAuto: true, runMods: ['HD'] })
  assert.deepEqual(roamStartPlan('osu', ['HD'], true), { initialAuto: true, runMods: ['HD'] })
  assert.deepEqual(roamStartPlan('osu', ['CN'], true), { initialAuto: false, runMods: ['CN'] })
  assert.deepEqual(roamStartPlan('taiko', ['HR'], false), { initialAuto: false, runMods: ['HR'] })
})

test('roam start, arcade: never radio auto, AT stays (a plain autoplay run), mods cut to the arcade whitelist', () => {
  assert.deepEqual(roamStartPlan('trace', ['AT', 'DT'], false), { arcadeMode: 'trace', initialAuto: false, runMods: ['AT', 'DT'] })
  // The countdown of a results page that ended under radio auto cannot turn it on in an arcade run either.
  assert.deepEqual(roamStartPlan('trace', ['NF'], true), { arcadeMode: 'trace', initialAuto: false, runMods: ['NF'] })
  assert.deepEqual(roamStartPlan('dash', ['HD', 'NF', 'HR', 'EZ'], false), { arcadeMode: 'dash', initialAuto: false, runMods: ['NF', 'EZ'] })
})

test('radio auto is offered on the roam stage only in official modes', () => {
  assert.equal(roamRadioAutoOffered('osu'), true)
  assert.equal(roamRadioAutoOffered('mania'), true)
  assert.equal(roamRadioAutoOffered('trace'), false)
  assert.equal(roamRadioAutoOffered('dash'), false)
})

test('results hand-off: official runs are recorded, arcade runs only move the stream on', () => {
  assert.equal(roamResultsHandoff(undefined), 'record')
  assert.equal(roamResultsHandoff('trace'), 'advanceOnly')
  assert.equal(roamResultsHandoff('dash'), 'advanceOnly')
})

test('roam mods drawer: the arcade whitelist on the osu! host in arcade modes, the channel panel otherwise', () => {
  const arcade = roamModsPanel('trace', 'mania')
  assert.equal(arcade.ruleset, 'osu')
  assert.deepEqual(arcade.mods.map((m) => m.acronym).sort(), ['AT', 'DT', 'EZ', 'HT', 'NF'])
  const official = roamModsPanel('mania', 'mania')
  assert.equal(official.ruleset, 'mania')
  assert.deepEqual(official.mods, panelModsForRuleset('mania'))
})

test('roam channel label: the source name in official modes, the arcade mode over the source in arcade modes', () => {
  assert.equal(roamChannelLabel('osu', 'osu!'), 'osu!')
  const arcade = roamChannelLabel('trace', 'osu!')
  assert.ok(arcade.includes(playModeLabel('trace')), arcade)
  assert.ok(arcade.includes('osu!'), arcade)
  assert.notEqual(arcade, 'osu!')
})
