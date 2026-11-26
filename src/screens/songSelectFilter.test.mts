import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseSearchQuery,
  matchesCriteria,
  filterRows,
  sortRows,
  groupRows,
  flattenLibrary,
  favoriteKey,
  effectiveDescending,
  sortDirectionLabel,
  SORT_OFFICIAL_DESCENDING,
  GROUP_MODES,
  isGroupMode,
  type GroupMode,
  type SongSelectRow,
  type SortMode,
} from './songSelectFilter.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import { starRangeFilter } from './songSelectStarRange.ts'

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

test('flattenLibrary 把谱面集展开成 set+diff 行，保持顺序', () => {
  const setA = makeSet('a', [makeDiff({ difficultyFilename: 'a1' }), makeDiff({ difficultyFilename: 'a2' })])
  const setB = makeSet('b', [makeDiff({ difficultyFilename: 'b1' })])
  const rows = flattenLibrary([setA, setB])
  assert.deepEqual(
    rows.map((r) => r.diff.difficultyFilename),
    ['a1', 'a2', 'b1'],
  )
})

test('parseSearchQuery: star>5 排除 4.99、包含 5.01（容差 0，边界精确）', () => {
  const row5_01: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ starRating: 5.01 }) }
  const row4_99: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ starRating: 4.99 }) }
  const criteria = parseSearchQuery('star>5')
  assert.equal(matchesCriteria(row5_01, criteria), true)
  assert.equal(matchesCriteria(row4_99, criteria), false)
})

test('parseSearchQuery: ar<=9 容差 0.05——上界放宽到 9.05 但**取不到 9.05 本身**（开区间）', () => {
  // 官方 `tryUpdateCriteriaRange` 把容差加宽进 Max，但 `IsUpperInclusive` **只在容差为 0 时**
  // 才置 true（`OptionalRange<T>` 默认 false）⇒ 容差 0.05 的键在边界上是开区间。
  // ⚠️ 这条断言此前写成「9.05 命中」，把一处与官方相反的边界语义锁成了"预期"。
  const criteria = parseSearchQuery('ar<=9')
  const row9_04: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ ar: 9.04 }) }
  const row9_05: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ ar: 9.05 }) }
  assert.equal(matchesCriteria(row9_04, criteria), true, '9.04 在放宽后的上界之内，应命中')
  assert.equal(matchesCriteria(row9_05, criteria), false, '9.05 正好是上界，开区间取不到')
})

test('parseSearchQuery: star>=5 容差为 0——边界是闭的，5 命中', () => {
  // 与上一条互为对照：容差为 0 时官方**才**把 inclusive 置 true。
  const criteria = parseSearchQuery('star>=5')
  const row5: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ starRating: 5 }) }
  assert.equal(matchesCriteria(row5, criteria), true)
})

test('parseSearchQuery: length>=2m 的容差是半分钟——官方 minScale/2，不是 0', () => {
  // 官方 `tryUpdateLengthRange` 末尾传的是 `minScale / 2.0`：以分钟为最小单位时容差 30000ms。
  // 写死 0 会把官方收得进来的谱面静默筛掉。区间下界 = 120000 − 30000 = 90000（gte 容差非 0，不写闭合）。
  const criteria = parseSearchQuery('length>=2m')
  assert.equal(criteria.length?.min, 90_000)
  assert.equal(criteria.length?.lowerInclusive, false)
})

test('parseSearchQuery: length>=120s 的容差是半秒——最小单位变了容差跟着变', () => {
  // 120000 − 500 = 119500 作为下界。
  const criteria = parseSearchQuery('length>=120s')
  assert.equal(criteria.length?.min, 119_500)
})

test('parseSearchQuery: creator:Nova 与自由词组合，两者都要满足', () => {
  const criteria = parseSearchQuery('star>3 creator:Nova hello')
  // 新结构（D200）：star 是区间，>3 写下界 min=3（容差 0，double 重载 :357-359 不写闭合）。
  assert.equal(criteria.star?.min, 3)
  assert.equal(criteria.star?.max, undefined)
  assert.equal(criteria.star?.lowerInclusive, false)
  assert.equal(criteria.creator?.term, 'Nova')
  assert.deepEqual(criteria.freeTerms, ['hello'])

  const match: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ starRating: 4, creator: 'Nova', title: 'hello world' }) }
  const noMatchCreator: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ starRating: 4, creator: 'Someone', title: 'hello world' }) }
  const noMatchFreeTerm: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ starRating: 4, creator: 'Nova', title: 'nothing' }) }
  assert.equal(matchesCriteria(match, criteria), true)
  assert.equal(matchesCriteria(noMatchCreator, criteria), false)
  assert.equal(matchesCriteria(noMatchFreeTerm, criteria), false)
})

test('parseSearchQuery: creator!=Nova 排除精确匹配的项', () => {
  const criteria = parseSearchQuery('creator!=Nova')
  const rowNova: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ creator: 'Nova' }) }
  const rowOther: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ creator: 'Someone' }) }
  assert.equal(matchesCriteria(rowNova, criteria), false)
  assert.equal(matchesCriteria(rowOther, criteria), true)
})

test('parseSearchQuery: length 支持单位换算（m/s/ms），length>=2m 匹配 130s 的谱面', () => {
  const criteria = parseSearchQuery('length>=2m')
  // 下界 = 120000 − 30000。130s = 130000 ≥ 90000，命中。
  assert.equal(criteria.length?.min, 90_000)
  const row: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ lengthMs: 130_000 }) }
  assert.equal(matchesCriteria(row, criteria), true)
})

