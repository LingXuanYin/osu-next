import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import { flattenLibrary, groupRows, sortRows, type GroupMode, type SongSelectRow, type SortMode } from './songSelectFilter.ts'
import {
  INITIAL_EXPANSION,
  NO_SELECTION,
  activateItem,
  advanceSelection,
  buildCarouselModel,
  commitExpansion,
  currentAnchor,
  difficultyVariantLabel,
  diffKeyOf,
  displayRows,
  effectiveExpansion,
  groupItemKeyOf,
  jukeboxRepresentatives,
  randomCandidates,
  rememberAbsentSelection,
  scrollFocusIndex,
  scrollTargetOf,
  setItemKeyOf,
  setsGroupedTogether,
  toggleGroup,
  visibleIndices,
  visiblePosition,
  type CarouselItem,
  type CarouselModel,
  type DiffItem,
  type Expansion,
  type ExpansionStored,
  type SelectionState,
  type SetItem,
} from './songSelectCarousel.ts'

// 43o（2a）：轮播模型与状态的单测。期望值对着 `songSelectCarousel.ts` 头注释引用的官方行号手推，夹具里的排序结果也按官方规则手算，
// 不 import 产品里的中间量当 oracle。夹具是合成的，不含任何真实谱面。

/** 旧用例的默认选中状态：非空键一律序号 1、空选序号 0——这些用例只靠「难度键不同」区分选中变化；序号相同 / 不同的判别用例见下面的 selectionSeq 一节。 */
const S = (key: string | null): SelectionState => ({ diffKey: key, seq: key === null ? 0 : 1 })

const SEP = String.fromCharCode(0)
const dk = (setId: string, filename: string): string => setId + SEP + filename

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

type DiffSpec = [filename: string, mode: 'osu' | 'taiko' | 'catch' | 'mania', star: number, extra?: Partial<StoredDifficultyMeta>]

function mkSet(id: string, artist: string, title: string, diffs: DiffSpec[], addedAt = 0): StoredBeatmapSetMeta {
  return {
    id,
    addedAt,
    filename: `${id}.osz`,
    contentHash: `hash-${id}`,
    sets: diffs.map(([filename, mode, starRating, extra]) => diff(filename, { artist, title, mode, starRating, ...extra })),
  }
}

/** 夹具库：A 三个难度（存储顺序 osu3、osu1、taiko2），B 一个，C 两个，D 一个。标题序 D(1st) < A(Aria) < B(Bolero) < C(Cantata)；艺术家分组 0-9(D)、A(A,B)、B(C)。 */
function lib(): StoredBeatmapSetMeta[] {
  return [
    mkSet('A', 'Alpha', 'Aria', [['a3', 'osu', 3], ['a1', 'osu', 1], ['at2', 'taiko', 2]]),
    mkSet('B', 'Alpha', 'Bolero', [['b4', 'osu', 4]]),
    mkSet('C', 'Beta', 'Cantata', [['c2', 'osu', 2], ['c5', 'osu', 5]]),
    mkSet('D', '9lives', '1st', [['d15', 'osu', 1.5]]),
  ]
}

function build(sets: StoredBeatmapSetMeta[], sort: SortMode = 'title', group: GroupMode = 'none'): CarouselModel {
  const together = setsGroupedTogether(sort, group)
  const sorted = sortRows(flattenLibrary(sets), sort, false, { setsTogether: together })
  return buildCarouselModel({ groups: groupRows(sorted, group), hasGroups: group !== 'none', setsTogether: together })
}

const label = (item: CarouselItem): string => (item.kind === 'group' ? `G:${item.groupKey}` : item.kind === 'set' ? `S:${item.setId}` : item.row.diff.difficultyFilename)
const labels = (model: CarouselModel, indices?: readonly number[]): string[] => (indices ?? model.items.map((_, i) => i)).map((i) => label(model.items[i]!))
const kindLetters = (model: CarouselModel): string => model.items.map((it) => ({ group: 'G', set: 'S', beatmap: 'b', standalone: 'd' })[it.kind]).join('')
const visibleLabels = (model: CarouselModel, expansion: Expansion): string[] => labels(model, visibleIndices(model, expansion))

// ---- R1：80 格真值表 -----------------------------------------------------------------------------------

test('R1 `setsGroupedTogether`：9 种排序 × 9 种分组 = 81 格逐格对表（`BeatmapCarouselFilterGrouping.cs:154-167`），63 格成组、18 格单独成行', () => {
  const sorts: SortMode[] = ['artist', 'creator', 'bpm', 'dateAdded', 'difficulty', 'length', 'source', 'title', 'lastPlayed']
  const groups: GroupMode[] = ['none', 'artist', 'creator', 'bpm', 'difficulty', 'length', 'title', 'favourites', 'lastPlayed']
  // T = 成组（集合面板），F = 每个难度单独成行。列顺序同 `groups`。逐行手写，不由规则生成。
  const table: Record<SortMode, string> = {
    artist: 'TTTTFTTTT',
    creator: 'TTTTFTTTT',
    bpm: 'TTTTFTTTT',
    dateAdded: 'TTTTFTTTT',
    difficulty: 'FFFFFFFFF',
    length: 'TTTTFTTTT',
    source: 'TTTTFTTTT',
    title: 'TTTTFTTTT',
    lastPlayed: 'TTTTFTTTF',
  }
  let together = 0
  let cells = 0
  for (const s of sorts) {
    for (let g = 0; g < groups.length; g++) {
      const want = table[s][g] === 'T'
      assert.equal(setsGroupedTogether(s, groups[g]!), want, `${s} × ${groups[g]}`)
      cells++
      if (want) together++
    }
  }
  assert.equal(cells, 81)
  assert.equal(together, 63)
  assert.equal(cells - together, 18)
})

// ---- 模型 ---------------------------------------------------------------------------------------------

test('buildCarouselModel 默认结构（按标题、不分组）：集合面板 + 集内难度，没有分组标题；集内 = ruleset 再星级；键不重复', () => {
  const m = build(lib())
  assert.deepEqual(labels(m), ['S:D', 'd15', 'S:A', 'a1', 'a3', 'at2', 'S:B', 'b4', 'S:C', 'c2', 'c5'])
  assert.equal(kindLetters(m), 'SbSbbbSbSbb')
  assert.equal(m.rowCount, 7)
  assert.equal(m.hasGroups, false)
  assert.equal(new Set(m.items.map((i) => i.key)).size, m.items.length, '项键唯一')
  // 集合面板的 rows = 该集合的难度行（显示顺序），rows[0] 是推荐难度（R22）
  const setA = m.items[m.indexByKey.get(setItemKeyOf(null, 'A'))!] as SetItem
  assert.deepEqual(setA.rows.map((r) => r.diff.difficultyFilename), ['a1', 'a3', 'at2'])
  // 索引表
  assert.equal(m.diffIndexByKey.get(dk('A', 'a3')), 4)
  assert.equal(m.groupIndexByKey.size, 0)
})

test('buildCarouselModel 单独成行（按星级排序）：每个难度一个 standalone 项，没有集合面板；星级升序，平手按集合标题', () => {
  const m = build(lib(), 'difficulty')
  assert.deepEqual(labels(m), ['a1', 'd15', 'at2', 'c2', 'a3', 'b4', 'c5'])
  assert.equal(kindLetters(m), 'ddddddd')
  assert.equal(m.rowCount, 7)
})

test('R6 分组标题的数量：成组时 = 集合数，单独成行时 = 难度数', () => {
  const together = build(lib(), 'title', 'artist')
  assert.deepEqual(labels(together), ['G:0-9', 'S:D', 'd15', 'G:A', 'S:A', 'a1', 'a3', 'at2', 'S:B', 'b4', 'G:B', 'S:C', 'c2', 'c5'])
  assert.deepEqual(
    together.items.filter((i) => i.kind === 'group').map((i) => (i as { count: number }).count),
    [1, 2, 1],
  )
  const standalone = build(lib(), 'difficulty', 'artist')
  assert.deepEqual(labels(standalone), ['G:0-9', 'd15', 'G:A', 'a1', 'at2', 'a3', 'b4', 'G:B', 'c2', 'c5'])
  assert.deepEqual(
    standalone.items.filter((i) => i.kind === 'group').map((i) => (i as { count: number }).count),
    [1, 4, 2],
  )
})

