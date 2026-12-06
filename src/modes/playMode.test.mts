// #160 S1: play mode ids and the three data-only places where arcade modes borrow osu!.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ARCADE_MOD_RULESET, PLAY_MODE_IDS, hudModeOf, isArcadeMode, modRulesetOf, sampleRulesetOf } from './playMode.ts'

test('eight play modes: the four official ones in switcher order, then the arcade group', () => {
  assert.deepEqual(PLAY_MODE_IDS, ['osu', 'taiko', 'catch', 'mania', 'trace', 'dash', 'scanline', 'bounce'])
})

test('isArcadeMode only for the four arcade ids', () => {
  assert.deepEqual(
    PLAY_MODE_IDS.filter((m) => isArcadeMode(m)),
    ['trace', 'dash', 'scanline', 'bounce'],
  )
})

test('arcade modes borrow osu! for mods, HUD layout and samples; official modes map to themselves', () => {
  assert.equal(ARCADE_MOD_RULESET, 'osu')
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    assert.equal(modRulesetOf(mode), mode)
    assert.equal(hudModeOf(mode), mode)
    assert.equal(sampleRulesetOf(mode), mode)
  }
  for (const mode of ['trace', 'dash', 'scanline', 'bounce'] as const) {
    assert.equal(modRulesetOf(mode), 'osu')
    assert.equal(hudModeOf(mode), 'osu')
    assert.equal(sampleRulesetOf(mode), 'osu')
  }
})
