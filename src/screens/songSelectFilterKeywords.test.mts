import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSearchQuery, matchesCriteria, type SongSelectRow } from './songSelectFilter.ts'
import type { StoredDifficultyMeta } from '../storage/library.ts'

// 34d 第一阶段：关键字 divisor、status、played、ranked/created/submitted，以及 keys 的 < 与 <=。
// 期望值对着官方 `osu.Game/Screens/Select/FilterQueryParser.cs` 与 `BeatmapCarouselFilterMatching.cs` 的行号手推。
// 本仓没有在线信息：status 恒为 None，ranked/created/submitted 恒不匹配（见 songSelectFilter.ts 头注释）。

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

function rowOf(overrides: Partial<StoredDifficultyMeta> = {}): SongSelectRow {
  const diff = makeDiff(overrides)
  return { set: { id: 'A', addedAt: 0, filename: 'A.osz', contentHash: 'A', sets: [diff] }, diff }
}

function maniaRow(keyCount: number): SongSelectRow {
  return rowOf({ mode: 'mania', cs: keyCount, keyCount })
}

// ---- divisor（官方 :107-108 的 generic 区间 :490-530；BeatmapCarouselFilterMatching.cs:92）------------

test('divisor=4 只命中拍子细分为 4 的难度（官方 :107-108）', () => {
  const criteria = parseSearchQuery('divisor=4')
  assert.equal(matchesCriteria(rowOf({ beatDivisor: 4 }), criteria), true)
  assert.equal(matchesCriteria(rowOf({ beatDivisor: 2 }), criteria), false)
  assert.equal(matchesCriteria(rowOf({ beatDivisor: 8 }), criteria), false)
})

test('divisor>4 divisor<=8：端点开闭按 generic 重载（:508-526）：> 不含 4，<= 含 8', () => {
  const criteria = parseSearchQuery('divisor>4 divisor<=8')
  assert.equal(matchesCriteria(rowOf({ beatDivisor: 4 }), criteria), false, '> 不含 4')
  assert.equal(matchesCriteria(rowOf({ beatDivisor: 5 }), criteria), true)
  assert.equal(matchesCriteria(rowOf({ beatDivisor: 8 }), criteria), true, '<= 含 8')
  assert.equal(matchesCriteria(rowOf({ beatDivisor: 9 }), criteria), false)
})

test('divisor!=4 排除 4（官方 :498-500：置 InvertRange 后按 = 写两端）', () => {
  const criteria = parseSearchQuery('divisor!=4')
  assert.equal(matchesCriteria(rowOf({ beatDivisor: 4 }), criteria), false)
  assert.equal(matchesCriteria(rowOf({ beatDivisor: 2 }), criteria), true)
})

test('divisor 的值只认十进制数字（tryParseInt 用 NumberStyles.None，:184-185）：负号、小数、引号都不解析，原样留在自由词里', () => {
  for (const q of ['divisor=-4', 'divisor=4.5', 'divisor="4"']) {
    const criteria = parseSearchQuery(q)
    assert.equal(criteria.divisor, undefined, q)
    assert.deepEqual(criteria.freeTerms, [q], `${q} 原样留在自由词里`)
  }
})

test('divisor 对缺字段的旧记录不抛错、也不命中：没有值可比（读的一侧按"没有这个信息"处理）', () => {
  assert.equal(matchesCriteria(rowOf({ beatDivisor: undefined }), parseSearchQuery('divisor=4')), false)
  assert.equal(matchesCriteria(rowOf({ beatDivisor: undefined }), parseSearchQuery('divisor!=4')), false, '没有值就没有可比的，!= 也不命中')
})

// ---- status（官方 :110-111、:413-488；BeatmapCarouselFilterMatching.cs:93）------------------------------

test('status=ranked：本地谱面状态恒为 None，不命中（官方 :93 的 OnlineStatus.IsInRange(beatmap.Status)）', () => {
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status=ranked')), false)
})

test('status!=ranked：补集含 None，全部命中（官方 :435-438 的 NotEqual 补集与 :476-477）', () => {
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status!=ranked')), true)
})