test('R3 同一集合的难度分到两个分组（BPM 分组）：两个集合项，各带该分组内的难度，键不同；每个难度行只进一个桶', () => {
  const sets = [mkSet('E', 'Eart', 'Echo', [['e-slow', 'osu', 1, { bpmMax: 100 }], ['e-fast', 'osu', 2, { bpmMax: 220 }]])]
  const m = build(sets, 'title', 'bpm')
  assert.deepEqual(labels(m), ['G:100-150', 'S:E', 'e-slow', 'G:200-250', 'S:E', 'e-fast'])
  const keys = m.items.filter((i) => i.kind === 'set').map((i) => i.key)
  assert.deepEqual(keys, [setItemKeyOf('100-150', 'E'), setItemKeyOf('200-250', 'E')])
  assert.notEqual(keys[0], keys[1])
  assert.equal(m.rowCount, 2)
  // 选中其中一个难度只属于其中一个分组
  assert.equal((m.items[m.diffIndexByKey.get(dk('E', 'e-fast'))!] as DiffItem).groupKey, '200-250')
})

test('displayRows 是显示顺序的难度行（官方 `GetCarouselItems()` 里全部 GroupedBeatmap），分组后的顺序', () => {
  const m = build(lib(), 'title', 'artist')
  assert.deepEqual(displayRows(m).map((r) => r.diff.difficultyFilename), ['d15', 'a1', 'a3', 'at2', 'b4', 'c2', 'c5'])
})

test('键函数：集合键含分组键；无分组与空串分组键等价；NUL 分隔，不会把「分组 a + 集合 bc」与「分组 ab + 集合 c」混成一个', () => {
  assert.equal(setItemKeyOf(null, 'X'), setItemKeyOf('', 'X'))
  assert.notEqual(setItemKeyOf('a', 'bc'), setItemKeyOf('ab', 'c'))
  assert.notEqual(setItemKeyOf('g1', 'S'), setItemKeyOf('g2', 'S'))
  assert.equal(groupItemKeyOf('x'), 'g:x')
  const row = flattenLibrary(lib())[0]!
  assert.equal(diffKeyOf(row), dk('A', 'a3'))
})

// ---- 可见性（R7、R18）-----------------------------------------------------------------------------------

test('R7 初始可见：不分组 ⇒ 集合面板可见、集内难度不可见；分组 ⇒ 只有标题', () => {
  const none = build(lib())
  assert.deepEqual(visibleLabels(none, { groupKey: null, setKey: null }), ['S:D', 'S:A', 'S:B', 'S:C'])
  const grouped = build(lib(), 'title', 'artist')
  assert.deepEqual(visibleLabels(grouped, { groupKey: null, setKey: null }), ['G:0-9', 'G:A', 'G:B'])
})

test('R7 单独成行：不分组 ⇒ 全部可见；分组 ⇒ 只有标题', () => {
  const none = build(lib(), 'difficulty')
  assert.equal(visibleIndices(none, { groupKey: null, setKey: null }).length, 7)
  const grouped = build(lib(), 'difficulty', 'artist')
  assert.deepEqual(visibleLabels(grouped, { groupKey: null, setKey: null }), ['G:0-9', 'G:A', 'G:B'])
})

test('R18 展开分组 + 展开集合：该分组的集合面板可见，只有展开集合的难度可见；别的分组只有标题', () => {
  const m = build(lib(), 'title', 'artist')
  assert.deepEqual(visibleLabels(m, { groupKey: 'A', setKey: setItemKeyOf('A', 'A') }), ['G:0-9', 'G:A', 'S:A', 'a1', 'a3', 'at2', 'S:B', 'G:B'])
  assert.deepEqual(visibleLabels(m, { groupKey: 'A', setKey: setItemKeyOf('A', 'B') }), ['G:0-9', 'G:A', 'S:A', 'S:B', 'b4', 'G:B'])
  // 分组展开但展开的集合在别的分组里：该分组的集合都收着
  assert.deepEqual(visibleLabels(m, { groupKey: 'A', setKey: setItemKeyOf('B', 'C') }), ['G:0-9', 'G:A', 'S:A', 'S:B', 'G:B'])
})

test('R18 分组收起：除标题外全部不可见，集合自己的展开位保留（再展开时回来）', () => {
  const m = build(lib(), 'title', 'artist')
  const setKey = setItemKeyOf('A', 'A')
  assert.deepEqual(visibleLabels(m, { groupKey: null, setKey }), ['G:0-9', 'G:A', 'G:B'])
  assert.deepEqual(visibleLabels(m, { groupKey: 'A', setKey }), visibleLabels(m, { groupKey: 'A', setKey }))
  assert.ok(visibleLabels(m, { groupKey: 'A', setKey }).includes('a3'))
})

test('R33 / R19 末句 展开的分组已不存在（陈旧）：没有任何分组展开，只剩标题', () => {
  const m = build(lib(), 'title', 'artist')
  assert.deepEqual(visibleLabels(m, { groupKey: 'gone', setKey: setItemKeyOf('gone', 'A') }), ['G:0-9', 'G:A', 'G:B'])
})

test('不分组时展开的集合决定集内难度：展开 S(A) ⇒ A 的难度可见；展开的集合键不存在 ⇒ 只有集合面板', () => {
  const m = build(lib())
  assert.deepEqual(visibleLabels(m, { groupKey: null, setKey: setItemKeyOf(null, 'A') }), ['S:D', 'S:A', 'a1', 'a3', 'at2', 'S:B', 'S:C'])
  assert.deepEqual(visibleLabels(m, { groupKey: null, setKey: setItemKeyOf(null, 'nope') }), ['S:D', 'S:A', 'S:B', 'S:C'])
})

test('单独成行 + 分组：展开分组 ⇒ 该分组的难度行全部可见（单独难度没有集合展开位）', () => {
  const m = build(lib(), 'difficulty', 'artist')
  assert.deepEqual(visibleLabels(m, { groupKey: 'A', setKey: null }), ['G:0-9', 'G:A', 'a1', 'at2', 'a3', 'b4', 'G:B'])
})

test('visiblePosition：二分查找可见下标列表里的位置，不在里面 ⇒ -1', () => {
  const visible = [0, 2, 3, 7, 9, 20]
  for (let i = 0; i < visible.length; i++) assert.equal(visiblePosition(visible, visible[i]!), i)
  for (const miss of [-1, 1, 4, 8, 21]) assert.equal(visiblePosition(visible, miss), -1)
  assert.equal(visiblePosition([], 3), -1)
})

// ---- 展开状态：派生（裁定 2026-10-16 第 2 条）-------------------------------------------------------------

const grouped = (): CarouselModel => build(lib(), 'title', 'artist')

test('派生展开 ① 没有选中、存储是初值：什么都不展开', () => {
  const m = grouped()
  assert.deepEqual(effectiveExpansion(m, INITIAL_EXPANSION, S(null)), { groupKey: null, setKey: null })
})

test('派生展开 ② 选中变了（anchor 与存储的不同）⇒ 跟随选中：展开所在分组与集合（R17）', () => {
  const m = grouped()
  assert.deepEqual(effectiveExpansion(m, INITIAL_EXPANSION, S(dk('A', 'a3'))), { groupKey: 'A', setKey: setItemKeyOf('A', 'A') })
  assert.deepEqual(effectiveExpansion(m, INITIAL_EXPANSION, S(dk('C', 'c5'))), { groupKey: 'B', setKey: setItemKeyOf('B', 'C') })
})

test('派生展开 ③ 同一分组内换选中到另一个集合：旧集合收起、新集合展开；换到另一个分组：旧分组收起、新分组展开', () => {
  const m = grouped()
  let stored: ExpansionStored = commitExpansion(m, INITIAL_EXPANSION, S(dk('A', 'a3')))
  assert.deepEqual(visibleLabels(m, effectiveExpansion(m, stored, S(dk('A', 'a3')))), ['G:0-9', 'G:A', 'S:A', 'a1', 'a3', 'at2', 'S:B', 'G:B'])
  // 同组换集合
  assert.deepEqual(visibleLabels(m, effectiveExpansion(m, stored, S(dk('B', 'b4')))), ['G:0-9', 'G:A', 'S:A', 'S:B', 'b4', 'G:B'])
  stored = commitExpansion(m, stored, S(dk('B', 'b4')))
  // 换分组
  assert.deepEqual(visibleLabels(m, effectiveExpansion(m, stored, S(dk('C', 'c5')))), ['G:0-9', 'G:A', 'G:B', 'S:C', 'c2', 'c5'])
})

