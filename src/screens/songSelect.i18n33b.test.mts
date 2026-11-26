// 33 段 B：选歌页纯函数模块的文案随界面语言走（en / ja / ko；zh 逐字不变的断言留在各模块原有的单测里）。
// en 的期望值取官方 `osu.Game/Localisation/SongSelectStrings.cs`、`BeatmapCarouselFilterGroupingStrings.cs`、`BeatmapStatisticStrings.cs` 的英文值；官方没有的条目自写。ja / ko 是自译。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { t } from '../i18n/index.ts'
import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import { buildSongSelectDetails, formatSongBpm } from './songSelectDetails.ts'
import { defineGroupAlphabetically, favoriteKey, groupRows, otherSymbolsGroupTitle, sortDirectionLabel, type SongSelectRow } from './songSelectFilter.ts'
import { formatMatchCount } from './songSelectMatchCount.ts'
import { PANEL_MENU_LABELS, difficultyPanelMenuEntries, setPanelMenuEntries } from './songSelectPanelMenu.ts'
import { starRangeValueText } from './songSelectStarRange.ts'

type Lang = 'en' | 'zh' | 'ja' | 'ko'

function inLanguage<T>(language: Lang, run: () => T): T {
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.language, language)
  try {
    return run()
  } finally {
    resetSettingsStoreForTest()
  }
}

const JA_TEXT = /[\u3040-\u30ff\u3400-\u9fff]/
const KO_TEXT = /[\uac00-\ud7af]/

test('匹配数：官方 `{0:#,0} match|{0:#,0} matches`——en 单复数分开，ja / ko 一条', () => {
  inLanguage('en', () => {
    assert.equal(formatMatchCount(0), '0 matches')
    assert.equal(formatMatchCount(1), '1 match')
    assert.equal(formatMatchCount(2), '2 matches')
    assert.equal(formatMatchCount(1234567), '1,234,567 matches')
  })
  inLanguage('ja', () => assert.equal(formatMatchCount(1234), '1,234 件一致'))
  inLanguage('ko', () => assert.equal(formatMatchCount(1234), '1,234개 일치'))
})

test('BPM 文字里的「主要」：官方 `mostly {0}`', () => {
  const snapshot = { bpmMin: 60, bpmMax: 120, bpmCommon: 60 } as Parameters<typeof formatSongBpm>[0]
  inLanguage('en', () => assert.equal(formatSongBpm(snapshot), '60–120 (mostly 60)'))
  inLanguage('ja', () => assert.equal(formatSongBpm(snapshot), '60–120（最頻 60）'))
  inLanguage('ko', () => assert.equal(formatSongBpm(snapshot), '60–120(최다 60)'))
})

function map(mode: number, objects: string) {
  return parseBeatmap(`osu file format v14
[General]
Mode:${mode}
AudioFilename:audio.wav
[Metadata]
Title:33b
Artist:33b
Creator:33b
Version:Test
[Difficulty]
CircleSize:4
ApproachRate:9
OverallDifficulty:5
HPDrainRate:5
SliderMultiplier:1.4
SliderTickRate:1
[TimingPoints]
0,500,4,2,0,50,1,0
[HitObjects]
${objects}
`)
}

test('物件统计的标签：官方 `BeatmapStatisticStrings`（四个模式）；快照缓存之后切语言，读出来的文字也跟着变', () => {
  const osu = buildSongSelectDetails(map(0, '100,100,1000,1,0,0:0:0:0:'))
  const catchSnapshot = buildSongSelectDetails(map(2, '100,100,1000,1,0,0:0:0:0:'))
  const taiko = buildSongSelectDetails(map(1, '100,100,1000,1,0,0:0:0:0:'))
  const mania = buildSongSelectDetails(map(3, '64,192,1000,1,0,0:0:0:0:'))
  const labels = (snapshot: typeof osu): string[] => snapshot.objectStats.map((stat) => stat.label)
  inLanguage('en', () => {
    assert.deepEqual(labels(osu), ['Circles', 'Sliders', 'Spinners'])
    assert.deepEqual(labels(catchSnapshot), ['Fruits', 'Juice Streams', 'Banana Showers'])
    assert.deepEqual(labels(taiko), ['Hits', 'Drumrolls', 'Swells'])
    assert.deepEqual(labels(mania), ['Notes', 'Hold Notes'])
  })
  inLanguage('zh', () => assert.deepEqual(labels(osu), ['圆圈', '滑条', '转盘']))
  inLanguage('ja', () => {
    assert.ok(labels(osu).every((label) => JA_TEXT.test(label)))
    assert.notDeepEqual(labels(osu), ['圆圈', '滑条', '转盘'])
  })
  inLanguage('ko', () => assert.ok(labels(osu).every((label) => KO_TEXT.test(label))))
})