test('parseSearchQuery: 未知键原样退回自由词，不静默丢弃', () => {
  const criteria = parseSearchQuery('unknownkey:value')
  assert.deepEqual(criteria.freeTerms, ['unknownkey:value'])
})

test('自由词匹配 Title/Artist/Creator/Tags 任一子串，大小写不敏感', () => {
  const row: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ artist: 'Foo Bar', title: 'Baz' }) }
  assert.equal(matchesCriteria(row, parseSearchQuery('foo')), true)
  assert.equal(matchesCriteria(row, parseSearchQuery('BAZ')), true)
  assert.equal(matchesCriteria(row, parseSearchQuery('nope')), false)
})

test('mode 筛选按 diff.mode 精确匹配', () => {
  const rowOsu: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ mode: 'osu' }) }
  const rowTaiko: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ mode: 'taiko' }) }
  const criteria = { freeTerms: [], mode: 'taiko' as const }
  assert.equal(matchesCriteria(rowOsu, criteria), false)
  assert.equal(matchesCriteria(rowTaiko, criteria), true)
})

test('sortRows 按 artist 升序，且对同 key 的元素保持原始相对顺序（稳定排序）', () => {
  const rows: SongSelectRow[] = [
    { set: makeSet('s', []), diff: makeDiff({ artist: 'B', difficultyFilename: 'first-b' }) },
    { set: makeSet('s', []), diff: makeDiff({ artist: 'A', difficultyFilename: 'a' }) },
    { set: makeSet('s', []), diff: makeDiff({ artist: 'B', difficultyFilename: 'second-b' }) },
  ]
  const sorted = sortRows(rows, 'artist', false, { setsTogether: false })
  assert.deepEqual(
    sorted.map((r) => r.diff.difficultyFilename),
    ['a', 'first-b', 'second-b'],
  )
})

test('sortRows reversed 反转顺序（按难度排序：星级升序为官方顺序，方向开关整体反过来）', () => {
  const rows: SongSelectRow[] = [
    { set: makeSet('s', []), diff: makeDiff({ starRating: 1 }) },
    { set: makeSet('s', []), diff: makeDiff({ starRating: 5 }) },
    { set: makeSet('s', []), diff: makeDiff({ starRating: 3 }) },
  ]
  const sorted = sortRows(rows, 'difficulty', true, { setsTogether: false })
  assert.deepEqual(sorted.map((r) => r.diff.starRating), [5, 3, 1])
})

// ---- 方向按钮的文字要说实话（leader 裁定 2026-10-16，2b 中途审排序方向标签）----------------------------------
// 每个 SortMode × 开关两态：`effectiveDescending` 与 `sortDirectionLabel` 必须和 `sortRows` 的**实际顺序**一致。
// 做法：三个集合（不成组与成组各一遍；成组时每个集合一个难度，集合聚合值就是这个难度的值），每个键的取值严格递增，
// 排出来的取值序列若递增 ⇒ 实际升序，递减 ⇒ 实际降序；标签读到的方向必须等于它。

const SORT_MODES: readonly SortMode[] = ['artist', 'creator', 'bpm', 'dateAdded', 'difficulty', 'length', 'source', 'title', 'lastPlayed']

/** 三个集合，按 `mode` 的键严格递增：返回 [集合 A, B, C]（A 的键最小）与读出某一行的键值的函数、以及 lastPlayed 表。 */
function increasingLibrary(mode: SortMode): { sets: StoredBeatmapSetMeta[]; keyOf: (row: SongSelectRow) => number | string; lastPlayedMap: Map<string, number> } {
  const lastPlayedMap = new Map<string, number>()
  const letters = ['a', 'b', 'c']
  const sets = letters.map((letter, i) => {
    const over: Partial<StoredDifficultyMeta> = { beatmapMd5: `md5-${letter}` }
    if (mode === 'artist') over.artist = `Artist ${letter}`
    if (mode === 'creator') over.creator = `Creator ${letter}`
    if (mode === 'title') over.title = `Title ${letter}`
    if (mode === 'source') over.source = `Source ${letter}`
    if (mode === 'bpm') over.bpmMax = 100 + 50 * i
    if (mode === 'difficulty') over.starRating = 1 + i
    if (mode === 'length') over.lengthMs = 60_000 + 30_000 * i
    if (mode === 'lastPlayed') lastPlayedMap.set(`md5-${letter}`, 1_700_000_000_000 + i * 86_400_000)
    return makeSet(`set-${letter}`, [makeDiff({ difficultyFilename: `${letter}.osu`, ...over })], mode === 'dateAdded' ? 1000 * (i + 1) : 0)
  })
  const keyOf = (row: SongSelectRow): number | string => {
    switch (mode) {
      case 'artist': return row.diff.artist
      case 'creator': return row.diff.creator
      case 'title': return row.diff.title
      case 'source': return row.diff.source ?? ''
      case 'bpm': return row.diff.bpmMax
      case 'difficulty': return row.diff.starRating
      case 'length': return row.diff.lengthMs
      case 'dateAdded': return row.set.addedAt
      case 'lastPlayed': return lastPlayedMap.get(row.diff.beatmapMd5) ?? -1
    }
  }
  return { sets, keyOf, lastPlayedMap }
}