test('派生展开 ④ 点分组标题写入存储值带当前 anchor：选中没变时生效值取存储值（标题展开 / 收起与选中脱钩，R14）', () => {
  const m = grouped()
  const selected = dk('C', 'c5')
  const base = commitExpansion(m, INITIAL_EXPANSION, S(selected)) // {B, S(B,C)}
  const open = toggleGroup(m, base, S(selected), 'A')
  assert.equal(open.stored.groupKey, 'A')
  assert.equal(open.stored.setKey, setItemKeyOf('B', 'C'), '集合展开位不动')
  assert.deepEqual(open.stored.anchor, { seq: 1, diffKey: selected, groupKey: 'B' })
  assert.deepEqual(effectiveExpansion(m, open.stored, S(selected)), { groupKey: 'A', setKey: setItemKeyOf('B', 'C') })
  // 选中仍是 c5，所在分组 B 此刻收起：c5 不可见，但 `selected` 没变
  assert.ok(!visibleLabels(m, effectiveExpansion(m, open.stored, S(selected))).includes('c5'))
})

test('派生展开 ④b 选中刚变、存储值还没来得及提交（effect 未跑）时点标题：写入值带**当前**anchor，点击不会被「跟随选中」撤销', () => {
  const m = grouped()
  const selected = dk('A', 'a3')
  // 存储仍是初值（anchor 为空），选中已经是 a3：此刻点标题 0-9
  const click = toggleGroup(m, INITIAL_EXPANSION, S(selected), '0-9')
  assert.deepEqual(click.stored.anchor, { seq: 1, diffKey: selected, groupKey: 'A' })
  assert.deepEqual(click.stored.setKey, setItemKeyOf('A', 'A'), '生效的集合展开位（跟随选中得到的）被带进存储值')
  assert.deepEqual(effectiveExpansion(m, click.stored, S(selected)), { groupKey: '0-9', setKey: setItemKeyOf('A', 'A') })
  // 若写入时沿用旧 anchor（空），生效值会按「选中变了」重新跟随回 A，标题点击被吞掉——见变异 R2c
})

test('派生展开 ⑤ 点标题后再选中**同一个**难度（R15 重选）：anchor 没变 ⇒ 展开状态不动，不会被拉回选中项所在分组', () => {
  const m = grouped()
  const selected = dk('C', 'c5')
  const open = toggleGroup(m, commitExpansion(m, INITIAL_EXPANSION, S(selected)), S(selected), 'A')
  // 此刻又「选中」c5（例如点集合面板得到推荐难度恰好是它）：anchor 同 ⇒ 仍取存储值
  assert.deepEqual(effectiveExpansion(m, open.stored, S(selected)), { groupKey: 'A', setKey: setItemKeyOf('B', 'C') })
})

test('派生展开 ⑥ 点标题后选中别的难度：anchor 不同 ⇒ 跟随新选中', () => {
  const m = grouped()
  const open = toggleGroup(m, commitExpansion(m, INITIAL_EXPANSION, S(dk('C', 'c5'))), S(dk('C', 'c5')), 'A')
  assert.deepEqual(effectiveExpansion(m, open.stored, S(dk('B', 'b4'))), { groupKey: 'A', setKey: setItemKeyOf('A', 'B') })
})

test('派生展开 ⑦ 同一个难度、所在分组变了（分组模式切换 / 收藏改变分组）：anchor 的分组键变了 ⇒ 换到新分组里的实例（R19）', () => {
  const artistModel = grouped()
  const stored = commitExpansion(artistModel, INITIAL_EXPANSION, S(dk('A', 'a3'))) // {A, S(A,A)}
  const noneModel = build(lib())
  assert.deepEqual(effectiveExpansion(noneModel, stored, S(dk('A', 'a3'))), { groupKey: null, setKey: setItemKeyOf(null, 'A') })
  // BPM 分组里同一集合的两个难度在两个分组：选中 e-fast 只展开它所在的分组
  const eSets = [mkSet('E', 'Eart', 'Echo', [['e-slow', 'osu', 1, { bpmMax: 100 }], ['e-fast', 'osu', 2, { bpmMax: 220 }]])]
  const bpmModel = build(eSets, 'title', 'bpm')
  assert.deepEqual(effectiveExpansion(bpmModel, INITIAL_EXPANSION, S(dk('E', 'e-fast'))), { groupKey: '200-250', setKey: setItemKeyOf('200-250', 'E') })
})

test('派生展开 ⑧ 选中被筛掉（不在模型里）而它正是存储 anchor 的难度：沿用存储值（官方 CurrentSelection 不因筛掉而重置，`BeatmapCarousel.cs:313-315`）', () => {
  const full = grouped()
  const stored = commitExpansion(full, INITIAL_EXPANSION, S(dk('A', 'a3')))
  // 筛掉 a3：只剩 A 的 a1、at2 与别的集合
  const filteredSets = lib()
  filteredSets[0]!.sets = filteredSets[0]!.sets.filter((d) => d.difficultyFilename !== 'a3')
  const narrowed = build(filteredSets, 'title', 'artist')
  assert.equal(narrowed.diffIndexByKey.has(dk('A', 'a3')), false)
  assert.deepEqual(currentAnchor(narrowed, stored, S(dk('A', 'a3'))), { seq: 1, diffKey: dk('A', 'a3'), groupKey: 'A' })
  assert.deepEqual(effectiveExpansion(narrowed, stored, S(dk('A', 'a3'))), { groupKey: 'A', setKey: setItemKeyOf('A', 'A') })
  // 集合仍展开、别的难度可见、没有高亮（没有哪个难度是选中项）
  assert.deepEqual(visibleLabels(narrowed, effectiveExpansion(narrowed, stored, S(dk('A', 'a3')))), ['G:0-9', 'G:A', 'S:A', 'a1', 'at2', 'S:B', 'G:B'])
})

test('派生展开 ⑨ 选中不在模型里、且不是存储 anchor 的那个难度：什么都不展开（官方 `CurrentBeatmap` 在项表未就绪时给 GroupedBeatmap(null, …)，不匹配任何集合项）', () => {
  const m = grouped()
  const stored = commitExpansion(m, INITIAL_EXPANSION, S(dk('A', 'a3')))
  assert.deepEqual(effectiveExpansion(m, stored, S(dk('Z', 'zzz'))), { groupKey: null, setKey: null })
  assert.deepEqual(currentAnchor(m, stored, S(dk('Z', 'zzz'))), { seq: 1, diffKey: dk('Z', 'zzz'), groupKey: null })
})

test('派生展开 ⑩ 没有选中：取存储值（官方 `CurrentSelection = null` 不触发展开 / 收起）', () => {
  const m = grouped()
  const stored: ExpansionStored = { groupKey: 'B', setKey: setItemKeyOf('B', 'C'), anchor: { seq: 0, diffKey: null, groupKey: null } }
  assert.deepEqual(effectiveExpansion(m, stored, S(null)), { groupKey: 'B', setKey: setItemKeyOf('B', 'C') })
  assert.deepEqual(currentAnchor(m, stored, S(null)), { seq: 0, diffKey: null, groupKey: null })
})

test('R21 成组性翻转（标题排序 ⇄ 按星级排序）：展开的集合记录保留，翻回来时那个集合仍展开；翻过去时单独成行全部可见', () => {
  const together = build(lib())
  const stored = commitExpansion(together, INITIAL_EXPANSION, S(dk('A', 'a3'))) // {null, S('', A)}
  const standalone = build(lib(), 'difficulty')
  // 选中没变、分组键同为 null ⇒ anchor 同 ⇒ 存储值保留
  assert.deepEqual(effectiveExpansion(standalone, stored, S(dk('A', 'a3'))), { groupKey: null, setKey: setItemKeyOf(null, 'A') })
  assert.equal(visibleIndices(standalone, effectiveExpansion(standalone, stored, S(dk('A', 'a3')))).length, 7)
  const back = build(lib())
  assert.deepEqual(visibleLabels(back, effectiveExpansion(back, stored, S(dk('A', 'a3')))), ['S:D', 'S:A', 'a1', 'a3', 'at2', 'S:B', 'S:C'])
})