test('面板右键菜单：官方 `SongSelectStrings` 的英文值', () => {
  inLanguage('en', () => {
    assert.equal(PANEL_MENU_LABELS.expand, 'Expand')
    assert.equal(PANEL_MENU_LABELS.collapse, 'Collapse') // 49n：分组标题展开时的菜单项
    assert.equal(PANEL_MENU_LABELS.restoreAllHidden, 'Restore all hidden')
    assert.equal(PANEL_MENU_LABELS.play, 'Play')
    // 收藏集子菜单位置的收藏开关（官方英文在 osu-resources，无法核对，沿用本仓原有的「收藏」按钮文案）
    assert.equal(PANEL_MENU_LABELS.favourite, 'Add to favourites')
    assert.equal(PANEL_MENU_LABELS.unfavourite, 'Remove from favourites')
    assert.equal(PANEL_MENU_LABELS.markPlayed, 'Mark as played')
    assert.equal(PANEL_MENU_LABELS.markNotPlayed, 'Remove from played')
    assert.equal(PANEL_MENU_LABELS.clearScores, 'Clear all local scores')
    assert.equal(PANEL_MENU_LABELS.hide, 'Hide')
    assert.equal(PANEL_MENU_LABELS.delete, 'Delete')
    const labelsOf = (entries: ReturnType<typeof setPanelMenuEntries>): string[] => entries.flatMap((entry) => (entry.kind === 'item' ? [entry.label] : []))
    assert.deepEqual(labelsOf(setPanelMenuEntries({ expanded: false, hasHidden: true })), ['Expand', 'Restore all hidden', 'Delete'])
    assert.deepEqual(labelsOf(difficultyPanelMenuEntries({ favourited: false, played: false, canHide: true })), ['Play', 'Add to favourites', 'Mark as played', 'Clear all local scores', 'Hide'])
  })
  for (const language of ['ja', 'ko'] as const) {
    inLanguage(language, () => {
      for (const label of Object.values(PANEL_MENU_LABELS)) assert.notEqual(label, '', language)
      assert.notEqual(PANEL_MENU_LABELS.expand, 'Expand')
      assert.notEqual(PANEL_MENU_LABELS.collapse, 'Collapse')
      assert.notEqual(PANEL_MENU_LABELS.favourite, 'Add to favourites')
      assert.notEqual(PANEL_MENU_LABELS.unfavourite, 'Remove from favourites')
      assert.ok(!/[一-鿿]{4}/.test(PANEL_MENU_LABELS.clearScores) || language === 'ja', '不得是整句中文')
    })
  }
})

test('排行榜「Selected Mods」开关的文字：zh 也译了（59 顺带），与 ja / ko 一样不再是英文原文；en 保持官方原文', () => {
  inLanguage('en', () => assert.equal(t(SongSelectStrings.selectedMods), 'Selected Mods'))
  inLanguage('zh', () => assert.equal(t(SongSelectStrings.selectedMods), '已选 Mods'))
  inLanguage('ja', () => assert.ok(JA_TEXT.test(t(SongSelectStrings.selectedMods))))
  inLanguage('ko', () => assert.ok(KO_TEXT.test(t(SongSelectStrings.selectedMods))))
})

test('排序方向、分组标题：官方 `BeatmapCarouselFilterGroupingStrings`', () => {
  inLanguage('en', () => {
    assert.equal(sortDirectionLabel('title', false), 'Ascending')
    assert.equal(sortDirectionLabel('title', true), 'Descending')
    assert.equal(otherSymbolsGroupTitle(), 'Other')
    assert.equal(defineGroupAlphabetically('').label, 'Other')
    assert.equal(defineGroupAlphabetically('あ').label, 'Other')
  })
  inLanguage('zh', () => assert.equal(otherSymbolsGroupTitle(), '其他符号'))
  inLanguage('ja', () => assert.ok(JA_TEXT.test(otherSymbolsGroupTitle())))
  inLanguage('ko', () => assert.ok(KO_TEXT.test(otherSymbolsGroupTitle())))
})

