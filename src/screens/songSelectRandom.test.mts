import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import { flattenLibrary, type SongSelectRow } from './songSelectFilter.ts'
import { chord, globalOverrideKey, resolveGlobalBindings, type PhysicalKey } from '../settings/keybinds.ts'
import {
  EMPTY_RANDOM_STATE,
  matchRandomAction,
  nextRandom,
  previousRandom,
  randomBeatmapKey,
  poolForExpandedGroup,
  type RandomCandidate,
  type RandomSelectionState,
} from './songSelectRandom.ts'

// 43h：随机选择的纯函数单测。期望值逐条对着 `songSelectRandom.ts` 头注释的官方规则表
// （`BeatmapCarousel.cs:976-1151`，`pinned-b11b274d`）推，不 import 产品里的任何中间量。

function diff(filename: string): StoredDifficultyMeta {
  return {
    difficultyFilename: filename,
    title: '43h',
    titleUnicode: '43h',
    artist: '43h-agent',
    artistUnicode: '43h-agent',
    creator: '43h-agent',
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
    beatmapSetId: 843000,
    beatmapMd5: `md5-${filename}`,
  }
}

function set(id: string, filenames: string[]): StoredBeatmapSetMeta {
  return { id, addedAt: 0, filename: `${id}.osz`, contentHash: `hash-${id}`, sets: filenames.map(diff) }
}

function ungrouped(rows: readonly SongSelectRow[]): RandomCandidate[] {
  return rows.map((row) => ({ row, group: '' }))
}

function name(row: SongSelectRow | null): string | null {
  return row ? `${row.set.id}/${row.diff.difficultyFilename}` : null
}

/** 计数版随机源：按顺序吐出给定值，记下被调用了几次。 */
function scripted(values: number[]): { random: () => number; calls: () => number } {
  let i = 0
  return {
    random: () => {
      const v = values[i] ?? values[values.length - 1] ?? 0
      i++
      return v
    },
    calls: () => i,
  }
}

// A 一个难度、B 三个难度、C 一个难度：按集合抽与按难度抽在同一个随机值下给出不同的行。
const LIB = flattenLibrary([set('A', ['a1.osu']), set('B', ['b1.osu', 'b2.osu', 'b3.osu']), set('C', ['c1.osu'])])
const ITEMS = ungrouped(LIB)
const row = (id: string): SongSelectRow => {
  const found = LIB.find((r) => name(r) === id)
  if (!found) throw new Error(`fixture 里没有 ${id}`)
  return found
}

test('取样轴：同一随机值下，按集合抽中池尾集合的第一个难度，按难度抽中最后一行', () => {
  const setLevel = nextRandom(EMPTY_RANDOM_STATE, { candidates: ITEMS, current: null, setsTogether: true, random: () => 0.6 })
  // 集合池 [A,B,C]，floor(0.6×3)=1 ⇒ B ⇒ 推荐难度 = B 在显示顺序里的第一个 = b1。
  assert.equal(name(setLevel.row), 'B/b1.osu')
  const diffLevel = nextRandom(EMPTY_RANDOM_STATE, { candidates: ITEMS, current: null, setsTogether: false, random: () => 0.6 })
  // 难度池 5 行，floor(0.6×5)=3 ⇒ b3。
  assert.equal(name(diffLevel.row), 'B/b3.osu')
})

test('Next 记录的是取样**前**的选中项，且只在它还在列表里时记（:983-995）', () => {
  const r = scripted([0])
  const step = nextRandom(EMPTY_RANDOM_STATE, { candidates: ITEMS, current: row('B/b2.osu'), setsTogether: true, random: r.random })
  assert.deepEqual(step.state.history, [{ beatmap: { setId: 'B', difficultyFilename: 'b2.osu' }, group: '' }])
  assert.deepEqual([...step.state.visited.keys()], [randomBeatmapKey({ setId: 'B', difficultyFilename: 'b2.osu' })])
  // 池 = 集合 [A, C]（B 的一个难度已访问 ⇒ 整个 B 出池），0 ⇒ A。
  assert.equal(name(step.row), 'A/a1.osu')
  assert.equal(r.calls(), 1)

  // 选中项被筛掉了（不在候选里）⇒ 不记。
  const filtered = ungrouped(LIB.filter((x) => x.set.id !== 'B'))
  const step2 = nextRandom(EMPTY_RANDOM_STATE, { candidates: filtered, current: row('B/b2.osu'), setsTogether: true, random: () => 0 })
  assert.deepEqual(step2.state.history, [])
  assert.equal(step2.state.visited.size, 0)
})

