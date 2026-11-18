// 34b 第二修复轮：`lastplayed` 搜索键与 `lastPlayed` 排序——新建，不改 `songSelectFilter.test.mts`
// （已提交的既有 spec）。
//
// 出处：`osu.Game/Screens/Select/FilterQueryParser.cs`（`git show pinned-b11b274d:<path>`）
// `tryUpdateDateAgoRange`（578 行起）——`<`/`>` 在解析时被反转（"N 之前"是用户视角的"多久之前"，
// 落地成"晚于/早于截止时间"），`=`/`!=` 被显式拒绝。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSearchQuery, matchesCriteria, sortRows, groupRows, type SongSelectRow } from './songSelectFilter.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'

function makeDiff(overrides: Partial<StoredDifficultyMeta> = {}): StoredDifficultyMeta {
  return {
    difficultyFilename: 'diff.osu',
    title: 'Title',
    titleUnicode: 'Title',
    artist: 'Artist',
    artistUnicode: 'Artist',
    creator: 'Creator',
    version: 'Normal',
    tags: [],
    mode: 'osu',
    cs: 4,
    ar: 9,
    od: 8,
    hp: 5,
    bpmMin: 180,
    bpmMax: 180,
    lengthMs: 120_000,
    starRating: 5,
    hasStoryboard: false,
    hasVideo: false,
    audioFilename: 'audio.mp3',
    previewTime: -1,
    backgroundFile: null,
    beatmapId: -1,
    beatmapSetId: -1,
    beatmapMd5: 'hash',
    ...overrides,
  }
}

function makeSet(id: string, diffs: StoredDifficultyMeta[], addedAt = 0): StoredBeatmapSetMeta {
  return { id, addedAt, filename: `${id}.osz`, contentHash: id, sets: diffs }
}

function row(md5: string, overrides: Partial<StoredDifficultyMeta> = {}): SongSelectRow {
  return { set: makeSet(md5, []), diff: makeDiff({ beatmapMd5: md5, difficultyFilename: md5, ...overrides }) }
}

const NOW = Date.parse('2026-09-14T12:00:00.000Z')
const ONE_HOUR_AGO = NOW - 60 * 60 * 1000
const THREE_DAYS_AGO = NOW - 3 * 24 * 60 * 60 * 1000
const SIXTY_DAYS_AGO = NOW - 60 * 24 * 60 * 60 * 1000

test('lastplayed<1d：最近一小时内玩过的命中，60 天前玩过的不命中，从未玩过的不命中', () => {
  const criteria = parseSearchQuery('lastplayed<1d')
  const recentlyPlayed = row('recent')
  const longAgoPlayed = row('longago')
  const neverPlayed = row('never')
  const lastPlayedMap = new Map([
    ['recent', ONE_HOUR_AGO],
    ['longago', SIXTY_DAYS_AGO],
  ])
  const ctx = { lastPlayedMap }
  // 真实使用会传 `Date.now()`，这里用固定的 cutoff 复算等价断言：直接构造一个已知 cutoff 的 criteria
  // 而不是依赖 wall clock——把 `parseSearchQuery` 解析出的 cutoffMs 替换成基于 NOW 算出的值。
  const rebased = { ...criteria, lastPlayed: criteria.lastPlayed && { ...criteria.lastPlayed, cutoffMs: NOW - 86_400_000 } }
  assert.equal(matchesCriteria(recentlyPlayed, rebased, ctx), true, '一小时前玩过，应该命中 lastplayed<1d')
  assert.equal(matchesCriteria(longAgoPlayed, rebased, ctx), false, '60 天前玩过，不应该命中 lastplayed<1d')
  assert.equal(matchesCriteria(neverPlayed, rebased, ctx), false, '从未玩过，不应该命中 lastplayed<1d')
})

test('lastplayed>30d：只有很久以前玩过的（或从未玩过，官方同一个已知边界情形）命中', () => {
  const criteria = parseSearchQuery('lastplayed>30d')
  const rebased = { ...criteria, lastPlayed: criteria.lastPlayed && { ...criteria.lastPlayed, cutoffMs: NOW - 30 * 86_400_000 } }
  const recentlyPlayed = row('recent')
  const longAgoPlayed = row('longago')
  const ctx = { lastPlayedMap: new Map([['recent', ONE_HOUR_AGO], ['longago', SIXTY_DAYS_AGO]]) }
  assert.equal(matchesCriteria(recentlyPlayed, rebased, ctx), false)
  assert.equal(matchesCriteria(longAgoPlayed, rebased, ctx), true)
})

test('lastplayed 的 = 和 != 官方拒绝解析，退化成自由词（不产出 criteria.lastPlayed）', () => {
  const criteriaEq = parseSearchQuery('lastplayed=1d')
  assert.equal(criteriaEq.lastPlayed, undefined)
  assert.ok(criteriaEq.freeTerms.some((t) => t.includes('lastplayed')))

  const criteriaNeq = parseSearchQuery('lastplayed!=1d')
  assert.equal(criteriaNeq.lastPlayed, undefined)
})

test('lastplayed 认不出的时长写法退化成自由词，不静默产出一个错误的 filter', () => {
  const criteria = parseSearchQuery('lastplayed<garbage')
  assert.equal(criteria.lastPlayed, undefined)
  assert.ok(criteria.freeTerms.length > 0)
})

test('lastplayed<3d 支持组合单位（2d12h 之类）与裸数字（=天）', () => {
  const bareDays = parseSearchQuery('lastplayed<3')
  assert.ok(bareDays.lastPlayed)
  assert.equal(bareDays.lastPlayed!.op, 'gt') // < 被反转成 gt
  const combo = parseSearchQuery('lastplayed<1d12h')
  assert.ok(combo.lastPlayed)
})

