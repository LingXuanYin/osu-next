// 301：选歌页只列当前全局模式的谱面。官方 `BeatmapCarouselFilterMatching.cs:56`（`criteria.Ruleset == null || beatmap.AllowGameplayWithRuleset(...)`），
// `BeatmapInfoExtensions.cs:70-79`（无转谱时就是模式相等）；`:58-62` 限定集合（仅看这一集）时模式也要过（`&& match`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterRows, matchesCriteria, parseSearchQuery, type SongSelectRow } from './songSelectFilter.ts'
import * as songSelectFilter from './songSelectFilter.ts'

test('呈现一个集合时选哪一张：当前模式的第一张，没有就集合里的第一张（官方 OsuGame.PresentBeatmap 的回落，OsuGame.cs:738-745）', () => {
  const osu = row('osu')
  const mania1 = row('mania')
  const mania2 = row('mania')
  assert.equal(songSelectFilter.presentRowFor([osu, mania1, mania2], 'mania'), mania1)
  assert.equal(songSelectFilter.presentRowFor([osu, mania1], 'taiko'), osu)
  assert.equal(songSelectFilter.presentRowFor([], 'osu'), undefined)
})

function row(mode: 'osu' | 'taiko' | 'catch' | 'mania', setId = 'set-a'): SongSelectRow {
  return {
    set: { id: setId } as unknown as SongSelectRow['set'],
    diff: { mode, starRating: 3, difficultyFilename: `${mode}.osu`, beatmapMd5: `${setId}-${mode}` } as unknown as SongSelectRow['diff'],
  }
}

test('不传全局模式时不按模式筛（与改动前一致）', () => {
  assert.equal(matchesCriteria(row('taiko'), parseSearchQuery('')), true)
})

test('传了全局模式：只留这个模式的谱面，其余模式一律不列', () => {
  const rows = [row('osu'), row('taiko'), row('mania'), row('catch')]
  const kept = filterRows(rows, parseSearchQuery(''), { ruleset: 'taiko' })
  assert.deepEqual(
    kept.map((r) => r.diff.mode),
    ['taiko'],
  )
})

test('限定集合（仅看这一集）时模式仍然要过：同一集合里别的模式不列出，别的集合的同模式也不列出', () => {
  const criteria = { ...parseSearchQuery(''), scopedSetId: 'set-a' }
  const rows = [row('osu', 'set-a'), row('taiko', 'set-a'), row('taiko', 'set-b')]
  const kept = filterRows(rows, criteria, { ruleset: 'taiko' })
  assert.deepEqual(
    kept.map((r) => `${r.set.id}/${r.diff.mode}`),
    ['set-a/taiko'],
  )
})