test('commitExpansion：anchor 没变 ⇒ 原样返回同一个引用（调用方据 !== 决定要不要写）；变了 ⇒ 写入跟随的结果与新 anchor；幂等', () => {
  const m = grouped()
  const once = commitExpansion(m, INITIAL_EXPANSION, S(dk('A', 'a3')))
  assert.notEqual(once, INITIAL_EXPANSION)
  assert.deepEqual(once, { groupKey: 'A', setKey: setItemKeyOf('A', 'A'), anchor: { seq: 1, diffKey: dk('A', 'a3'), groupKey: 'A' } })
  assert.equal(commitExpansion(m, once, S(dk('A', 'a3'))), once)
  assert.equal(commitExpansion(m, INITIAL_EXPANSION, S(null)), INITIAL_EXPANSION)
})

// ---- selectionSeq（2b 裁定 1）：选中序号堵住同一批里 A → B → A 的缺口 ------------------------------------------------------

test('advanceSelection：难度键变了序号加一（含 → null、null →）；键没变原样返回同一个引用，序号不动（官方 CheckModelEquality，`Carousel.cs:115-125`）', () => {
  const a = advanceSelection(NO_SELECTION, dk('A', 'a3'))
  assert.deepEqual(a, { diffKey: dk('A', 'a3'), seq: 1 })
  assert.equal(advanceSelection(a, dk('A', 'a3')), a, '重选同一个难度：同一个引用')
  const b = advanceSelection(a, dk('B', 'b4'))
  assert.deepEqual(b, { diffKey: dk('B', 'b4'), seq: 2 })
  const a2 = advanceSelection(b, dk('A', 'a3'))
  assert.deepEqual(a2, { diffKey: dk('A', 'a3'), seq: 3 }, '回到 A：序号 +1，不是回到 1')
  const none = advanceSelection(a2, null)
  assert.deepEqual(none, { diffKey: null, seq: 4 })
  assert.equal(advanceSelection(none, null), none)
  assert.deepEqual(advanceSelection(none, dk('A', 'a3')), { diffKey: dk('A', 'a3'), seq: 5 })
  assert.deepEqual(NO_SELECTION, { diffKey: null, seq: 0 })
})

test('同一批里 A → B → A（中间没有任何提交）：序号 +2，anchor 与存储的不同 ⇒ 按「跟随选中」展开 A 的分组与集合；不再依赖 commitExpansion', () => {
  const m = grouped()
  const a = dk('A', 'a3')
  const d = dk('D', 'd15')
  const s1 = advanceSelection(NO_SELECTION, a)
  const stored1 = commitExpansion(m, INITIAL_EXPANSION, s1)
  const stored2 = toggleGroup(m, stored1, s1, '0-9').stored // A 选中时点开了 0-9 的标题：{0-9, S(A,A), anchor(1, a, A)}
  assert.deepEqual(stored2.anchor, { seq: 1, diffKey: a, groupKey: 'A' })
  // 同一批里：选 D（0-9 里）、又选回 A，effect 一次都没来得及跑
  const s3 = advanceSelection(advanceSelection(s1, d), a)
  assert.equal(s3.seq, 3)
  // 旧设计（anchor 无序号）这里 anchor 等于存储值，会取到 {0-9, S(A,A)} 而 A 所在的分组 A 收着，a3 不可见
  const effective = effectiveExpansion(m, stored2, s3)
  assert.deepEqual(effective, { groupKey: 'A', setKey: setItemKeyOf('A', 'A') })
  assert.ok(visibleLabels(m, effective).includes('a3'))
  // 对照：只选 D 一次（序号 2）也跟随 D
  assert.deepEqual(effectiveExpansion(m, stored2, advanceSelection(s1, d)), { groupKey: '0-9', setKey: setItemKeyOf('0-9', 'D') })
})

test('重选同一个难度（序号不变）：展开状态不动——点标题展开别的分组之后再点集合面板选回同一个推荐难度，不会被拉回选中项所在分组（官方不重新调用 HandleItemSelected）', () => {
  const m = grouped()
  const c5 = dk('C', 'c5')
  let sel = advanceSelection(NO_SELECTION, c5)
  const base = commitExpansion(m, INITIAL_EXPANSION, sel)
  const open = toggleGroup(m, base, sel, 'A').stored
  // 又「选中」c5：advanceSelection 返回同一个状态
  const again = advanceSelection(sel, c5)
  assert.equal(again, sel)
  sel = again
  assert.deepEqual(effectiveExpansion(m, open, sel), { groupKey: 'A', setKey: setItemKeyOf('B', 'C') })
  // 对照：若重选也把序号加一（变异：每次 setSelected 都 seq++），展开状态会被拉回 c5 所在的分组 B
  const bumped: SelectionState = { diffKey: c5, seq: sel.seq + 1 }
  assert.deepEqual(effectiveExpansion(m, open, bumped), { groupKey: 'B', setKey: setItemKeyOf('B', 'C') })
})

test('commitExpansion 仍有用：选中变化之后被筛掉时，存储 anchor 里记着的分组键保持展开状态（序号不同的未提交存储值丢失这份记忆）', () => {
  const full = grouped()
  const a = advanceSelection(NO_SELECTION, dk('A', 'a3'))
  const committed = commitExpansion(full, INITIAL_EXPANSION, a)
  const s1 = lib()
  s1[0]!.sets = s1[0]!.sets.filter((d) => d.difficultyFilename !== 'a3')
  const narrowed = build(s1, 'title', 'artist')
  assert.deepEqual(effectiveExpansion(narrowed, committed, a), { groupKey: 'A', setKey: setItemKeyOf('A', 'A') })
  // 没提交（存储仍是初值）就被筛掉：选中缺席、键不同于存储 anchor ⇒ 没有分组可沿用
  assert.deepEqual(effectiveExpansion(narrowed, INITIAL_EXPANSION, a), { groupKey: null, setKey: null })
})

// 49m：恢复选中时目标已被筛掉。官方 `CurrentBeatmap` 的 setter 在项表未就绪（或筛选中）时给 `GroupedBeatmap(null, …)`，照样走 `HandleItemSelected` 记下 `ExpandedBeatmapSet`
// （`BeatmapCarousel.cs:344-349,407-411`）；筛选完成后 `HandleFilterCompleted` 把它套回新模型（`:502`），选中项重新可见时它所在的集合已是展开的。
function withoutA3(group: GroupMode): CarouselModel {
  const sets = lib()
  sets[0]!.sets = sets[0]!.sets.filter((d) => d.difficultyFilename !== 'a3')
  return build(sets, 'title', group)
}

test('49m rememberAbsentSelection ① 不分组：选中不在模型里 ⇒ 记下它所在集合的展开位；筛选放开后集合展开、该难度可见，没有被新的「跟随选中」清掉', () => {
  const narrowed = withoutA3('none')
  const sel = advanceSelection(NO_SELECTION, dk('A', 'a3'))
  const remembered = rememberAbsentSelection(narrowed, INITIAL_EXPANSION, sel)
  assert.deepEqual({ groupKey: remembered.groupKey, setKey: remembered.setKey }, { groupKey: null, setKey: setItemKeyOf(null, 'A') })
  // 筛选期间：展开的集合里没有 a3，其余难度可见，没有高亮。
  assert.deepEqual(visibleLabels(narrowed, effectiveExpansion(narrowed, remembered, sel)), ['S:D', 'S:A', 'a1', 'at2', 'S:B', 'S:C'])
  // 提交是空操作：不会把记下的展开位改回「什么都不展开」。
  assert.equal(commitExpansion(narrowed, remembered, sel), remembered)
  // 筛选放开：集合展开，a3 可见。
  const full = build(lib())
  assert.deepEqual(effectiveExpansion(full, remembered, sel), { groupKey: null, setKey: setItemKeyOf(null, 'A') })
  assert.ok(visibleLabels(full, effectiveExpansion(full, remembered, sel)).includes('a3'))
  // 对照（改前的行为）：什么都不记下，放开后集合是收起的、a3 不可见。
  const before = commitExpansion(narrowed, INITIAL_EXPANSION, sel)
  assert.ok(!visibleLabels(full, effectiveExpansion(full, before, sel)).includes('a3'))
})

test('49m rememberAbsentSelection ② 分组：筛选放开后，选中所在的分组与集合都展开（anchor 的分组键从 null 变成真分组 ⇒ 跟随选中）', () => {
  const narrowed = withoutA3('artist')
  const sel = advanceSelection(NO_SELECTION, dk('A', 'a3'))
  const remembered = rememberAbsentSelection(narrowed, INITIAL_EXPANSION, sel)
  const full = grouped()
  assert.deepEqual(effectiveExpansion(full, remembered, sel), { groupKey: 'A', setKey: setItemKeyOf('A', 'A') })
  assert.ok(visibleLabels(full, effectiveExpansion(full, remembered, sel)).includes('a3'))
})