for (const mode of SORT_MODES) {
  for (const reversed of [false, true]) {
    for (const together of [false, true]) {
      test(`方向按钮：${mode} 反转=${reversed} 成组=${together}：标签、effectiveDescending 与实际顺序一致`, () => {
        const { sets, keyOf, lastPlayedMap } = increasingLibrary(mode)
        const sorted = sortRows(flattenLibrary(sets), mode, reversed, { setsTogether: together, lastPlayedMap })
        const keys = sorted.map(keyOf)
        const ascending = keys.every((k, i) => i === 0 || k > keys[i - 1]!)
        const descending = keys.every((k, i) => i === 0 || k < keys[i - 1]!)
        assert.ok(ascending !== descending, `前提：夹具的键严格单调，排出来不是升序就是降序：${keys.join(',')}`)
        assert.equal(effectiveDescending(mode, reversed), descending, `${mode} 反转=${reversed}：effectiveDescending 要等于实际方向（键序 ${keys.join(',')}）`)
        assert.equal(sortDirectionLabel(mode, reversed), descending ? '降序' : '升序', `${mode} 反转=${reversed}：按钮文字要等于实际方向`)
      })
    }
  }
}

test('方向按钮：官方方向表只有添加日期与最近游玩是降序，默认（不反转）时读「降序」（箭头朝下）；其余键默认读「升序」（箭头朝上）', () => {
  assert.deepEqual(
    SORT_MODES.filter((m) => SORT_OFFICIAL_DESCENDING[m]),
    ['dateAdded', 'lastPlayed'],
  )
  for (const mode of SORT_MODES) {
    const official = mode === 'dateAdded' || mode === 'lastPlayed'
    assert.equal(sortDirectionLabel(mode, false), official ? '降序' : '升序', `${mode} 默认`)
    assert.equal(sortDirectionLabel(mode, true), official ? '升序' : '降序', `${mode} 点一下后`)
  }
})

test('groupRows(none) 返回单一桶', () => {
  const rows: SongSelectRow[] = [{ set: makeSet('s', []), diff: makeDiff() }]
  const groups = groupRows(rows, 'none')
  assert.equal(groups.length, 1)
  assert.equal(groups[0].rows.length, 1)
})

// 340 第 5 项：照官方 `defineGroupByStars`（`osu.Game/Screens/Select/BeatmapCarouselFilterGrouping.cs:369-382`）：
// `starInt = (int)stars`（截断，不四舍五入）；0 → 「低于 1 星」（order 0）；1–14 → 「N 星」（order N）；≥15 → 「15 星以上」（order 15）。
// 原值 → 新值（换掉的旧用例「groupRows(difficulty) 按官方星级色带边界分桶」）：输入 0.5 / 1.3 / 7，期望键 `'0.0-1.25'`、`'1.25-2.0'`、`'6.5+'`（六档区间）
// → 输入 0 … 15.7（十个难度），期望键 `'0'` … `'15'`（整数星，计数与标题同步断言）。理由：官方按 `(int)stars` 整数星分组（`BeatmapCarouselFilterGrouping.cs:369-382`），
// 旧区间边界不是官方的，旧用例锁住的是本仓自造的分界。
test('groupRows(difficulty) 照官方 defineGroupByStars：(int) 截断；0 → 低于 1 星；1–14 → N 星；≥15 → 15 星以上', () => {
  const stars = [0, 0.5, 0.99, 1, 1.99, 2.7, 6.5, 14.99, 15, 15.7]
  const rows: SongSelectRow[] = stars.map((starRating) => ({ set: makeSet('s', []), diff: makeDiff({ starRating }) }))
  const groups = groupRows(rows, 'difficulty')
  assert.deepEqual(
    groups.map((g) => g.key),
    ['0', '1', '2', '6', '14', '15'],
  )
  assert.deepEqual(
    groups.map((g) => g.rows.length),
    [3, 2, 1, 1, 1, 2],
  )
  assert.deepEqual(
    groups.map((g) => g.title),
    ['低于 1 星', '1 星', '2 星', '6 星', '14 星', '15 星以上'],
  )
})

// 官方 `GroupMode.Favourites` 只有一个「Favourites」组，不是收藏的不列出（`BeatmapCarouselFilterGrouping.cs:232-235`、`:477-482`
// `defineGroupByFavourites` 对非收藏返回空）。数据源是本地收藏库（难度级键，`songSelectFavorites.ts`）。
test('groupRows(favourites)：只出一个「收藏」组，只含收藏的行（保持传入顺序），没收藏的不列出', () => {
  const rows: SongSelectRow[] = [
    { set: makeSet('s', []), diff: makeDiff({ difficultyFilename: 'fav-b' }) },
    { set: makeSet('s', []), diff: makeDiff({ difficultyFilename: 'nofav' }) },
    { set: makeSet('t', []), diff: makeDiff({ difficultyFilename: 'fav-a' }) },
  ]
  const groups = groupRows(rows, 'favourites', { favoriteKeys: new Set([favoriteKey('s', 'fav-b'), favoriteKey('t', 'fav-a')]) })
  assert.deepEqual(
    groups.map((g) => ({ key: g.key, title: g.title, rows: g.rows.map((r) => r.diff.difficultyFilename) })),
    [{ key: 'fav:yes', title: '收藏', rows: ['fav-b', 'fav-a'] }],
  )
})