test('status 名字与前缀（:206-219）：none 精确（忽略大小写）与 n 前缀命中 None；r 前缀取 Ranked 不命中；l 前缀按值序取 LocallyModified（-4）不命中', () => {
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status=none')), true)
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status=NONE')), true)
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status=n')), true)
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status=r')), false, 'r 前缀只有 Ranked')
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status=l')), false, 'l 前缀落到 Loved（4），不是 None；官方 TestApplyTwoRangeStatusQuery（:350-358）的反推，见 songSelectFilter.ts ONLINE_STATUS_NAME_ORDER')
})

test('status 单值比较：<ranked 含 None（-3 < 1）命中；>=loved 不命中（官方 :456-474）', () => {
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status<ranked')), true)
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status>=loved')), false)
})

test('status 逗号列表：=ranked,loved 不命中；!=ranked,loved 命中（官方 :418-439）', () => {
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status=ranked,loved')), false)
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status!=ranked,loved')), true)
})

test('status 多个条件取交集：status=ranked status!=ranked 为空集，不命中（官方 :486 IntersectWith）；后一个覆盖前一个会误判为命中', () => {
  assert.equal(matchesCriteria(rowOf(), parseSearchQuery('status=ranked status!=ranked')), false)
})

test('status 的非法写法不解析，留在自由词里：未知名、逗号里混入未知名、比较符配逗号列表（官方 :424-426、:440-441）', () => {
  assert.deepEqual(parseSearchQuery('status=foo').freeTerms, ['status=foo'])
  assert.deepEqual(parseSearchQuery('status=ranked,foo').freeTerms, ['status=ranked,foo'])
  assert.deepEqual(parseSearchQuery('status<ranked,loved').freeTerms, ['status<ranked,loved'])
  assert.equal(parseSearchQuery('status=foo').status, undefined)
})

// ---- played（官方 :83-106；BeatmapCarouselFilterMatching.cs:87，未玩过按 MinValue 参与比较）---------

const playedMap = new Map([['played-md5', 1_700_000_000_000]])
const playedRow = rowOf({ beatmapMd5: 'played-md5' })
const unplayedRow = rowOf({ beatmapMd5: 'never-md5' })
const playedCtx = { lastPlayedMap: playedMap }

test('played=true 只命中有游玩记录的谱面，played=false 只命中从未游玩的（官方 :91-102）', () => {
  assert.equal(matchesCriteria(playedRow, parseSearchQuery('played=true'), playedCtx), true)
  assert.equal(matchesCriteria(unplayedRow, parseSearchQuery('played=true'), playedCtx), false)
  assert.equal(matchesCriteria(playedRow, parseSearchQuery('played=false'), playedCtx), false)
  assert.equal(matchesCriteria(unplayedRow, parseSearchQuery('played=false'), playedCtx), true)
})

test('played!=true 等价于 played=false（官方 :88-89 取反）', () => {
  assert.equal(matchesCriteria(unplayedRow, parseSearchQuery('played!=true'), playedCtx), true)
  assert.equal(matchesCriteria(playedRow, parseSearchQuery('played!=true'), playedCtx), false)
})

test('played 的值按 tryParseBool（:187-204）：1、yes、True 为真，0 为假，其余原样留在自由词里', () => {
  assert.equal(matchesCriteria(playedRow, parseSearchQuery('played=1'), playedCtx), true)
  assert.equal(matchesCriteria(playedRow, parseSearchQuery('played=yes'), playedCtx), true)
  assert.equal(matchesCriteria(playedRow, parseSearchQuery('played=True'), playedCtx), true)
  assert.equal(matchesCriteria(unplayedRow, parseSearchQuery('played=0'), playedCtx), true)
  assert.deepEqual(parseSearchQuery('played=maybe').freeTerms, ['played=maybe'])
})

