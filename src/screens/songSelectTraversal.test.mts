// 43m（43m-a 第一段）：`songSelectTraversal.ts` 的单测。期望值有两条来源，都不 import 产品里的中间量当 oracle：
//   1. 表驱动：每个操作 × 夹具，期望值对着官方 `Carousel.cs` / `BeatmapCarousel.cs` 的行号手推（夹具是手造的模型，不经 `buildCarouselModel`）。
//   2. 对拍：下面 `OfficialCarousel` 是官方算法的**逐行翻译**（C# → TS，变量名与控制流照搬），只依赖本文件里的普通数据，不 import 产品的遍历、可见性、
//      页大小代码。随机生成几百个模型 × 随机状态 × 全部操作，逐步比较「官方发生了什么」与「产品返回了什么」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SongSelectRow } from './songSelectFilter.ts'
import { visibleIndices, type CarouselItem, type CarouselModel, type DiffItem, type Expansion, type ScrollFocus, type SelectionState, type SetItem } from './songSelectCarousel.ts'
import { carouselLayout, type PanelKind } from './songSelectLayout.ts'
import { CAROUSEL_PRELOAD_UNITS, bindPageSize, displayRange, pageSizeOf, traverse, type QueuedTraversal, type TraversalOp, type TraversalResult } from './songSelectTraversal.ts'

// ---- 夹具：手造的模型（不经 `buildCarouselModel`）-----------------------------------------------------------

interface SetSpec {
  readonly id: string
  readonly diffs: readonly string[]
}
interface GroupSpec {
  readonly key: string
  readonly sets: readonly SetSpec[]
}
interface ModelSpec {
  readonly hasGroups: boolean
  readonly setsTogether: boolean
  readonly groups: readonly GroupSpec[]
}

const setKeyOf = (groupKey: string | null, setId: string): string => `s:${groupKey ?? ''}/${setId}`
const diffKeyOf = (setId: string, filename: string): string => `${setId}/${filename}`

function fakeRow(setId: string, filename: string): SongSelectRow {
  return { set: { id: setId }, diff: { difficultyFilename: filename } } as unknown as SongSelectRow
}

/** 逐项照 `BeatmapCarouselFilterGrouping.cs:69-142` 的形状手建：分组标题（有分组时）→ 集合面板（成组时）→ 难度。 */
function mk(spec: ModelSpec): CarouselModel {
  const items: CarouselItem[] = []
  const indexByKey = new Map<string, number>()
  const diffIndexByKey = new Map<string, number>()
  const groupIndexByKey = new Map<string, number>()
  let rowCount = 0
  const push = (item: CarouselItem): void => {
    indexByKey.set(item.key, items.length)
    items.push(item)
  }
  for (const group of spec.groups) {
    const groupKey = spec.hasGroups ? group.key : null
    if (spec.hasGroups) {
      groupIndexByKey.set(group.key, items.length)
      push({ kind: 'group', key: `g:${group.key}`, groupKey: group.key, title: group.key, count: group.sets.length })
    }
    for (const set of group.sets) {
      const setKey = setKeyOf(groupKey, set.id)
      if (spec.setsTogether) {
        const rows = set.diffs.map((f) => fakeRow(set.id, f))
        push({ kind: 'set', key: setKey, groupKey, setId: set.id, rows } satisfies SetItem)
      }
      for (const filename of set.diffs) {
        const diffKey = diffKeyOf(set.id, filename)
        diffIndexByKey.set(diffKey, items.length)
        push({
          kind: spec.setsTogether ? 'beatmap' : 'standalone',
          key: `d:${groupKey ?? ''}/${diffKey}`,
          groupKey,
          setId: set.id,
          setKey,
          diffKey,
          row: fakeRow(set.id, filename),
        } satisfies DiffItem)
        rowCount++
      }
    }
  }
  return { items, hasGroups: spec.hasGroups, setsTogether: spec.setsTogether, indexByKey, diffIndexByKey, groupIndexByKey, rowCount }
}

const label = (item: CarouselItem): string => (item.kind === 'group' ? `G:${item.groupKey}` : item.kind === 'set' ? `S:${item.setId}` : item.row.diff.difficultyFilename)

/** 把状态写成短标签：选中 = 难度文件名；展开 = (分组, 集合)；光标 = 项标签。 */
interface Scene {
  readonly model: CarouselModel
  readonly expansion: Expansion
  readonly selection: SelectionState
  readonly focus: ScrollFocus | null
}

function scene(model: CarouselModel, opts: { group?: string | null; set?: string | null; selected?: string | null; focus?: string | null }): Scene {
  const groupKey = opts.group ?? null
  const setKey = opts.set === undefined || opts.set === null ? null : setKeyOf(model.hasGroups ? (groupOfSet(model, opts.set) ?? groupKey) : null, opts.set)
  let selection: SelectionState = { diffKey: null, seq: 0 }
  if (opts.selected !== undefined && opts.selected !== null) {
    const diff = model.items.find((it): it is DiffItem => (it.kind === 'beatmap' || it.kind === 'standalone') && it.row.diff.difficultyFilename === opts.selected)
    selection = { diffKey: diff ? diff.diffKey : `stale/${opts.selected}`, seq: 1 }
  }
  return { model, expansion: { groupKey, setKey }, selection, focus: opts.focus === undefined || opts.focus === null ? null : focusOfLabel(model, opts.focus) }
}

function groupOfSet(model: CarouselModel, setId: string): string | null {
  const item = model.items.find((it) => it.kind === 'set' && it.setId === setId)
  return item && item.kind === 'set' ? item.groupKey : null
}

/** `G:X` 分组标题、`S:A` 集合面板、其余 = 难度文件名；`~...` = 表里没有的项（键盘选中被筛掉）。 */
function focusOfLabel(model: CarouselModel, text: string): ScrollFocus {
  if (text.startsWith('~')) return { kind: 'diff', diffKey: `stale/${text.slice(1)}` }
  if (text.startsWith('G:')) return { kind: 'group', groupKey: text.slice(2) }
  if (text.startsWith('S:')) {
    const set = model.items.find((it) => it.kind === 'set' && it.setId === text.slice(2))
    return { kind: 'set', setKey: set ? set.key : `stale-set/${text}` }
  }
  const diff = model.items.find((it): it is DiffItem => (it.kind === 'beatmap' || it.kind === 'standalone') && it.row.diff.difficultyFilename === text)
  return { kind: 'diff', diffKey: diff ? diff.diffKey : `stale/${text}` }
}

function describe(model: CarouselModel, result: TraversalResult): string {
  switch (result.kind) {
    case 'none':
      return 'none'
    case 'startAmbient':
      return 'ambient'
    case 'activate':
      return `activate:${label(result.item)}`
    case 'focus': {
      const f = result.focus
      const index = f.kind === 'diff' ? model.diffIndexByKey.get(f.diffKey) : f.kind === 'group' ? model.groupIndexByKey.get(f.groupKey) : model.indexByKey.get(f.setKey)
      return `focus:${index === undefined ? '?' : label(model.items[index]!)}`
    }
  }
}

function run(s: Scene, op: TraversalOp): string {
  const visible = visibleIndices(s.model, s.expansion)
  return describe(s.model, traverse(s.model, s.expansion, visible, s.selection, s.focus, op))
}

const DOWN: TraversalOp = { kind: 'keyboard', dir: 1 }
const UP: TraversalOp = { kind: 'keyboard', dir: -1 }
const RIGHT: TraversalOp = { kind: 'set', dir: 1 }
const LEFT: TraversalOp = { kind: 'set', dir: -1 }
const GROUP_NEXT: TraversalOp = { kind: 'group', dir: 1 }
const GROUP_PREV: TraversalOp = { kind: 'group', dir: -1 }
const TOGGLE: TraversalOp = { kind: 'toggleGroup' }
const SELECT: TraversalOp = { kind: 'select' }
const HOME: TraversalOp = { kind: 'edge', dir: -1 }
const END: TraversalOp = { kind: 'edge', dir: 1 }
const pageDown = (pageSize: number): TraversalOp => ({ kind: 'page', dir: 1, pageSize })
const pageUp = (pageSize: number): TraversalOp => ({ kind: 'page', dir: -1, pageSize })