test('49m rememberAbsentSelection ③ 选中在模型里、或没有选中：原样返回同一个引用（可见的选中仍由 commitExpansion 跟随）', () => {
  const m = build(lib())
  const sel = advanceSelection(NO_SELECTION, dk('A', 'a3'))
  assert.equal(rememberAbsentSelection(m, INITIAL_EXPANSION, sel), INITIAL_EXPANSION)
  assert.equal(rememberAbsentSelection(m, INITIAL_EXPANSION, NO_SELECTION), INITIAL_EXPANSION)
})

// ---- 点击 -----------------------------------------------------------------------------------------------

test('R14 点分组标题（未展开）：展开它、旧分组收起、不改选中；选中项在展开后可见 ⇒ 焦点拉回选中项，否则焦点 = 标题', () => {
  const m = grouped()
  const selected = dk('A', 'a3')
  const base = commitExpansion(m, INITIAL_EXPANSION, S(selected)) // {A, S(A,A)}
  // 点 0-9：A 收起，选中项 a3 不可见 ⇒ 焦点 = 标题
  const toZero = toggleGroup(m, base, S(selected), '0-9')
  assert.equal(toZero.stored.groupKey, '0-9')
  assert.deepEqual(toZero.focus, { kind: 'group', groupKey: '0-9' })
  // 再点 A：A 展开，a3 的集合展开位仍在 ⇒ a3 可见 ⇒ 焦点 = 选中项
  const backToA = toggleGroup(m, toZero.stored, S(selected), 'A')
  assert.equal(backToA.stored.groupKey, 'A')
  assert.deepEqual(backToA.focus, { kind: 'diff', diffKey: selected })
})

test('R14 点已展开的分组标题：收起（ExpandedGroup = null），不选任何东西，集合展开位不动；焦点 = 标题', () => {
  const m = grouped()
  const selected = dk('A', 'a3')
  const base = commitExpansion(m, INITIAL_EXPANSION, S(selected))
  const collapsed = toggleGroup(m, base, S(selected), 'A')
  assert.equal(collapsed.stored.groupKey, null)
  assert.equal(collapsed.stored.setKey, setItemKeyOf('A', 'A'))
  assert.deepEqual(collapsed.focus, { kind: 'group', groupKey: 'A' })
  assert.deepEqual(visibleLabels(m, effectiveExpansion(m, collapsed.stored, S(selected))), ['G:0-9', 'G:A', 'G:B'])
  assert.equal(collapsed.kind, 'toggle-group')
})

test('R14 没有选中项时点标题：展开它，焦点 = 标题', () => {
  const m = grouped()
  const r = toggleGroup(m, INITIAL_EXPANSION, S(null), 'B')
  assert.equal(r.stored.groupKey, 'B')
  assert.deepEqual(r.focus, { kind: 'group', groupKey: 'B' })
  assert.deepEqual(r.stored.anchor, { seq: 0, diffKey: null, groupKey: null })
})

test('R15 点集合面板：选它的推荐难度（rows[0]，显示顺序第一个）；已展开的集合再点不收起，会把选中改回推荐难度；reselect 只在要选的就是当前选中项时为真', () => {
  const m = build(lib())
  const setA = m.items[m.indexByKey.get(setItemKeyOf(null, 'A'))!]!
  const first = activateItem(m, INITIAL_EXPANSION, S(null), setA)
  assert.ok(first.kind === 'select')
  assert.equal(first.row.diff.difficultyFilename, 'a1', '推荐难度 = 集内显示顺序第一个（osu 1★），不是存储顺序第一个（osu 3★）')
  assert.equal(first.reselect, false)
  assert.deepEqual(first.focus, { kind: 'diff', diffKey: dk('A', 'a1') })
  // 选中的是 A 里的 a3：再点集合面板 ⇒ 改回 a1（不是收起）
  const again = activateItem(m, commitExpansion(m, INITIAL_EXPANSION, S(dk('A', 'a3'))), S(dk('A', 'a3')), setA)
  assert.ok(again.kind === 'select')
  assert.equal(again.row.diff.difficultyFilename, 'a1')
  assert.equal(again.reselect, false)
  // 选中的正是 a1：reselect
  const same = activateItem(m, commitExpansion(m, INITIAL_EXPANSION, S(dk('A', 'a1'))), S(dk('A', 'a1')), setA)
  assert.ok(same.kind === 'select' && same.reselect === true)
})

test('R16 点难度（集内 / 单独）：选中它自己；已是选中项 ⇒ reselect 且 present（开局的判据见下面「Activation.present」一节）', () => {
  const m = build(lib())
  const a3 = m.items[m.diffIndexByKey.get(dk('A', 'a3'))!]!
  const r = activateItem(m, INITIAL_EXPANSION, S(null), a3)
  assert.ok(r.kind === 'select')
  assert.equal(r.row.diff.difficultyFilename, 'a3')
  assert.equal(r.reselect, false)
  const same = activateItem(m, INITIAL_EXPANSION, S(dk('A', 'a3')), a3)
  assert.ok(same.kind === 'select' && same.reselect && same.present)
  const standalone = build(lib(), 'difficulty')
  const c5 = standalone.items[standalone.diffIndexByKey.get(dk('C', 'c5'))!]!
  assert.equal(c5.kind, 'standalone')
  const s = activateItem(standalone, INITIAL_EXPANSION, S(null), c5)
  assert.ok(s.kind === 'select' && s.row.diff.difficultyFilename === 'c5')
})

test('activateItem 点分组标题走 toggleGroup（单入口）', () => {
  const m = grouped()
  const header = m.items[m.groupIndexByKey.get('B')!]!
  const r = activateItem(m, INITIAL_EXPANSION, S(null), header)
  assert.ok(r.kind === 'toggle-group')
  assert.equal(r.stored.groupKey, 'B')
})

// ---- 滚动目标（R27）与 R26 ---------------------------------------------------------------------------------

function target(m: CarouselModel, stored: ExpansionStored, selected: string | null, focus: Parameters<typeof scrollTargetOf>[3] = null) {
  const expansion = effectiveExpansion(m, stored, S(selected))
  const visible = visibleIndices(m, expansion)
  const t = scrollTargetOf(m, expansion, visible, focus, selected)
  return t === null ? null : { label: label(m.items[visible[t.position]!]!), toTop: t.toTop }
}

test('R27 滚动目标 ① 选中项可见：取它的中心', () => {
  const m = grouped()
  const selected = dk('B', 'b4')
  assert.deepEqual(target(m, commitExpansion(m, INITIAL_EXPANSION, S(selected)), selected), { label: 'b4', toTop: false })
})

test('R27 滚动目标 ② 滚动焦点是标题：取标题的中心；点标题后焦点在标题上，滚到标题', () => {
  const m = grouped()
  const selected = dk('B', 'b4')
  const stored = commitExpansion(m, INITIAL_EXPANSION, S(selected))
  const t = toggleGroup(m, stored, S(selected), '0-9')
  assert.deepEqual(target(m, t.stored, selected, t.focus), { label: 'G:0-9', toTop: false })
})

test('R27 滚动目标 ③ 选中的难度被筛掉：回落到展开集合的**顶**；整个集合也被筛掉：回落到展开分组标题的**顶**', () => {
  const full = grouped()
  const stored = commitExpansion(full, INITIAL_EXPANSION, S(dk('A', 'a3')))
  // 只筛掉 a3
  const s1 = lib()
  s1[0]!.sets = s1[0]!.sets.filter((d) => d.difficultyFilename !== 'a3')
  assert.deepEqual(target(build(s1, 'title', 'artist'), stored, dk('A', 'a3')), { label: 'S:A', toTop: true })
  // 整个集合 A 被筛掉（分组 A 里还有 B）
  const s2 = lib().filter((s) => s.id !== 'A')
  assert.deepEqual(target(build(s2, 'title', 'artist'), stored, dk('A', 'a3')), { label: 'G:A', toTop: true })
  // 分组 A 整个都没了（B 也筛掉）：展开分组不存在 ⇒ 不滚
  const s3 = lib().filter((s) => s.id !== 'A' && s.id !== 'B')
  assert.equal(target(build(s3, 'title', 'artist'), stored, dk('A', 'a3')), null)
})

