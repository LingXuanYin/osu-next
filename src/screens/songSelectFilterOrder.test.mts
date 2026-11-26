import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import {
  otherSymbolsGroupTitle,
  compareDifficultyInSet,
  compareOrdinalSortByCase,
  defineGroupAlphabetically,
  flattenLibrary,
  groupRows,
  setMetadataOf,
  sortRows,
  type SongSelectRow,
} from './songSelectFilter.ts'

// 43o D192（分组）+ D193（排序）：期望值逐条对着官方 `BeatmapCarouselFilterSorting.cs:27-157`、`BeatmapCarouselFilterGrouping.cs:170-285`、
// `OrdinalSortByCaseStringComparer.cs:41-47` 手推，夹具合成。

function diff(filename: string, over: Partial<StoredDifficultyMeta> = {}): StoredDifficultyMeta {
  return {
    difficultyFilename: filename,
    title: 'T',
    titleUnicode: 'T',
    artist: 'Art',
    artistUnicode: 'Art',
    creator: 'Cr',
    version: filename,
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
    audioFilename: 'audio.wav',
    previewTime: -1,
    backgroundFile: null,
    beatmapId: 0,
    beatmapSetId: 1,
    beatmapMd5: `md5-${filename}`,
    ...over,
  }
}

type Spec = [filename: string, over?: Partial<StoredDifficultyMeta>]

function mkSet(id: string, meta: Partial<StoredDifficultyMeta>, diffs: Spec[], addedAt = 0): StoredBeatmapSetMeta {
  return { id, addedAt, filename: `${id}.osz`, contentHash: `hash-${id}`, sets: diffs.map(([f, o]) => diff(f, { ...meta, ...o })) }
}

const names = (rows: readonly SongSelectRow[]): string[] => rows.map((r) => r.diff.difficultyFilename)
const sort = (sets: StoredBeatmapSetMeta[], mode: Parameters<typeof sortRows>[1], reversed: boolean, together: boolean, ctx: Partial<Parameters<typeof sortRows>[3]> = {}) =>
  sortRows(flattenLibrary(sets), mode, reversed, { setsTogether: together, ...ctx })

// ---- OrdinalSortByCaseStringComparer ---------------------------------------------------------------------

test('OrdinalSortByCase：先忽略大小写比序数，相等再用取反的区分大小写序数——[A, B, a, b] 排成 [a, A, b, B]（官方类注释的例子）', () => {
  const sorted = ['A', 'B', 'a', 'b'].sort(compareOrdinalSortByCase)
  assert.deepEqual(sorted, ['a', 'A', 'b', 'B'])
  assert.equal(compareOrdinalSortByCase('a', 'A'), -1)
  assert.equal(compareOrdinalSortByCase('A', 'a'), 1)
  assert.equal(compareOrdinalSortByCase('a', 'a'), 0)
  assert.equal(compareOrdinalSortByCase('apple', 'Banana'), -1)
  assert.equal(compareOrdinalSortByCase('Zebra', 'apple'), 1)
  // 前缀：短的在前
  assert.equal(compareOrdinalSortByCase('ab', 'abc'), -1)
  assert.equal(compareOrdinalSortByCase('', 'a'), -1)
  // 数字在字母前（序数）；符号按码元
  assert.equal(compareOrdinalSortByCase('1', 'a'), -1)
  assert.equal(compareOrdinalSortByCase('_', 'a'), 1) // '_'(95) 在大写 'A'(65) 之后、而忽略大小写比较时 'a' 先转大写 'A'(65) < '_'(95)
  assert.equal(compareOrdinalSortByCase('[', 'a'), 1)
})

test('OrdinalSortByCase：逐码元比较，不做 Unicode 归一；非 ASCII 字母的大小写折叠只做单码元映射（OrdinalIgnoreCase）', () => {
  assert.equal(compareOrdinalSortByCase('é', 'É'), -1) // 忽略大小写相等 ⇒ 区分大小写取反：小写在前
  assert.equal(compareOrdinalSortByCase('ä', 'z'), 1) // 'Ä'(196) > 'Z'(90)
  assert.equal(compareOrdinalSortByCase('あ', 'ア'), -1) // 码元 3042 < 30A2，没有大小写折叠
})