// F1 成组、无分组：S:A[a1 a2 a3] S:B[b1] S:C[c1 c2]；下标 0 S:A 1 a1 2 a2 3 a3 4 S:B 5 b1 6 S:C 7 c1 8 c2
const F1 = mk({ hasGroups: false, setsTogether: true, groups: [{ key: '', sets: [{ id: 'A', diffs: ['a1', 'a2', 'a3'] }, { id: 'B', diffs: ['b1'] }, { id: 'C', diffs: ['c1', 'c2'] }] }] })
// F2 成组、有分组：G:X[S:A[a1 a2] S:B[b1]] G:Y[S:C[c1 c2]] G:Z[S:D[d1]]；下标 0 G:X 1 S:A 2 a1 3 a2 4 S:B 5 b1 6 G:Y 7 S:C 8 c1 9 c2 10 G:Z 11 S:D 12 d1
const F2 = mk({
  hasGroups: true,
  setsTogether: true,
  groups: [
    { key: 'X', sets: [{ id: 'A', diffs: ['a1', 'a2'] }, { id: 'B', diffs: ['b1'] }] },
    { key: 'Y', sets: [{ id: 'C', diffs: ['c1', 'c2'] }] },
    { key: 'Z', sets: [{ id: 'D', diffs: ['d1'] }] },
  ],
})
// F3 平铺、无分组：a1 a2 b1 c1 c2（全是单独难度面板）
const F3 = mk({ hasGroups: false, setsTogether: false, groups: [{ key: '', sets: [{ id: 'A', diffs: ['a1', 'a2'] }, { id: 'B', diffs: ['b1'] }, { id: 'C', diffs: ['c1', 'c2'] }] }] })
// F4 平铺、有分组：G:X[a1 a2] G:Y[b1]；下标 0 G:X 1 a1 2 a2 3 G:Y 4 b1
const F4 = mk({ hasGroups: true, setsTogether: false, groups: [{ key: 'X', sets: [{ id: 'A', diffs: ['a1', 'a2'] }] }, { key: 'Y', sets: [{ id: 'B', diffs: ['b1'] }] }] })
// F5 单集合：S:A[a1 a2 a3]
const F5 = mk({ hasGroups: false, setsTogether: true, groups: [{ key: '', sets: [{ id: 'A', diffs: ['a1', 'a2', 'a3'] }] }] })
// F6 单个单独难度
const F6 = mk({ hasGroups: false, setsTogether: false, groups: [{ key: '', sets: [{ id: 'A', diffs: ['a1'] }] }] })
// F7 空
const F7 = mk({ hasGroups: false, setsTogether: true, groups: [] })

// ---- 表驱动：↑/↓（`Carousel.cs:602-637`）-----------------------------------------------------------------------

test('↑/↓ 成组无分组：落在难度面板且不是选中项 ⇒ 激活；落在集合面板 ⇒ 只移光标（`BeatmapCarousel.cs:306-307`）；取模回绕', () => {
  // 选中 a2，展开 S:A；可见 S:A a1 a2 a3 S:B S:C（下标 0 1 2 3 4 6）
  const at = (focus: string | null) => scene(F1, { set: 'A', selected: 'a2', focus })
  assert.equal(run(at(null), DOWN), 'activate:a3')
  assert.equal(run(at(null), UP), 'activate:a1')
  assert.equal(run(at('a3'), DOWN), 'focus:S:B', '光标在 a3、选中 a2：下一个可见项是集合面板，只移光标')
  assert.equal(run(at('S:B'), DOWN), 'focus:S:C', 'b1 不可见，跳过')
  assert.equal(run(at('S:C'), DOWN), 'focus:S:A', 'c1 c2 不可见，回绕到首项')
  assert.equal(run(at('S:A'), UP), 'focus:S:C', '回绕到末尾方向：c2 c1 不可见，落在 S:C')
  assert.equal(run(at('S:B'), UP), 'activate:a3', '光标从集合面板往上落到 a3：不是选中项的难度 ⇒ 激活')
  // 落在选中项自己身上：只移光标，不激活（`:626` 的 `!CheckModelEquality`）
  assert.equal(run(at('a1'), DOWN), 'focus:a2')
  assert.equal(run(at('a3'), UP), 'focus:a2')
})

test('↑/↓ 键盘选中缺席：↓ 从列表末尾起（第一步落到首个可见项），↑ 从开头起（第一步落到末尾方向的第一个可见项）', () => {
  const none = scene(F1, {}) // 没有选中、没有光标；可见 S:A S:B S:C
  assert.equal(run(none, DOWN), 'focus:S:A')
  assert.equal(run(none, UP), 'focus:S:C')
  // 选中的难度被筛掉（表里没有）、光标跟着选中 ⇒ 同样没有键盘选中项
  const filtered = scene(F1, { selected: 'gone' })
  assert.equal(run(filtered, DOWN), 'focus:S:A')
  assert.equal(run(filtered, UP), 'focus:S:C')
  // 显式光标指向被筛掉的项：官方也当「没有键盘选中项」，不回落到选中项
  const staleFocus = scene(F1, { set: 'A', selected: 'a2', focus: '~x' })
  assert.equal(run(staleFocus, DOWN), 'focus:S:A')
})

test('↑/↓ 成组有分组：分组标题与集合面板只移光标；折叠分组里的项不可见，被跳过', () => {
  const at = (focus: string | null) => scene(F2, { group: 'X', set: 'A', selected: 'a2', focus }) // 可见 G:X S:A a1 a2 S:B G:Y G:Z
  assert.equal(run(at(null), DOWN), 'focus:S:B')
  assert.equal(run(at('S:B'), DOWN), 'focus:G:Y', 'b1 不可见；分组标题只移光标')
  assert.equal(run(at('G:Y'), DOWN), 'focus:G:Z', 'S:C c1 c2 在折叠分组里')
  assert.equal(run(at('G:Z'), DOWN), 'focus:G:X', '回绕')
  assert.equal(run(at('G:X'), UP), 'focus:G:Z')
  assert.equal(run(at('G:Y'), UP), 'focus:S:B')
})

test('↑/↓ 平铺模式：只移光标，不改选中（官方 pinned 版本，`ShouldActivateOnKeyboardSelection` 只在成组时为真）', () => {
  const at = (focus: string | null) => scene(F3, { selected: 'a2', focus })
  assert.equal(run(at(null), DOWN), 'focus:b1')
  assert.equal(run(at(null), UP), 'focus:a1')
  assert.equal(run(at('c2'), DOWN), 'focus:a1', '回绕')
  assert.equal(run(at('a1'), UP), 'focus:c2', '回绕')
  const grouped = scene(F4, { group: 'X', selected: 'a2' }) // 可见 G:X a1 a2 G:Y
  assert.equal(run(grouped, DOWN), 'focus:G:Y')
})

test('↑/↓ 只剩一个可见项：绕一圈回到自己，仍「重新设置」光标（同一个项也重新居中）；单个单独难度同理', () => {
  const only = scene(F6, { selected: 'a1' })
  assert.equal(run(only, DOWN), 'focus:a1')
  assert.equal(run(only, UP), 'focus:a1')
  // 单集合展开后所有项可见：↓ 走完一圈
  const set = (focus: string | null) => scene(F5, { set: 'A', selected: 'a1', focus })
  assert.equal(run(set(null), DOWN), 'activate:a2')
  assert.equal(run(set('a3'), DOWN), 'focus:S:A', '回绕到集合面板')
  assert.equal(run(set('S:A'), DOWN), 'focus:a1', '落回选中项自己：只移光标')
  // 集合收起（没有展开）时只剩集合面板
  const collapsed = scene(F5, { selected: 'a1' })
  assert.equal(run(collapsed, DOWN), 'focus:S:A')
})

