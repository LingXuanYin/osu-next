import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import type { ImportOutcome } from '../storage/import.ts'
import { flattenLibrary, groupRows, sortRows, type GroupMode, type SongSelectRow } from './songSelectFilter.ts'
import { buildCarouselModel, displayRows } from './songSelectCarousel.ts'
import { reacquireSelection, replacementsFromOutcomes, reacquireAfterHide, pickFallbackAfterSetRemoval, pickFirstSelectableInSet, pickSingleSetResult } from './songSelectReacquire.ts'

// 35b 号追加票：选中项重取规则的单测。每条用例的期望都对着 `songSelectReacquire.ts` 头注释引用的
// 官方行号写（① `BeatmapCarousel.cs:251-279`，② `SongSelect.cs:600-640`）。

function diff(filename: string, over: Partial<StoredDifficultyMeta> = {}): StoredDifficultyMeta {
  return {
    difficultyFilename: filename,
    title: '35b',
    titleUnicode: '35b',
    artist: '35b-agent',
    artistUnicode: '35b-agent',
    creator: '35b-agent',
    version: filename.replace(/\.osu$/, ''),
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
    beatmapSetId: 835000,
    beatmapMd5: `md5-${filename}`,
    ...over,
  }
}

function set(id: string, diffs: StoredDifficultyMeta[]): StoredBeatmapSetMeta {
  return { id, addedAt: 0, filename: `${id}.osz`, contentHash: `hash-${id}`, sets: diffs }
}

function rowOf(rows: readonly SongSelectRow[], setId: string, filename: string): SongSelectRow {
  const row = rows.find((r) => r.set.id === setId && r.diff.difficultyFilename === filename)
  if (!row) throw new Error(`fixture 里没有 ${setId}/${filename}`)
  return row
}

const allSelectable = (): boolean => true
const NO_REPLACEMENTS: ReadonlyMap<string, string> = new Map()

/** 35c ① 的夹具：把「隐藏」建模成"这个 md5 不在可见集合里"（产品里 `hiddenMd5s` 就是这么用的）。 */
function isDifficultyHiddenInFixture(hiddenRow: SongSelectRow, row: SongSelectRow): boolean {
  return row.diff.beatmapMd5 === hiddenRow.diff.beatmapMd5
}

test('选中项仍在库里且可选 ⇒ keep，返回的是刷新后那份行对象（官方 :601 refetch）', () => {
  const before = flattenLibrary([set('S', [diff('a.osu'), diff('b.osu', { od: 3 })])])
  // 刷新后同一个集合 id、同一个文件名，但元数据对象是新的一份（例如星级被重算过）。
  const after = flattenLibrary([set('S', [diff('a.osu'), diff('b.osu', { od: 3, starRating: 4.2 })])])
  const outcome = reacquireSelection(rowOf(before, 'S', 'b.osu'), after, allSelectable, NO_REPLACEMENTS)
  assert.equal(outcome.kind, 'keep')
  assert.ok(outcome.kind === 'keep')
  assert.equal(outcome.row, rowOf(after, 'S', 'b.osu'))
  assert.equal(outcome.row.diff.starRating, 4.2)
})

test('集合被替换、BeatmapID 为 0 ⇒ 按 DifficultyName + Ruleset 认领替换版里的同名难度（:258-260 第二档）', () => {
  const oldSet = set('OLD', [diff('alpha.osu', { od: 1 }), diff('beta.osu', { od: 2 })])
  const previous = rowOf(flattenLibrary([oldSet]), 'OLD', 'beta.osu')
  // 新集合里同名难度排在第二个——「新集合第一个难度」这种错误实现会选到 alpha。
  const after = flattenLibrary([set('NEW', [diff('alpha.osu', { od: 4 }), diff('beta.osu', { od: 8 })])])
  const outcome = reacquireSelection(previous, after, allSelectable, new Map([['OLD', 'NEW']]))
  assert.deepEqual(
    outcome.kind === 'select' ? { via: outcome.via, set: outcome.row.set.id, file: outcome.row.diff.difficultyFilename, od: outcome.row.diff.od } : outcome,
    { via: 'replacement-match', set: 'NEW', file: 'beta.osu', od: 8 },
  )
})