test('played 的比较符只看 !=：played>true 与 played=true 相同（官方 :83-106 不检查 op）', () => {
  assert.equal(matchesCriteria(playedRow, parseSearchQuery('played>true'), playedCtx), true)
  assert.equal(matchesCriteria(unplayedRow, parseSearchQuery('played>true'), playedCtx), false)
})

// ---- ranked / created / submitted（官方 :76-81、:695-840；BeatmapCarouselFilterMatching.cs:88-89）------

test('ranked=2020 语法合法：记下条件、不进自由词；本地没有上架日期，整条不匹配（官方 :88）', () => {
  const criteria = parseSearchQuery('ranked=2020')
  assert.equal(criteria.dateRanked, true)
  assert.deepEqual(criteria.freeTerms, [])
  assert.equal(matchesCriteria(rowOf(), criteria), false)
})

test('created 与 submitted 都落到提交日期；分隔符 - / . 与 yyyy、yyyy-mm、yyyy-mm-dd 都合法（官方 :79-81、:697）', () => {
  for (const q of ['created>2020-05', 'submitted=2020/5/1', 'created<=2020.05.01', 'submitted>=2020', 'created<9999']) {
    const criteria = parseSearchQuery(q)
    assert.equal(criteria.dateSubmitted, true, q)
    assert.deepEqual(criteria.freeTerms, [], `${q} 不进自由词`)
    assert.equal(matchesCriteria(rowOf(), criteria), false, `${q}：没有提交日期，不匹配`)
  }
})

test('日期不合法的 token 留在自由词里：月 13、2 月 30 日、年 0、<= 与 > 要算到下一年而越过 9999（官方 :837-839 返回 false）', () => {
  for (const q of ['ranked=2020-13', 'created=2020-02-30', 'submitted=0', 'created<=9999', 'ranked>9999-12-31']) {
    const criteria = parseSearchQuery(q)
    assert.equal(criteria.dateRanked, undefined, q)
    assert.equal(criteria.dateSubmitted, undefined, q)
    assert.deepEqual(criteria.freeTerms, [q], `${q} 原样留在自由词里`)
  }
})

// ---- keys 的 < 与 <=（官方 ManiaFilterCriteria.cs:65-74）-----------------------------------------------

test('keys<4 只命中 1 到 3 键（官方 :65-70：Less 删去 >= 单值的键）', () => {
  const criteria = parseSearchQuery('keys<4')
  assert.equal(matchesCriteria(maniaRow(1), criteria), true)
  assert.equal(matchesCriteria(maniaRow(3), criteria), true)
  assert.equal(matchesCriteria(maniaRow(4), criteria), false)
})

test('keys<=4 命中到 4 键为止（官方 :71-74：LessOrEqual 删去 > 单值的键）', () => {
  const criteria = parseSearchQuery('keys<=4')
  assert.equal(matchesCriteria(maniaRow(4), criteria), true)
  assert.equal(matchesCriteria(maniaRow(5), criteria), false)
})

test('keys<4,5 比较符配多值不解析，留在自由词里（官方 :66-90）', () => {
  assert.deepEqual(parseSearchQuery('keys<4,5').freeTerms, ['keys<4,5'])
})

// ---- 官方测试向量移植（osu.Game.Tests/NonVisual/Filtering/FilterQueryParserTest.cs，行号指参照副本）-----------
// 没有移植的：ranked_date_valid_test_cases（:674-702）的区间值（DateRanked.Min/Max 的 DateTimeOffset）。本仓没有保存日期区间，
// 因为没有在线日期可比（notes-01 E2），所以只移植它们的语法部分（HasFilter 为真，即记下条件）。

test('移植 TestApplyDivisorQueries（:262-273）：divisor:12 ⇒ Min=12、Max=12，两端都闭', () => {
  const range = parseSearchQuery("that's a time signature alright! divisor:12").divisor
  assert.equal(range?.min, 12)
  assert.equal(range?.max, 12)
  assert.equal(range?.lowerInclusive, true)
  assert.equal(range?.upperInclusive, true)
})