test('空列表：全部遍历什么都不做；Select 落到「用全局选中开局」', () => {
  const empty = scene(F7, {})
  for (const op of [DOWN, UP, pageDown(3), pageUp(3), HOME, END, LEFT, RIGHT, GROUP_NEXT, GROUP_PREV, TOGGLE]) assert.equal(run(empty, op), 'none', JSON.stringify(op))
  assert.equal(run(empty, SELECT), 'ambient')
})

// ---- 表驱动：PageUp/PageDown（`Carousel.cs:643-690`）、Home/End（`:696-711`）-----------------------------------

test('PageDown/PageUp：数满 pageSize 个可见项就落下，只移光标、不激活；起点是键盘选中项', () => {
  const at = scene(F1, { set: 'A', selected: 'a2' }) // 可见下标 0 1 2 3 4 6，光标 a2（下标 2）
  assert.equal(run(at, pageDown(1)), 'focus:a3', '页大小 1 = 一步；即使落在难度面板也不激活（`:672`）')
  assert.equal(run(at, pageDown(2)), 'focus:S:B', 'a3 数 1，S:B 数 2')
  assert.equal(run(at, pageDown(3)), 'focus:S:C', '跳过不可见的 b1')
  assert.equal(run(at, pageUp(2)), 'focus:S:A')
  assert.equal(run(at, pageUp(1)), 'focus:a1')
  assert.equal(run(at, pageDown(0)), 'focus:a3', '页大小不足 1 时按 1 算（`Math.Max(1, …)`）')
})

test('PageDown/PageUp：剩下的可见项不够一页 ⇒ 落到最后 / 第一个可见项；已经在那里就不动', () => {
  const at = scene(F1, { set: 'A', selected: 'a2' })
  assert.equal(run(at, pageDown(5)), 'focus:S:C', '只剩 3 个可见项 ⇒ 落到最后一个')
  assert.equal(run(at, pageUp(3)), 'focus:S:A', '只剩 2 个 ⇒ 落到第一个')
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2', focus: 'S:C' }), pageDown(2)), 'none', '已在最后一个可见项')
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2', focus: 'S:A' }), pageUp(2)), 'none', '已在第一个可见项')
})

test('PageDown/PageUp 键盘选中缺席：起点是末尾 / 开头，直接走到「不够一页」的落点', () => {
  const none = scene(F1, {}) // 可见 S:A S:B S:C
  assert.equal(run(none, pageDown(1)), 'focus:S:C', '起点 = 末尾，向下一步越界，落到最后一个可见项')
  assert.equal(run(none, pageUp(1)), 'focus:S:A')
})

test('Home/End：首 / 末可见项，不激活；已经在那里就不动', () => {
  const at = scene(F1, { set: 'A', selected: 'a2' })
  assert.equal(run(at, HOME), 'focus:S:A')
  assert.equal(run(at, END), 'focus:S:C', '末尾的 c1 c2 不可见')
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2', focus: 'S:A' }), HOME), 'none')
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2', focus: 'S:C' }), END), 'none')
  // 分组：首尾是分组标题
  const grouped = scene(F2, { group: 'X', set: 'A', selected: 'a2' })
  assert.equal(run(grouped, HOME), 'focus:G:X')
  assert.equal(run(grouped, END), 'focus:G:Z')
  // 键盘选中缺席时照样走
  assert.equal(run(scene(F1, {}), END), 'focus:S:C')
})

// ---- 表驱动：←/→（`Carousel.cs:727-784`）---------------------------------------------------------------------

test('←/→ 光标等于选中：成组时跳到上 / 下一个集合并激活（`:778-781`）；展开着的集合跳过；回绕', () => {
  const at = scene(F1, { set: 'A', selected: 'a2' })
  assert.equal(run(at, RIGHT), 'activate:S:B', 'a3 不是集合，S:B 没展开')
  assert.equal(run(at, LEFT), 'activate:S:C', '向后先退到 a2 所在的集合头 S:A（`:758-765`），再向前一步回绕到 S:C')
  const onC = scene(F1, { set: 'C', selected: 'c1' })
  assert.equal(run(onC, RIGHT), 'activate:S:A', '回绕；S:A 没展开')
  assert.equal(run(onC, LEFT), 'activate:S:B')
})

test('←/→ 光标不在选中项上：先激活光标那一项，本次不再遍历（`:733-737`）', () => {
  const base = { set: 'A', selected: 'a2' }
  assert.equal(run(scene(F1, { ...base, focus: 'a3' }), RIGHT), 'activate:a3')
  assert.equal(run(scene(F1, { ...base, focus: 'S:B' }), RIGHT), 'activate:S:B')
  assert.equal(run(scene(F1, { ...base, focus: 'S:B' }), LEFT), 'activate:S:B', '方向不影响')
  assert.equal(run(scene(F2, { group: 'X', set: 'A', selected: 'a2', focus: 'G:Y' }), RIGHT), 'activate:G:Y', '光标在分组标题上也先激活它')
  // 选中项被筛掉（官方里它的 `CarouselItem` 为 null，与光标项不同）、光标在某个项上
  assert.equal(run(scene(F1, { selected: 'gone', focus: 'S:B' }), RIGHT), 'activate:S:B')
})

test('←/→ 单集合：光标等于选中时什么都不发生（谓词找不到别的集合，转一圈回到原点）', () => {
  const set = scene(F5, { set: 'A', selected: 'a1' })
  assert.equal(run(set, RIGHT), 'none')
  assert.equal(run(set, LEFT), 'none')
  assert.equal(run(scene(F5, { set: 'A', selected: 'a1', focus: 'S:A' }), RIGHT), 'activate:S:A', '光标在集合面板上：先激活它')
  assert.equal(run(scene(F6, { selected: 'a1' }), RIGHT), 'none')
})

test('←/→ 跨折叠分组：不看可见性，激活折叠分组里的集合（该分组随之展开，由 `activateItem` 处理）', () => {
  const inY = scene(F2, { group: 'Y', set: 'C', selected: 'c1' }) // 可见 G:X G:Y S:C c1 c2 G:Z
  assert.equal(run(inY, RIGHT), 'activate:S:D', 'S:D 在折叠的 G:Z 里')
  assert.equal(run(inY, LEFT), 'activate:S:B', '向后：退到 S:C，再往前越过 G:Y、b1（不是集合）落在折叠分组 X 里的 S:B')
  const inX = scene(F2, { group: 'X', set: 'A', selected: 'a2' })
  assert.equal(run(inX, RIGHT), 'activate:S:B', '同一个分组里的下一个集合')
  const inZ = scene(F2, { group: 'Z', set: 'D', selected: 'd1' })
  assert.equal(run(inZ, RIGHT), 'activate:S:A', '回绕到首个集合（在折叠的 G:X 里）')
})

test('←/→ 平铺：难度面板就是「集合」——上 / 下一个难度并选中；跨折叠分组', () => {
  const flat = scene(F3, { selected: 'a2' })
  assert.equal(run(flat, RIGHT), 'activate:b1')
  assert.equal(run(flat, LEFT), 'activate:a1')
  assert.equal(run(scene(F3, { selected: 'c2' }), RIGHT), 'activate:a1', '回绕')
  const grouped = scene(F4, { group: 'X', selected: 'a2' }) // b1 在折叠的 G:Y 里
  assert.equal(run(grouped, RIGHT), 'activate:b1')
  assert.equal(run(scene(F4, { group: 'X', selected: 'a2', focus: 'b1' }), RIGHT), 'activate:b1', '光标不在选中项上：先激活光标项')
})

