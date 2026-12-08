// #160 S2: song select in an arcade mode (pure decisions; `SongSelect.svelte` only calls them).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CORE_MODS } from '../../mods/catalogue.ts'
import { panelModsForRuleset } from '../../mods/challengeCatalogue.ts'
import type { StoredScoreRecord } from '../../scores/types.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import { localRankKey } from '../../scores/localRank.ts'
import type { ScoreStore } from '../../scores/scoreStore.ts'
import { scoresOfDifficultyFor } from '../scores/arcadeScoreStore.ts'
import { localRanksFor, modRulesetForRow, needsRulesetSwitch, onlineBoardAvailable, panelModsFor, rowRulesetFilter, scoreStoreOfRecord, startModsFor, starModsFor } from './songSelectArcade.ts'

test('carousel filter: the official ruleset, or every source mode in an arcade mode', () => {
  assert.equal(rowRulesetFilter('taiko'), 'taiko')
  assert.equal(rowRulesetFilter('trace'), undefined)
  assert.equal(rowRulesetFilter('dash'), undefined)
})

test('selecting a row of another mode switches the ruleset only outside arcade modes', () => {
  assert.equal(needsRulesetSwitch('osu', 'mania'), true)
  assert.equal(needsRulesetSwitch('osu', 'osu'), false)
  assert.equal(needsRulesetSwitch('trace', 'mania'), false)
  assert.equal(needsRulesetSwitch('dash', 'osu'), false)
})

test('mods of a row are hosted by osu! in an arcade mode, by the row mode otherwise', () => {
  assert.equal(modRulesetForRow('trace', 'mania'), 'osu')
  assert.equal(modRulesetForRow('mania', 'mania'), 'mania')
  assert.equal(modRulesetForRow('catch', 'catch'), 'catch')
})

test('mod panel: exactly the five whitelisted mods in arcade modes (whatever the row mode), the row panel otherwise', () => {
  const noRow = [...CORE_MODS]
  assert.deepEqual(panelModsFor('trace', 'mania', noRow).map((m) => m.acronym).sort(), ['AT', 'DT', 'EZ', 'HT', 'NF'])
  assert.deepEqual(panelModsFor('dash', null, noRow).map((m) => m.acronym).sort(), ['AT', 'DT', 'EZ', 'HT', 'NF'])
  assert.deepEqual(panelModsFor('taiko', 'taiko', noRow), panelModsForRuleset('taiko'))
  assert.equal(panelModsFor('osu', null, noRow), noRow)
})

test('a run starts with whitelisted mods only in arcade modes; official runs are untouched', () => {
  assert.deepEqual(startModsFor('trace', ['HD', 'DT', 'AT']), ['DT', 'AT'])
  const official = ['HD', 'DT']
  assert.equal(startModsFor('osu', official), official)
})

test('star rating follows only the rate mods in arcade modes (source beatmap stars), all mods otherwise', () => {
  assert.deepEqual(starModsFor('trace', ['EZ', 'DT', 'NF']), ['DT'])
  assert.deepEqual(starModsFor('dash', ['HT', 'AT']), ['HT'])
  const official = ['EZ', 'DT']
  assert.equal(starModsFor('osu', official), official)
})

function record(id: string, over: Partial<StoredScoreRecord>): StoredScoreRecord {
  return {
    id,
    beatmapMd5: 'm1',
    mode: 'osu',
    title: 't',
    artist: 'a',
    version: 'v',
    totalScore: 1000,
    accuracy: 1,
    highestCombo: 10,
    rank: ScoreRank.S,
    mods: [],
    playedAt: 1,
    hasReplay: false,
    ...over,
  } as StoredScoreRecord
}

test('leaderboards never mix: arcade boards list only that arcade mode, official boards never list arcade records', () => {
  const all = [
    record('o', { totalScore: 5 }),
    record('t1', { arcade: 'trace', totalScore: 7 }),
    record('d1', { arcade: 'dash', totalScore: 9 }),
    record('t-other', { arcade: 'trace', beatmapMd5: 'm2' }),
  ]
  const diff = { beatmapMd5: 'm1', mode: 'osu' as const }
  assert.deepEqual(scoresOfDifficultyFor('trace', all, diff).map((r) => r.id), ['t1'])
  assert.deepEqual(scoresOfDifficultyFor('dash', all, diff).map((r) => r.id), ['d1'])
  assert.deepEqual(scoresOfDifficultyFor('osu', all, diff).map((r) => r.id), ['o'])
})

test('local rank badges in an arcade mode only come from that mode, under the row key', () => {
  const all = [record('t', { arcade: 'trace', rank: ScoreRank.A }), record('d', { arcade: 'dash', rank: ScoreRank.B, totalScore: 99_999 })]
  const key = localRankKey({ beatmapMd5: 'm1', mode: 'osu' })
  assert.equal(localRanksFor('trace', all).get(key)?.rank, ScoreRank.A)
  assert.equal(localRanksFor('dash', all).get(key)?.rank, ScoreRank.B)
})

test('record actions go to the store the record lives in', () => {
  const official = { name: 'official' } as unknown as ScoreStore
  const arcade = { name: 'arcade' } as unknown as ScoreStore
  assert.equal(scoreStoreOfRecord({ arcade: undefined }, { official, arcade }), official)
  assert.equal(scoreStoreOfRecord({ arcade: 'trace' }, { official, arcade }), arcade)
})

test('the global board is an official-mode thing', () => {
  assert.equal(onlineBoardAvailable('osu'), true)
  assert.equal(onlineBoardAvailable('trace'), false)
})
