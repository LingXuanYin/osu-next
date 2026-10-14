// 43i（DEBTS D73）：本地排行榜「Selected Mods」过滤。官方语义见 `scoreModFilter.ts` 头注释
// （`LeaderboardManager.cs:178-193`、`BeatmapDetailsArea.Header.cs:75-84,109`、`OsuConfigManager.cs:46`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SELECTED_MODS_FILTER,
  filterScoresBySelectedMods,
  loadSelectedModsFilter,
  setSelectedModsFilter,
  type SelectedModsFilterStore,
} from './scoreModFilter.ts'
import type { StoredScoreRecord } from './types.ts'
import { ScoreRank } from '../scoring/rank.ts'

function record(id: string, mods: readonly string[]): StoredScoreRecord {
  return { id, beatmapMd5: 'md5', mode: 'osu', title: 'T', artist: 'A', version: 'V', totalScore: 1, accuracy: 1, highestCombo: 1, rank: ScoreRank.X, mods: [...mods], playedAt: 1 }
}

const NOMOD = record('nomod', [])
const HR = record('hr', ['HR'])
const DT = record('dt', ['DT'])
const HRDT = record('hrdt', ['HR', 'DT'])
const DTHR = record('dthr', ['DT', 'HR'])
const HRDTHD = record('hrdthd', ['HR', 'DT', 'HD'])
const ALL = [NOMOD, HR, DT, HRDT, DTHR, HRDTHD]

const ids = (scores: readonly StoredScoreRecord[]): string[] => scores.map((score) => score.id)

test('没选任何 mod：只留无 mod 成绩（LeaderboardManager.cs:181-184 的 `!s.Mods.Any()`）', () => {
  assert.deepEqual(ids(filterScoresBySelectedMods(ALL, [])), ['nomod'])
})

test('选了 mod：缩写集合完全相等才算匹配，与顺序无关（SetEquals）', () => {
  assert.deepEqual(ids(filterScoresBySelectedMods(ALL, ['HR'])), ['hr'])
  assert.deepEqual(ids(filterScoresBySelectedMods(ALL, ['DT'])), ['dt'])
  // HR+DT 与 DT+HR 是同一个集合：两条都留，且无论所选的顺序。
  assert.deepEqual(ids(filterScoresBySelectedMods(ALL, ['HR', 'DT'])), ['hrdt', 'dthr'])
  assert.deepEqual(ids(filterScoresBySelectedMods(ALL, ['DT', 'HR'])), ['hrdt', 'dthr'])
})

test('子集与超集都不匹配：所选 {HR,DT} 不留 {HR}、{DT}、也不留 {HR,DT,HD}；所选 {HR} 不留 {HR,DT}', () => {
  const picked = ids(filterScoresBySelectedMods(ALL, ['HR', 'DT']))
  assert.ok(!picked.includes('hr'), '子集（成绩的 mod 少于所选）不匹配')
  assert.ok(!picked.includes('dt'), '子集（成绩的 mod 少于所选）不匹配')
  assert.ok(!picked.includes('nomod'), '空集合不是所选的子集匹配')
  assert.ok(!picked.includes('hrdthd'), '超集（成绩的 mod 多于所选）不匹配')
  assert.ok(!ids(filterScoresBySelectedMods(ALL, ['HR'])).includes('hrdt'), '超集不匹配')
})

test('没有任何成绩匹配时返回空数组，不抛、不回退到"全部"', () => {
  assert.deepEqual(filterScoresBySelectedMods([NOMOD, HR], ['DT']), [])
  assert.deepEqual(filterScoresBySelectedMods([], ['HR']), [])
  assert.deepEqual(filterScoresBySelectedMods([], []), [])
})

test('不改入参、保持原有顺序（排序由消费方在过滤之后做）', () => {
  const input = [HRDT, NOMOD, DTHR, HR]
  const snapshot = ids(input)
  const out = filterScoresBySelectedMods(input, ['HR', 'DT'])
  assert.deepEqual(ids(input), snapshot)
  assert.deepEqual(ids(out), ['hrdt', 'dthr'])
})

function memoryStore(): SelectedModsFilterStore & { readonly writes: Array<[string, boolean]> } {
  const map = new Map<string, boolean>()
  const writes: Array<[string, boolean]> = []
  return {
    writes,
    get: async (key) => map.get(key),
    set: async (key, value) => { map.set(key, value); writes.push([key, value]) },
    del: async (key) => { map.delete(key) },
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
}

test('开关默认关（OsuConfigManager.cs:46），落盘后能读回；非布尔的脏值回落到默认', async () => {
  assert.equal(DEFAULT_SELECTED_MODS_FILTER, false)
  const store = memoryStore()
  assert.equal(await loadSelectedModsFilter(store), false, '空库 ⇒ 默认关')
  await setSelectedModsFilter(store, true)
  assert.equal(await loadSelectedModsFilter(store), true, '开着落盘后读回 true')
  await setSelectedModsFilter(store, false)
  assert.equal(await loadSelectedModsFilter(store), false, '关掉后读回 false（不能只证明"开得了"）')
  assert.equal(store.writes.length, 2)

  const dirty = memoryStore()
  await dirty.set('selectedModsFilter', 'yes' as unknown as boolean)
  assert.equal(await loadSelectedModsFilter(dirty), false, '库里是脏值 ⇒ 回落默认，不当成 true')
})