test('groupRows(favourites)：一个收藏也没有（或没传收藏集合）时没有任何组，列表为空', () => {
  const rows: SongSelectRow[] = [{ set: makeSet('s', []), diff: makeDiff({ difficultyFilename: 'nofav' }) }]
  assert.deepEqual(groupRows(rows, 'favourites', { favoriteKeys: new Set() }), [])
  assert.deepEqual(groupRows(rows, 'favourites'), [])
})

// 51 R2 P2-46：「来源」「添加日期」两种分组（官方 `BeatmapCarouselFilterGrouping.cs:185-186`、`:214-215`）。
test('groupRows(source)：按集合的 Source 分组，空来源落进「无来源」（官方 Unsourced）且排在有来源的桶之后（官方 defineGroupBySource，order 0 / 1）', () => {
  const setA = makeSet('a', [makeDiff({ difficultyFilename: 'a1', source: 'Touhou' }), makeDiff({ difficultyFilename: 'a2', source: 'ignored: set metadata is the first difficulty' })])
  const setB = makeSet('b', [makeDiff({ difficultyFilename: 'b1', source: 'Anime' })])
  const setC = makeSet('c', [makeDiff({ difficultyFilename: 'c1' })]) // 旧记录没有 source 字段
  const groups = groupRows(flattenLibrary([setC, setA, setB]), 'source')
  assert.deepEqual(groups.map((g) => g.title), ['Anime', 'Touhou', '无来源'])
  assert.deepEqual(groups.map((g) => g.rows.map((r) => r.diff.difficultyFilename)), [['b1'], ['a1', 'a2'], ['c1']])
})

test('groupRows(dateAdded)：按集合的添加时间分桶，边界与「最近游玩」分组同一份（官方 defineGroupByDate），没有「从未」一支', () => {
  const NOW = Date.parse('2026-09-14T12:00:00.000Z')
  const day = 86_400_000
  const rows = flattenLibrary([
    makeSet('old', [makeDiff({ difficultyFilename: 'old' })], NOW - 200 * day),
    makeSet('today', [makeDiff({ difficultyFilename: 'today' })], NOW - 12 * 60 * 60 * 1000),
    makeSet('week', [makeDiff({ difficultyFilename: 'week' })], NOW - 5 * day),
    makeSet('month1', [makeDiff({ difficultyFilename: 'month1' })], NOW - 45 * day),
  ])
  const groups = groupRows(rows, 'dateAdded', { nowMs: NOW })
  assert.deepEqual(groups.map((g) => g.title), ['今天', '上周', '1 个月前', '5 个月以前'])
  assert.deepEqual(groups.map((g) => g.rows[0].diff.difficultyFilename), ['today', 'week', 'month1', 'old'])
})

test('GROUP_MODES 含 source 与 dateAdded，设置里存的字符串能被 isGroupMode 认出来', () => {
  for (const mode of ['source', 'dateAdded']) {
    assert.ok(GROUP_MODES.includes(mode as GroupMode), mode)
    assert.equal(isGroupMode(mode), true, mode)
  }
})

test('filterRows 是 matchesCriteria 在数组上的直接应用', () => {
  const rows: SongSelectRow[] = [
    { set: makeSet('s', []), diff: makeDiff({ starRating: 1 }) },
    { set: makeSet('s', []), diff: makeDiff({ starRating: 9 }) },
  ]
  const result = filterRows(rows, parseSearchQuery('star>5'))
  assert.equal(result.length, 1)
  assert.equal(result[0].diff.starRating, 9)
})

// ---------------------------------------------------------------------------------------------
// 34d 第一阶段 D200：同一个数值键写两次，合成一个区间（官方 FilterQueryParser.cs:281-379 三个重载）。
// 旧实现 parseSearchQuery 每个键只存一个 {op,value}，后一个覆盖前一个（DEBTS D200）。
// 用例取非边界值：边界的开闭另有单测（见 "star>5 边界"），这里只钉住「两个条件都生效」。
// ---------------------------------------------------------------------------------------------

function starRow(starRating: number): SongSelectRow {
  return { set: makeSet('s', []), diff: makeDiff({ starRating }) }
}

test('D200: star>2.5 star<5 合成为区间 (2.5, 5)，两个条件都生效（官方 FilterQueryParser.cs:357-369 Greater + Less 各写一端）', () => {
  const criteria = parseSearchQuery('star>2.5 star<5')
  assert.equal(matchesCriteria(starRow(2.7), criteria), true, '区间内的 2.7 应命中')
  assert.equal(matchesCriteria(starRow(1), criteria), false, '低于下界的 1 不应命中（旧实现 star<5 覆盖 star>2.5，此处误命中）')
  assert.equal(matchesCriteria(starRow(6), criteria), false, '高于上界的 6 不应命中')
})

test('D200: ar>=8 ar<=9.5 合成区间，两个条件都生效（float 重载 :305-315）', () => {
  const criteria = parseSearchQuery('ar>=8 ar<=9.5')
  const row = (ar: number): SongSelectRow => ({ set: makeSet('s', []), diff: makeDiff({ ar }) })
  assert.equal(matchesCriteria(row(9), criteria), true, '区间内的 9 应命中')
  assert.equal(matchesCriteria(row(7), criteria), false, '低于下界的 7 不应命中（旧实现误命中）')
  assert.equal(matchesCriteria(row(10), criteria), false, '高于上界的 10 不应命中')
})