test('认领按难度名而不是文件名：替换版改了 .osu 文件名、难度名不变仍能认领', () => {
  const oldSet = set('OLD', [diff('old-name.osu', { version: 'Insane' })])
  const previous = rowOf(flattenLibrary([oldSet]), 'OLD', 'old-name.osu')
  const after = flattenLibrary([set('NEW', [diff('easy.osu', { version: 'Easy' }), diff('renamed-file.osu', { version: 'Insane' })])])
  const outcome = reacquireSelection(previous, after, allSelectable, new Map([['OLD', 'NEW']]))
  assert.ok(outcome.kind === 'select')
  assert.equal(outcome.row.diff.difficultyFilename, 'renamed-file.osu')
})

test('OnlineID > 0 优先于难度名（:259 先于 :260）', () => {
  const oldSet = set('OLD', [diff('beta.osu', { version: 'Beta', beatmapId: 77 })])
  const previous = rowOf(flattenLibrary([oldSet]), 'OLD', 'beta.osu')
  const after = flattenLibrary([
    set('NEW', [diff('beta.osu', { version: 'Beta', beatmapId: 88 }), diff('gamma.osu', { version: 'Gamma', beatmapId: 77 })]),
  ])
  const outcome = reacquireSelection(previous, after, allSelectable, new Map([['OLD', 'NEW']]))
  assert.ok(outcome.kind === 'select')
  assert.equal(outcome.row.diff.difficultyFilename, 'gamma.osu')
})

test('同名但模式不同不算对应（:260 还要求 Ruleset 相等）⇒ 无对应 ⇒ random', () => {
  const oldSet = set('OLD', [diff('x.osu', { version: 'Hard', mode: 'osu' })])
  const previous = rowOf(flattenLibrary([oldSet]), 'OLD', 'x.osu')
  const after = flattenLibrary([set('NEW', [diff('x.osu', { version: 'Hard', mode: 'taiko' })])])
  assert.deepEqual(reacquireSelection(previous, after, allSelectable, new Map([['OLD', 'NEW']])), { kind: 'random' })
})

test('替换版里没有对应难度 ⇒ random，不回落到替换版的其它难度（:622 的集合是已标删的旧集合）', () => {
  const oldSet = set('OLD', [diff('gone.osu', { version: 'Gone' })])
  const previous = rowOf(flattenLibrary([oldSet]), 'OLD', 'gone.osu')
  const after = flattenLibrary([
    set('NEW', [diff('renamed.osu', { version: 'Renamed' })]),
    set('OTHER', [diff('other.osu', { version: 'Other' })]),
  ])
  assert.deepEqual(reacquireSelection(previous, after, allSelectable, new Map([['OLD', 'NEW']])), { kind: 'random' })
})

test('认领有消耗语义（:278）：旧集合两个同名难度，只有排在前面的那个认领到新集合唯一的同名难度', () => {
  const oldSet = set('OLD', [diff('first.osu', { version: 'Dup' }), diff('second.osu', { version: 'Dup' })])
  const oldRows = flattenLibrary([oldSet])
  const after = flattenLibrary([set('NEW', [diff('only.osu', { version: 'Dup' })])])
  const replacements = new Map([['OLD', 'NEW']])

  const first = reacquireSelection(rowOf(oldRows, 'OLD', 'first.osu'), after, allSelectable, replacements)
  assert.ok(first.kind === 'select')
  assert.equal(first.row.diff.difficultyFilename, 'only.osu')

  assert.deepEqual(reacquireSelection(rowOf(oldRows, 'OLD', 'second.osu'), after, allSelectable, replacements), { kind: 'random' })
})

test('认领到的新难度不可选（被隐藏）⇒ 在替换版这个集合里取第一个可选难度（:618-633，集合 = 重取到的那份难度所在集合）', () => {
  const oldSet = set('OLD', [diff('a.osu', { version: 'A' }), diff('b.osu', { version: 'B' })])
  const previous = rowOf(flattenLibrary([oldSet]), 'OLD', 'b.osu')
  const after = flattenLibrary([
    set('NEW', [diff('a.osu', { version: 'A', beatmapMd5: 'new-a' }), diff('b.osu', { version: 'B', beatmapMd5: 'new-b' })]),
  ])
  const isSelectable = (r: SongSelectRow): boolean => r.diff.beatmapMd5 !== 'new-b'
  const outcome = reacquireSelection(previous, after, isSelectable, new Map([['OLD', 'NEW']]))
  assert.deepEqual(
    outcome.kind === 'select' ? { via: outcome.via, file: outcome.row.diff.difficultyFilename } : outcome,
    { via: 'same-set', file: 'a.osu' },
  )
})