// ---- compareDifficulty -----------------------------------------------------------------------------------

test('compareDifficultyInSet：先 ruleset（OnlineID：osu 0 < taiko 1 < catch 2 < mania 3），再星级；与排序模式无关（`:134-142`）', () => {
  const rows = flattenLibrary([
    mkSet('S', {}, [
      ['m', { mode: 'mania', starRating: 1 }],
      ['c', { mode: 'catch', starRating: 9 }],
      ['t', { mode: 'taiko', starRating: 5 }],
      ['o-hard', { mode: 'osu', starRating: 8 }],
      ['o-easy', { mode: 'osu', starRating: 2 }],
    ]),
  ])
  assert.deepEqual(names(rows.slice().sort(compareDifficultyInSet)), ['o-easy', 'o-hard', 't', 'c', 'm'])
  assert.equal(compareDifficultyInSet(rows[3]!, rows[4]!), 1)
  assert.equal(compareDifficultyInSet(rows[4]!, rows[4]!), 0)
})

// ---- 成组时的排序（R9、R10）-----------------------------------------------------------------------------

test('成组：同一集合内用 compareDifficulty（ruleset 再星级），不是存储顺序；同集合的行保持相邻', () => {
  const sets = [
    mkSet('A', { title: 'Alpha' }, [['a-star5', { starRating: 5 }], ['a-taiko', { mode: 'taiko', starRating: 1 }], ['a-star2', { starRating: 2 }]]),
    mkSet('B', { title: 'Beta' }, [['b1', { starRating: 3 }]]),
  ]
  const sorted = sort(sets, 'title', false, true)
  assert.deepEqual(names(sorted), ['a-star2', 'a-star5', 'a-taiko', 'b1'])
})

test('成组：集合之间按集合元数据（set.sets[0]）排序，不看每个难度自己的标题；集合内难度标题不同也不会把集合拆开', () => {
  const sets = [
    // sets[0] 的标题是 "Zulu"；后面的难度标题写成 "Alpha"，若误按逐难度比较就会排到最前
    mkSet('Z', {}, [['z0', { title: 'Zulu' }], ['z1', { title: 'Alpha' }]]),
    mkSet('M', {}, [['m0', { title: 'Mike' }]]),
  ]
  assert.deepEqual(names(sort(sets, 'title', false, true)), ['m0', 'z0', 'z1'])
  // 不成组（单独成行）时官方仍取集合元数据（`a.BeatmapSet.Metadata.Title`）：Z 的两行都按 "Zulu" 比
  assert.deepEqual(names(sort(sets, 'title', false, false)), ['m0', 'z0', 'z1'])
})

test('Artist 排序：艺术家相同再比标题（`goto case Title`）；标题再相同 ⇒ 平手链：添加日期新的在前，再比集合 ID 取反（b.ID.CompareTo(a.ID)，大的在前）', () => {
  const sets = [
    mkSet('s1', { artist: 'Same', title: 'Beta' }, [['x1']], 10),
    mkSet('s2', { artist: 'Same', title: 'Alpha' }, [['x2']], 10),
    mkSet('s3', { artist: 'Other', title: 'Zed' }, [['x3']], 10),
    mkSet('s4', { artist: 'Same', title: 'Alpha' }, [['x4']], 20), // 与 s2 艺术家、标题都同，添加日期更新 ⇒ 排在 s2 前
    mkSet('s5', { artist: 'Same', title: 'Alpha' }, [['x5']], 20), // 与 s4 全同 ⇒ 集合 ID 大的在前
  ]
  // Other < Same；Same 内：Alpha（s5、s4 在前——addedAt 新；ID s5 > s4 ⇒ s5 先；然后 s2）、Beta
  assert.deepEqual(names(sort(sets, 'artist', false, true)), ['x3', 'x5', 'x4', 'x2', 'x1'])
})

test('Creator 排序取集合元数据的谱师（sets[0].creator），不是每个难度自己的谱师——客串谱师不会把集合拆开（D192 同批修）', () => {
  const sets = [
    mkSet('A', { title: 'Aa' }, [['a0', { creator: 'Mapper B' }], ['a-guest', { creator: 'Aaron' }]]),
    mkSet('B', { title: 'Bb' }, [['b0', { creator: 'Mapper A' }]]),
  ]
  // 集合元数据：A → "Mapper B"，B → "Mapper A" ⇒ B 在前
  assert.deepEqual(names(sort(sets, 'creator', false, true)), ['b0', 'a0', 'a-guest'])
})