test('RandomPermutation（按集合）：一轮内不重复；用完后只清可见集合、并排除当前集合（:1084-1093）', () => {
  let state: RandomSelectionState = EMPTY_RANDOM_STATE
  let current: SongSelectRow | null = null
  const seen: string[] = []
  // 每次都取池尾（0.999999），从无选中开始连抽 3 次：第 1 次不记任何东西，之后每次把上一次的结果记进已访问。
  for (let i = 0; i < 3; i++) {
    const step = nextRandom(state, { candidates: ITEMS, current, setsTogether: true, random: () => 0.999999 })
    state = step.state
    current = step.row
    seen.push(current!.set.id)
  }
  assert.deepEqual(seen, ['C', 'B', 'A'])
  // 第 4 次：A 记进已访问 ⇒ A、B、C 都访问过 ⇒ 重置（清掉三者的全部难度），池 = [B, C]（排除当前 A），池尾 = C。
  const fourth = nextRandom(state, { candidates: ITEMS, current, setsTogether: true, random: () => 0.999999 })
  assert.equal(name(fourth.row), 'C/c1.osu')
  assert.equal(fourth.state.visited.size, 0)

  // 重置只清**可见**集合：已访问里还有一个被筛掉的集合 D 的难度，重置后它仍在。
  const withD: RandomSelectionState = {
    visited: new Map([
      [randomBeatmapKey({ setId: 'A', difficultyFilename: 'a1.osu' }), { setId: 'A', difficultyFilename: 'a1.osu' }],
      [randomBeatmapKey({ setId: 'B', difficultyFilename: 'b3.osu' }), { setId: 'B', difficultyFilename: 'b3.osu' }],
      [randomBeatmapKey({ setId: 'C', difficultyFilename: 'c1.osu' }), { setId: 'C', difficultyFilename: 'c1.osu' }],
      [randomBeatmapKey({ setId: 'D', difficultyFilename: 'd1.osu' }), { setId: 'D', difficultyFilename: 'd1.osu' }],
    ]),
    history: [],
  }
  const reset = nextRandom(withD, { candidates: ITEMS, current: null, setsTogether: true, random: () => 0 })
  assert.deepEqual([...reset.state.visited.keys()], [randomBeatmapKey({ setId: 'D', difficultyFilename: 'd1.osu' })])
  assert.equal(name(reset.row), 'A/a1.osu')
})

test('RandomPermutation（按难度）：一轮 5 行不重复；用完后重来那一次不抽回当前行（:1037-1045）', () => {
  let state: RandomSelectionState = EMPTY_RANDOM_STATE
  let current: SongSelectRow | null = null
  const seen: string[] = []
  for (let i = 0; i < 5; i++) {
    const step = nextRandom(state, { candidates: ITEMS, current, setsTogether: false, random: () => 0 })
    state = step.state
    current = step.row
    seen.push(name(current)!)
  }
  // 每次取池首：无选中 ⇒ a1；之后上一次结果进已访问 ⇒ 依次 b1、b2、b3、c1。
  assert.deepEqual(seen, ['A/a1.osu', 'B/b1.osu', 'B/b2.osu', 'B/b3.osu', 'C/c1.osu'])
  // 第 6 次：c1 记进已访问 ⇒ 5 行全访问 ⇒ 重置，池 = 去掉当前 c1 的 4 行，池尾 = b3。
  const sixth = nextRandom(state, { candidates: ITEMS, current, setsTogether: false, random: () => 0.999999 })
  assert.equal(name(sixth.row), 'B/b3.osu')
})