test('移植 TestInvalidKeywordValueIsIgnored 的 divisor 与 status 两条（:462-463）：值不合法，原样留在自由词里', () => {
  assert.deepEqual(parseSearchQuery('divisor<nah').freeTerms, ['divisor<nah'])
  assert.deepEqual(parseSearchQuery('status=noidea').freeTerms, ['status=noidea'])
})

test('移植 TestPartialStatusMatch（:276-283）：status=r 的集合含 Ranked（1）', () => {
  assert.ok(parseSearchQuery('status=r').status?.has(1))
})

test('移植 TestApplyStatusQueries（:286-295）：自由词照常保留，status=ranked 的集合含 Ranked', () => {
  const criteria = parseSearchQuery('I want the pp status=ranked')
  assert.ok(criteria.status?.has(1))
  assert.deepEqual(criteria.freeTerms, ['I', 'want', 'the', 'pp'])
})

test('移植 TestApplyMultipleEqualityStatusQueries（:298-304）：status=ranked status=loved 交集为空', () => {
  assert.equal(parseSearchQuery('status=ranked status=loved').status?.size, 0)
})

test('移植 TestPartialStatusNotMatch（:307-314）：status!=r 非空，且不含 Ranked', () => {
  const set = parseSearchQuery('status!=r').status
  assert.ok(set !== undefined && set.size > 0)
  assert.equal(set.has(1), false)
})

test('移植 TestApplyEqualStatusQueryWithMultipleValues（:317-325）：status=ranked,loved 的集合含 Ranked 与 Loved', () => {
  const set = parseSearchQuery('status=ranked,loved').status
  assert.ok(set?.has(1) && set.has(4))
})

test('移植 TestApplyRangeStatusMatches（:328-338）：status>=r 恰为 Ranked、Approved、Qualified、Loved 四个', () => {
  assert.deepEqual([...(parseSearchQuery('status>=r').status ?? [])].sort((a, b) => a - b), [1, 2, 3, 4])
})

test('移植 TestApplyRangeStatusWithMultipleMatchesQuery（:341-347）：status>=r,l 的逗号列表不许配比较符，不解析（集合保持全部）', () => {
  const criteria = parseSearchQuery('status>=r,l')
  assert.equal(criteria.status, undefined)
  assert.deepEqual(criteria.freeTerms, ['status>=r,l'])
})

test('移植 TestApplyTwoRangeStatusQuery（:350-358）：status>r status<l 为 {Approved, Qualified}——l 解析为 Loved', () => {
  assert.deepEqual([...(parseSearchQuery('status>r status<l').status ?? [])].sort((a, b) => a - b), [2, 3])
})

test('移植 TestApplyRangeAndEqualStatusQuery（:361-368）：status>r status=loved 非空，且含 Loved', () => {
  const set = parseSearchQuery('status>r status=loved').status
  assert.ok(set && set.size > 0 && set.has(4))
})

test('移植 TestPlayedQuery（:762-777）：played=<值> 对未玩过（MinValue）与玩过（Now）的命中结果', () => {
  const vectors: Array<[value: string, unplayedMatches: boolean, playedMatches: boolean]> = [
    ['0', true, false],
    ['false', true, false],
    ['no', true, false],
    ['1', false, true],
    ['true', false, true],
    ['yes', false, true],
  ]
  for (const [value, unplayedMatches, playedMatches] of vectors) {
    const criteria = parseSearchQuery(`played=${value}`)
    assert.equal(matchesCriteria(unplayedRow, criteria, playedCtx), unplayedMatches, `played=${value} 对未玩过`)
    assert.equal(matchesCriteria(playedRow, criteria, playedCtx), playedMatches, `played=${value} 对玩过`)
  }
})

test('移植 incorrect_date_query_examples（:587-600）：played< 后面接的时长写法都不是布尔，不解析', () => {
  for (const value of ['.5s', '7m27', '7m7m7m', '5s6m', '7d7y', '0:3:6', '0:3:', '"three days"', '0.1y0.1M2d', '0.99y0.99M2d', '']) {
    assert.equal(parseSearchQuery(`played<${value} time`).played, undefined, `played<${value}`)
  }
})