test('DateAdded 排序：添加日期新的在前（官方 b.DateAdded.CompareTo(a.DateAdded)）；平手比标题', () => {
  const sets = [
    mkSet('old', { title: 'B' }, [['o']], 100),
    mkSet('new', { title: 'C' }, [['n']], 300),
    mkSet('mid1', { title: 'Z' }, [['m1']], 200),
    mkSet('mid2', { title: 'A' }, [['m2']], 200),
  ]
  assert.deepEqual(names(sort(sets, 'dateAdded', false, true)), ['n', 'm2', 'm1', 'o'])
})

// ---- 聚合键（R11）---------------------------------------------------------------------------------------

test('BPM 成组：集合之间比较该集合全部未隐藏难度的 BPM **最大值**（不是最小值、不是第一个难度）', () => {
  const sets = [
    // A：最大 200（最小 80）；B：最大 150（最小 150）；若按最小值 A(80) < B(150)，按最大值 A(200) > B(150)
    mkSet('A', { title: 'A' }, [['a-slow', { bpmMax: 80 }], ['a-fast', { bpmMax: 200 }]]),
    mkSet('B', { title: 'B' }, [['b', { bpmMax: 150 }]]),
  ]
  assert.deepEqual(names(sort(sets, 'bpm', false, true)).filter((n) => n === 'b' || n === 'a-slow' || n === 'a-fast'), ['b', 'a-slow', 'a-fast'])
  // 第一个难度（存储顺序）是 a-slow(80)：若误取它，A 会排在 B 前
})

test('BPM 聚合不看搜索筛选（R11 / M10）：集合的位置由 nonHiddenRowsBySet（全部未隐藏难度）决定，筛掉高 BPM 难度后集合位置不变', () => {
  const sets = [
    mkSet('A', { title: 'A' }, [['a-slow', { bpmMax: 80 }], ['a-fast', { bpmMax: 200 }]]),
    mkSet('B', { title: 'B' }, [['b', { bpmMax: 150 }]]),
  ]
  const all = flattenLibrary(sets)
  const nonHiddenRowsBySet = new Map<string, readonly SongSelectRow[]>([
    ['A', all.filter((r) => r.set.id === 'A')],
    ['B', all.filter((r) => r.set.id === 'B')],
  ])
  // 搜索只留下 a-slow 与 b：A 的可见行最大 80，若按「通过筛选的行」聚合 A(80) < B(150) ⇒ A 在前；按全部未隐藏难度 A(200) > B(150) ⇒ B 在前
  const filtered = all.filter((r) => r.diff.difficultyFilename !== 'a-fast')
  const withFull = sortRows(filtered, 'bpm', false, { setsTogether: true, nonHiddenRowsBySet })
  assert.deepEqual(names(withFull), ['b', 'a-slow'])
  // 对照：不传 nonHiddenRowsBySet 时退化为入参行（与官方不同——产品调用方必须传）
  const withoutFull = sortRows(filtered, 'bpm', false, { setsTogether: true })
  assert.deepEqual(names(withoutFull), ['a-slow', 'b'])
})

test('Length 成组：取该集合难度时长的最大值；不成组：逐难度比较', () => {
  const sets = [
    mkSet('A', { title: 'A' }, [['a-short', { lengthMs: 1000 }], ['a-long', { lengthMs: 9000 }]]),
    mkSet('B', { title: 'B' }, [['b', { lengthMs: 5000 }]]),
  ]
  assert.deepEqual(names(sort(sets, 'length', false, true)), ['b', 'a-short', 'a-long'])
  assert.deepEqual(names(sort(sets, 'length', false, false)), ['a-short', 'b', 'a-long'])
})