// ---- 表驱动：Shift+←/→、Shift+Enter（`Carousel.cs:719,514-541`）------------------------------------------------

test('Shift+←/→：跳到上 / 下一个**没展开**的分组标题并激活；展开着的跳过；没有分组 ⇒ 什么都不做', () => {
  const inY = scene(F2, { group: 'Y', set: 'C', selected: 'c1' })
  assert.equal(run(inY, GROUP_NEXT), 'activate:G:Z')
  assert.equal(run(inY, GROUP_PREV), 'activate:G:X', '向后：c1 退到 G:Y，再往前一格到 G:X')
  const onZ = scene(F2, { group: 'Y', set: 'C', selected: 'c1', focus: 'G:Z' })
  assert.equal(run(onZ, GROUP_NEXT), 'activate:G:X', '回绕；G:Y 是展开的，到 G:X')
  const onX = scene(F2, { group: 'Y', set: 'C', selected: 'c1', focus: 'G:X' })
  assert.equal(run(onX, GROUP_NEXT), 'activate:G:Z', 'G:Y 展开着，跳过')
  assert.equal(run(onX, GROUP_PREV), 'activate:G:Z', '回绕')
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2' }), GROUP_NEXT), 'none')
  assert.equal(run(scene(F3, { selected: 'a2' }), GROUP_PREV), 'none')
  // 光标在分组标题上、向后：当前项本身就满足谓词，不退
  assert.equal(run(scene(F2, { group: 'Y', set: 'C', selected: 'c1', focus: 'G:Y' }), GROUP_PREV), 'activate:G:X')
})

test('向后遍历先退到满足谓词的项再往前找（`:758-765`）：光标在折叠分组里的不可见项上时，退到的标题自己也要参加「没展开」的判断', () => {
  // 光标在折叠的 G:Z 里的 d1（下标 12）；选中 a2、展开的是 G:X。Shift+←：退到 G:Z（下标 10，没展开、满足谓词），再往前一格找到 G:Y。
  // 不退的话（从 d1 直接往前）第一个遇到的满足谓词的项就是 G:Z 自己，会激活 G:Z。
  const inZ = scene(F2, { group: 'X', set: 'A', selected: 'a2', focus: 'd1' })
  assert.equal(run(inZ, GROUP_PREV), 'activate:G:Y')
  assert.equal(run(inZ, GROUP_NEXT), 'activate:G:Y', '向前不退：从 d1 往后回绕，G:X 展开着跳过，落在 G:Y')
  // 展开状态与选中不一致（筛选之后的残留）：选中 a2 在集合 A，展开的却是 S:B。←：先退到 S:A（没展开，满足谓词）再往前，回绕到 S:C；
  // 不退的话从 a2 往前第一个遇到的满足谓词的项是 S:A，会激活 S:A。
  const stale = scene(F1, { set: 'B', selected: 'a2' })
  assert.equal(run(stale, LEFT), 'activate:S:C')
  assert.equal(run(stale, RIGHT), 'activate:S:C', '向前：a3 不是集合，S:B 展开着，跳过，S:C')
})

test('Shift+←/→ 键盘选中缺席：从末尾 / 开头起', () => {
  const none = scene(F2, {})
  assert.equal(run(none, GROUP_NEXT), 'activate:G:X')
  assert.equal(run(none, GROUP_PREV), 'activate:G:Z')
})

test('Shift+Enter：光标在分组标题上 ⇒ 激活它；否则向上找最近的分组标题；没有分组 / 没有光标 / 空 ⇒ 什么都不做', () => {
  const inY = scene(F2, { group: 'Y', set: 'C', selected: 'c1' })
  assert.equal(run(inY, TOGGLE), 'activate:G:Y', '光标跟着选中 c1，向上最近的标题是 G:Y')
  assert.equal(run(scene(F2, { group: 'Y', set: 'C', selected: 'c1', focus: 'G:Z' }), TOGGLE), 'activate:G:Z')
  assert.equal(run(scene(F2, { group: 'Y', set: 'C', selected: 'c1', focus: 'S:C' }), TOGGLE), 'activate:G:Y')
  assert.equal(run(scene(F2, { group: 'X', set: 'A', selected: 'a2', focus: 'G:X' }), TOGGLE), 'activate:G:X')
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2' }), TOGGLE), 'none', '没有分组')
  assert.equal(run(scene(F2, {}), TOGGLE), 'none', '没有键盘选中项')
  assert.equal(run(scene(F7, {}), TOGGLE), 'none')
})

// ---- 表驱动：Enter（`Carousel.cs:591-600`）-------------------------------------------------------------------

test('Enter：激活键盘选中项（光标跟着选中时就是选中项；光标在别处时是那一项）；没有键盘选中项 ⇒ 用全局选中开局', () => {
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2' }), SELECT), 'activate:a2')
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2', focus: 'S:B' }), SELECT), 'activate:S:B')
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2', focus: 'a3' }), SELECT), 'activate:a3')
  assert.equal(run(scene(F2, { group: 'Y', set: 'C', selected: 'c1', focus: 'G:Z' }), SELECT), 'activate:G:Z')
  assert.equal(run(scene(F3, { selected: 'a2', focus: 'b1' }), SELECT), 'activate:b1', '平铺模式未选中的难度：这一次 Enter 是选中')
  assert.equal(run(scene(F1, {}), SELECT), 'ambient', '没有选中也没有光标')
  assert.equal(run(scene(F1, { selected: 'gone' }), SELECT), 'ambient', '选中被筛掉：光标跟着选中，同样缺席（全部被筛掉时 Select 仍用当前全局选中开局）')
  assert.equal(run(scene(F1, { set: 'A', selected: 'a2', focus: '~x' }), SELECT), 'ambient')
})

// ---- 选中、可见性、展开三者互相独立 ----------------------------------------------------------------------------

test('光标可以停在不可见的项上（筛选之后展开状态变了）：起点仍是它在全部项里的下标', () => {
  // 光标在折叠分组 Y 里的 c1（下标 8，不可见）：↓ 从 8 往后找到第一个可见项
  const s = scene(F2, { group: 'X', set: 'A', selected: 'a2', focus: 'c1' })
  assert.equal(run(s, DOWN), 'focus:G:Z', '下标 9 c2 不可见，10 是 G:Z')
  assert.equal(run(s, UP), 'focus:G:Y', '下标 7 S:C 不可见，6 是 G:Y')
})

// ---- 页大小：官方 `getDisplayRange`（`Carousel.cs:1052-1072`）+ 只数可见项（leader 裁定第 2 条）---------------------------------

const HEIGHTS: Readonly<Record<PanelKind, number>> = { group: 54, set: 72, beatmap: 45, standalone: 72 }

function pageInput(model: CarouselModel, expansion: Expansion, scrollTop: number, vhh: number, preloadPx: number) {
  const visible = visibleIndices(model, expansion)
  const kinds = visible.map((i) => model.items[i]!.kind as PanelKind)
  const layout = carouselLayout({ panelHeights: HEIGHTS }, kinds)
  // centre 取任意值：`pageSizeOf` 只用 `head − centre`（= BleedTop = 136 单位 × 1）。
  return { model, visible, layout, geometry: { vhh, head: 100 + 136, centre: 100 }, scrollTop, preloadPx }
}