test('D200: star=5 之后再 star>3 → 区间 [3,5] 闭：= 写的两端闭合标志保留，> 只改下界的值（FilterQueryParser.cs:294-299 与 :357-359）', () => {
  // 官方 star=5：Min=Max=5，tol 0 ⇒ 两端闭（:294-299）。随后 star>3：只改 Min=3（:357-359），不清 IsLowerInclusive。
  // 结果 [3,5]（两端闭）：3 命中、5 命中、6 不命中。
  const criteria = parseSearchQuery('star=5 star>3')
  assert.equal(matchesCriteria(starRow(3), criteria), true, '官方 > 不清 lowerInclusive，下界 3 本身命中')
  assert.equal(matchesCriteria(starRow(4), criteria), true, '4 在 [3,5] 内')
  assert.equal(matchesCriteria(starRow(5), criteria), true, '上界 5 闭，命中')
  assert.equal(matchesCriteria(starRow(6), criteria), false, '6 高于上界 5')
})

test('D200: star!=5 之后再接 star>3 → 区间 [3,5]：官方 gt 把 InvertRange 清为 false（:339），但 != 写的 Max=5 与闭合标志保留', () => {
  // 官方 star!=5：InvertRange=true，Min=Max=5，两端闭（:346-348 goto Equal，:294-299）。
  // 随后 star>3：先 InvertRange=false（:339），Min=3（:357-359）。Max=5 与两端闭合标志保留。
  // 结果：[3,5] 非反转。所以 5 命中（与"≠5"的直觉相反，是官方行为）、6 不命中、2 不命中。
  const criteria = parseSearchQuery('star!=5 star>3')
  assert.equal(matchesCriteria(starRow(4), criteria), true, '4 在 [3,5] 内')
  assert.equal(matchesCriteria(starRow(5), criteria), true, '官方行为：!=5 之后的上界 5 保留且闭，5 命中')
  assert.equal(matchesCriteria(starRow(6), criteria), false, '6 高于上界 5')
  assert.equal(matchesCriteria(starRow(2), criteria), false, '2 低于下界 3')
})

// 49r：star 关键字区间比较的是星级向下取两位小数后的值（官方 BeatmapCarouselFilterMatching.cs:81，FloorToDecimalDigits(2)）；
// 星级范围滑块 userStar 照旧比原值（:143）。解析与容差不变（FilterQueryParser.cs star 的容差为 0）。
test('49r: star=5.5 命中星级 5.509（向下取两位为 5.50，等于 5.5）', () => {
  assert.equal(matchesCriteria(starRow(5.509), parseSearchQuery('star=5.5')), true)
})

test('49r: star>5.5 不命中星级 5.509（向下取两位为 5.50，不大于 5.5）', () => {
  assert.equal(matchesCriteria(starRow(5.509), parseSearchQuery('star>5.5')), false)
})

test('49r: star<=5.5 命中星级 5.509（向下取两位为 5.50，闭区间上界命中）', () => {
  assert.equal(matchesCriteria(starRow(5.509), parseSearchQuery('star<=5.5')), true)
})

test('49r: 星级恰为 5.5 时，star=5.5 / star>5.5 / star<=5.5 的结果与取整前一致', () => {
  const row = starRow(5.5)
  assert.equal(matchesCriteria(row, parseSearchQuery('star=5.5')), true)
  assert.equal(matchesCriteria(row, parseSearchQuery('star>5.5')), false)
  assert.equal(matchesCriteria(row, parseSearchQuery('star<=5.5')), true)
})

test('49r: 星级范围滑块仍比原值（官方 :143）：上限 5.5 时星级 5.509 不命中，原值 5.5 命中', () => {
  const criteria = parseSearchQuery('')
  criteria.userStar = starRangeFilter({ lower: 0, upper: 5.5 })
  assert.equal(matchesCriteria(starRow(5.509), criteria), false, '原值 5.509 超出上限 5.5（若滑块也取整成 5.50 就会误命中）')
  assert.equal(matchesCriteria(starRow(5.5), criteria), true, '原值 5.5 在闭区间上界上')
})

// ---------------------------------------------------------------------------------------------
// 34d 第一阶段：方括号难度名（官方 FilterCriteria.cs:84-92 SearchText 的方括号正则；夹具取自
// osu.Game.Tests/NonVisual/Filtering/FilterQueryParserTest.cs:479-531 TestDifficultySearch）。
// 方括号前必须是串首或空白；方括号内容只匹配难度名（子串，忽略大小写）；方括号之外的文本仍是自由词。
// ---------------------------------------------------------------------------------------------

function diffNamed(version: string, title = 'Some Song'): SongSelectRow {
  return { set: makeSet('s', []), diff: makeDiff({ version, title }) }
}

test('方括号：Artist - Title [Insane] 读出难度名 Insane，并把 "Artist - Title" 当作自由词（故事 203）', () => {
  const criteria = parseSearchQuery('Artist - Title [Insane]')
  assert.equal(criteria.diff?.term, 'Insane')
  assert.deepEqual(criteria.freeTerms, ['Artist', '-', 'Title'])
})

test('方括号覆盖 diff: 键（官方 SearchText 最后赋值 DifficultyName，FilterCriteria.cs:86-89）', () => {
  const criteria = parseSearchQuery('diff:Normal [Insane]')
  assert.equal(criteria.diff?.term, 'Insane')
})