test('失败：列表为空 ⇒ 状态不变、不调随机源；只剩当前集合 ⇒ 撤回历史但已访问保留（:1002-1007）', () => {
  const r = scripted([0])
  const empty = nextRandom(EMPTY_RANDOM_STATE, { candidates: [], current: null, setsTogether: true, random: r.random })
  assert.equal(empty.row, null)
  assert.equal(empty.state, EMPTY_RANDOM_STATE)
  assert.equal(r.calls(), 0)

  const onlyB = ungrouped(LIB.filter((x) => x.set.id === 'B'))
  const fail = nextRandom(EMPTY_RANDOM_STATE, { candidates: onlyB, current: row('B/b1.osu'), setsTogether: true, random: r.random })
  assert.equal(fail.row, null)
  assert.deepEqual(fail.state.history, [])
  assert.deepEqual([...fail.state.visited.keys()], [])
  assert.equal(r.calls(), 0)

  // 按难度：唯一可见行就是当前行 ⇒ 重置后池空 ⇒ 失败；已访问被重置清掉（官方 `:1041` 在 `:1047` 判空之前）。
  const onlyA = ungrouped(LIB.filter((x) => x.set.id === 'A'))
  const failDiff = nextRandom(EMPTY_RANDOM_STATE, { candidates: onlyA, current: row('A/a1.osu'), setsTogether: false, random: r.random })
  assert.equal(failDiff.row, null)
  assert.deepEqual(failDiff.state.history, [])
  assert.equal(r.calls(), 0)

  // 已访问保留的情形：A 已访问、当前在 B（可见）、池 = [C] 抽中——再筛到只剩 B 时失败，B 的那条已访问留着。
  const pre: RandomSelectionState = {
    visited: new Map([[randomBeatmapKey({ setId: 'A', difficultyFilename: 'a1.osu' }), { setId: 'A', difficultyFilename: 'a1.osu' }]]),
    history: [],
  }
  const failKeep = nextRandom(pre, { candidates: onlyB, current: row('B/b2.osu'), setsTogether: true, random: r.random })
  assert.equal(failKeep.row, null)
  assert.deepEqual(failKeep.state.history, [])
  // B 被记进已访问 ⇒ 池空 ⇒ 重置清掉可见集合 B 的条目 ⇒ 池 = [B] 去掉当前 B ⇒ 空 ⇒ 失败；A（不可见）的条目留着。
  assert.deepEqual([...failKeep.state.visited.keys()], [randomBeatmapKey({ setId: 'A', difficultyFilename: 'a1.osu' })])
})

test('Next ×k 再 Previous ×k：按原路倒着走回，且回退时把当前项移出已访问（:1114-1146）', () => {
  let state: RandomSelectionState = EMPTY_RANDOM_STATE
  let current: SongSelectRow | null = row('B/b2.osu') // 用户手选的起点
  const path: string[] = [name(current)!]
  for (const v of [0, 0.999999]) {
    const step = nextRandom(state, { candidates: ITEMS, current, setsTogether: true, random: () => v })
    state = step.state
    current = step.row
    path.push(name(current)!)
  }
  assert.deepEqual(path, ['B/b2.osu', 'A/a1.osu', 'C/c1.osu'])
  assert.equal(state.history.length, 2)

  const back: string[] = []
  for (let i = 0; i < 2; i++) {
    const step = previousRandom(state, { candidates: ITEMS, current })
    state = step.state
    current = step.row
    back.push(name(current)!)
  }
  assert.deepEqual(back, ['A/a1.osu', 'B/b2.osu'])
  assert.equal(state.history.length, 0)
  // 第一次回退把当前的 C（从未进已访问）移除 = 空操作；第二次把 A 移除 ⇒ 只剩起点 B/b2。
  assert.deepEqual([...state.visited.keys()], [randomBeatmapKey({ setId: 'B', difficultyFilename: 'b2.osu' })])
  // 历史空 ⇒ 失败。
  assert.equal(previousRandom(state, { candidates: ITEMS, current }).row, null)
})

test('Previous：历史项已不在列表里 ⇒ 失败且这一条被消耗，再按一次取更早的一条（:1132-1133）', () => {
  const state: RandomSelectionState = {
    visited: new Map(),
    history: [
      { beatmap: { setId: 'A', difficultyFilename: 'a1.osu' }, group: '' },
      { beatmap: { setId: 'GONE', difficultyFilename: 'x.osu' }, group: '' },
    ],
  }
  const first = previousRandom(state, { candidates: ITEMS, current: row('C/c1.osu') })
  assert.equal(first.row, null)
  assert.equal(first.state.history.length, 1)
  const second = previousRandom(first.state, { candidates: ITEMS, current: row('C/c1.osu') })
  assert.equal(name(second.row), 'A/a1.osu')
  // 列表为空 ⇒ 不弹出（`:1116-1119` 在弹出之前判）。
  const none = previousRandom(state, { candidates: [], current: null })
  assert.equal(none.state, state)
})