test('页大小：均匀行高 72 的 100 个单独难度，窗口 [scrollTop − BleedTop − vhh − 100, scrollTop − BleedTop + vhh + 100] 手算 14 项 ⇒ 页大小 7', () => {
  const flat = mk({ hasGroups: false, setsTogether: false, groups: [{ key: '', sets: [{ id: 'A', diffs: Array.from({ length: 100 }, (_, i) => `d${i}`) }] }] })
  const input = pageInput(flat, { groupKey: null, setKey: null }, 1000, 380, 100)
  // 窗口 [1000 − 136 − 380 − 100, 1000 − 136 + 380 + 100] = [384, 1344]；顶 = 72·i：
  // 上界 384 落在 5·72 = 360 与 6·72 = 432 之间 ⇒ 首个越过的下标 6，退一项 ⇒ 5；下界 1344 在 18·72 = 1296 与 19·72 = 1368 之间 ⇒ 19，退一项 ⇒ 18。
  assert.deepEqual(displayRange(input), { first: 5, last: 18 })
  assert.equal(pageSizeOf(input), 7)
})

test('页大小：窗口边界恰好等于某一项的顶时，命中的就是那一项（.NET BinarySearch），仍各退一项', () => {
  const flat = mk({ hasGroups: false, setsTogether: false, groups: [{ key: '', sets: [{ id: 'A', diffs: Array.from({ length: 100 }, (_, i) => `d${i}`) }] }] })
  // vhh = 404、preload = 100、scrollTop = 1000 ⇒ 窗口 [1000 − 136 − 404 − 100, 1000 − 136 + 404 + 100] = [360, 1368]：
  // 上界 = 5·72 命中下标 5 ⇒ 退一项 ⇒ 4；下界 = 19·72 命中下标 19 ⇒ 退一项 ⇒ 18。
  const input = pageInput(flat, { groupKey: null, setKey: null }, 1000, 404, 100)
  assert.deepEqual(displayRange(input), { first: 4, last: 18 })
  assert.equal(pageSizeOf(input), 7, '15 项 / 2 取整')
})

test('页大小：折叠分组里零高度的项在窗口里也不计数（只数可见项）；位置是当时的累计值', () => {
  // G:X 展开（x1 x2 可见），G:Y G:Z G:W 折叠（各 3 个不可见项）
  const model = mk({
    hasGroups: true,
    setsTogether: false,
    groups: [
      { key: 'X', sets: [{ id: 'A', diffs: ['x1', 'x2'] }] },
      { key: 'Y', sets: [{ id: 'B', diffs: ['y1', 'y2', 'y3'] }] },
      { key: 'Z', sets: [{ id: 'C', diffs: ['z1', 'z2', 'z3'] }] },
      { key: 'W', sets: [{ id: 'D', diffs: ['w1', 'w2', 'w3'] }] },
    ],
  })
  const input = pageInput(model, { groupKey: 'X', setKey: null }, 300, 380, 100)
  assert.deepEqual(input.visible, [0, 1, 2, 3, 7, 11], '可见：四个标题 + G:X 的两个难度')
  // 窗口 [300 − 616, 300 + 344] = [−316, 644]；所有顶都在里面 ⇒ 范围覆盖全部 15 项
  assert.deepEqual(displayRange(input), { first: 0, last: 14 })
  // 可见项 6 个 ⇒ 页大小 3（不是 15 项的一半 7）
  assert.equal(pageSizeOf(input), 3)
})

test('页大小：窗口只罩住一部分项时，范围按「可见项累计的位置」切，可见项数才是页大小的底（折叠分组的零高度项落在下一个可见项的顶）', () => {
  const model = mk({
    hasGroups: true,
    setsTogether: false,
    groups: [
      { key: 'X', sets: [{ id: 'A', diffs: ['x1', 'x2'] }] },
      { key: 'Y', sets: [{ id: 'B', diffs: ['y1', 'y2', 'y3'] }] },
      { key: 'Z', sets: [{ id: 'C', diffs: ['z1', 'z2', 'z3'] }] },
      { key: 'W', sets: [{ id: 'D', diffs: ['w1', 'w2', 'w3'] }] },
    ],
  })
  // 全部项的顶：G:X 0、x1 54、x2 126、G:Y 198、y1 y2 y3 252、G:Z 252、z1 z2 z3 306、G:W 306、w1 w2 w3 360
  // vhh = 100、preload = 0、scrollTop = 296 ⇒ 窗口 [296 − 136 − 100, 296 − 136 + 100] = [60, 260]：
  // 上界 60 之后第一个顶是下标 2（126）⇒ 退一项 ⇒ 1；下界 260 之后第一个顶是下标 8（306）⇒ 退一项 ⇒ 7（下标 4–7 的顶都是 252，落在窗口里）。
  const input = pageInput(model, { groupKey: 'X', setKey: null }, 296, 100, 0)
  assert.deepEqual(displayRange(input), { first: 1, last: 7 })
  // 范围 [1, 7] 里可见的是 x1 x2 G:Y G:Z（下标 1 2 3 7）⇒ 4 项 ⇒ 页大小 2；不看可见性会得到 7 项 ⇒ 3
  assert.equal(pageSizeOf(input), 2)
})

test('页大小：空列表与单项都至少为 1', () => {
  assert.equal(pageSizeOf(pageInput(F7, { groupKey: null, setKey: null }, 0, 380, 100)), 1)
  assert.equal(pageSizeOf(pageInput(F6, { groupKey: null, setKey: null }, 0, 380, 100)), 1)
})

test('bindPageSize：只有翻页请求带上页大小，其余原样返回', () => {
  const page: QueuedTraversal = { kind: 'page', dir: 1 }
  assert.deepEqual(bindPageSize(page, 6), { kind: 'page', dir: 1, pageSize: 6 })
  const down: QueuedTraversal = { kind: 'keyboard', dir: -1 }
  assert.equal(bindPageSize(down, 6), down)
})

// ---- 对拍：官方算法逐行翻译 ---------------------------------------------------------------------------------

type RefType = 'group' | 'set' | 'beatmap'

/** 官方 `CarouselItem` 的最小形：模型身份（`CheckModelEquality` 的判据）、可见、展开。 */
interface RefItem {
  readonly id: string
  readonly type: RefType
  /** `GroupedBeatmapSet.Group` / 分组标题自己的分组身份；不分组 ⇒ null。 */
  readonly groupId: string | null
  /** 集合身份（集合面板与它名下的难度共用）；分组标题没有。 */
  readonly setId: string | null
  isVisible: boolean
  isExpanded: boolean
}

type Effect = { readonly kind: 'activate' | 'keyboard'; readonly id: string } | { readonly kind: 'ambient' }

function refItemsOf(model: CarouselModel): RefItem[] {
  return model.items.map((it): RefItem => {
    if (it.kind === 'group') return { id: `G|${it.groupKey}`, type: 'group', groupId: it.groupKey, setId: null, isVisible: false, isExpanded: false }
    if (it.kind === 'set') return { id: `S|${it.key}`, type: 'set', groupId: it.groupKey, setId: it.key, isVisible: false, isExpanded: false }
    return { id: `B|${it.diffKey}`, type: 'beatmap', groupId: it.groupKey, setId: it.setKey, isVisible: false, isExpanded: false }
  })
}

const refIdOfFocus = (f: ScrollFocus): string => (f.kind === 'diff' ? `B|${f.diffKey}` : f.kind === 'set' ? `S|${f.setKey}` : `G|${f.groupKey}`)

/**
 * 官方轮播的状态机（只含遍历用到的部分）。`BeatmapSetsGroupedTogether` = `setsTogether`，`grouping.GroupItems.Any()` = `hasGroupItems`。
 * 每个方法的注释写官方的出处行。
 */
class OfficialCarousel {
  readonly items: RefItem[]
  expandedGroup: string | null = null
  expandedSet: string | null = null
  readonly setsTogether: boolean
  readonly hasGroupItems: boolean