// 官方 TestDifficultySearch（FilterQueryParserTest.cs:482-531）：夹具是官方那 7 个谱面（标题，难度名），下标 0–6 照官方顺序，
// 期望是可见下标的数组，与官方逐字相同；19 个用例全在这张表里，顺序同官方（:482-500）。
const OFFICIAL_DIFFICULTY_FIXTURE: ReadonlyArray<readonly [title: string, difficultyName: string]> = [
  ['Title1', 'Diff1'],
  ['Title1', 'Diff2'],
  ['My[Favourite]Song', 'Expert'],
  ['Title', 'My Favourite Diff'],
  ['Another One', 'diff ]with [[ brackets]]]'],
  ['Diff in title', 'a'],
  ['a', 'Diff in diff'],
]

const OFFICIAL_DIFFICULTY_VECTORS: ReadonlyArray<readonly [query: string, expected: readonly number[]]> = [
  ['[1]', [0]],
  ['[1', [0]],
  ['My[Favourite', [2]],
  ['My[Favourite]', [2]],
  ['My[Favourite]Song', [2]],
  ['Favourite]', [2]],
  ['[Diff', [0, 1, 3, 4, 6]],
  ['[Diff]', [0, 1, 3, 4, 6]],
  ['[Favourite]', [3]],
  ['Title1 [Diff]', [0, 1]],
  ['Title1[Diff]', []],
  ['[diff ]with]', [4]],
  ['[diff ]with [[ brackets]]]]', [4]],
  ['[Diff in title]', []],
  ['[Diff in diff]', [6]],
  ['diff=Diff', [0, 1, 3, 4, 6]],
  ['diff=Diff1', [0]],
  ['diff="Diff"', [3, 4, 6]],
  ['diff=!"Diff"', []],
]

/** 官方 `CarouselBeatmap` 夹具的一行（FilterQueryParserTest.cs:512-518）：只设 Title 与 DifficultyName，其余文本字段留空。 */
function officialFixtureRow(title: string, difficultyName: string): SongSelectRow {
  return { set: makeSet('s', []), diff: makeDiff({ title, titleUnicode: '', artist: '', artistUnicode: '', creator: '', version: difficultyName }) }
}

for (const [query, expected] of OFFICIAL_DIFFICULTY_VECTORS) {
  test(`官方 TestDifficultySearch "${query}" ⇒ 可见下标 ${JSON.stringify(expected)}（FilterQueryParserTest.cs:482-500）`, () => {
    const rows = OFFICIAL_DIFFICULTY_FIXTURE.map(([title, name]) => officialFixtureRow(title, name))
    const criteria = parseSearchQuery(query)
    const visible = rows.flatMap((row, i) => (matchesCriteria(row, criteria) ? [i] : []))
    assert.deepEqual(visible, [...expected], query)
  })
}

// ---------------------------------------------------------------------------------------------
// 34d 第一阶段：mania 键数 keys 与长条 ln（官方 ManiaFilterCriteria.cs:36-100；测试向量取自
// osu.Game.Rulesets.Mania.Tests/ManiaFilterCriteriaTest.cs，只移植不依赖模组的用例，依赖模组的见报告）。
// keyCount 与 longNotePercent 在导入时算好写进 DifficultyMeta（brief 第 3 条）；本仓 keyCount 无模组。
// 只作用于 mania 谱面：非 mania 谱面在 keys/ln 条件存在时不命中（官方 ln 对转谱恒不命中，:31；keys 在非
// mania 筛选下官方不生效，本仓无法对非 mania 谱面算键数，统一不命中，见报告）。
// ---------------------------------------------------------------------------------------------

function maniaRow(keyCount: number, longNotePercent = 0): SongSelectRow {
  return { set: makeSet('s', []), diff: makeDiff({ mode: 'mania', cs: keyCount, keyCount, longNotePercent }) }
}

test('keys=1 只命中 1 键（官方 TestKeysEqualSingleValue :17-40）', () => {
  const criteria = parseSearchQuery('keys=1')
  assert.equal(matchesCriteria(maniaRow(1), criteria), true)
  assert.equal(matchesCriteria(maniaRow(2), criteria), false)
  assert.equal(matchesCriteria(maniaRow(3), criteria), false)
})

test('keys=1,3,5,7 逗号列表取并集（官方 TestKeysEqualMultipleValues :43-67）', () => {
  const criteria = parseSearchQuery('keys=1,3,5,7')
  assert.equal(matchesCriteria(maniaRow(1), criteria), true)
  assert.equal(matchesCriteria(maniaRow(2), criteria), false)
  assert.equal(matchesCriteria(maniaRow(3), criteria), true, '逗号列表里的 3 也命中（旧实现只取第一个会漏掉）')
  assert.equal(matchesCriteria(maniaRow(4), criteria), false)
})

test('keys!=1 排除 1 键（官方 TestKeysNotEqualSingleValue :69-93）', () => {
  const criteria = parseSearchQuery('keys!=1')
  assert.equal(matchesCriteria(maniaRow(1), criteria), false)
  assert.equal(matchesCriteria(maniaRow(2), criteria), true)
})

test('keys!=1,3,5,7 排除列表里的每个键数（官方 TestKeysNotEqualMultipleValues :95-110，前三段不带模组）', () => {
  // 第四段（:112-117）带 ManiaModKey1，不移植：spec Q39 定了键位 mod 只对转谱生效，本仓没有这条路径。
  const criteria = parseSearchQuery('keys!=1,3,5,7')
  assert.equal(matchesCriteria(maniaRow(1), criteria), false)
  assert.equal(matchesCriteria(maniaRow(2), criteria), true)
  assert.equal(matchesCriteria(maniaRow(3), criteria), false)
})