test('分组：同一集合出现在两个分组里就是两个池项，各取该分组里的第一个难度；回退优先同分组', () => {
  const lib = flattenLibrary([set('S', ['s1.osu', 's2.osu']), set('T', ['t1.osu'])])
  const items: RandomCandidate[] = [
    { row: lib[0], group: 'g1' },
    { row: lib[2], group: 'g1' },
    { row: lib[1], group: 'g2' },
  ]
  // 池 = [(g1,S), (g1,T), (g2,S)]；0.999999 ⇒ (g2,S) ⇒ 它在 g2 里的第一个难度 = s2（不是 S 的 s1）。
  assert.equal(name(nextRandom(EMPTY_RANDOM_STATE, { candidates: items, current: null, setsTogether: true, random: () => 0.999999 }).row), 'S/s2.osu')
  const back = previousRandom(
    { visited: new Map(), history: [{ beatmap: { setId: 'S', difficultyFilename: 's2.osu' }, group: 'g2' }] },
    { candidates: items, current: null },
  )
  assert.equal(name(back.row), 'S/s2.osu')
})

// ---- 43o：取样池限制到展开的分组（R31、R32、R33）----------------------------------------------------------------

/** 三个分组 g1 / g2 / g3，各两个集合（第一个集合 1 难度、第二个 2 难度）。 */
const GLIB = flattenLibrary([
  set('A', ['a1.osu']), set('B', ['b1.osu', 'b2.osu']),
  set('C', ['c1.osu']), set('D', ['d1.osu', 'd2.osu']),
  set('E', ['e1.osu']), set('F', ['f1.osu', 'f2.osu']),
])
const groupOf = (setId: string): string => (setId === 'A' || setId === 'B' ? 'g1' : setId === 'C' || setId === 'D' ? 'g2' : 'g3')
const GITEMS: RandomCandidate[] = GLIB.map((r) => ({ row: r, group: groupOf(r.set.id) }))
const grow = (id: string): SongSelectRow => {
  const found = GLIB.find((r) => name(r) === id)
  if (!found) throw new Error(`fixture 里没有 ${id}`)
  return found
}

test('poolForExpandedGroup：没有展开的分组 ⇒ 全部；展开的分组存在 ⇒ 只有该分组的项；展开的分组已陈旧（没有候选属于它）⇒ 全部（R31、R33）', () => {
  assert.equal(poolForExpandedGroup(GITEMS, null), GITEMS)
  assert.deepEqual(poolForExpandedGroup(GITEMS, 'g2').map((c) => name(c.row)), ['C/c1.osu', 'D/d1.osu', 'D/d2.osu'])
  assert.equal(poolForExpandedGroup(GITEMS, 'gone'), GITEMS)
  assert.deepEqual(poolForExpandedGroup([], 'g1'), [])
})

test('R31 按集合：展开 g2 时 Next 只会落在 g2 的集合上，无论随机值取多少（扫 0 到 0.999999）', () => {
  const pool = poolForExpandedGroup(GITEMS, 'g2')
  const landed = new Set<string>()
  for (const v of [0, 0.25, 0.49, 0.5, 0.75, 0.999999]) {
    const step = nextRandom(EMPTY_RANDOM_STATE, { candidates: GITEMS, pool, current: null, setsTogether: true, random: () => v })
    landed.add(name(step.row)!)
  }
  // g2 = C、D 两个集合 ⇒ 各自的第一个难度。
  assert.deepEqual([...landed].sort(), ['C/c1.osu', 'D/d1.osu'])
  // 对照：不给 pool 时 6 个集合都可达。
  const all = new Set<string>()
  for (const v of [0, 0.17, 0.34, 0.51, 0.68, 0.85, 0.999999]) {
    all.add(name(nextRandom(EMPTY_RANDOM_STATE, { candidates: GITEMS, current: null, setsTogether: true, random: () => v }).row)!)
  }
  assert.equal(all.size, 6)
})

test('R31 按难度：展开 g1 时池 = g1 的 3 个难度行；取样下标按池算', () => {
  const pool = poolForExpandedGroup(GITEMS, 'g1')
  const step = nextRandom(EMPTY_RANDOM_STATE, { candidates: GITEMS, pool, current: null, setsTogether: false, random: () => 0.999999 })
  assert.equal(name(step.row), 'B/b2.osu')
})

test('R31：取样前的选中项（before）在**全部**项里找，哪怕它不在池里——它仍被记入历史与已访问（:983-995）', () => {
  // 选中 E（g3），展开的是 g2：池 = g2；before 仍是 E 的 e1。
  const pool = poolForExpandedGroup(GITEMS, 'g2')
  const step = nextRandom(EMPTY_RANDOM_STATE, { candidates: GITEMS, pool, current: grow('E/e1.osu'), setsTogether: true, random: () => 0 })
  assert.deepEqual(step.state.history, [{ beatmap: { setId: 'E', difficultyFilename: 'e1.osu' }, group: 'g3' }])
  assert.equal(name(step.row), 'C/c1.osu')
})

