import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SET_SPREAD_COLLAPSE_THRESHOLD,
  STANDALONE_SPREAD_CONTAINER_ALPHA,
  STANDALONE_SPREAD_MAX_TOTAL,
  dotnetBinarySearch,
  setSpread,
  standaloneSpread,
  type SpreadDiff,
} from './songSelectSpread.ts'
import { starColourMix } from './songSelectStarColour.ts'

// 43o（2a）：难度色块模型。期望值对着官方 `PanelBeatmapSet.SpreadDisplay.cs:116-210`、`PanelBeatmapStandalone.SpreadDisplay.cs:150-251` 手推。

type Mode = SpreadDiff['mode']
const d = (key: string, mode: Mode, star: number): SpreadDiff => ({ key, mode, star })
const keys = (...ks: string[]): ReadonlySet<string> => new Set(ks)
const many = (prefix: string, mode: Mode, count: number, starOf = (i: number) => 1 + i * 0.1): SpreadDiff[] => Array.from({ length: count }, (_, i) => d(`${prefix}${i}`, mode, starOf(i)))

// ---- 集合面板 -----------------------------------------------------------------------------------------

test('集合面板色块：没有难度 ⇒ 整个控件隐藏（`:144`）', () => {
  assert.deepEqual(setSpread([], null), { shown: false, segments: [] })
})

test('集合面板色块：同一 ruleset 的难度按星级升序，全部可见时 7×12 不透明，图标左边距 0，没有数字', () => {
  const spread = setSpread([d('c', 'osu', 3), d('a', 'osu', 1), d('b', 'osu', 2)], null)
  assert.equal(spread.shown, true)
  assert.equal(spread.segments.length, 1)
  const seg = spread.segments[0]!
  assert.equal(seg.mode, 'osu')
  assert.equal(seg.rulesetId, 0)
  assert.equal(seg.iconMarginLeft, 0)
  assert.deepEqual(seg.chips.map((c) => c.key), ['a', 'b', 'c'])
  assert.ok(seg.chips.every((c) => c.visible && c.marginLeft === 0))
  assert.equal(seg.overflowVisible, 0)
  assert.equal(seg.overflowHidden, 0)
  // 颜色 = ForStarDifficulty(StarRating) 的「两端 + 比例」
  assert.deepEqual(seg.chips[1]!.colour, starColourMix(2))
})

test('集合面板色块：按 ruleset 的 OnlineID 分段（osu 0、taiko 1、catch 2、mania 3），与存储顺序无关；第二段起图标左边距 9', () => {
  const spread = setSpread([d('m', 'mania', 2), d('o', 'osu', 4), d('c', 'catch', 1), d('t', 'taiko', 3), d('o2', 'osu', 1)], null)
  assert.deepEqual(spread.segments.map((s) => `${s.mode}:${s.rulesetId}`), ['osu:0', 'taiko:1', 'catch:2', 'mania:3'])
  assert.deepEqual(spread.segments.map((s) => s.iconMarginLeft), [0, 9, 9, 9])
  assert.deepEqual(spread.segments[0]!.chips.map((c) => c.key), ['o2', 'o'])
})

test('集合面板色块：没通过筛选的 5×10 半透明；与前一个圆块可见性不同时左边距 1（只在同一 ruleset 段内算，段首为 0）', () => {
  const diffs = [d('a', 'osu', 1), d('b', 'osu', 2), d('c', 'osu', 3), d('d', 'osu', 4), d('t', 'taiko', 2)]
  const spread = setSpread(diffs, keys('a', 'c', 'd'))
  const osu = spread.segments[0]!
  assert.deepEqual(osu.chips.map((c) => [c.key, c.visible, c.marginLeft]), [
    ['a', true, 0],
    ['b', false, 1], // 可见 → 不可见
    ['c', true, 1], // 不可见 → 可见
    ['d', true, 0],
  ])
  // 新的段重新开始：t 是该段第一个圆块，即使它不可见也不加边距
  assert.deepEqual(spread.segments[1]!.chips.map((c) => [c.key, c.visible, c.marginLeft]), [['t', false, 0]])
})