test('拔线判别：不传 lastPlayedMap 时，lastplayed<Nd 应该把所有难度当成"从未玩过"（0），不能悄悄全部放行', () => {
  const criteria = parseSearchQuery('lastplayed<1d')
  const rebased = { ...criteria, lastPlayed: criteria.lastPlayed && { ...criteria.lastPlayed, cutoffMs: THREE_DAYS_AGO } }
  const someRow = row('whatever')
  assert.equal(matchesCriteria(someRow, rebased, {}), false, '没有 lastPlayedMap 时不应该命中"最近玩过"这类查询')
})

test('sortRows(lastPlayed)：官方顺序 = 最近游玩在前、从未玩过的排最后（43o D193：方向开关为假时即官方顺序）', () => {
  const rows = [row('never'), row('longago'), row('recent')]
  const lastPlayedMap = new Map([
    ['recent', ONE_HOUR_AGO],
    ['longago', SIXTY_DAYS_AGO],
  ])
  const sorted = sortRows(rows, 'lastPlayed', false, { lastPlayedMap, setsTogether: false })
  assert.deepEqual(
    sorted.map((r) => r.diff.beatmapMd5),
    ['recent', 'longago', 'never'],
  )
})

test('sortRows(lastPlayed) 方向开关为真：把官方顺序整体反过来，从未玩过的排最前', () => {
  const rows = [row('recent'), row('never'), row('longago')]
  const lastPlayedMap = new Map([
    ['recent', ONE_HOUR_AGO],
    ['longago', SIXTY_DAYS_AGO],
  ])
  const sorted = sortRows(rows, 'lastPlayed', true, { lastPlayedMap, setsTogether: false })
  assert.deepEqual(
    sorted.map((r) => r.diff.beatmapMd5),
    ['never', 'longago', 'recent'],
  )
})

// ---- 34b 第三修复轮：`GroupMode.LastPlayed` 分组——对齐官方 `defineGroupByDate`
// （`osu.Game/Screens/Select/BeatmapCarouselFilterGrouping.cs:287-309`）的桶边界。 ----------------

test('groupRows(lastPlayed)：今天/昨天/上周/上个月/N 个月前/5 个月以前/从未游玩，按由近到远排列', () => {
  const TODAY = NOW - 12 * 60 * 60 * 1000 // < 1 天
  const YESTERDAY = NOW - 1.5 * 24 * 60 * 60 * 1000 // < 2 天，>= 1 天
  const LAST_WEEK = NOW - 5 * 24 * 60 * 60 * 1000 // < 7 天，>= 2 天
  const LAST_MONTH = NOW - 20 * 24 * 60 * 60 * 1000 // < 30 天，>= 7 天
  const ONE_MONTH_AGO = NOW - 45 * 24 * 60 * 60 * 1000 // < 60 天，>= 30 天 → "1 个月前"
  const FOUR_MONTHS_AGO = NOW - 145 * 24 * 60 * 60 * 1000 // < 150 天，>= 120 天 → "4 个月前"
  const OVER_FIVE_MONTHS_AGO = NOW - 200 * 24 * 60 * 60 * 1000 // >= 150 天 → "5 个月以前"

  const rows = [
    row('today', {}),
    row('yesterday'),
    row('lastweek'),
    row('lastmonth'),
    row('onemonthago'),
    row('fourmonthsago'),
    row('overfivemonthsago'),
    row('never'),
  ]
  const lastPlayedMap = new Map([
    ['today', TODAY],
    ['yesterday', YESTERDAY],
    ['lastweek', LAST_WEEK],
    ['lastmonth', LAST_MONTH],
    ['onemonthago', ONE_MONTH_AGO],
    ['fourmonthsago', FOUR_MONTHS_AGO],
    ['overfivemonthsago', OVER_FIVE_MONTHS_AGO],
  ])

  const groups = groupRows(rows, 'lastPlayed', { lastPlayedMap, nowMs: NOW })
  assert.deepEqual(
    groups.map((g) => g.title),
    ['今天', '昨天', '上周', '上个月', '1 个月前', '4 个月前', '5 个月以前', '从未游玩'],
  )
  assert.deepEqual(groups.map((g) => g.rows.length), [1, 1, 1, 1, 1, 1, 1, 1])
  // "从未游玩" 必须排在最后（对齐官方 `int.MaxValue`），不是随便挤在中间的一个桶。
  assert.equal(groups.at(-1)!.key, 'date:never')
  assert.equal(groups.at(-1)!.title, '从未游玩')
  assert.equal(groups.at(-1)!.rows[0].diff.beatmapMd5, 'never')
})

test('groupRows(lastPlayed)：同一天玩过的多份谱面落进同一个桶', () => {
  const rows = [row('a'), row('b')]
  const lastPlayedMap = new Map([
    ['a', NOW - 60 * 60 * 1000],
    ['b', NOW - 2 * 60 * 60 * 1000],
  ])
  const groups = groupRows(rows, 'lastPlayed', { lastPlayedMap, nowMs: NOW })
  assert.deepEqual(groups.map((g) => g.title), ['今天'])
  assert.equal(groups[0].rows.length, 2)
})

test('groupRows(lastPlayed)：不传 lastPlayedMap 时全部落进"从未游玩"，不能悄悄当成"今天"', () => {
  const rows = [row('a'), row('b')]
  const groups = groupRows(rows, 'lastPlayed', { nowMs: NOW })
  assert.deepEqual(groups.map((g) => g.title), ['从未游玩'])
  assert.equal(groups[0].rows.length, 2)
})