test('keys>=4 只命中 4 键及以上（官方 TestKeysGreaterOrEqualThan :121-149）', () => {
  const criteria = parseSearchQuery('keys>=4')
  assert.equal(matchesCriteria(maniaRow(2), criteria), false)
  assert.equal(matchesCriteria(maniaRow(4), criteria), true)
  assert.equal(matchesCriteria(maniaRow(5), criteria), true)
})

test('keys>4 keys!=7 两个条件取交集（官方 TestKeysFilterIntersection :151-176）', () => {
  const criteria = parseSearchQuery('keys>4 keys!=7')
  assert.equal(matchesCriteria(maniaRow(3), criteria), false)
  assert.equal(matchesCriteria(maniaRow(4), criteria), false)
  assert.equal(matchesCriteria(maniaRow(5), criteria), true)
  assert.equal(matchesCriteria(maniaRow(7), criteria), false, '!=7 排除 7')
  assert.equal(matchesCriteria(maniaRow(9), criteria), true)
})

test('keys 的非法值不解析、留在自由词里（官方 TestInvalidKeysFilters :179-187）', () => {
  assert.deepEqual(parseSearchQuery('keys=some text').freeTerms, ['keys=some', 'text'])
  assert.equal(parseSearchQuery('keys!=4,some text').keys, undefined)
  assert.equal(parseSearchQuery('keys>=4,5,6').keys, undefined, '比较符配多值不解析（官方 :66-90）')
})

test('非 mania 谱面在 keys 条件存在时不命中（本仓无法对非 mania 算键数，统一不命中）', () => {
  const criteria = parseSearchQuery('keys=4')
  const osuRow: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ mode: 'osu', cs: 4 }) }
  assert.equal(matchesCriteria(osuRow, criteria), false)
})

test('lns=0 与 lns=100 的边界（官方 TestLnsEqual :203-250，百分比 0..100）', () => {
  const zero = parseSearchQuery('lns=0')
  assert.equal(matchesCriteria(maniaRow(4, 0), zero), true, '百分比 0 命中 lns=0')
  const hundred = parseSearchQuery('lns=100')
  assert.equal(matchesCriteria(maniaRow(4, 100), hundred), true, '百分比 100 命中 lns=100')
  assert.equal(matchesCriteria(maniaRow(4, 50), hundred), false)
})

test('lns=0.1 命中百分比 0.1，float 容差 0.05 使区间为 [0.05, 0.15]（官方 :233-239）', () => {
  const criteria = parseSearchQuery('lns=0.1')
  assert.equal(matchesCriteria(maniaRow(4, 0.1), criteria), true)
  assert.equal(matchesCriteria(maniaRow(4, 0.2), criteria), false)
})

test('lns>=1 对 0 不命中、对 1 命中（官方 TestLnsGreaterOrEqual :284 一段，:252-300 的正例）', () => {
  const criteria = parseSearchQuery('lns>=1')
  assert.equal(matchesCriteria(maniaRow(4, 0), criteria), false)
  assert.equal(matchesCriteria(maniaRow(4, 1), criteria), true)
})

test('lns>= 的官方段（TestLnsGreaterOrEqual :260-298，:284 的 lns>=1 段已由上一条覆盖）：TotalObjectCount、EndTimeObjectCount 换成长条百分比后都命中', () => {
  // 换算照官方 calculateLongNotePercentage（ManiaFilterCriteria.cs:122-128）与本仓 osz.ts longNotePercentOf 同一公式：
  // EndTimeObjectCount / max(1, TotalObjectCount) × 100。官方在同一个 criteria 上依次追加，`>=` 每次只覆盖下界，
  // 所以逐段用各自的解析结果检查，与官方的累积结果相同。
  const segments: ReadonlyArray<readonly [query: string, total: number, endTime: number]> = [
    ['lns>=0', 0, 0], // :260-266
    ['lns>=0', 100, 0], // :268-274
    ['lns>=100', 100, 100], // :276-282
    ['lns>=0.1', 1000, 1], // :292-298
  ]
  for (const [query, total, endTime] of segments) {
    const percent = (endTime / Math.max(1, total)) * 100
    assert.equal(matchesCriteria(maniaRow(4, percent), parseSearchQuery(query)), true, `${query}：Total=${total}，EndTime=${endTime}，百分比 ${percent}`)
  }
})

test('非 mania 谱面的 lns 不命中（官方 TestLnsNotManiaRuleset :302-318）', () => {
  const criteria = parseSearchQuery('lns<=100')
  const osuRow: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ mode: 'osu' }) }
  assert.equal(matchesCriteria(osuRow, criteria), false)
})

test('lns 的非法值不解析（官方 TestInvalidLnsFilters :320-330）', () => {
  assert.equal(parseSearchQuery('lns=some text').ln, undefined)
  assert.equal(parseSearchQuery('lns>=1some text').ln, undefined)
})

// ---------------------------------------------------------------------------------------------
// 34d 第一阶段：文本键的完全短语 "…"!、tag 列表（官方 FilterQueryParserTest.cs TestMultipleTextFilters :789-801；
// FilterCriteria.cs:266-283 的 SearchTerm setter；BeatmapCarouselFilterMatching.cs:118-141 的 UserTags 规则）。
// ---------------------------------------------------------------------------------------------