test('LastPlayed 成组：聚合最大值且「新的在前」（官方把参数调换）；从未玩过的集合排最后（MinValue）', () => {
  const sets = [
    mkSet('never', { title: 'N' }, [['n']]),
    mkSet('old', { title: 'O' }, [['o1', { beatmapMd5: 'o1' }], ['o2', { beatmapMd5: 'o2' }]]),
    mkSet('recent', { title: 'R' }, [['r1', { beatmapMd5: 'r1' }]]),
  ]
  const lastPlayedMap = new Map([
    ['o1', 1_000_000],
    ['o2', 5_000_000], // old 的最近一次 = 5_000_000
    ['r1', 3_000_000], // recent = 3_000_000：比 old 的某个难度新，但比 old 的最大值旧
  ])
  assert.deepEqual(names(sort(sets, 'lastPlayed', false, true, { lastPlayedMap })), ['o1', 'o2', 'r1', 'n'])
})

test('LastPlayed 不成组：逐难度，Nullable.Compare(b, a)——新的在前，null（从未玩过）最后', () => {
  const sets = [mkSet('A', {}, [['x', { beatmapMd5: 'x' }], ['y', { beatmapMd5: 'y' }], ['z', { beatmapMd5: 'z' }]])]
  const lastPlayedMap = new Map([['x', 100_000], ['z', 900_000]])
  assert.deepEqual(names(sort(sets, 'lastPlayed', false, false, { lastPlayedMap })), ['z', 'x', 'y'])
})

// ---- 方向开关（裁定 2026-10-16 第 6 条）------------------------------------------------------------------

test('方向开关：把集合之间的官方顺序整体反过来，集内顺序（ruleset 再星级）不受影响', () => {
  const sets = [
    mkSet('A', { title: 'Alpha' }, [['a-hi', { starRating: 5 }], ['a-lo', { starRating: 1 }]]),
    mkSet('B', { title: 'Beta' }, [['b-hi', { starRating: 6 }], ['b-lo', { starRating: 2 }]]),
  ]
  assert.deepEqual(names(sort(sets, 'title', false, true)), ['a-lo', 'a-hi', 'b-lo', 'b-hi'])
  assert.deepEqual(names(sort(sets, 'title', true, true)), ['b-lo', 'b-hi', 'a-lo', 'a-hi'])
})

test('方向开关：不成组时作用于全部行（等价于整体反序，含平手链）', () => {
  const sets = [mkSet('A', { title: 'Alpha' }, [['a2', { starRating: 2 }], ['a1', { starRating: 1 }]]), mkSet('B', { title: 'Beta' }, [['b3', { starRating: 3 }]])]
  const forward = names(sort(sets, 'difficulty', false, false))
  const backward = names(sort(sets, 'difficulty', true, false))
  assert.deepEqual(forward, ['a1', 'a2', 'b3'])
  assert.deepEqual(backward, [...forward].reverse())
})

// ---- 稳定性与不成组 ---------------------------------------------------------------------------------------

test('不成组、按难度排序：星级升序，平手依次集合标题 → 添加日期（新的在前）→ 集合 ID（大的在前）；完全相同的行保持输入顺序（稳定）', () => {
  const sets = [
    mkSet('s1', { title: 'B' }, [['p', { starRating: 3 }]], 10),
    mkSet('s2', { title: 'A' }, [['q', { starRating: 3 }]], 10),
    mkSet('s3', { title: 'A' }, [['r', { starRating: 3 }]], 20),
    mkSet('s4', { title: 'A' }, [['s', { starRating: 3 }]], 20),
    mkSet('s5', { title: 'A' }, [['t1', { starRating: 3 }], ['t2', { starRating: 3 }]], 20), // 同一集合内两行完全相同：保持输入顺序
    mkSet('s0', { title: 'Z' }, [['low', { starRating: 1 }]], 0),
  ]
  // 3★ 的行：标题 A 在 B 前；A 里 addedAt 20 在 10 前；addedAt 20 的 s3/s4/s5 按集合 ID 大的在前：s5 > s4 > s3
  assert.deepEqual(names(sort(sets, 'difficulty', false, false)), ['low', 't1', 't2', 's', 'r', 'q', 'p'])
})