test('没有替换、选中难度变得不可选 ⇒ 同一集合第一个可选难度；整个集合都不可选 ⇒ random', () => {
  const rows = flattenLibrary([set('S', [diff('a.osu'), diff('b.osu'), diff('c.osu')])])
  const previous = rowOf(rows, 'S', 'b.osu')

  const onlyBHidden = reacquireSelection(previous, rows, (r) => r.diff.difficultyFilename !== 'b.osu', NO_REPLACEMENTS)
  assert.ok(onlyBHidden.kind === 'select')
  assert.equal(onlyBHidden.via, 'same-set')
  assert.equal(onlyBHidden.row.diff.difficultyFilename, 'a.osu')

  assert.deepEqual(reacquireSelection(previous, rows, () => false, NO_REPLACEMENTS), { kind: 'random' })
})

test('选中集合已不在库里、也没有替换记录 ⇒ random', () => {
  const previous = rowOf(flattenLibrary([set('GONE', [diff('a.osu')])]), 'GONE', 'a.osu')
  const after = flattenLibrary([set('OTHER', [diff('a.osu')])])
  assert.deepEqual(reacquireSelection(previous, after, allSelectable, NO_REPLACEMENTS), { kind: 'random' })
})

test('同一批里同一集合被连续替换两次（A→B→C）⇒ 顺着链在 C 里认领；替换记录成环也不会死循环', () => {
  const previous = rowOf(flattenLibrary([set('A', [diff('x.osu', { version: 'X' })])]), 'A', 'x.osu')
  const after = flattenLibrary([set('C', [diff('y.osu', { version: 'Y' }), diff('x2.osu', { version: 'X' })])])
  const chained = reacquireSelection(previous, after, allSelectable, new Map([['A', 'B'], ['B', 'C']]))
  assert.ok(chained.kind === 'select')
  assert.equal(chained.row.set.id, 'C')
  assert.equal(chained.row.diff.difficultyFilename, 'x2.osu')

  // 病态输入：B↔A 互指。只要能返回就行（不认领到任何东西 ⇒ random）。
  assert.deepEqual(reacquireSelection(previous, after, allSelectable, new Map([['A', 'B'], ['B', 'A']])), { kind: 'random' })
})

test('replacementsFromOutcomes 只收 replaced，记成 replacedId → id', () => {
  const outcomes: ImportOutcome[] = [
    { kind: 'imported', id: 'N1', filename: 'n1.osz' },
    { kind: 'replaced', id: 'NEW', replacedId: 'OLD', replacedContentHash: 'OLD-HASH', filename: 'v2.osz' },
    { kind: 'duplicate', filename: 'dup.osz', existingId: 'E' },
    { kind: 'failed', filename: 'bad.osz', error: new Error('x') },
  ]
  assert.deepEqual([...replacementsFromOutcomes(outcomes)], [['OLD', 'NEW']])
})

// ---------------------------------------------------------------------------------------------
// 35c：另外四条回落（D51 的 ① / ② / ③④ / ⑤）。行号出处逐条写在 `songSelectReacquire.ts` 里对应
// 函数的头注释；这里的期望值全部按那些行号推出来，不是照当前实现反填的。
// ---------------------------------------------------------------------------------------------

