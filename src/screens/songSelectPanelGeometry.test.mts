import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PANEL_UNITS,
  panelXOffsetUnits,
  panelSpacingUnits,
  carouselGeometry,
  carouselLayout,
  carouselScrollTarget,
  songSelectMetrics,
  type PanelKind,
} from './songSelectLayout.ts'
import { computeVisibleRange, leadingSpacerHeight, trailingSpacerHeight } from './songSelectVirtualList.ts'

// 43n：面板整块平移的横向偏移（官方 `Panel.updateXOffset`，`Panel.cs:320-336`，pinned-b11b274d）与面板间距（`BeatmapCarousel.GetSpacingBetweenPanels`，
// `BeatmapCarousel.cs:66-93`）。期望值是票面 agent brief 第 1 条逐种面板算好的字面值，不由被测函数的公式反推：
//   x = PanelXOffset + CORNER_RADIUS(10) + (未展开且未选中 ? (难度面板 50 : 其他 100) : 0) + (不是键盘选中 ? 25 : 0)
//   PanelXOffset：分组标题 0（`PanelGroup` 不设）、集合 20（`PanelBeatmapSet.cs:86`）、单独难度 20（`PanelBeatmapStandalone.cs:78`）、集内难度 60（`PanelBeatmap.cs:74`）。

const KINDS: readonly PanelKind[] = ['group', 'set', 'standalone', 'beatmap']

/** 三种常用状态：选中且键盘选中 / 选中但不是键盘选中 / 未选中且不是键盘选中（票面 Desired behavior 第 1 条）。 */
const THREE_STATES = {
  selectedKeyboard: { selected: true, expanded: false, keyboardSelected: true },
  selectedOnly: { selected: true, expanded: false, keyboardSelected: false },
  idle: { selected: false, expanded: false, keyboardSelected: false },
}

test('43n 面板横向偏移：四种面板 × 三种常用状态，等于票面字面值', () => {
  const expected: Record<PanelKind, [number, number, number]> = {
    group: [10, 35, 135],
    set: [30, 55, 155],
    standalone: [30, 55, 105],
    beatmap: [70, 95, 145],
  }
  for (const kind of KINDS) {
    assert.deepEqual(
      [panelXOffsetUnits(kind, THREE_STATES.selectedKeyboard), panelXOffsetUnits(kind, THREE_STATES.selectedOnly), panelXOffsetUnits(kind, THREE_STATES.idle)],
      expected[kind],
      kind,
    )
  }
})

test('43n 面板横向偏移：选中且键盘选中的难度面板比同种类未选中的多突出 75，集合面板与分组标题多突出 125', () => {
  for (const kind of ['standalone', 'beatmap'] as const) {
    assert.equal(panelXOffsetUnits(kind, THREE_STATES.idle) - panelXOffsetUnits(kind, THREE_STATES.selectedKeyboard), 75, kind)
  }
  for (const kind of ['set', 'group'] as const) {
    assert.equal(panelXOffsetUnits(kind, THREE_STATES.idle) - panelXOffsetUnits(kind, THREE_STATES.selectedKeyboard), 125, kind)
  }
})

test('43n 面板横向偏移：展开与选中一样不加「未展开未选中」的前缀；键盘选中与否只差 25', () => {
  for (const kind of KINDS) {
    const base = panelXOffsetUnits(kind, { selected: false, expanded: true, keyboardSelected: true })
    // 展开（未选中）= 选中且键盘选中的值
    assert.equal(base, panelXOffsetUnits(kind, THREE_STATES.selectedKeyboard), `${kind} 展开`)
    assert.equal(panelXOffsetUnits(kind, { selected: false, expanded: true, keyboardSelected: false }), base + 25, `${kind} 展开但不是键盘选中`)
    // 选中且展开 = 选中
    assert.equal(panelXOffsetUnits(kind, { selected: true, expanded: true, keyboardSelected: true }), base, `${kind} 选中且展开`)
    // 未选中、未展开、是键盘选中：只缺 25
    const kb = panelXOffsetUnits(kind, { selected: false, expanded: false, keyboardSelected: true })
    assert.equal(kb, panelXOffsetUnits(kind, THREE_STATES.idle) - 25, `${kind} 仅键盘选中`)
  }
})

// ---- 间距 -----------------------------------------------------------------------------------------------------

const SPACING = 3
const p = (kind: PanelKind, extra: { expanded?: boolean; selected?: boolean } = {}) => ({ kind, expanded: extra.expanded ?? false, selected: extra.selected ?? false })

test('43n 间距（难度按谱面集聚在一起）：恰有一个是分组标题 ⇒ 2 × SPACING', () => {
  for (const other of ['set', 'beatmap'] as const) {
    assert.equal(panelSpacingUnits(p('group'), p(other), true), 2 * SPACING, `group→${other}`)
    assert.equal(panelSpacingUnits(p(other), p('group'), true), 2 * SPACING, `${other}→group`)
  }
})