test('集合面板色块：通过的数量 > 12 ⇒ 不画通过的圆块，只在该段末尾给数字（`:140,187-196`）；总数 ≤ 12 才画没通过的块', () => {
  // 13 个难度、13 个可见：通过的数量 13 > 12
  const all13 = many('x', 'osu', 13)
  const spread = setSpread(all13, new Set(all13.map((x) => x.key)))
  assert.equal(spread.segments[0]!.chips.length, 0)
  assert.equal(spread.segments[0]!.overflowVisible, 13)
  assert.equal(spread.segments[0]!.overflowHidden, 0)
  // 恰好 12 个都可见：画 12 个
  const all12 = many('y', 'osu', 12)
  const s12 = setSpread(all12, new Set(all12.map((x) => x.key)))
  assert.equal(s12.segments[0]!.chips.length, 12)
  assert.equal(s12.segments[0]!.overflowVisible, 0)
})

test('集合面板色块：总数 > 12 但通过的 ≤ 12 ⇒ 画通过的，没通过的折成 +N（总数判据与通过数判据是两个量）', () => {
  const diffs = many('z', 'osu', 15)
  const spread = setSpread(diffs, keys('z0', 'z7', 'z14'))
  const seg = spread.segments[0]!
  assert.deepEqual(seg.chips.map((c) => c.key), ['z0', 'z7', 'z14'])
  assert.ok(seg.chips.every((c) => c.visible))
  assert.equal(seg.overflowHidden, 12)
  assert.equal(seg.overflowVisible, 0)
})

test('集合面板色块：总数 ≤ 12、通过的 ≤ 12 ⇒ 通过与没通过的都画（没通过的 5×10）', () => {
  const diffs = many('w', 'osu', 12)
  const spread = setSpread(diffs, keys('w0', 'w1'))
  const seg = spread.segments[0]!
  assert.equal(seg.chips.length, 12)
  assert.equal(seg.chips.filter((c) => c.visible).length, 2)
  assert.equal(seg.overflowHidden, 0)
})

test('集合面板色块：阈值 12 是整个集合的数，不是每个 ruleset 的数（8 个 osu + 8 个 taiko 全部可见 ⇒ 通过的 16 > 12 ⇒ 每段都只给数字）', () => {
  const diffs = [...many('o', 'osu', 8), ...many('t', 'taiko', 8)]
  const spread = setSpread(diffs, new Set(diffs.map((x) => x.key)))
  assert.deepEqual(spread.segments.map((s) => [s.chips.length, s.overflowVisible]), [[0, 8], [0, 8]])
  assert.equal(SET_SPREAD_COLLAPSE_THRESHOLD, 12)
})

test('集合面板色块：visibleKeys 为 null（官方 VisibleBeatmaps == null）⇒ showVisible 恒真（`:140` `VisibleBeatmaps.Value == null ||`），全部当作可见并全部画出，哪怕超过 12 个', () => {
  const diffs = many('n', 'osu', 13)
  const spread = setSpread(diffs, null)
  assert.equal(spread.segments[0]!.chips.length, 13)
  assert.ok(spread.segments[0]!.chips.every((c) => c.visible))
  assert.equal(spread.segments[0]!.overflowVisible, 0)
  // 对照：给出一个包含全部 13 个的集合（有筛选对象）⇒ 13 > 12 ⇒ 折成数字
  const withSet = setSpread(diffs, new Set(diffs.map((x) => x.key)))
  assert.equal(withSet.segments[0]!.chips.length, 0)
  assert.equal(withSet.segments[0]!.overflowVisible, 13)
})

test('集合面板色块：没通过的圆块算入 flowCount 决定后续图标的左边距（官方 `flow.Count > 0`）：第一段什么都没画（全折叠成数字）时第二段图标也算在「流里已有内容」之后', () => {
  // osu 段 13 个可见（折成一个数字文本 ⇒ flow 里有图标 + 文本），taiko 段随后：边距 9
  const diffs = [...many('o', 'osu', 13), d('t', 'taiko', 2)]
  const spread = setSpread(diffs, new Set(diffs.map((x) => x.key)))
  // 可见数 14 > 12 ⇒ 两段都折叠
  assert.deepEqual(spread.segments.map((s) => s.iconMarginLeft), [0, 9])
})

test('集合面板色块：星级平手保持存储顺序（OrderBy 稳定）', () => {
  const spread = setSpread([d('second', 'osu', 2), d('first', 'osu', 2), d('low', 'osu', 1)], null)
  assert.deepEqual(spread.segments[0]!.chips.map((c) => c.key), ['low', 'second', 'first'])
})

// ---- 单独难度面板 -------------------------------------------------------------------------------------