test('移植 ranked_date_valid_test_cases 的语法部分（:674-702）：四种分隔符与 yyyy / yyyy-mm / yyyy-mm-dd 都记下条件', () => {
  for (const q of ['ranked<2012', 'ranked<2012.03', 'ranked<2012/03/05', 'ranked<2012-3-5', 'ranked<=2012', 'ranked>2012.03', 'ranked>=2012/03/05', 'ranked=2012-03', 'ranked=2012-03-05']) {
    const criteria = parseSearchQuery(q)
    assert.equal(criteria.dateRanked, true, q)
    assert.deepEqual(criteria.freeTerms, [], q)
  }
})

test('移植 TestInvalidRankedDateQueries（:714-719）：ranked<0、ranked=99999、ranked>=2012-03-05-04 不合法，留在自由词里', () => {
  for (const q of ['ranked<0', 'ranked=99999', 'ranked>=2012-03-05-04']) {
    const criteria = parseSearchQuery(q)
    assert.equal(criteria.dateRanked, undefined, q)
    assert.deepEqual(criteria.freeTerms, [q], q)
  }
})

test('移植 submitted_date_test_cases（:730-751）：created 与 submitted 的合法写法记下条件，不合法的留在自由词里', () => {
  const valid = ['submitted<2012', 'submitted<2012.03', 'submitted<2012/03/05', 'submitted<2012-3-5', 'created<2012', 'created<2012.03', 'created<2012/03/05', 'created<2012-3-5']
  const invalid = ['submitted<0', 'submitted=99999', 'submitted>=2012-03-05-04', 'submitted>=2012/03.05-04', 'created<0', 'created=99999', 'created>=2012-03-05-04', 'created>=2012/03.05-04']
  for (const q of valid) {
    const criteria = parseSearchQuery(q)
    assert.equal(criteria.dateSubmitted, true, q)
    assert.deepEqual(criteria.freeTerms, [], q)
  }
  for (const q of invalid) {
    const criteria = parseSearchQuery(q)
    assert.equal(criteria.dateSubmitted, undefined, q)
    assert.deepEqual(criteria.freeTerms, [q], q)
  }
})

// ---- 数值、长度、文本键的官方向量（FilterQueryParserTest.cs，行号为方法声明行）------------------------------------

test('移植 TestApplyStarQueries（:88）：star<4 与 stars<4 ⇒ Max=4，Min 为空，自由词只剩 easy', () => {
  for (const key of ['star', 'stars']) {
    const criteria = parseSearchQuery(`${key}<4 easy`)
    assert.deepEqual(criteria.freeTerms, ['easy'], key)
    assert.equal(criteria.star?.max, 4, key)
    assert.equal(criteria.star?.min, undefined, key)
  }
})

test('移植 TestStarQueriesInclusive（:103）：stars>=6 ⇒ Min=6 且下界闭，Max 为空', () => {
  const criteria = parseSearchQuery('stars>=6')
  assert.equal(criteria.star?.min, 6)
  assert.equal(criteria.star?.lowerInclusive, true)
  assert.equal(criteria.star?.max, undefined)
})

test('移植 TestApplyApproachRateQueries（:124）：ar>=9 difficult ⇒ Min 在 (8.9, 9.0) 之间（容差 0.05），Max 为空', () => {
  const criteria = parseSearchQuery('ar>=9 difficult')
  assert.deepEqual(criteria.freeTerms, ['difficult'])
  assert.ok(criteria.ar?.min !== undefined && criteria.ar.min > 8.9 && criteria.ar.min < 9.0)
  assert.equal(criteria.ar?.max, undefined)
})

test('移植 TestApplyDrainRateQueriesByDrKeyword（:138）与 ByHpKeyword（:152）：dr 是 hp 的别名，dr>2 与 dr<:6 合成 Min∈(2.0,2.1)、Max∈(6.0,6.1)', () => {
  for (const query of ['dr>2 quite specific dr<:6', 'hp>2 quite specific hp<=6']) {
    const criteria = parseSearchQuery(query)
    assert.deepEqual(criteria.freeTerms, ['quite', 'specific'], query)
    assert.ok(criteria.hp?.min !== undefined && criteria.hp.min > 2.0 && criteria.hp.min < 2.1, query)
    assert.ok(criteria.hp?.max !== undefined && criteria.hp.max > 6.0 && criteria.hp.max < 6.1, query)
  }
})