  constructor(model: CarouselModel, setsTogether: boolean, hasGroupItems: boolean) {
    this.setsTogether = setsTogether
    this.hasGroupItems = hasGroupItems
    this.items = refItemsOf(model)
    // `BeatmapCarouselFilterGrouping.cs:140`
    for (const i of this.items) i.isVisible = i.type === 'group' || (i.groupId === null && (i.type === 'set' || !setsTogether))
  }

  /** `BeatmapCarousel.cs:665-682` */
  private setExpansionStateOfSetItems(set: string | null, expanded: boolean): void {
    if (set === null) return
    const inSet = this.items.filter((i) => i.setId === set)
    if (inSet.length === 0) return
    const canMakeVisible = !this.hasGroupItems || this.expandedGroup === inSet[0]!.groupId
    for (const i of inSet) {
      if (i.type === 'set') i.isExpanded = expanded
      else i.isVisible = canMakeVisible && expanded
    }
  }

  /** `BeatmapCarousel.cs:640-663` */
  setExpandedSet(set: string): void {
    const lastExpandedSet = this.expandedSet
    this.expandedSet = set
    if (!this.setsTogether) return
    this.setExpansionStateOfSetItems(lastExpandedSet, false)
    this.setExpansionStateOfSetItems(this.expandedSet, true)
  }

  /** `BeatmapCarousel.cs:598-638` */
  private setExpansionStateOfGroup(group: string, expanded: boolean): void {
    const inGroup = this.items.filter((i) => i.groupId === group)
    if (inGroup.length === 0) return
    if (expanded) {
      for (const i of inGroup) {
        switch (i.type) {
          case 'group':
            i.isExpanded = true
            break
          case 'set':
            i.isVisible = true
            this.setExpansionStateOfSetItems(i.setId, i.isExpanded)
            break
          default:
            if (!this.setsTogether) i.isVisible = true
            break
        }
      }
    } else {
      for (const i of inGroup) {
        if (i.type === 'group') i.isExpanded = false
        else i.isVisible = false
      }
    }
  }

  /** `BeatmapCarousel.cs:586-596` */
  setExpandedGroup(group: string | null): void {
    if (this.expandedGroup !== null) this.setExpansionStateOfGroup(this.expandedGroup, false)
    this.expandedGroup = group
    if (this.expandedGroup !== null) this.setExpansionStateOfGroup(this.expandedGroup, true)
  }

  /** `BeatmapCarousel.cs:502-503`（筛选完成后把上一次的展开状态搬到新模型上）。 */
  restore(expansion: Expansion): void {
    if (expansion.setKey !== null) this.setExpandedSet(expansion.setKey)
    if (expansion.groupKey !== null) this.setExpandedGroup(expansion.groupKey)
  }

  // ---- 遍历（`Carousel.cs`）：`kbIndex` / `selIndex` 是 `refreshAfterSelection` 之后的 `Index`（`:906-946`） ----

  readonly effects: Effect[] = []

  private activate(item: RefItem): void {
    // `:147-158`：先 `setKeyboardSelection(item.Model)`，再 `HandleItemActivated`；对外可见的结论就是「激活了这一项」。
    this.effects.push({ kind: 'activate', id: item.id })
  }

  private setKeyboardSelection(model: string): void {
    this.effects.push({ kind: 'keyboard', id: model })
  }

  private shouldActivateOnKeyboardSelection(item: RefItem): boolean {
    return this.setsTogether && item.type === 'beatmap' // `BeatmapCarousel.cs:306-307`
  }

  private checkValidForGroupSelection(item: RefItem): boolean {
    return item.type === 'group' // `:567`
  }

  private checkValidForSetSelection(item: RefItem): boolean {
    // `:569-583`
    switch (item.type) {
      case 'set':
        return true
      case 'beatmap':
        return !this.setsTogether
      case 'group':
        return false
    }
  }

  /** `:602-637` */
  traverseKeyboardSelection(direction: number, kbIndex: number | null, selModel: string | null): void {
    const carouselItems = this.items
    if (carouselItems.length === 0) return
    let originalIndex: number
    if (kbIndex !== null) originalIndex = kbIndex
    else if (direction > 0) originalIndex = carouselItems.length - 1
    else originalIndex = 0
    let newIndex = originalIndex
    do {
      newIndex = (newIndex + direction + carouselItems.length) % carouselItems.length
      const newItem = carouselItems[newIndex]!
      if (newItem.isVisible) {
        if (selModel !== newItem.id && this.shouldActivateOnKeyboardSelection(newItem)) this.activate(newItem)
        else this.setKeyboardSelection(newItem.id)
        return
      }
    } while (newIndex !== originalIndex)
  }

  /** `:643-690`；`panelsCount` = `Scroll.Panels.Count`。 */
  traverseKeyboardPage(direction: number, kbIndex: number | null, kbModel: string | null, panelsCount: () => number): void {
    const carouselItems = this.items
    if (carouselItems.length === 0) return
    const startIndex = kbIndex ?? (direction > 0 ? carouselItems.length - 1 : 0)
    const visiblePanelsCount = Math.max(1, Math.trunc(panelsCount() / 2))
    let visibleCount = 0
    let i = startIndex
    while (i >= 0 && i < carouselItems.length) {
      i += direction
      if (i < 0 || i >= carouselItems.length) break
      const item = carouselItems[i]!
      if (!item.isVisible) continue
      visibleCount++
      if (visibleCount >= visiblePanelsCount) {
        this.setKeyboardSelection(item.id)
        return
      }
    }
    const fallback = direction > 0 ? [...carouselItems].reverse().find((x) => x.isVisible) : carouselItems.find((x) => x.isVisible)
    if (fallback !== undefined && fallback.id !== kbModel) this.setKeyboardSelection(fallback.id)
  }

  /** `:696-711` */
  traverseKeyboardEdge(direction: number, kbModel: string | null): void {
    const carouselItems = this.items
    if (carouselItems.length === 0) return
    const item = direction > 0 ? [...carouselItems].reverse().find((x) => x.isVisible) : carouselItems.find((x) => x.isVisible)
    if (item !== undefined && item.id !== kbModel) this.setKeyboardSelection(item.id)
  }

  /** `:727-740` */
  traverseSetSelection(direction: number, kbIndex: number | null, selIndex: number | null): void {
    if (kbIndex !== null && selIndex !== kbIndex) {
      this.activate(this.items[kbIndex]!)
      return
    }
    this.traverseSelection(direction, kbIndex, (item) => this.checkValidForSetSelection(item))
  }

  /** `:742-784` */
  traverseSelection(direction: number, kbIndex: number | null, predicate: (item: RefItem) => boolean): void {
    const carouselItems = this.items
    if (carouselItems.length === 0) return
    let originalIndex: number
    let newIndex: number
    if (kbIndex === null) {
      newIndex = originalIndex = direction > 0 ? carouselItems.length - 1 : 0
    } else {
      newIndex = originalIndex = kbIndex
      if (direction < 0) {
        while (newIndex > 0 && !predicate(carouselItems[newIndex]!)) newIndex--
      }
    }
    for (;;) {
      newIndex = (newIndex + direction + carouselItems.length) % carouselItems.length
      if (newIndex === originalIndex) break
      const newItem = carouselItems[newIndex]!
      if (!newItem.isExpanded && predicate(newItem)) {
        this.activate(newItem)
        return
      }
    }
  }

  /** `:514-541` */
  toggleCurrentGroup(kbIndex: number | null): void {
    const carouselItems = this.items
    if (carouselItems.length === 0) return
    if (kbIndex === null) return
    if (this.checkValidForGroupSelection(carouselItems[kbIndex]!)) {
      this.activate(carouselItems[kbIndex]!)
    } else {
      for (let i = kbIndex; i >= 0; i--) {
        const newItem = carouselItems[i]!
        if (this.checkValidForGroupSelection(newItem)) {
          this.activate(newItem)
          return
        }
      }
    }
  }