test('① 隐藏当前选中难度（`SongSelect.cs:618-633`）：同集合里第一个可选难度，不是随机', () => {
  const rows = flattenLibrary([set('S', [diff('a.osu'), diff('b.osu'), diff('c.osu')])])
  const hidden = rowOf(rows, 'S', 'b.osu')

  // b 刚刚被标隐藏 ⇒ `isSelectable` 只看它自己的 md5。
  const outcome = reacquireAfterHide(
    hidden,
    rows,
    (r) => !isDifficultyHiddenInFixture(hidden, r),
  )
  assert.ok(outcome.kind === 'select')
  assert.equal(outcome.via, 'same-set')
  // 「第一个」= 存储顺序里的第一个（官方 `validBeatmaps.First()` 取的是集合 `Beatmaps` 的顺序）。
  assert.equal(outcome.row.diff.difficultyFilename, 'a.osu')

  // 病态输入（调用方没守住 canHide 的前提）：整个集合都不可选 ⇒ 随机兜底，而不是选中隐藏项。
  assert.deepEqual(reacquireAfterHide(hidden, rows, () => false), { kind: 'random' })
})

// ② 删除当前选中的整份集合：43o 起扫的是**模型的全部项**（含分组标题、集合面板、集内难度），下标是选中难度项在其中的位置。
// 夹具必须有「一个集合多个难度」且选中的不是该集合第一个难度（35c 起的判别性要求，见 `pickFallbackAfterSetRemoval` 的文档）；
// 成组时的向前扫另有一条判别性用例：前一个集合有多个难度时，回落要落在它的**第一个**难度（集合面板的推荐难度），不是最后一个。

function modelOf(sets: StoredBeatmapSetMeta[], opts: { setsTogether: boolean; group?: GroupMode }) {
  const group = opts.group ?? 'none'
  const groups = groupRows(flattenLibrary(sets), group)
  return buildCarouselModel({ groups, hasGroups: group !== 'none', setsTogether: opts.setsTogether })
}

function indexOfDiff(model: ReturnType<typeof modelOf>, setId: string, filename: string): number {
  const index = model.diffIndexByKey.get(setId + String.fromCharCode(0) + filename)
  if (index === undefined) throw new Error(`模型里没有 ${setId}/${filename}`)
  return index
}

const pickName = (row: SongSelectRow | null): string | null => (row ? `${row.set.id}/${row.diff.difficultyFilename}` : null)

test('② 删除当前选中的集合（`BeatmapCarousel.cs:186-204`），成组：向后第一个集合面板的推荐难度（不是按下标索引删除后的表）', () => {
  const model = modelOf(
    [set('A', [diff('a1.osu')]), set('B', [diff('b1.osu'), diff('b2.osu')]), set('C', [diff('c1.osu'), diff('c2.osu')]), set('D', [diff('d1.osu')])],
    { setsTogether: true },
  )
  // 项：[setA, a1, setB, b1, b2, setC, c1, c2, setD, d1]。选中 b2（下标 4）、删 B：向后 setC ⇒ C 的第一个难度 c1（不是 c2）。
  const picked = pickFallbackAfterSetRemoval(model.items, indexOfDiff(model, 'B', 'b2.osu'), new Set(['B']), allSelectable)
  assert.equal(pickName(picked), 'C/c1.osu')
})

test('② 向后扫跳过本批一并被删的集合（`:222-223`）', () => {
  const model = modelOf([set('A', [diff('a1.osu')]), set('B', [diff('b1.osu')]), set('C', [diff('c1.osu')]), set('D', [diff('d1.osu')])], { setsTogether: true })
  const picked = pickFallbackAfterSetRemoval(model.items, indexOfDiff(model, 'B', 'b1.osu'), new Set(['B', 'C']), allSelectable)
  assert.equal(pickName(picked), 'D/d1.osu')
})

test('② 成组、在末尾删：向后无项，向前回到前一个集合的集合面板——落在它的**第一个**难度（旧实现按扁平行扫，落在最后一个难度）', () => {
  const model = modelOf([set('A', [diff('a1.osu')]), set('B', [diff('b1.osu'), diff('b2.osu')]), set('C', [diff('c1.osu'), diff('c2.osu')])], { setsTogether: true })
  // 项：[setA, a1, setB, b1, b2, setC, c1, c2]。选中 c2（下标 7）、删 C：向前从 7 起，c2、c1 是集内难度（成组时不可选），setC 被排除，b2、b1 同样不可选，setB ⇒ b1。
  const picked = pickFallbackAfterSetRemoval(model.items, indexOfDiff(model, 'C', 'c2.osu'), new Set(['C']), allSelectable)
  assert.equal(pickName(picked), 'B/b1.osu')
})