test('移植 TestApplyOverallDifficultyQueries（:166）：od>4 easy od<8 ⇒ Min∈(4.0,4.1)，Max∈(7.9,8.0)', () => {
  const criteria = parseSearchQuery('od>4 easy od<8')
  assert.deepEqual(criteria.freeTerms, ['easy'])
  assert.ok(criteria.od?.min !== undefined && criteria.od.min > 4.0 && criteria.od.min < 4.1)
  assert.ok(criteria.od?.max !== undefined && criteria.od.max > 7.9 && criteria.od.max < 8.0)
})

test('移植 TestApplyBPMQueries（:180）：bpm=200 ⇒ Min 199.5、Max 200.5', () => {
  const criteria = parseSearchQuery('bpm=200')
  assert.equal(criteria.bpm?.min, 199.5)
  assert.equal(criteria.bpm?.max, 200.5)
})

test('移植 TestApplyBPMRangeQueries（:190）：bpm>:200 gotta go fast ⇒ Min 199.5、Max 为空，自由词 3 个', () => {
  const criteria = parseSearchQuery('bpm>:200 gotta go fast')
  assert.deepEqual(criteria.freeTerms, ['gotta', 'go', 'fast'])
  assert.equal(criteria.bpm?.min, 199.5)
  assert.equal(criteria.bpm?.max, undefined)
})

// 官方 correct_length_query_examples（参照副本里同名数组）的 19 条：写法、期望毫秒、单位（容差 = 单位 / 2）。
const LENGTH_VECTORS: Array<[query: string, expectedMs: number, scaleMs: number]> = [
  ['23s', 23_000, 1_000],
  ['9m', 540_000, 60_000],
  ['0.25h', 900_000, 3_600_000],
  ['70', 70_000, 1_000],
  ['7m27s', 447_000, 1_000],
  ['7:27', 447_000, 1_000],
  ['1h2m3s', 3_723_000, 1_000],
  ['1h2m3.5s', 3_723_500, 1_000],
  ['1:2:3', 3_723_000, 1_000],
  ['1:02:03', 3_723_000, 1_000],
  ['6', 6_000, 1_000],
  ['6.5', 6_500, 1_000],
  ['6.5s', 6_500, 1_000],
  ['6.5m', 390_000, 60_000],
  ['6h5m', 21_900_000, 60_000],
  ['65m', 3_900_000, 60_000],
  ['90s', 90_000, 1_000],
  ['80m20s', 4_820_000, 1_000],
  ['1h20s', 3_620_000, 1_000],
]

test('移植 TestApplyLengthQueries（:227）的 19 条正例：length=<写法> time ⇒ Min = 期望 − 单位/2，Max = 期望 + 单位/2，自由词只剩 time', () => {
  for (const [query, expectedMs, scaleMs] of LENGTH_VECTORS) {
    const criteria = parseSearchQuery(`length=${query} time`)
    assert.deepEqual(criteria.freeTerms, ['time'], query)
    assert.equal(criteria.length?.min, expectedMs - scaleMs / 2, `${query} 下界`)
    assert.equal(criteria.length?.max, expectedMs + scaleMs / 2, `${query} 上界`)
  }
})

test('移植 TestApplyCreatorQueries（:373）：creator / author / mapper 三个别名，my_fav 为子串条件', () => {
  for (const key of ['creator', 'author', 'mapper']) {
    const criteria = parseSearchQuery(`beatmap specifically by ${key}=my_fav`)
    assert.deepEqual(criteria.freeTerms, ['beatmap', 'specifically', 'by'], key)
    assert.equal(criteria.creator?.term, 'my_fav', key)
    assert.equal(criteria.creator?.mode, 'substring', key)
  }
})