test('R27 滚动目标 ④ 不分组：选中的难度被筛掉但集合还在 ⇒ 集合顶；不成组又无分组 ⇒ 不滚（没有集合项也没有分组标题）', () => {
  const full = build(lib())
  const stored = commitExpansion(full, INITIAL_EXPANSION, S(dk('A', 'a3')))
  const s1 = lib()
  s1[0]!.sets = s1[0]!.sets.filter((d) => d.difficultyFilename !== 'a3')
  assert.deepEqual(target(build(s1), stored, dk('A', 'a3')), { label: 'S:A', toTop: true })
  // 星级排序（单独成行，不分组）：选中的 a3 被筛掉
  const standaloneFull = build(lib(), 'difficulty')
  const standaloneStored = commitExpansion(standaloneFull, INITIAL_EXPANSION, S(dk('A', 'a3')))
  assert.equal(target(build(s1, 'difficulty'), standaloneStored, dk('A', 'a3')), null)
})

test('R27 单独成行 + 分组：选中的难度被筛掉 ⇒ 回落到展开分组标题的顶（没有集合项）', () => {
  const full = build(lib(), 'difficulty', 'artist')
  const stored = commitExpansion(full, INITIAL_EXPANSION, S(dk('A', 'a3')))
  const s1 = lib()
  s1[0]!.sets = s1[0]!.sets.filter((d) => d.difficultyFilename !== 'a3')
  assert.deepEqual(target(build(s1, 'difficulty', 'artist'), stored, dk('A', 'a3')), { label: 'G:A', toTop: true })
})

test('R26 不复刻：滚动焦点落在模型里存在但不可见的项上时，当作「不在项表里」，回落到展开集合的顶（官方在这里读到「不可见项的 y」这个副产物，除键盘遍历外不可达，43m 再议）', () => {
  const m = grouped()
  const selected = dk('A', 'a3')
  const stored = commitExpansion(m, INITIAL_EXPANSION, S(selected))
  // 焦点在 c5（分组 B 收起，c5 不可见）
  assert.deepEqual(target(m, stored, selected, { kind: 'diff', diffKey: dk('C', 'c5') }), { label: 'S:A', toTop: true })
  // 焦点在一个不存在的分组
  assert.deepEqual(target(m, stored, selected, { kind: 'group', groupKey: 'nope' }), { label: 'S:A', toTop: true })
})

test('R27 没有选中项也没有焦点 ⇒ 回落看展开状态：都空 ⇒ null', () => {
  const m = grouped()
  assert.equal(target(m, INITIAL_EXPANSION, null), null)
  const withGroup = toggleGroup(m, INITIAL_EXPANSION, S(null), 'B').stored
  assert.deepEqual(target(m, withGroup, null), { label: 'G:B', toTop: true })
})

// ---- 43m：Activation.present（点已选中的难度面板 ⇒ 开局，`BeatmapCarousel.cs:380-385`）与 ScrollFocus.set -----------------------

test('Activation.present：每种面板 × 选中 / 未选中——只有「难度面板且已是选中项」才开局；集合面板即使推荐难度就是选中项也只重选（`:376-378`）；分组标题走 toggle-group', () => {
  const m = build(lib()) // 成组、不分组：S:A[a1 a3 at2]，推荐难度 a1
  const setA = m.items[m.indexByKey.get(setItemKeyOf(null, 'A'))!]!
  const a1 = m.items[m.diffIndexByKey.get(dk('A', 'a1'))!]!
  const a3 = m.items[m.diffIndexByKey.get(dk('A', 'a3'))!]!
  const row = (r: ReturnType<typeof activateItem>) => (r.kind === 'select' ? { reselect: r.reselect, present: r.present, diff: r.row.diff.difficultyFilename } : r.kind)
  // 集合面板：未选中 / 选中别的难度 / 选中的正是推荐难度
  assert.deepEqual(row(activateItem(m, INITIAL_EXPANSION, S(null), setA)), { reselect: false, present: false, diff: 'a1' })
  assert.deepEqual(row(activateItem(m, INITIAL_EXPANSION, S(dk('A', 'a3')), setA)), { reselect: false, present: false, diff: 'a1' })
  assert.deepEqual(row(activateItem(m, INITIAL_EXPANSION, S(dk('A', 'a1')), setA)), { reselect: true, present: false, diff: 'a1' }, '重新居中，不开局')
  // 集内难度面板：未选中 / 选中的是它自己
  assert.deepEqual(row(activateItem(m, INITIAL_EXPANSION, S(null), a1)), { reselect: false, present: false, diff: 'a1' })
  assert.deepEqual(row(activateItem(m, INITIAL_EXPANSION, S(dk('A', 'a1')), a3)), { reselect: false, present: false, diff: 'a3' })
  assert.deepEqual(row(activateItem(m, INITIAL_EXPANSION, S(dk('A', 'a1')), a1)), { reselect: true, present: true, diff: 'a1' })
  // 单独成行的难度面板
  const flat = build(lib(), 'difficulty')
  const c5 = flat.items[flat.diffIndexByKey.get(dk('C', 'c5'))!]!
  assert.equal(c5.kind, 'standalone')
  assert.deepEqual(row(activateItem(flat, INITIAL_EXPANSION, S(dk('C', 'c2')), c5)), { reselect: false, present: false, diff: 'c5' })
  assert.deepEqual(row(activateItem(flat, INITIAL_EXPANSION, S(dk('C', 'c5')), c5)), { reselect: true, present: true, diff: 'c5' })
  // 分组标题
  const g = grouped()
  assert.equal(row(activateItem(g, INITIAL_EXPANSION, S(null), g.items[g.groupIndexByKey.get('A')!]!)), 'toggle-group')
})

test('Activation.present：选中的是别的分组里的同一个难度键也算——判据只看难度键（官方 `CheckModelEquality` 按 GroupedBeatmap 相等，一个难度只出现一次）', () => {
  const m = grouped()
  const c5 = m.items[m.diffIndexByKey.get(dk('C', 'c5'))!]!
  const r = activateItem(m, commitExpansion(m, INITIAL_EXPANSION, S(dk('C', 'c5'))), S(dk('C', 'c5')), c5)
  assert.ok(r.kind === 'select' && r.present)
  assert.deepEqual(r.focus, { kind: 'diff', diffKey: dk('C', 'c5') })
})

test('ScrollFocus.set：scrollFocusIndex 在全部项里取集合面板的下标；不存在的键、指向难度或分组的键都是 undefined', () => {
  const m = grouped()
  const setIndex = m.indexByKey.get(setItemKeyOf('A', 'B'))!
  assert.equal(m.items[setIndex]!.kind, 'set')
  assert.equal(scrollFocusIndex(m, { kind: 'set', setKey: setItemKeyOf('A', 'B') }), setIndex)
  assert.equal(scrollFocusIndex(m, { kind: 'set', setKey: setItemKeyOf('A', 'nope') }), undefined)
  // 难度项、分组项的键不能被当成集合键
  const diffKey = m.items.find((it): it is DiffItem => it.kind === 'beatmap')!.key
  assert.equal(scrollFocusIndex(m, { kind: 'set', setKey: diffKey }), undefined)
  assert.equal(scrollFocusIndex(m, { kind: 'set', setKey: groupItemKeyOf('A') }), undefined)
  // 另两种焦点照旧
  assert.equal(scrollFocusIndex(m, { kind: 'group', groupKey: 'A' }), m.groupIndexByKey.get('A'))
  assert.equal(scrollFocusIndex(m, { kind: 'diff', diffKey: dk('A', 'a3') }), m.diffIndexByKey.get(dk('A', 'a3')))
})

test('ScrollFocus.set 的滚动目标：集合面板在可见列表里 ⇒ 取它的**中心**（不是顶）；集合在折叠分组里（不可见）或键不存在 ⇒ 当作不在项表里，回落到展开集合的顶', () => {
  const m = grouped()
  const selected = dk('A', 'a3')
  const stored = commitExpansion(m, INITIAL_EXPANSION, S(selected)) // 展开分组 A、集合 A
  // 同分组里的另一个集合面板 B（可见）
  assert.deepEqual(target(m, stored, selected, { kind: 'set', setKey: setItemKeyOf('A', 'B') }), { label: 'S:B', toTop: false })
  // 展开着的集合自己
  assert.deepEqual(target(m, stored, selected, { kind: 'set', setKey: setItemKeyOf('A', 'A') }), { label: 'S:A', toTop: false })
  // 集合 C 在折叠的分组 B 里：不可见 ⇒ 回落
  assert.deepEqual(target(m, stored, selected, { kind: 'set', setKey: setItemKeyOf('B', 'C') }), { label: 'S:A', toTop: true })
  // 键不存在
  assert.deepEqual(target(m, stored, selected, { kind: 'set', setKey: 's:nope' }), { label: 'S:A', toTop: true })
  // 不分组：全部集合面板都可见
  const plain = build(lib())
  const plainStored = commitExpansion(plain, INITIAL_EXPANSION, S(selected))
  assert.deepEqual(target(plain, plainStored, selected, { kind: 'set', setKey: setItemKeyOf(null, 'C') }), { label: 'S:C', toTop: false })
})