test('43n 间距（难度按谱面集聚在一起）：下方是展开的集合面板 ⇒ 2 × SPACING；上方是难度、下方是集合面板 ⇒ 2 × SPACING', () => {
  assert.equal(panelSpacingUnits(p('set'), p('set', { expanded: true }), true), 2 * SPACING)
  assert.equal(panelSpacingUnits(p('beatmap'), p('set', { expanded: true }), true), 2 * SPACING)
  assert.equal(panelSpacingUnits(p('beatmap'), p('set'), true), 2 * SPACING)
})

test('43n 间距（难度按谱面集聚在一起）：二者之一是难度面板 ⇒ SPACING（不重叠）；其余 ⇒ −SPACING（重叠）', () => {
  assert.equal(panelSpacingUnits(p('set', { expanded: true }), p('beatmap'), true), SPACING)
  assert.equal(panelSpacingUnits(p('beatmap'), p('beatmap'), true), SPACING)
  assert.equal(panelSpacingUnits(p('set'), p('set'), true), -SPACING)
  // 上方是展开的集合面板、下方是未展开的集合面板：不是难度、下方没展开 ⇒ 重叠
  assert.equal(panelSpacingUnits(p('set', { expanded: true }), p('set'), true), -SPACING)
})

test('43n 间距（难度各自独立成面板）：上或下是当前选中项 ⇒ 2 × SPACING；其余 ⇒ −SPACING', () => {
  assert.equal(panelSpacingUnits(p('standalone'), p('standalone', { selected: true }), false), 2 * SPACING)
  assert.equal(panelSpacingUnits(p('standalone', { selected: true }), p('standalone'), false), 2 * SPACING)
  assert.equal(panelSpacingUnits(p('standalone'), p('standalone'), false), -SPACING)
  // 集合展开与否在这个模式里不起作用（官方的集合面板分支只在 BeatmapSetsGroupedTogether 为真时生效）
  assert.equal(panelSpacingUnits(p('standalone', { expanded: true }), p('standalone', { expanded: true }), false), -SPACING)
})

test('43n 间距（难度各自独立成面板）：分组标题与非标题之间仍是 2 × SPACING，两个相邻标题互相重叠', () => {
  assert.equal(panelSpacingUnits(p('group'), p('standalone'), false), 2 * SPACING)
  assert.equal(panelSpacingUnits(p('standalone'), p('group'), false), 2 * SPACING)
  assert.equal(panelSpacingUnits(p('group'), p('group'), false), -SPACING)
  assert.equal(panelSpacingUnits(p('group'), p('group'), true), -SPACING)
})

// ---- 间距并进统一几何：内容坐标、滚动目标、可见范围 ---------------------------------------------------------------

test('43n 几何：间距（px）并进内容坐标；居中目标、可见范围、spacer 与含间距的位置一致，选中面板仍居中', () => {
  const m = songSelectMetrics(1280, 720)
  const g = carouselGeometry(m, 600)
  const kinds: PanelKind[] = ['group', 'set', 'beatmap', 'beatmap', 'set', 'group', 'set']
  const gaps = [0, 6, 6, 3, 3, 6, 6] // 单位；第 i 项之前
  const layout = carouselLayout(g, kinds, (i) => gaps[i]! * m.u)
  const q = (v: number) => Math.round(v * 64) / 64
  let y = 0
  for (let i = 0; i < kinds.length; i++) {
    y += q(gaps[i]! * m.u)
    assert.equal(layout.tops[i], y, `tops[${i}]`)
    y += g.panelHeights[kinds[i]!]
  }
  assert.equal(layout.total, y)
  for (let i = 0; i < kinds.length; i++) {
    // 选中第 i 项后，它的中心滚到居中线：scrollTop − head 处的内容坐标 = 项中心 − centre
    const scrollTop = carouselScrollTarget(g, layout, i)
    assert.equal(g.head + layout.tops[i]! + layout.heights[i]! / 2 - scrollTop, g.centre, `居中 ${i}`)
  }
  // 可见范围：视口恰好盖住第 3 项时，范围包含它；spacer + 已挂载项 + spacer = 内容总高（间距不丢）
  const range = computeVisibleRange({ scrollTop: layout.tops[3]!, viewportHeight: layout.heights[3]!, layout, overscan: 0 })
  assert.ok(range.start <= 3 && range.end > 3)
  let mounted = 0
  for (let i = range.start; i < range.end; i++) mounted += layout.heights[i]! + layout.gaps[i]!
  // 第 start 项之前的间距属于它自己（见 `leadingSpacerHeight` 注释），所以三段相加恰好是总高
  assert.equal(leadingSpacerHeight(layout, range) + mounted + trailingSpacerHeight(layout, range), layout.total)
})

test('43n 几何：PANEL_UNITS 不因间距而变（高度与间距是两个量）', () => {
  assert.deepEqual({ ...PANEL_UNITS }, { group: 54, set: 72, beatmap: 45, standalone: 72 })
})