function diffMeta(md5: string): StoredDifficultyMeta {
  return {
    difficultyFilename: md5,
    title: 'T',
    titleUnicode: 'T',
    artist: 'A',
    artistUnicode: 'A',
    creator: 'C',
    version: md5,
    tags: [],
    mode: 'osu',
    cs: 4,
    ar: 9,
    od: 5,
    hp: 5,
    bpmMin: 120,
    bpmMax: 120,
    lengthMs: 1000,
    starRating: 1,
    hasStoryboard: false,
    hasVideo: false,
    audioFilename: 'a.wav',
    previewTime: -1,
    backgroundFile: null,
    beatmapId: 0,
    beatmapSetId: 1,
    beatmapMd5: md5,
  }
}

function row(md5: string): SongSelectRow {
  const set: StoredBeatmapSetMeta = { id: md5, addedAt: 0, filename: `${md5}.osz`, contentHash: md5, sets: [] }
  return { set, diff: diffMeta(md5) }
}

const DAY = 86_400_000
const NOW = Date.parse('2026-09-14T12:00:00.000Z')

test('最近游玩分组：官方 Never / Today / Yesterday / Last week / Last month / {n} month(s) ago / Over 5 months ago', () => {
  const ages: Array<[string, number]> = [
    ['today', 0.5],
    ['yesterday', 1.5],
    ['lastweek', 5],
    ['lastmonth', 20],
    ['one', 45],
    ['two', 75],
    ['four', 145],
    ['over', 200],
  ]
  const rows = [...ages.map(([md5]) => row(md5)), row('never')]
  const lastPlayedMap = new Map(ages.map(([md5, days]) => [md5, NOW - days * DAY]))
  inLanguage('en', () => {
    const keys = groupRows(rows, 'lastPlayed', { lastPlayedMap, nowMs: NOW }).map((group) => group.title)
    assert.deepEqual(keys, ['Today', 'Yesterday', 'Last week', 'Last month', '1 month ago', '2 months ago', '4 months ago', 'Over 5 months ago', 'Never'])
  })
  inLanguage('ja', () => {
    const keys = groupRows(rows, 'lastPlayed', { lastPlayedMap, nowMs: NOW }).map((group) => group.title)
    assert.equal(keys.length, 9)
    assert.ok(keys.every((key) => JA_TEXT.test(key)), keys.join(' / '))
  })
  inLanguage('ko', () => {
    const keys = groupRows(rows, 'lastPlayed', { lastPlayedMap, nowMs: NOW }).map((group) => group.title)
    assert.ok(keys.every((key) => KO_TEXT.test(key)), keys.join(' / '))
  })
})

test('收藏分组：只有官方的 `Favourites` 一组（没收藏的不列出，293）', () => {
  const rows = [row('fav'), row('plain')]
  const favoriteKeys = new Set([favoriteKey(rows[0]!.set.id, rows[0]!.diff.difficultyFilename)])
  inLanguage('en', () => assert.deepEqual(groupRows(rows, 'favourites', { favoriteKeys }).map((group) => group.title), ['Favourites']))
  inLanguage('zh', () => assert.deepEqual(groupRows(rows, 'favourites', { favoriteKeys }).map((group) => group.title), ['收藏']))
  inLanguage('ja', () => assert.ok(groupRows(rows, 'favourites', { favoriteKeys }).every((group) => JA_TEXT.test(group.title))))
  inLanguage('ko', () => assert.ok(groupRows(rows, 'favourites', { favoriteKeys }).every((group) => KO_TEXT.test(group.title))))
})

test('星级范围的读屏值：官方 `NoLimit` / `Stars`', () => {
  inLanguage('en', () => {
    assert.equal(starRangeValueText({ lower: 3, upper: 10.1 }, 'upper'), 'No limit')
    assert.equal(starRangeValueText({ lower: 3, upper: 4.5 }, 'upper'), '4.5 stars')
    assert.equal(starRangeValueText({ lower: 1, upper: 4.5 }, 'lower'), '1 star')
    assert.equal(starRangeValueText({ lower: 0, upper: 4.5 }, 'lower'), '0 stars')
  })
  inLanguage('ja', () => assert.equal(starRangeValueText({ lower: 3, upper: 4.5 }, 'upper'), '星 4.5'))
  inLanguage('ko', () => assert.equal(starRangeValueText({ lower: 3, upper: 10.1 }, 'upper'), '제한 없음'))
})