// ---- 随机候选 -------------------------------------------------------------------------------------------

test('randomCandidates：全部难度项（含当前不可见的）、显示顺序、带分组键；不分组为空串；单独成行同样', () => {
  const m = grouped()
  assert.deepEqual(
    randomCandidates(m).map((c) => `${c.group}:${c.row.diff.difficultyFilename}`),
    ['0-9:d15', 'A:a1', 'A:a3', 'A:at2', 'A:b4', 'B:c2', 'B:c5'],
  )
  assert.deepEqual(randomCandidates(build(lib())).map((c) => c.group), ['', '', '', '', '', '', ''])
  assert.equal(randomCandidates(build(lib(), 'difficulty')).length, 7)
  assert.deepEqual(randomCandidates(build([])), [])
})

// ---- 点唱机代表难度 -------------------------------------------------------------------------------------

test('jukeboxRepresentatives：集合顺序 = 显示顺序里首次出现；代表难度 = 存储顺序里最靠前的那一行，不是显示顺序里第一行（`MusicController.cs:269` Beatmaps.First()）', () => {
  const rows = displayRows(build(lib())) // d15, a1, a3, at2, b4, c2, c5
  const reps = jukeboxRepresentatives(rows)
  assert.deepEqual(reps.map((r) => r.diff.difficultyFilename), ['d15', 'a3', 'b4', 'c2'])
  // A 的存储顺序第一个是 a3（3★），显示顺序第一个是 a1（1★）：代表难度是 a3
  assert.equal(rows.find((r) => r.set.id === 'A')!.diff.difficultyFilename, 'a1')
})

test('jukeboxRepresentatives：存储顺序第一个难度被筛掉 ⇒ 取剩下的行里存储顺序最靠前的；集合首次出现的位置不变', () => {
  const rows = displayRows(build(lib())).filter((r) => r.diff.difficultyFilename !== 'a3') // d15, a1, at2, b4, c2, c5
  const reps = jukeboxRepresentatives(rows)
  assert.deepEqual(reps.map((r) => `${r.set.id}:${r.diff.difficultyFilename}`), ['D:d15', 'A:a1', 'B:b4', 'C:c2'])
  // a1 在存储里排在 at2 前（存储顺序 a3, a1, at2）
  const onlyLate = displayRows(build(lib())).filter((r) => r.diff.difficultyFilename === 'at2' || r.set.id !== 'A')
  assert.equal(jukeboxRepresentatives(onlyLate).find((r) => r.set.id === 'A')!.diff.difficultyFilename, 'at2')
  assert.deepEqual(jukeboxRepresentatives([]), [])
})

test('jukeboxRepresentatives：同一集合的行分散在显示顺序里（分组）时，集合顺序按首次出现，代表难度仍按存储顺序', () => {
  const sets = [mkSet('E', 'Eart', 'Echo', [['e-fast', 'osu', 2, { bpmMax: 220 }], ['e-slow', 'osu', 1, { bpmMax: 100 }]]), mkSet('F', 'Fart', 'Foxtrot', [['f1', 'osu', 1, { bpmMax: 130 }]])]
  const rows = displayRows(build(sets, 'title', 'bpm')) // 100-150: e-slow, f1 ; 200-250: e-fast
  assert.deepEqual(rows.map((r) => r.diff.difficultyFilename), ['e-slow', 'f1', 'e-fast'])
  assert.deepEqual(jukeboxRepresentatives(rows).map((r) => r.diff.difficultyFilename), ['e-fast', 'f1'])
})

// ---- 难度面板的变体文字 ---------------------------------------------------------------------------------

test('difficultyVariantLabel：只有 mania 有变体文字 `[nK]`（`PanelBeatmap.cs:286-303`）；其余 ruleset 为 null', () => {
  const row = (mode: 'osu' | 'taiko' | 'catch' | 'mania', cs: number): SongSelectRow => ({ set: mkSet('X', 'a', 't', []), diff: diff('x', { mode, cs }) })
  assert.equal(difficultyVariantLabel(row('osu', 4)), null)
  assert.equal(difficultyVariantLabel(row('taiko', 4)), null)
  assert.equal(difficultyVariantLabel(row('catch', 4)), null)
  assert.equal(difficultyVariantLabel(row('mania', 4)), '[4K]')
  assert.equal(difficultyVariantLabel(row('mania', 7)), '[7K]')
  assert.equal(difficultyVariantLabel(row('mania', 10)), '[10K]')
})

test('difficultyVariantLabel：CS 取整是银行家舍入（.NET Math.Round 默认），至少 1 列；超过 10 列拆双舞台后总列数 = 每舞台列数 × 2（奇数损失一列）', () => {
  const row = (cs: number): SongSelectRow => ({ set: mkSet('X', 'a', 't', []), diff: diff('x', { mode: 'mania', cs }) })
  assert.equal(difficultyVariantLabel(row(4.5)), '[4K]') // 4.5 → 4（偶数）
  assert.equal(difficultyVariantLabel(row(5.5)), '[6K]') // 5.5 → 6（偶数）
  assert.equal(difficultyVariantLabel(row(6.5)), '[6K]')
  assert.equal(difficultyVariantLabel(row(0)), '[1K]')
  assert.equal(difficultyVariantLabel(row(0.2)), '[1K]')
  assert.equal(difficultyVariantLabel(row(11)), '[10K]') // 11 > 10 ⇒ 每舞台 5 × 2
  assert.equal(difficultyVariantLabel(row(12)), '[12K]')
  assert.equal(difficultyVariantLabel(row(18)), '[18K]')
})

// ---- 规模 -----------------------------------------------------------------------------------------------

test('规模：3 万个集合（各 2 个难度）的构建、可见性、派生展开、滚动目标的比较次数在 O(N log N) 之内（只防指数 / 二次级回归，不是性能基准；91：不再比墙钟）', () => {
  const sets: StoredBeatmapSetMeta[] = []
  for (let i = 0; i < 30000; i++) sets.push(mkSet(`s${i}`, `${String.fromCharCode(65 + (i % 26))}rtist ${i}`, `Title ${String(i).padStart(6, '0')}`, [[`d${i}a`, 'osu', 1 + (i % 7)], [`d${i}b`, 'taiko', 2]]))
  // 91：复杂度护栏改数操作次数，不比墙钟（负载下墙钟会假红）。包住 Array.prototype.sort，数比较器被调用的次数；
  // 60000 行（N）一次归并 / TimSort 约 N·log2N ≈ 0.95M 次比较，上界取 2·N·log2N（留给分组前后的几趟排序）；O(N²) 的实现会到 10 的 9 次方量级。
  // 超过上界就在比较器里直接抛，不把二次级的实现跑完再断言。finally 里还原。
  const N = 60000
  const compareBudget = Math.ceil(2 * N * Math.log2(N))
  let compares = 0
  const realSort = Array.prototype.sort
  Array.prototype.sort = function (this: unknown[], cmp?: (a: unknown, b: unknown) => number): unknown[] {
    if (typeof cmp !== 'function') return realSort.call(this)
    return realSort.call(this, (a: unknown, b: unknown) => {
      if (++compares > compareBudget) throw new Error(`排序比较次数超过 2·N·log2N = ${compareBudget}（N = ${N}）：复杂度退化`)
      return cmp(a, b)
    })
  } as typeof Array.prototype.sort
  let m: CarouselModel
  let visible: number[]
  let t: ReturnType<typeof scrollTargetOf>
  try {
    m = build(sets, 'title', 'artist')
    const selected = dk('s12345', 'd12345a')
    const stored = commitExpansion(m, INITIAL_EXPANSION, S(selected))
    const expansion = effectiveExpansion(m, stored, S(selected))
    visible = visibleIndices(m, expansion)
    t = scrollTargetOf(m, expansion, visible, null, selected)
  } finally {
    Array.prototype.sort = realSort
  }
  assert.ok(compares > 0, '前提：构建确实走了带比较器的排序（计数钩子生效）')
  assert.equal(m.rowCount, 60000)
  assert.ok(t !== null && !t.toTop)
  // 26 个分组标题 + 选中所在分组的集合面板（30000 / 26 ≈ 1154）+ 展开集合的 2 个难度
  assert.ok(visible.length < 26 + 1160 + 2 + 1, `可见项数 ${visible.length}`)
  assert.ok(visible.length > 26 + 1150)
  assert.ok(compares <= compareBudget, `排序比较次数 ${compares}，上界 ${compareBudget}`)
})