test('移植 TestApplyTitleQueries（:384）：title="a certain title" ⇒ 隔离短语，自由词 5 个', () => {
  const criteria = parseSearchQuery('find me songs with title="a certain title" please')
  assert.deepEqual(criteria.freeTerms, ['find', 'me', 'songs', 'with', 'please'])
  assert.equal(criteria.title?.term, 'a certain title')
  assert.equal(criteria.title?.mode, 'isolated')
})

test('移植 TestApplyArtistQueries（:396）：artist=singer ⇒ 子串，自由词 5 个', () => {
  const criteria = parseSearchQuery('find me songs by artist=singer please')
  assert.deepEqual(criteria.freeTerms, ['find', 'me', 'songs', 'by', 'please'])
  assert.equal(criteria.artist?.term, 'singer')
  assert.equal(criteria.artist?.mode, 'substring')
})

test('移植 TestApplyArtistQueriesWithSpaces（:408）：artist="name with space" ⇒ 隔离短语，自由词 3 个', () => {
  const criteria = parseSearchQuery('really like artist="name with space" yes')
  assert.deepEqual(criteria.freeTerms, ['really', 'like', 'yes'])
  assert.equal(criteria.artist?.term, 'name with space')
  assert.equal(criteria.artist?.mode, 'isolated')
})

test('移植 TestApplyArtistQueriesOneDoubleQuote（:432）：artist=double"quote ⇒ 引号字符原样保留，子串', () => {
  const criteria = parseSearchQuery('weird artist=double"quote')
  assert.deepEqual(criteria.freeTerms, ['weird'])
  assert.equal(criteria.artist?.term, 'double"quote')
  assert.equal(criteria.artist?.mode, 'substring')
})

test('移植 TestApplySourceQueries（:534）：source="unit tests" ⇒ 隔离短语，自由词 5 个', () => {
  const criteria = parseSearchQuery('find me songs with source="unit tests" please')
  assert.deepEqual(criteria.freeTerms, ['find', 'me', 'songs', 'with', 'please'])
  assert.equal(criteria.source?.term, 'unit tests')
  assert.equal(criteria.source?.mode, 'isolated')
})

// ---- 缺字段的旧记录（brief 第 5 条：读的一侧对缺字段照官方「没有这个信息」处理，不抛错）-----------------

test('旧记录（34d 之前导入：没有 source、beatDivisor、keyCount、longNotePercent）：整条筛选不抛错，新条件都不命中（没有值可比，不按 0 处理）', () => {
  // makeDiff() 的默认对象就是旧记录的形状：不带这四个 34d 新增的可选字段。
  const oldOsu = rowOf()
  const oldMania = rowOf({ mode: 'mania', cs: 4 })
  const newConditions = ['keys=4', 'keys<5', 'keys!=4', 'ln>10', 'ln<=50', 'ln>=0', 'divisor=4', 'divisor!=4', 'source:x']
  for (const q of [...newConditions, 'artist - title [Insane]', 'star>2 star<4']) {
    for (const row of [oldOsu, oldMania]) {
      assert.doesNotThrow(() => matchesCriteria(row, parseSearchQuery(q)), q)
    }
  }
  for (const q of newConditions) {
    assert.equal(matchesCriteria(oldOsu, parseSearchQuery(q)), false, `非 mania 旧记录 ${q}`)
    assert.equal(matchesCriteria(oldMania, parseSearchQuery(q)), false, `mania 旧记录 ${q}`)
  }
  // 对照：同样的 mania 谱面，字段有值时命中；真的是 0% 长条时 ln<=50 也命中（缺失与 0 要分得开）。
  assert.equal(matchesCriteria(rowOf({ mode: 'mania', cs: 4, keyCount: 4, longNotePercent: 30 }), parseSearchQuery('ln<=50')), true)
  assert.equal(matchesCriteria(rowOf({ mode: 'mania', cs: 4, keyCount: 4, longNotePercent: 0 }), parseSearchQuery('ln<=50')), true)
})