  /** `:591-600`，未处理时落到 `SongSelect.cs:1038-1045`。 */
  select(kbIndex: number | null): void {
    if (kbIndex !== null) this.activate(this.items[kbIndex]!)
    else this.effects.push({ kind: 'ambient' })
  }
}

/** `Carousel.cs:436-457` `updateYPositions` + `:1052-1082` 显示窗口，直接用官方变量名；`.NET` 的 `List.BinarySearch` 也在这里照写一份。 */
interface RefGeometry {
  readonly heightOf: (item: RefItem, setsTogether: boolean) => number
  readonly drawHeight: number
  readonly bleedTop: number
  readonly bleedBottom: number
  readonly distanceOffscreenToPreload: number
  readonly scrollCurrent: number
}

function dotnetBinarySearch(ys: readonly number[], value: number): number {
  let lo = 0
  let hi = ys.length - 1
  while (lo <= hi) {
    const i = lo + ((hi - lo) >> 1)
    const order = ys[i]! === value ? 0 : ys[i]! < value ? -1 : 1
    if (order === 0) return i
    if (order < 0) lo = i + 1
    else hi = i - 1
  }
  return ~lo
}

function refScrollPanelsCount(c: OfficialCarousel, g: RefGeometry): number {
  if (c.items.length === 0) return 0
  const visibleHalfHeight = (g.drawHeight + g.bleedBottom + g.bleedTop) / 2
  // `updateYPositions(items, visibleHalfHeight)`
  let offset = visibleHalfHeight
  let previousVisible: RefItem | null = null
  const carouselYPositions: number[] = []
  for (const item of c.items) {
    const spacing = previousVisible === null || !item.isVisible ? 0 : 0 // `GetSpacingBetweenPanels` 基类 0；43n 前本仓也没有间距
    offset += spacing
    carouselYPositions.push(offset)
    if (item.isVisible) {
      offset += g.heightOf(item, c.setsTogether)
      previousVisible = item
    }
  }
  const visibleBottomBound = g.scrollCurrent + g.drawHeight + g.bleedBottom
  const visibleUpperBound = g.scrollCurrent - g.bleedTop
  let firstIndex = dotnetBinarySearch(carouselYPositions, visibleUpperBound - g.distanceOffscreenToPreload)
  if (firstIndex < 0) firstIndex = ~firstIndex
  let lastIndex = dotnetBinarySearch(carouselYPositions, visibleBottomBound + g.distanceOffscreenToPreload)
  if (lastIndex < 0) lastIndex = ~lastIndex
  firstIndex = Math.max(0, firstIndex - 1)
  lastIndex = Math.max(0, lastIndex - 1)
  // `updateDisplayedRange`：`GetRange(first, last − first + 1)` 再 `RemoveAll(i => !i.IsVisible)`
  return c.items.slice(firstIndex, lastIndex + 1).filter((i) => i.isVisible).length
}

// ---- 随机生成 ----------------------------------------------------------------------------------------------