test('不成组时同一集合的难度不保证相邻（逐行比较），成组时一定相邻', () => {
  const sets = [
    mkSet('A', { title: 'A' }, [['a-low', { bpmMax: 100 }], ['a-high', { bpmMax: 300 }]]),
    mkSet('B', { title: 'B' }, [['b', { bpmMax: 200 }]]),
  ]
  assert.deepEqual(names(sort(sets, 'bpm', false, false)), ['a-low', 'b', 'a-high'])
  assert.deepEqual(names(sort(sets, 'bpm', false, true)), ['b', 'a-low', 'a-high'])
})

test('sortRows 不改动入参数组', () => {
  const sets = [mkSet('A', { title: 'B' }, [['a']]), mkSet('B', { title: 'A' }, [['b']])]
  const rows = flattenLibrary(sets)
  const before = names(rows)
  sortRows(rows, 'title', false, { setsTogether: true })
  assert.deepEqual(names(rows), before)
})

test('setMetadataOf：集合元数据 = 存储顺序里第一个难度（`BeatmapSetInfo.cs:41`）；没有难度时退回这一行自己的', () => {
  const s = mkSet('A', {}, [['first', { title: 'First' }], ['second', { title: 'Second' }]])
  const rows = flattenLibrary([s])
  assert.equal(setMetadataOf(rows[1]!).title, 'First')
  const empty: StoredBeatmapSetMeta = { ...s, sets: [] }
  const own = diff('own', { title: 'Own' })
  assert.equal(setMetadataOf({ set: empty, diff: own }).title, 'Own')
})

// ---- D192 分组 -----------------------------------------------------------------------------------------

test('defineGroupAlphabetically（`:274-285`）：数字 ⇒ 「0-9」（order int.MinValue）；字母（含小写）⇒ 大写字母（order = 字母序号）；其余含空串 ⇒ 「其他符号」（int.MaxValue）', () => {
  assert.deepEqual(defineGroupAlphabetically('1st'), { order: -2_147_483_648, label: '0-9' })
  assert.deepEqual(defineGroupAlphabetically('9lives'), { order: -2_147_483_648, label: '0-9' })
  assert.deepEqual(defineGroupAlphabetically('Aria'), { order: 0, label: 'A' })
  assert.deepEqual(defineGroupAlphabetically('aria'), { order: 0, label: 'A' })
  assert.deepEqual(defineGroupAlphabetically('zeta'), { order: 25, label: 'Z' })
  assert.deepEqual(defineGroupAlphabetically('Mike'), { order: 12, label: 'M' })
  assert.deepEqual(defineGroupAlphabetically('').label, otherSymbolsGroupTitle())
  assert.equal(defineGroupAlphabetically('').order, 2_147_483_647)
  assert.equal(defineGroupAlphabetically('[bracket]').label, otherSymbolsGroupTitle())
  assert.equal(defineGroupAlphabetically('é').label, otherSymbolsGroupTitle(), '非 ASCII 字母归「其他符号」')
  assert.equal(defineGroupAlphabetically('あいう').label, otherSymbolsGroupTitle())
  assert.equal(defineGroupAlphabetically(' space').label, otherSymbolsGroupTitle())
  // 按 UTF-16 码元：代理对的第一个码元不是字母
  assert.equal(defineGroupAlphabetically('\u{1F600}x').label, otherSymbolsGroupTitle())
})

test('groupRows(artist)：取集合元数据——同一集合的全部难度同组，客串难度的艺术家不拆集合；顺序 0-9 → A–Z → 其他符号；空串艺术家进「其他符号」，不存在空键分组', () => {
  const sets = [
    mkSet('A', { title: 'a' }, [['a0', { artist: 'Zebra' }], ['a-guest', { artist: 'Apple' }]]),
    mkSet('B', { title: 'b' }, [['b0', { artist: 'apple' }]]),
    mkSet('C', { title: 'c' }, [['c0', { artist: '' }]]),
    mkSet('D', { title: 'd' }, [['d0', { artist: '3 Doors' }]]),
    mkSet('E', { title: 'e' }, [['e0', { artist: 'ちょうちょ' }]]),
  ]
  const groups = groupRows(flattenLibrary(sets), 'artist')
  assert.deepEqual(groups.map((g) => g.title), ['0-9', 'A', 'Z', otherSymbolsGroupTitle()])
  assert.deepEqual(groups.map((g) => names(g.rows)), [['d0'], ['b0'], ['a0', 'a-guest'], ['c0', 'e0']])
  assert.ok(groups.every((g) => g.key !== ''))
})