// ---- 管线性质：排序 → 分组 → 模型（90 种排序 × 分组组合，随机夹具）------------------------------------------------

/** 确定性伪随机（LCG），不依赖 Math.random，失败可复现。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function randomLibrary(seed: number): StoredBeatmapSetMeta[] {
  const rnd = lcg(seed)
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!
  const words = ['alpha', 'Beta', 'gamma', '9lives', '', 'ÅNGSTRÖM', '[x]', 'Delta']
  const modes = ['osu', 'taiko', 'catch', 'mania'] as const
  const sets: StoredBeatmapSetMeta[] = []
  const n = 4 + Math.floor(rnd() * 12)
  for (let i = 0; i < n; i++) {
    const count = 1 + Math.floor(rnd() * 4)
    const artist = pick(words)
    const title = pick(words)
    const creator = pick(words)
    const diffs: DiffSpec[] = Array.from({ length: count }, (_, k) => [
      `s${i}-d${k}`,
      pick(modes),
      Math.round(rnd() * 90) / 10,
      { creator, ...(rnd() < 0.3 ? { artist: pick(words) } : {}), bpmMax: 60 + Math.floor(rnd() * 200), lengthMs: 30_000 + Math.floor(rnd() * 200_000), beatmapMd5: `m${i}-${k}` },
    ])
    sets.push(mkSet(`s${String(i).padStart(2, '0')}`, artist, title, diffs, Math.floor(rnd() * 5) * 1000))
  }
  return sets
}

test('管线性质：81 种排序 × 分组 × 方向 × 20 份随机夹具——集合面板恰好每（分组，集合）一个、紧跟其难度、难度项数 = 行数；成组时集内顺序 = ruleset 再星级；每个难度恰好进一个桶（收藏分组只含收藏的难度）', () => {
  const sorts: SortMode[] = ['artist', 'creator', 'bpm', 'dateAdded', 'difficulty', 'length', 'source', 'title', 'lastPlayed']
  const groupModes: GroupMode[] = ['none', 'artist', 'creator', 'bpm', 'difficulty', 'length', 'title', 'favourites', 'lastPlayed']
  const ruleOrder = { osu: 0, taiko: 1, catch: 2, mania: 3 } as const
  let combos = 0
  for (let seed = 1; seed <= 20; seed++) {
    const sets = randomLibrary(seed)
    const rows = flattenLibrary(sets)
    const lastPlayedMap = new Map(rows.filter((_, i) => i % 3 === 0).map((r, i) => [r.diff.beatmapMd5, 1_700_000_000_000 - i * 86_400_000 * 9] as const))
    const favoriteKeys = new Set(rows.filter((_, i) => i % 4 === 0).map((r) => `${r.set.id}::${r.diff.difficultyFilename}`))
    for (const sort of sorts) {
      for (const group of groupModes) {
        for (const reversed of [false, true]) {
          const together = setsGroupedTogether(sort, group)
          const sorted = sortRows(rows, sort, reversed, { setsTogether: together, lastPlayedMap, nonHiddenRowsBySet: undefined })
          assert.equal(sorted.length, rows.length)
          const groups = groupRows(sorted, group, { lastPlayedMap, favoriteKeys, nowMs: 1_700_000_000_000 + 86_400_000 })
          const model = buildCarouselModel({ groups, hasGroups: group !== 'none', setsTogether: together })
          const at = `seed=${seed} ${sort}×${group} reversed=${reversed}`
          combos++

          // 每个难度恰好一次
          const seen = new Set<string>()
          for (const it of model.items) if (it.kind === 'beatmap' || it.kind === 'standalone') {
            assert.ok(!seen.has(it.diffKey), `${at} 难度重复 ${it.diffKey}`)
            seen.add(it.diffKey)
          }
          // 收藏分组照官方只列收藏的难度（`defineGroupByFavourites` 对非收藏返回空），其余分组每个难度都在。
          const expectedKeys = group === 'favourites' ? rows.filter((r) => favoriteKeys.has(`${r.set.id}::${r.diff.difficultyFilename}`)) : rows
          assert.ok(expectedKeys.length > 0 && (group !== 'favourites' || expectedKeys.length < rows.length), `${at} 夹具要同时有收藏与未收藏`)
          assert.equal(seen.size, expectedKeys.length, at)
          assert.equal(model.rowCount, expectedKeys.length, at)
          assert.equal(new Set(model.items.map((i) => i.key)).size, model.items.length, `${at} 键重复`)

          // 结构：分组标题（有分组时）→ 集合面板 → 难度 …，成组时集合面板之后紧跟它的难度，且每个（分组，集合）只有一个集合面板
          const setItems = new Set<string>()
          let currentSet: string | null = null
          let currentGroup: string | null = null
          let lastInSet: SongSelectRow | null = null
          for (const it of model.items) {
            if (it.kind === 'group') {
              currentGroup = it.groupKey
              currentSet = null
              lastInSet = null
            } else if (it.kind === 'set') {
              assert.ok(together, `${at} 单独成行不应有集合面板`)
              assert.ok(!setItems.has(it.key), `${at} 同一（分组，集合）出现两个集合面板`)
              setItems.add(it.key)
              currentSet = it.setId
              lastInSet = null
              assert.equal(it.groupKey, group === 'none' ? null : currentGroup, at)
              assert.ok(it.rows.length >= 1)
            } else if (together) {
              assert.equal(it.kind, 'beatmap', at)
              assert.equal(it.setId, currentSet, `${at} 集内难度必须紧跟自己的集合面板`)
              if (lastInSet) {
                const a = lastInSet
                const b = it.row
                const cmp = ruleOrder[a.diff.mode] - ruleOrder[b.diff.mode] || a.diff.starRating - b.diff.starRating
                assert.ok(cmp <= 0, `${at} 集内顺序必须是 ruleset 再星级`)
              }
              lastInSet = it.row
            } else {
              assert.equal(it.kind, 'standalone', at)
            }
          }
          // 集合面板的 rows = 它下面紧跟的难度行
          for (let i = 0; i < model.items.length; i++) {
            const it = model.items[i]!
            if (it.kind !== 'set') continue
            const following: string[] = []
            for (let j = i + 1; j < model.items.length && model.items[j]!.kind === 'beatmap'; j++) following.push(label(model.items[j]!))
            assert.deepEqual(it.rows.map((r) => r.diff.difficultyFilename), following, at)
          }
          // R6：分组标题的数量
          for (const it of model.items) {
            if (it.kind !== 'group') continue
            const bucket = groups.find((g) => g.key === it.groupKey)!
            assert.equal(it.count, together ? new Set(bucket.rows.map((r) => r.set.id)).size : bucket.rows.length, at)
          }
        }
      }
    }
  }
  assert.equal(combos, 20 * 81 * 2)
})

test('管线性质：成组时同一集合的行在排序结果里是连续的（官方比较器的集合级键保证），方向开关不破坏连续性', () => {
  const sorts: SortMode[] = ['artist', 'creator', 'bpm', 'dateAdded', 'length', 'source', 'title', 'lastPlayed']
  for (let seed = 100; seed < 130; seed++) {
    const rows = flattenLibrary(randomLibrary(seed))
    const lastPlayedMap = new Map(rows.filter((_, i) => i % 2 === 0).map((r, i) => [r.diff.beatmapMd5, 1_000_000 + i * 1000] as const))
    for (const sort of sorts) {
      for (const reversed of [false, true]) {
        const sorted = sortRows(rows, sort, reversed, { setsTogether: true, lastPlayedMap })
        const closed = new Set<string>()
        let prev: string | null = null
        for (const r of sorted) {
          if (r.set.id !== prev) {
            assert.ok(!closed.has(r.set.id), `seed=${seed} ${sort} reversed=${reversed}: 集合 ${r.set.id} 的行被别的集合隔开`)
            if (prev !== null) closed.add(prev)
            prev = r.set.id
          }
        }
      }
    }
  }
})