/** 确定性伪随机（mulberry32），不依赖 Math.random，失败可复现。连续的种子给出互相独立的序列（LCG 的第一个输出随种子线性变化，400 个连续种子会全落在同一侧，已踩过）。 */
function lcg(seed: number): () => number {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomModelSpec(rnd: () => number): ModelSpec {
  const hasGroups = rnd() < 0.55
  const setsTogether = rnd() < 0.65
  const groupCount = hasGroups ? 1 + Math.floor(rnd() * 4) : 1
  // 四分之一的模型做大：窗口只罩得住一部分项，页大小与首末范围才有区分度
  const big = rnd() < 0.25
  const groups: GroupSpec[] = []
  let setCounter = 0
  const usedSets: string[] = []
  for (let g = 0; g < groupCount; g++) {
    const sets: SetSpec[] = []
    const setCount = big ? 6 + Math.floor(rnd() * 14) : 1 + Math.floor(rnd() * 4)
    for (let s = 0; s < setCount; s++) {
      // 偶尔让同一个集合出现在两个分组里（官方 `GroupedBeatmapSet(Group, BeatmapSet)` 是两个集合项），难度文件名不同
      const reuse = hasGroups && usedSets.length > 0 && rnd() < 0.2
      const id = reuse ? usedSets[Math.floor(rnd() * usedSets.length)]! : `S${setCounter++}`
      if (!usedSets.includes(id)) usedSets.push(id)
      if (sets.some((x) => x.id === id)) continue
      const diffCount = 1 + Math.floor(rnd() * 4)
      sets.push({ id, diffs: Array.from({ length: diffCount }, (_, d) => `${id}-g${g}-d${d}`) })
    }
    groups.push({ key: `K${g}`, sets })
  }
  return { hasGroups, setsTogether, groups }
}

function pick<T>(rnd: () => number, xs: readonly T[]): T {
  return xs[Math.floor(rnd() * xs.length)]!
}

interface RandomState {
  readonly expansion: Expansion
  readonly selection: SelectionState
  readonly focus: ScrollFocus | null
}

function randomState(rnd: () => number, model: CarouselModel): RandomState {
  const diffs = [...model.diffIndexByKey.keys()]
  const sets = model.items.filter((it) => it.kind === 'set').map((it) => it.key)
  const setKeysAny = model.items.filter((it): it is DiffItem => it.kind === 'beatmap' || it.kind === 'standalone').map((it) => it.setKey)
  const groups = [...model.groupIndexByKey.keys()]
  const groupKey = rnd() < 0.2 ? null : model.hasGroups ? (rnd() < 0.1 ? 'stale-group' : pick(rnd, groups)) : rnd() < 0.15 ? 'stale-group' : null
  const setKey = rnd() < 0.2 ? null : rnd() < 0.08 ? 'stale-set' : pick(rnd, model.setsTogether ? sets : setKeysAny)
  const selectedKey = rnd() < 0.12 ? null : rnd() < 0.08 ? 'stale/diff' : pick(rnd, diffs)
  let focus: ScrollFocus | null = null
  const r = rnd()
  if (r < 0.4) focus = null
  else if (r < 0.62) focus = { kind: 'diff', diffKey: rnd() < 0.08 ? 'stale/diff2' : pick(rnd, diffs) }
  else if (r < 0.82) focus = { kind: 'set', setKey: rnd() < 0.1 || sets.length === 0 ? 'stale-set2' : pick(rnd, sets) }
  else focus = { kind: 'group', groupKey: rnd() < 0.1 || groups.length === 0 ? 'stale-group2' : pick(rnd, groups) }
  return { expansion: { groupKey, setKey }, selection: { diffKey: selectedKey, seq: 1 }, focus }
}

const OP_KINDS = ['keyboard', 'page', 'edge', 'set', 'group', 'toggleGroup', 'select'] as const

function randomOp(rnd: () => number): { kind: (typeof OP_KINDS)[number]; dir: -1 | 1 } {
  return { kind: pick(rnd, OP_KINDS), dir: rnd() < 0.5 ? -1 : 1 }
}

interface Plan {
  readonly u: number
  readonly bleedTop: number
  readonly bleedBottom: number
  readonly drawHeight: number
  readonly preload: number
  readonly scrollCurrent: number
}

function randomPlan(rnd: () => number): Plan {
  // 全部取 1/64 的整数倍，加减在双精度下精确，两边的边界比较不会因为舍入不同而差一项。
  const u = pick(rnd, [0.75, 1, 1.25, 1.5])
  const bleedTop = 136
  const bleedBottom = 55
  const drawHeight = 2 * Math.round((200 + rnd() * 500) / 2) * 1 // 偶数 ⇒ vhh 是整数或半整数
  const scrollCurrent = rnd() < 0.5 ? Math.round(rnd() * 2400) : Math.round(rnd() * 2400 * 64) / 64
  return { u, bleedTop, bleedBottom, drawHeight, preload: pick(rnd, [100, 100, 0, 37]), scrollCurrent }
}

const refHeights = (u: number) => (item: RefItem, setsTogether: boolean): number => {
  switch (item.type) {
    case 'group':
      return 54 * u
    case 'set':
      return 72 * u
    case 'beatmap':
      return (setsTogether ? 45 : 72) * u
  }
}

function describeEffect(model: CarouselModel, result: TraversalResult): Effect[] {
  switch (result.kind) {
    case 'none':
      return []
    case 'startAmbient':
      return [{ kind: 'ambient' }]
    case 'activate': {
      const it = result.item
      const id = it.kind === 'group' ? `G|${it.groupKey}` : it.kind === 'set' ? `S|${it.key}` : `B|${it.diffKey}`
      return [{ kind: 'activate', id }]
    }
    case 'focus':
      void model
      return [{ kind: 'keyboard', id: refIdOfFocus(result.focus) }]
  }
}

interface DiffCounters {
  cases: number
  compared: number
  byKind: Record<string, number>
  results: Record<string, number>
}

function differential(seedFrom: number, seedTo: number): DiffCounters {
  const counters: DiffCounters = { cases: 0, compared: 0, byKind: {}, results: {} }
  for (let seed = seedFrom; seed < seedTo; seed++) {
    const rnd = lcg(seed)
    const spec = randomModelSpec(rnd)
    const model = mk(spec)
    for (let k = 0; k < 24; k++) {
      const state = randomState(rnd, model)
      const plan = randomPlan(rnd)
      const visible = visibleIndices(model, state.expansion)
      const kinds = visible.map((i) => model.items[i]!.kind as PanelKind)
      const panelHeights: Record<PanelKind, number> = { group: 54 * plan.u, set: 72 * plan.u, beatmap: 45 * plan.u, standalone: 72 * plan.u }
      const layout = carouselLayout({ panelHeights }, kinds)
      const vhh = (plan.drawHeight + plan.bleedBottom + plan.bleedTop) / 2
      const pageInputFor = { model, visible, layout, geometry: { vhh, head: 300 + plan.bleedTop, centre: 300 }, scrollTop: plan.scrollCurrent, preloadPx: plan.preload }

      // 参照：把官方状态机搭起来
      const ref = new OfficialCarousel(model, spec.setsTogether, spec.hasGroups)
      ref.restore(state.expansion)

      // 先核对可见性：产品的 `visibleIndices` 与官方展开状态机算出的 `IsVisible` 必须是同一批
      const refVisible = ref.items.flatMap((it, i) => (it.isVisible ? [i] : []))
      assert.deepEqual(visible, refVisible, `seed=${seed} k=${k} 可见性 ${JSON.stringify(state.expansion)}`)

      const selModel = state.selection.diffKey === null ? null : `B|${state.selection.diffKey}`
      const kbModel = state.focus !== null ? refIdOfFocus(state.focus) : selModel
      const findIndex = (id: string | null): number | null => {
        if (id === null) return null
        const i = ref.items.findIndex((x) => x.id === id)
        return i < 0 ? null : i
      }
      const kbIndex = findIndex(kbModel)
      const selIndex = findIndex(selModel)

      const rop = randomOp(rnd)
      const refGeometry: RefGeometry = {
        heightOf: refHeights(plan.u),
        drawHeight: plan.drawHeight,
        bleedTop: plan.bleedTop,
        bleedBottom: plan.bleedBottom,
        distanceOffscreenToPreload: plan.preload,
        scrollCurrent: plan.scrollCurrent,
      }
      const refPanels = (): number => refScrollPanelsCount(ref, refGeometry)

      let op: TraversalOp
      switch (rop.kind) {
        case 'page': {
          const pageSize = pageSizeOf(pageInputFor)
          // 页大小本身也对拍：官方 `Math.Max(1, Scroll.Panels.Count / 2)`
          const expectedPageSize = Math.max(1, Math.trunc(refPanels() / 2))
          assert.equal(pageSize, expectedPageSize, `seed=${seed} k=${k} 页大小`)
          op = { kind: 'page', dir: rop.dir, pageSize }
          ref.traverseKeyboardPage(rop.dir, kbIndex, kbModel, refPanels)
          break
        }
        case 'keyboard':
          op = { kind: 'keyboard', dir: rop.dir }
          ref.traverseKeyboardSelection(rop.dir, kbIndex, selModel)
          break
        case 'edge':
          op = { kind: 'edge', dir: rop.dir }
          ref.traverseKeyboardEdge(rop.dir, kbModel)
          break
        case 'set':
          op = { kind: 'set', dir: rop.dir }
          ref.traverseSetSelection(rop.dir, kbIndex, selIndex)
          break
        case 'group':
          op = { kind: 'group', dir: rop.dir }
          ref.traverseSelection(rop.dir, kbIndex, (item) => item.type === 'group')
          break
        case 'toggleGroup':
          op = { kind: 'toggleGroup' }
          ref.toggleCurrentGroup(kbIndex)
          break
        case 'select':
          op = { kind: 'select' }
          ref.select(kbIndex)
          break
      }

      const result = traverse(model, state.expansion, visible, state.selection, state.focus, op)
      const where: string = `seed=${seed} k=${k} op=${JSON.stringify(op)} spec=${JSON.stringify({ g: spec.hasGroups, t: spec.setsTogether })} state=${JSON.stringify(state)}`
      assert.deepEqual(describeEffect(model, result), ref.effects, where)

      counters.cases++
      counters.compared++
      counters.byKind[rop.kind] = (counters.byKind[rop.kind] ?? 0) + 1
      counters.results[result.kind] = (counters.results[result.kind] ?? 0) + 1
    }
  }
  return counters
}

test('对拍：官方算法逐行翻译 vs 产品 `traverse`——400 个随机模型 × 24 组随机状态 = 9600 步，可见性、页大小、遍历结论逐步一致', () => {
  const c = differential(1, 401)
  assert.equal(c.cases, 400 * 24)
  // 随机不能退化成只测某几种：每种操作、每种结论都要出现足够多次
  for (const kind of OP_KINDS) assert.ok((c.byKind[kind] ?? 0) > 400, `操作 ${kind} 只出现 ${c.byKind[kind]} 次`)
  for (const kind of ['none', 'focus', 'activate', 'startAmbient']) assert.ok((c.results[kind] ?? 0) > 200, `结论 ${kind} 只出现 ${c.results[kind]} 次`)
})

test('对拍：换一批种子（401–1200），再跑 800 × 24 = 19200 步', () => {
  const c = differential(401, 1201)
  assert.equal(c.cases, 800 * 24)
})

test('对拍用的随机模型覆盖四种结构：成组 / 平铺 × 有分组 / 无分组，且出现同一集合进入两个分组的情形', () => {
  const seen = new Set<string>()
  let duplicateSets = 0
  for (let seed = 1; seed < 401; seed++) {
    const spec = randomModelSpec(lcg(seed))
    seen.add(`${spec.setsTogether ? 'together' : 'flat'}/${spec.hasGroups ? 'groups' : 'plain'}`)
    const ids = spec.groups.flatMap((g) => g.sets.map((s) => s.id))
    if (new Set(ids).size < ids.length) duplicateSets++
  }
  assert.deepEqual([...seen].sort(), ['flat/groups', 'flat/plain', 'together/groups', 'together/plain'])
  assert.ok(duplicateSets > 5, `同一集合进入两个分组的模型只有 ${duplicateSets} 个`)
})

test('CAROUSEL_PRELOAD_UNITS 是官方 `BeatmapCarousel.cs:98` 的 100（与 pageSizeOf 的手算用例里的 preload 同一个值）', () => {
  assert.equal(CAROUSEL_PRELOAD_UNITS, 100)
})