test('groupRows(title / creator)：同样取集合元数据与首字符规则；桶内保持传入顺序', () => {
  const sets = [
    mkSet('A', { title: 'bravo', creator: 'x' }, [['a1'], ['a2']]),
    mkSet('B', { title: 'Alpha', creator: 'Y' }, [['b1']]),
    mkSet('C', { title: '1st', creator: '' }, [['c1']]),
  ]
  const byTitle = groupRows(flattenLibrary(sets), 'title')
  assert.deepEqual(byTitle.map((g) => g.title), ['0-9', 'A', 'B'])
  assert.deepEqual(names(byTitle[2]!.rows), ['a1', 'a2'])
  const byCreator = groupRows(flattenLibrary(sets), 'creator')
  assert.deepEqual(byCreator.map((g) => g.title), ['X', 'Y', otherSymbolsGroupTitle()])
})

test('groupRows(none) 的唯一桶键为空串（调用方据 groupMode 决定不画标题）；其余模式不产生空键桶', () => {
  const rows = flattenLibrary([mkSet('A', { artist: '' }, [['a']])])
  assert.equal(groupRows(rows, 'none')[0]!.key, '')
  for (const mode of ['artist', 'creator', 'title', 'bpm', 'difficulty', 'length', 'favourites', 'lastPlayed'] as const) {
    // 收藏分组只列收藏的行（293），传入唯一一行的收藏键，让它确实产出一个桶。
    const groups = groupRows(rows, mode, { favoriteKeys: new Set([`${rows[0]!.set.id}::${rows[0]!.diff.difficultyFilename}`]) })
    assert.ok(groups.length > 0 && groups.every((g) => g.key !== ''), `${mode} 不应出现空键桶`)
  }
})

// ---------------------------------------------------------------------------------------------
// 34d 第一阶段：排序「来源」（故事 207；官方 BeatmapCarouselFilterSorting.cs:73-75）。
// 比较的是集合的 Metadata.Source（本仓取集合的第一个难度，与 artist/title 同口径），
// 用 OrdinalSortByCaseStringComparer（:41-47）：忽略大小写的序，平局时小写在前。
// 平局回落与其它键相同（标题 :119-120，添加日期 :123-124，集合 id :128-129）。
// ---------------------------------------------------------------------------------------------

test('排序 source：按来源升序，忽略大小写，大小写相同时小写在前（官方 :73-75 + OrdinalSortByCaseStringComparer）', () => {
  // 集合级字段放在 mkSet 的第二个参数（会合并进每个难度，setMetadataOf 取第一个难度）。
  const sets = [
    mkSet('b', { title: 'B', source: 'Beta' }, [['b.osu']]),
    mkSet('a', { title: 'A', source: 'Alpha' }, [['a.osu']]),
    mkSet('c', { title: 'C', source: 'alpha' }, [['c.osu']]),
  ]
  assert.deepEqual(sort(sets, 'source', false, false).map((r) => r.set.id), ['c', 'a', 'b'], 'alpha(小写) 在 Alpha 前，二者都在 Beta 前')
})

test('排序 source：来源相同时回落到标题（官方 :119-120）', () => {
  const sets = [
    mkSet('z', { title: 'Zulu', source: 'Same' }, [['z.osu']]),
    mkSet('y', { title: 'Alpha', source: 'Same' }, [['y.osu']]),
  ]
  assert.deepEqual(sort(sets, 'source', false, false).map((r) => r.set.id), ['y', 'z'])
})

test('排序 source：旧记录缺 source 字段时按空串处理，不抛错（brief 第 5 条：读的一侧对缺字段照官方「没有这个信息」）', () => {
  // 这里 meta 不给 source，diff() 的默认对象也没有 source 键——即真正的旧记录形状。
  const sets = [
    mkSet('old', { title: 'O' }, [['o.osu']]),
    mkSet('new', { title: 'N', source: 'X' }, [['n.osu']]),
  ]
  assert.deepEqual(sort(sets, 'source', false, false).map((r) => r.set.id), ['old', 'new'], '缺字段视为空串，排在有来源的前面')
})