test('② 单独成行（不成组）：难度项自己就是可选项，行为与逐行扫描相同（含 oldIndex 本身被排除后向前）', () => {
  const model = modelOf([set('A', [diff('a1.osu')]), set('B', [diff('b1.osu'), diff('b2.osu')]), set('C', [diff('c1.osu')]), set('D', [diff('d1.osu')])], { setsTogether: false })
  // 项（全是单独难度）：[a1, b1, b2, c1, d1]。选中 b2（下标 2）、删 B ⇒ 向后 c1。
  assert.equal(pickName(pickFallbackAfterSetRemoval(model.items, 2, new Set(['B']), allSelectable)), 'C/c1.osu')
  // 选中 b1（下标 1）：向后 b2 被排除 ⇒ c1。
  assert.equal(pickName(pickFallbackAfterSetRemoval(model.items, 1, new Set(['B']), allSelectable)), 'C/c1.osu')
  // 删末尾的 D（下标 4）：向后无项；向前从 4 起 d1 被排除，c1 ⇒ C/c1。
  assert.equal(pickName(pickFallbackAfterSetRemoval(model.items, 4, new Set(['D']), allSelectable)), 'C/c1.osu')
})

test('② 带分组：分组标题不是可选项（`CheckValidForSetSelection` 对 GroupDefinition 返回 false，`:579-580`），向后越过它落到下一组的第一个集合', () => {
  const model = modelOf(
    [
      set('A', [diff('a1.osu', { artist: 'Alpha' })]),
      set('B', [diff('b1.osu', { artist: 'Alpha' }), diff('b2.osu', { artist: 'Alpha' })]),
      set('C', [diff('c1.osu', { artist: 'Beta' }), diff('c2.osu', { artist: 'Beta' })]),
    ],
    { setsTogether: true, group: 'artist' },
  )
  // 项：[grpA, setA, a1, setB, b1, b2, grpB, setC, c1, c2]。选中 b2、删 B：向后 grpB（不可选）⇒ setC ⇒ c1。
  const picked = pickFallbackAfterSetRemoval(model.items, indexOfDiff(model, 'B', 'b2.osu'), new Set(['B']), allSelectable)
  assert.equal(pickName(picked), 'C/c1.osu')
  // 删 C（末组）：向前从末尾起，越过 setC（排除）、b2、b1（集内难度）、setB ⇒ B 的第一个难度。
  const back = pickFallbackAfterSetRemoval(model.items, indexOfDiff(model, 'C', 'c2.osu'), new Set(['C']), allSelectable)
  assert.equal(pickName(back), 'B/b1.osu')
})

test('② 集合面板里的难度不可选（隐藏）由 isSelectable 跳过：取该集合第一个可选难度；整集都不可选则继续扫', () => {
  const model = modelOf([set('A', [diff('a1.osu')]), set('B', [diff('b1.osu'), diff('b2.osu')]), set('C', [diff('c1.osu'), diff('c2.osu')]), set('D', [diff('d1.osu')])], { setsTogether: true })
  const from = indexOfDiff(model, 'B', 'b2.osu')
  // c1 被隐藏：setC ⇒ c2。
  assert.equal(pickName(pickFallbackAfterSetRemoval(model.items, from, new Set(['B']), (r) => r.diff.difficultyFilename !== 'c1.osu')), 'C/c2.osu')
  // C 整集不可选：setC 跳过，setD ⇒ d1。
  assert.equal(pickName(pickFallbackAfterSetRemoval(model.items, from, new Set(['B']), (r) => r.set.id !== 'C')), 'D/d1.osu')
})

test('② 选中项不在项表里（oldIndex = null）⇒ 官方 `CurrentSelectionIndex != null` 为假，整段跳过 ⇒ null（旧实现把「找不到」当 0 往后扫，是偏差）', () => {
  const model = modelOf([set('A', [diff('a1.osu')]), set('B', [diff('b1.osu')])], { setsTogether: true })
  assert.equal(pickFallbackAfterSetRemoval(model.items, null, new Set(['A']), allSelectable), null)
})