test('标准库 BinarySearch 语义：命中返回下标（二分先碰到的那个）；未命中返回 ~插入位置；空数组返回 ~0', () => {
  assert.equal(dotnetBinarySearch([1, 2, 3, 4, 5], 3), 2)
  assert.equal(dotnetBinarySearch([1, 2, 3, 4, 5], 0), ~0)
  assert.equal(dotnetBinarySearch([1, 2, 3, 4, 5], 6), ~5)
  assert.equal(dotnetBinarySearch([1, 2, 3, 4, 5], 2.5), ~2)
  assert.equal(dotnetBinarySearch([], 1), ~0)
  assert.equal(dotnetBinarySearch([1, 2, 2, 2, 3], 2), 2) // lo=0, hi=4 ⇒ i=2 命中，不是第一个重复项
  assert.equal(dotnetBinarySearch([2, 2, 2, 2], 2), 1) // lo=0, hi=3 ⇒ i=1
  assert.equal(dotnetBinarySearch([5], 5), 0)
})

test('单独难度色块：同集其余难度为 0 ⇒ 整个控件隐藏', () => {
  const s = standaloneSpread(3, [])
  assert.equal(s.shown, false)
  assert.equal(s.preceding.length + s.succeeding.length, 0)
})

test('单独难度色块：其余 ≤ 11 个 ⇒ 全部显示；低于当前星级的在前（preceding），不低于的在后（succeeding，含相等）；不渐隐；没有 +N', () => {
  const s = standaloneSpread(3, [5, 1, 3, 2, 4])
  assert.equal(s.shown, true)
  assert.deepEqual(s.preceding.map((c) => c.star), [1, 2])
  assert.deepEqual(s.succeeding.map((c) => c.star), [3, 4, 5])
  assert.ok([...s.preceding, ...s.succeeding].every((c) => c.alpha === 1))
  assert.equal(s.notShown, 0)
  assert.deepEqual(s.currentColour, starColourMix(3))
  assert.deepEqual(s.preceding[0]!.colour, starColourMix(1))
  assert.equal(STANDALONE_SPREAD_CONTAINER_ALPHA, 0.5)
  assert.equal(STANDALONE_SPREAD_MAX_TOTAL, 11)
})