test('文本键 artist="The Only One"! 为完全短语（FullPhrase），"!" 不漏成自由词（官方 TestApplyArtistQueriesWithSpacesFullPhrase :420-429）', () => {
  const criteria = parseSearchQuery('artist="The Only One"!')
  assert.equal(criteria.artist?.term, 'The Only One')
  assert.equal(criteria.artist?.mode, 'full')
  assert.deepEqual(criteria.freeTerms, [], '"!" 属于键值对，不应留在自由词里')
})

test('文本键 title="a certain title" 为隔离短语（IsolatedPhrase），子串 a 不命中', () => {
  const criteria = parseSearchQuery('title="a certain title" please')
  assert.equal(criteria.title?.mode, 'isolated')
  assert.deepEqual(criteria.freeTerms, ['please'])
  const row: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ title: 'a certain titles' }) }
  assert.equal(matchesCriteria(row, criteria), false, '隔离短语要求词边界，titles 不算')
  const exact: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ title: 'Hi a certain title there', artist: 'x', creator: 'y', version: 'z' }) }
  assert.equal(matchesCriteria(exact, parseSearchQuery('title="a certain title"')), true)
})

test('tag="simple" tag="clean"! 得到两项 UserTags：隔离短语与完全短语（官方 TestMultipleTextFilters :789-801）', () => {
  const criteria = parseSearchQuery('tag="simple" tag="clean"!')
  assert.equal(criteria.tags?.length, 2)
  assert.equal(criteria.tags?.[0].term, 'simple')
  assert.equal(criteria.tags?.[0].mode, 'isolated')
  assert.equal(criteria.tags?.[1].term, 'clean')
  assert.equal(criteria.tags?.[1].mode, 'full')
})

test('tag 包含类：谱面至少一个标签命中即可；没有任何标签则不命中（官方 :133-138 anyTagMatched）', () => {
  const criteria = parseSearchQuery('tag=anime')
  const withTag: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ tags: ['rock', 'Anime'] }) }
  const noTag: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ tags: [] }) }
  assert.equal(matchesCriteria(withTag, criteria), true)
  assert.equal(matchesCriteria(noTag, criteria), false)
})

test('tag 排除类：每个标签都不能含排除词（官方 :122-127）', () => {
  const criteria = parseSearchQuery('tag!=anime')
  const clean: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ tags: ['rock'] }) }
  const dirty: SongSelectRow = { set: makeSet('s', []), diff: makeDiff({ tags: ['rock', 'anime'] }) }
  assert.equal(matchesCriteria(clean, criteria), true)
  assert.equal(matchesCriteria(dirty, criteria), false)
})

// ---------------------------------------------------------------------------------------------
// 34d 第一阶段：length 的官方写法（官方 FilterQueryParser.cs:532-573 三个正则；向量取自
// FilterQueryParserTest.cs:205-258 TestApplyLengthQueries / TestInvalidLengthQueries）。
// 容差 = 各段最小单位的一半（minScale/2）；断言 min = total − tol，max = total + tol（官方 :212-213）。
// ---------------------------------------------------------------------------------------------

function lengthMinMax(query: string): { min?: number; max?: number } | undefined {
  return parseSearchQuery(query).length
}

test('length 官方向量：7:27 ⇒ 447000 ms，容差 500（官方 :215 "7:27"）', () => {
  const r = lengthMinMax('length=7:27')
  assert.equal(r?.min, 447_000 - 500)
  assert.equal(r?.max, 447_000 + 500)
})

test('length 官方向量：1:02:03 与 1:2:3 都是 3723000 ms（官方 :220-221）', () => {
  assert.equal(lengthMinMax('length=1:02:03')?.min, 3_723_000 - 500)
  assert.equal(lengthMinMax('length=1:2:3')?.min, 3_723_000 - 500)
})

test('length 官方向量：1h2m3s ⇒ 3723000 ms；1h2m3.5s ⇒ 3723500 ms（官方 :217-218）', () => {
  assert.equal(lengthMinMax('length=1h2m3s')?.min, 3_723_000 - 500)
  assert.equal(lengthMinMax('length=1h2m3.5s')?.min, 3_723_500 - 500)
})

test('length 官方向量：9m ⇒ 540000，容差 30000（最小单位是分钟，官方 :208）', () => {
  const r = lengthMinMax('length=9m')
  assert.equal(r?.min, 540_000 - 30_000)
  assert.equal(r?.max, 540_000 + 30_000)
})

test('length 官方向量：6 与 6.5 为秒（官方 :223-224），6.5m ⇒ 390000 ms（官方 :226）', () => {
  assert.equal(lengthMinMax('length=6')?.min, 6_000 - 500)
  assert.equal(lengthMinMax('length=6.5')?.min, 6_500 - 500)
  assert.equal(lengthMinMax('length=6.5m')?.min, 390_000 - 30_000)
})

test('length 非法写法不解析（官方 incorrect_length_query_examples :243-258）：7.5m27s、7m27、7m7m7m、7m70s、5s6m、0:、:0、0:3:、3:15.5', () => {
  for (const bad of ['7.5m27s', '7m27', '7m7m7m', '7m70s', '5s6m', '0:', ':0', '0:3:', '3:15.5']) {
    assert.equal(parseSearchQuery(`length=${bad} time`).length, undefined, `length=${bad} 应不解析`)
  }
})