test('② 删除前项表里只剩被排除的集合 / 空表 ⇒ 没有可选项（调用方据此清空选中）', () => {
  const model = modelOf([set('B', [diff('b1.osu')]), set('D', [diff('d1.osu')])], { setsTogether: true })
  assert.equal(pickFallbackAfterSetRemoval(model.items, 1, new Set(['B', 'D']), allSelectable), null)
  assert.equal(pickFallbackAfterSetRemoval([], 0, new Set(), allSelectable), null)
})

test('② 向后扫从「删除前下标 + 1」起，向前扫从 min(count − 1, 下标) 起且含下标本身（`:187,200`）', () => {
  const model = modelOf([set('A', [diff('a1.osu')]), set('B', [diff('b1.osu')]), set('C', [diff('c1.osu')])], { setsTogether: false })
  // 单独成行 [a1, b1, c1]，选中 b1（下标 1）、只删了 A（与选中无关的集合被排除，选中项自己是可选项）：向后 c1。
  assert.equal(pickName(pickFallbackAfterSetRemoval(model.items, 1, new Set(['A']), allSelectable)), 'C/c1.osu')
  // 下标越界（比表长大）：向后无项；向前从 count − 1 起。
  assert.equal(pickName(pickFallbackAfterSetRemoval(model.items, 99, new Set(['C']), allSelectable)), 'B/b1.osu')
})

test('R24 隐藏回落 `pickFirstSelectableInSet`：取存储顺序里第一个可选难度，不是显示顺序（ruleset 再星级）', () => {
  // 存储顺序 [hard(5★), easy(1★)]；产品里 sortRows 在成组时把集内排成 ruleset 再星级 ⇒ 显示顺序 [easy, hard]。
  const s = set('S', [diff('hard.osu', { starRating: 5 }), diff('easy.osu', { starRating: 1 })])
  const stored = flattenLibrary([s])
  const displayed = sortRows(stored, 'title', false, { setsTogether: true })
  assert.equal(displayed[0]!.diff.difficultyFilename, 'easy.osu')
  assert.equal(pickFirstSelectableInSet(stored, 'S', allSelectable)?.diff.difficultyFilename, 'hard.osu')
  assert.equal(pickFirstSelectableInSet(displayed, 'S', allSelectable)?.diff.difficultyFilename, 'easy.osu', '对照：传显示顺序的行就会取到 easy（调用方必须传存储顺序）')
})

test('⑤ 单个筛选结果自动选中（`BeatmapCarousel.cs:519-565`）：只有一个集合时选它', () => {
  const rows = flattenLibrary([set('S1', [diff('a.osu'), diff('b.osu')]), set('S2', [diff('c.osu')])])

  // 筛选后只剩 S1 的两行 ⇒ 选其第一个难度。
  const onlyS1 = rows.filter((r) => r.set.id === 'S1')
  assert.equal(pickSingleSetResult(onlyS1, null)?.diff.difficultyFilename, 'a.osu')

  // 可见行里有两个集合 ⇒ 官方 `:542-545` 整个放弃，什么都不选。
  assert.equal(pickSingleSetResult(rows, null), null)
  assert.equal(pickSingleSetResult([], null), null)
})

test('⑤ 已有选中项就在那个唯一集合里（`:550-564`）：保留它自己，不重新推荐', () => {
  const rows = flattenLibrary([set('S1', [diff('a.osu'), diff('b.osu')])])
  const selectedB = rowOf(rows, 'S1', 'b.osu')

  // 选中的是 b ⇒ 不要因为"推荐难度应该是 a"就把它改成 a。
  assert.equal(pickSingleSetResult(rows, selectedB)?.diff.difficultyFilename, 'b.osu')

  // 选中的那份难度已经被筛选掉了（`:556-559` 的 `CurrentSelectionItem == null`）⇒ 捞出第一个。
  const onlyA = rows.filter((r) => r.diff.difficultyFilename === 'a.osu')
  assert.equal(pickSingleSetResult(onlyA, selectedB)?.diff.difficultyFilename, 'a.osu')

  // 选中的行属于别的集合 ⇒ 不保留，按"唯一集合"选第一个。
  const other = rowOf(flattenLibrary([set('S9', [diff('z.osu')])]), 'S9', 'z.osu')
  assert.equal(pickSingleSetResult(rows, other)?.diff.difficultyFilename, 'a.osu')
})