test('R31：池里全部已访问时只清池内（可见集合）的已访问，并排除当前集合；池外的已访问不动', () => {
  const pool = poolForExpandedGroup(GITEMS, 'g2') // C、D
  const visited = new Map([
    [randomBeatmapKey({ setId: 'C', difficultyFilename: 'c1.osu' }), { setId: 'C', difficultyFilename: 'c1.osu' }],
    [randomBeatmapKey({ setId: 'D', difficultyFilename: 'd1.osu' }), { setId: 'D', difficultyFilename: 'd1.osu' }],
    [randomBeatmapKey({ setId: 'A', difficultyFilename: 'a1.osu' }), { setId: 'A', difficultyFilename: 'a1.osu' }],
  ])
  const step = nextRandom({ visited, history: [] }, { candidates: GITEMS, pool, current: grow('C/c1.osu'), setsTogether: true, random: () => 0 })
  // C、D 都已访问 ⇒ 池空 ⇒ 清掉 C、D 的已访问；池 = [C, D] 去掉当前集合 C ⇒ D。
  assert.equal(name(step.row), 'D/d1.osu')
  // 清的是池内全部集合的全部难度（含刚记进去的 before = C1，`:1089` `ExceptWith(…SelectMany(Beatmaps))`）；池外的 A1 留着。
  assert.deepEqual([...step.state.visited.keys()], [randomBeatmapKey({ setId: 'A', difficultyFilename: 'a1.osu' })])
})

test('R32 Previous 不受展开分组限制：历史里的项在别的分组也找得到（candidates 是全部项）', () => {
  const state: RandomSelectionState = { visited: new Map(), history: [{ beatmap: { setId: 'E', difficultyFilename: 'e1.osu' }, group: 'g3' }] }
  const step = previousRandom(state, { candidates: GITEMS, current: grow('C/c1.osu') })
  assert.equal(name(step.row), 'E/e1.osu')
})

test('R33：展开的分组陈旧（筛选后分组消失）按没有展开处理——全部集合可达', () => {
  const alive = GITEMS.filter((c) => c.group !== 'g2')
  const pool = poolForExpandedGroup(alive, 'g2')
  assert.equal(pool, alive)
  const seen = new Set<string>()
  for (const v of [0, 0.3, 0.6, 0.999999]) seen.add(name(nextRandom(EMPTY_RANDOM_STATE, { candidates: alive, pool, current: null, setsTogether: true, random: () => v }).row)!)
  assert.deepEqual([...seen].sort(), ['A/a1.osu', 'B/b1.osu', 'E/e1.osu', 'F/f1.osu'])
})

test('nextRandom：pool 缺省 = candidates（43h 的旧调用形状不变）', () => {
  const a = nextRandom(EMPTY_RANDOM_STATE, { candidates: GITEMS, current: null, setsTogether: true, random: () => 0.7 })
  const b = nextRandom(EMPTY_RANDOM_STATE, { candidates: GITEMS, pool: GITEMS, current: null, setsTogether: true, random: () => 0.7 })
  assert.equal(name(a.row), name(b.row))
})


test('matchRandomAction：F2 = 下一个、Shift+F2 = 回退；修饰键必须完全一致；改过键按改过的', () => {
  const bindings = resolveGlobalBindings('songSelect', {})
  const press = (...keys: PhysicalKey[]): ReadonlySet<PhysicalKey> => new Set(keys)
  assert.equal(matchRandomAction(bindings, press('f2'), 'f2'), 'next')
  assert.equal(matchRandomAction(bindings, press('shift', 'f2'), 'f2'), 'previous')
  assert.equal(matchRandomAction(bindings, press('control', 'f2'), 'f2'), null)
  assert.equal(matchRandomAction(bindings, press('alt', 'shift', 'f2'), 'f2'), null)
  assert.equal(matchRandomAction(bindings, press('f3'), 'f3'), null)
  // 按住 F2 再按 Shift：触发键是 shift，不是任何一条绑定的「新按下」⇒ 不命中。
  assert.equal(matchRandomAction(bindings, press('f2', 'shift'), 'shift'), null)

  const rebound = resolveGlobalBindings('songSelect', { [globalOverrideKey('songSelect', 'selectNextRandom')]: [chord('f4')] })
  assert.equal(matchRandomAction(rebound, press('f4'), 'f4'), 'next')
  assert.equal(matchRandomAction(rebound, press('f2'), 'f2'), null)
  assert.equal(matchRandomAction(rebound, press('shift', 'f2'), 'f2'), 'previous')
})