test('单独难度色块：其余恰好 11 个 ⇒ 全部显示；12 个 ⇒ 走窗口分支，但当前星级在中间时窗口（起点 + 11 含两端 = 12 个）仍盖住全部', () => {
  const eleven = standaloneSpread(6.5, Array.from({ length: 11 }, (_, i) => i + 1))
  assert.equal(eleven.preceding.length + eleven.succeeding.length, 11)
  assert.equal(eleven.notShown, 0)
  // 12 个，当前 6.5：BinarySearch ⇒ ~6 ⇒ startIndex = 6 − 1 = 5 ⇒ clamp(5 − 5) = 0 ⇒ endIndex = clamp(11) = 11
  const twelve = standaloneSpread(6.5, Array.from({ length: 12 }, (_, i) => i + 1))
  assert.deepEqual(twelve.preceding.map((c) => c.star), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(twelve.succeeding.map((c) => c.star), [7, 8, 9, 10, 11, 12])
  assert.equal(twelve.notShown, 0)
  assert.ok([...twelve.preceding, ...twelve.succeeding].every((c) => c.alpha === 1), 'startIndex = 0 且 endIndex = 末尾 ⇒ 不渐隐')
})

test('单独难度色块：其余 20 个（星级 1..20），当前 10.5 ⇒ 窗口 [4, 15]（星级 5..16）；两侧各 6 个；+8；两侧都渐隐', () => {
  const s = standaloneSpread(10.5, Array.from({ length: 20 }, (_, i) => i + 1))
  assert.deepEqual(s.preceding.map((c) => c.star), [5, 6, 7, 8, 9, 10])
  assert.deepEqual(s.succeeding.map((c) => c.star), [11, 12, 13, 14, 15, 16])
  assert.equal(s.notShown, 8)
  // preceding[i].alpha = (1 + 4 (i+1) / 6) / 5，float
  const f = Math.fround
  const wantPre = [0, 1, 2, 3, 4, 5].map((i) => f(f(1 + f(f(4 * f(i + 1)) / 6)) / 5))
  assert.deepEqual(s.preceding.map((c) => c.alpha), wantPre)
  assert.ok(Math.abs(s.preceding[0]!.alpha - (1 + 4 / 6) / 5) < 1e-6)
  assert.equal(s.preceding[5]!.alpha, 1, '最靠近当前的一个不透明')
  // succeeding[i].alpha = (1 + 4 (6 − i) / 6) / 5
  const wantSuc = [0, 1, 2, 3, 4, 5].map((i) => f(f(1 + f(f(4 * f(6 - i)) / 6)) / 5))
  assert.deepEqual(s.succeeding.map((c) => c.alpha), wantSuc)
  assert.equal(s.succeeding[0]!.alpha, 1)
  assert.ok(Math.abs(s.succeeding[5]!.alpha - (1 + 4 / 6) / 5) < 1e-6)
  // alpha 都是 float32 值
  assert.ok([...s.preceding, ...s.succeeding].every((c) => c.alpha === Math.fround(c.alpha)))
})

test('单独难度色块：当前星级低于全部其余（窗口贴着低端）：preceding 为空，只有 succeeding 渐隐', () => {
  // 其余 1..20，当前 0.5：BinarySearch ⇒ ~0 ⇒ startIndex = ~(~0) − 1 = −1 ⇒ clamp(−1 − 5) = 0 ⇒ endIndex = 11
  const s = standaloneSpread(0.5, Array.from({ length: 20 }, (_, i) => i + 1))
  assert.equal(s.preceding.length, 0)
  assert.deepEqual(s.succeeding.map((c) => c.star), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  assert.equal(s.notShown, 8)
  assert.equal(s.succeeding[0]!.alpha, 1)
  assert.ok(Math.abs(s.succeeding[11]!.alpha - (1 + 4 / 12) / 5) < 1e-6)
})

test('单独难度色块：当前星级高于全部其余（窗口贴着高端）：succeeding 为空，只有 preceding 渐隐；endIndex 到末尾 ⇒ 不渐隐 succeeding', () => {
  // 其余 1..20，当前 25：~20 ⇒ startIndex = 19 ⇒ clamp(19 − 5) = 14 ⇒ endIndex = clamp(14 + 11) = 19
  const s = standaloneSpread(25, Array.from({ length: 20 }, (_, i) => i + 1))
  assert.deepEqual(s.preceding.map((c) => c.star), [15, 16, 17, 18, 19, 20])
  assert.equal(s.succeeding.length, 0)
  assert.equal(s.notShown, 14)
  assert.ok(Math.abs(s.preceding[0]!.alpha - (1 + 4 / 6) / 5) < 1e-6)
  assert.equal(s.preceding[5]!.alpha, 1)
})

test('单独难度色块：窗口起点 > 0 而终点 = 末尾（只渐隐 preceding），以及起点 = 0 而终点 < 末尾（只渐隐 succeeding）', () => {
  const stars = Array.from({ length: 14 }, (_, i) => i + 1) // 1..14
  // 当前 12.5：~12 ⇒ startIndex = 11 ⇒ clamp(6) = 6 ⇒ endIndex = clamp(17) = 13 = 末尾
  const high = standaloneSpread(12.5, stars)
  assert.deepEqual([...high.preceding, ...high.succeeding].map((c) => c.star), [7, 8, 9, 10, 11, 12, 13, 14])
  assert.ok(high.preceding.some((c) => c.alpha < 1))
  assert.ok(high.succeeding.every((c) => c.alpha === 1))
  assert.equal(high.notShown, 6)
  // 当前 3.5：~3 ⇒ startIndex = 2 ⇒ clamp(−3) = 0 ⇒ endIndex = 11（< 13）
  const low = standaloneSpread(3.5, stars)
  assert.deepEqual([...low.preceding, ...low.succeeding].map((c) => c.star), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  assert.ok(low.preceding.every((c) => c.alpha === 1))
  assert.ok(low.succeeding.some((c) => c.alpha < 1))
  assert.equal(low.notShown, 2)
})

test('单独难度色块：当前星级与某个其余难度相等（命中分支）：BinarySearch 返回命中下标，相等的归 succeeding（`< current` 才是 preceding）', () => {
  const stars = Array.from({ length: 15 }, (_, i) => i + 1)
  // 当前 8（命中下标 7）：startIndex = 7 ⇒ clamp(2) = 2 ⇒ endIndex = 13 ⇒ 星级 3..14
  const s = standaloneSpread(8, stars)
  assert.deepEqual(s.preceding.map((c) => c.star), [3, 4, 5, 6, 7])
  assert.deepEqual(s.succeeding.map((c) => c.star), [8, 9, 10, 11, 12, 13, 14])
  assert.equal(s.notShown, 3)
})

test('单独难度色块：未排序的输入按 OrderBy 先排序；输入数组不被改动', () => {
  const input = [9, 1, 5, 3]
  const copy = [...input]
  const s = standaloneSpread(4, input)
  assert.deepEqual(input, copy)
  assert.deepEqual(s.preceding.map((c) => c.star), [1, 3])
  assert.deepEqual(s.succeeding.map((c) => c.star), [5, 9])
})
