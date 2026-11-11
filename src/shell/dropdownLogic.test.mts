// 46i：共用下拉的键盘导航与预选（`dropdownLogic.ts`）。期望值照官方源码手算的字面值，不调实现自己的算式：
//   · 闭合头部的 ↑ ↓ Home End：framework `Dropdown.cs:287-315` `selectionKeyPressed`（`Math.Clamp(IndexOf(Selected) ± 1, 0, n - 1)`，到头停住不循环），
//     只在鼠标悬停头部时处理（`DropdownHeader.cs:151`），网页改成「触发器持有焦点」（brief 写明的有意偏离）；
//   · 展开后的 ↑ ↓ PageUp PageDown：`Dropdown.cs:700-737`；Home End：`:747-760`（`PlatformAction.MoveToListStart/End`）；
//   · Enter 提交预选项（`DropdownSearchBar.cs:127-131` 的 `onTextBoxCommit` → `CommitPreselection`），Esc：有搜索词先清词、否则关闭且不改值（`Dropdown.cs:207-219`、`:335-340`）；
//   · 过滤后预选第一项、词清空后不预选（`Dropdown.cs:279-285` `filterCompleted`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropdownKey, placeDropdownMenu, triggerMoved, visibleIndices, type DropdownItem, type DropdownKeyState } from './dropdownLogic.ts'

const ITEMS: readonly DropdownItem[] = [
  { value: 'title', label: '按标题' },
  { value: 'artist', label: '按艺术家' },
  { value: 'creator', label: '按谱师' },
  { value: 'source', label: '按来源' },
  { value: 'difficulty', label: '按星级' },
]

const closed = (selected: number | null): DropdownKeyState => ({ open: false, items: ITEMS, selected, preselected: null, term: '' })
const opened = (selected: number | null, preselected: number | null = null, term = ''): DropdownKeyState => ({ open: true, items: ITEMS, selected, preselected, term })

// ---- 闭合头部（触发器持有焦点） ----

test('闭合：↓ 改选下一项，↑ 改选上一项', () => {
  assert.deepEqual(dropdownKey(closed(1), { key: 'ArrowDown' }), { kind: 'select', index: 2 })
  assert.deepEqual(dropdownKey(closed(1), { key: 'ArrowUp' }), { kind: 'select', index: 0 })
})

test('闭合：到头停住，不循环（第 0 项按 ↑ 仍是 0，末项按 ↓ 仍是末项）', () => {
  assert.deepEqual(dropdownKey(closed(0), { key: 'ArrowUp' }), { kind: 'select', index: 0 })
  assert.deepEqual(dropdownKey(closed(4), { key: 'ArrowDown' }), { kind: 'select', index: 4 })
})

test('闭合：Home 选首项，End 选末项', () => {
  assert.deepEqual(dropdownKey(closed(2), { key: 'Home' }), { kind: 'select', index: 0 })
  assert.deepEqual(dropdownKey(closed(2), { key: 'End' }), { kind: 'select', index: 4 })
})

test('闭合：当前值不在选项里（占位「请选择」）时，↓ 与 ↑ 都落到第 0 项（IndexOf = −1，Clamp 后为 0）', () => {
  assert.deepEqual(dropdownKey(closed(null), { key: 'ArrowDown' }), { kind: 'select', index: 0 })
  assert.deepEqual(dropdownKey(closed(null), { key: 'ArrowUp' }), { kind: 'select', index: 0 })
})

test('闭合：Enter、空格、Alt+↓ 展开（网页要补的，读屏与键盘用户必须能打开）', () => {
  assert.deepEqual(dropdownKey(closed(1), { key: 'Enter' }), { kind: 'open' })
  assert.deepEqual(dropdownKey(closed(1), { key: ' ' }), { kind: 'open' })
  assert.deepEqual(dropdownKey(closed(1), { key: 'ArrowDown', altKey: true }), { kind: 'open' })
})

test('闭合：Esc、Tab、字母键都不处理（让页面自己的 Esc 与键入转发照常工作）', () => {
  assert.deepEqual(dropdownKey(closed(1), { key: 'Escape' }), { kind: 'none' })
  assert.deepEqual(dropdownKey(closed(1), { key: 'Tab' }), { kind: 'none' })
  assert.deepEqual(dropdownKey(closed(1), { key: 'a' }), { kind: 'none' })
})

test('闭合：带 Ctrl / Meta 的组合键不处理', () => {
  assert.deepEqual(dropdownKey(closed(1), { key: 'ArrowDown', ctrlKey: true }), { kind: 'none' })
  assert.deepEqual(dropdownKey(closed(1), { key: 'Home', metaKey: true }), { kind: 'none' })
})

test('闭合：没有选项时什么都不改选', () => {
  const empty: DropdownKeyState = { open: false, items: [], selected: null, preselected: null, term: '' }
  assert.deepEqual(dropdownKey(empty, { key: 'ArrowDown' }), { kind: 'none' })
})

// ---- 展开后的预选 ----

test('展开：没有预选时 ↓ 从当前选中项的下一项开始（PreselectedItem 回落到选中项）', () => {
  assert.deepEqual(dropdownKey(opened(1), { key: 'ArrowDown' }), { kind: 'preselect', index: 2 })
  assert.deepEqual(dropdownKey(opened(1), { key: 'ArrowUp' }), { kind: 'preselect', index: 0 })
})

test('展开：已有预选时以预选为准', () => {
  assert.deepEqual(dropdownKey(opened(1, 3), { key: 'ArrowDown' }), { kind: 'preselect', index: 4 })
  assert.deepEqual(dropdownKey(opened(1, 3), { key: 'ArrowUp' }), { kind: 'preselect', index: 2 })
})

test('展开：预选到头停住，不循环', () => {
  assert.deepEqual(dropdownKey(opened(1, 0), { key: 'ArrowUp' }), { kind: 'preselect', index: 0 })
  assert.deepEqual(dropdownKey(opened(1, 4), { key: 'ArrowDown' }), { kind: 'preselect', index: 4 })
})

test('展开：既没有预选也没有选中（IndexOf = −1）时，↓ 预选第 0 项，↑ 也落在第 0 项', () => {
  assert.deepEqual(dropdownKey(opened(null), { key: 'ArrowDown' }), { kind: 'preselect', index: 0 })
  assert.deepEqual(dropdownKey(opened(null), { key: 'ArrowUp' }), { kind: 'preselect', index: 0 })
})

test('展开：PageUp 预选首项，PageDown 预选末项（官方的页跳转以「可见项」为一页，一页就是整张列表）', () => {
  assert.deepEqual(dropdownKey(opened(2, 2), { key: 'PageUp' }), { kind: 'preselect', index: 0 })
  assert.deepEqual(dropdownKey(opened(2, 2), { key: 'PageDown' }), { kind: 'preselect', index: 4 })
  assert.deepEqual(dropdownKey(opened(2, 0), { key: 'PageUp' }), { kind: 'preselect', index: 0 })
  assert.deepEqual(dropdownKey(opened(2, 4), { key: 'PageDown' }), { kind: 'preselect', index: 4 })
})

test('展开：Home 预选首项，End 预选末项', () => {
  assert.deepEqual(dropdownKey(opened(2, 2), { key: 'Home' }), { kind: 'preselect', index: 0 })
  assert.deepEqual(dropdownKey(opened(2, 2), { key: 'End' }), { kind: 'preselect', index: 4 })
})

// ---- 提交与关闭 ----

test('展开：Enter 提交预选项并关闭', () => {
  assert.deepEqual(dropdownKey(opened(1, 3), { key: 'Enter' }), { kind: 'commit', index: 3 })
})

test('展开：没有预选时 Enter 提交当前选中项（等于没改），两者都没有则只关闭', () => {
  assert.deepEqual(dropdownKey(opened(1), { key: 'Enter' }), { kind: 'commit', index: 1 })
  assert.deepEqual(dropdownKey(opened(null), { key: 'Enter' }), { kind: 'commit', index: null })
})

test('展开：词为空时空格提交预选项（网页要补的：读屏用户的习惯，官方是往搜索条里敲空格）', () => {
  assert.deepEqual(dropdownKey(opened(1, 3), { key: ' ' }), { kind: 'commit', index: 3 })
})

test('展开：Esc 关闭且不提交', () => {
  assert.deepEqual(dropdownKey(opened(1, 3), { key: 'Escape' }), { kind: 'close' })
})

test('展开：Tab 关闭且不提交，也不吞掉 Tab（焦点照常移走）', () => {
  assert.deepEqual(dropdownKey(opened(1, 3), { key: 'Tab' }), { kind: 'close-pass' })
})

// ---- 搜索词（官方头部的文字过滤） ----

test('键入：每个字符追加到词里，过滤后预选第一个匹配项；匹配按子串、不分大小写', () => {
  const state = opened(0)
  assert.deepEqual(dropdownKey(state, { key: '星' }), { kind: 'term', term: '星', preselected: 4 })
  const items: readonly DropdownItem[] = [
    { value: 'a', label: 'Alpha' },
    { value: 'b', label: 'Beta' },
    { value: 'g', label: 'Gamma' },
  ]
  const st: DropdownKeyState = { open: true, items, selected: 0, preselected: null, term: '' }
  assert.deepEqual(dropdownKey(st, { key: 'm' }), { kind: 'term', term: 'm', preselected: 2 })
  assert.deepEqual(dropdownKey({ ...st, term: 'm' }, { key: 'M' }), { kind: 'term', term: 'mM', preselected: 2 })
  assert.deepEqual(dropdownKey({ ...st, term: 'm' }, { key: 'z' }), { kind: 'term', term: 'mz', preselected: null })
  assert.deepEqual(dropdownKey(st, { key: 'A' }), { kind: 'term', term: 'A', preselected: 0 })
})

test('键入：Backspace 去掉最后一个字符；去空之后不再预选（filterCompleted 的空词分支）', () => {
  assert.deepEqual(dropdownKey(opened(0, 4, '星'), { key: 'Backspace' }), { kind: 'term', term: '', preselected: null })
})

test('键入：词为空时 Backspace 不处理', () => {
  assert.deepEqual(dropdownKey(opened(0), { key: 'Backspace' }), { kind: 'none' })
})

test('有词时：Esc 先清词而不是关闭（Dropdown.Back：搜索条先于菜单）', () => {
  assert.deepEqual(dropdownKey(opened(0, 4, '星'), { key: 'Escape' }), { kind: 'term', term: '', preselected: null })
})

test('有词时：空格是词里的字符，不提交', () => {
  const items: readonly DropdownItem[] = [
    { value: 'a', label: 'Sequential list' },
    { value: 'b', label: 'Classic' },
  ]
  const st: DropdownKeyState = { open: true, items, selected: 1, preselected: 0, term: 'sequential' }
  assert.deepEqual(dropdownKey(st, { key: ' ' }), { kind: 'term', term: 'sequential ', preselected: 0 })
})

test('有词时：↑ ↓ 只在可见项（匹配项）里移动', () => {
  const items: readonly DropdownItem[] = [
    { value: 'a', label: 'ab' },
    { value: 'b', label: 'xx' },
    { value: 'c', label: 'ac' },
    { value: 'd', label: 'ad' },
  ]
  const st: DropdownKeyState = { open: true, items, selected: 1, preselected: 0, term: 'a' }
  assert.deepEqual(dropdownKey(st, { key: 'ArrowDown' }), { kind: 'preselect', index: 2 })
  assert.deepEqual(dropdownKey({ ...st, preselected: 3 }, { key: 'ArrowDown' }), { kind: 'preselect', index: 3 })
  assert.deepEqual(dropdownKey({ ...st, preselected: 2 }, { key: 'End' }), { kind: 'preselect', index: 3 })
  assert.deepEqual(dropdownKey({ ...st, preselected: 2 }, { key: 'Home' }), { kind: 'preselect', index: 0 })
})

test('有词且没有任何匹配项：Enter 只关闭，不提交（CommitPreselection 在可见项为空时直接返回）', () => {
  const st: DropdownKeyState = { open: true, items: ITEMS, selected: 1, preselected: null, term: 'zzz' }
  assert.deepEqual(dropdownKey(st, { key: 'Enter' }), { kind: 'commit', index: null })
  assert.deepEqual(dropdownKey(st, { key: 'ArrowDown' }), { kind: 'preselect', index: null })
})

test('键入时带 Ctrl / Alt / Meta 的组合键不进词', () => {
  assert.deepEqual(dropdownKey(opened(0), { key: 'a', ctrlKey: true }), { kind: 'none' })
  assert.deepEqual(dropdownKey(opened(0), { key: 'a', metaKey: true }), { kind: 'none' })
  assert.deepEqual(dropdownKey(opened(0), { key: 'a', altKey: true }), { kind: 'none' })
})

test('visibleIndices：空词是全部；非空词按子串、不分大小写', () => {
  assert.deepEqual(visibleIndices(ITEMS, ''), [0, 1, 2, 3, 4])
  assert.deepEqual(visibleIndices(ITEMS, '按艺'), [1])
  assert.deepEqual(visibleIndices(ITEMS, '按'), [0, 1, 2, 3, 4])
  assert.deepEqual(visibleIndices([{ value: 'x', label: 'Hello' }], 'ELL'), [0])
})

// ---- 菜单落点：不被视口截断，放不下就翻到上方 ----

const VIEWPORT_H = 800

test('落点：下方放得下 ⇒ 贴在触发器下沿，高度取内容高', () => {
  const placed = placeDropdownMenu({ triggerTop: 100, triggerBottom: 130, gap: 5, contentHeight: 200, maxHeight: Infinity, viewportHeight: VIEWPORT_H, margin: 8 })
  assert.deepEqual(placed, { side: 'below', top: 135, height: 200 })
})

test('落点：下方放不下、上方更宽裕 ⇒ 翻到触发器上方（菜单下沿离触发器上沿一个间距）', () => {
  // 下方可用 800 − 8 − (730 + 5) = 57；上方可用 (700 − 5) − 8 = 687；内容 200 放不进下方，放得进上方。
  const placed = placeDropdownMenu({ triggerTop: 700, triggerBottom: 730, gap: 5, contentHeight: 200, maxHeight: Infinity, viewportHeight: VIEWPORT_H, margin: 8 })
  assert.deepEqual(placed, { side: 'above', top: 495, height: 200 })
})

test('落点：上下都放不下 ⇒ 取较宽的一侧并把高度封到可用高度（菜单内部滚动）', () => {
  // 视口 300：触发器 100..130。下方可用 300 − 8 − 135 = 157；上方可用 95 − 8 = 87；内容 500。
  const placed = placeDropdownMenu({ triggerTop: 100, triggerBottom: 130, gap: 5, contentHeight: 500, maxHeight: Infinity, viewportHeight: 300, margin: 8 })
  assert.deepEqual(placed, { side: 'below', top: 135, height: 157 })
})

test('落点：maxHeight 封顶（Form 形态默认 200）', () => {
  const placed = placeDropdownMenu({ triggerTop: 100, triggerBottom: 130, gap: 5, contentHeight: 500, maxHeight: 200, viewportHeight: VIEWPORT_H, margin: 8 })
  assert.deepEqual(placed, { side: 'below', top: 135, height: 200 })
})

// ---- 菜单打开后的滚动：触发器真的动了才收起 ----
// 浏览器的 scroll 事件在下一帧才派发：点击前刚滚过（例如点远处的触发器，浏览器先滚进视野再发鼠标事件），菜单打开后会收到一个「迟到」的 scroll。
// 那一刻触发器相对菜单排版时的位置没有变，菜单没有脱节，不该关。

test('触发器位置与排版时一致（滚动事件迟到）⇒ 没动', () => {
  assert.equal(triggerMoved({ top: 300, left: 268 }, { top: 300, left: 268 }), false)
  assert.equal(triggerMoved({ top: 300, left: 268 }, { top: 300.4, left: 268.4 }), false, '不到半个像素的浮点误差不算动')
})

test('触发器上下或左右移了超过半个像素 ⇒ 动了（菜单与触发器脱节）', () => {
  assert.equal(triggerMoved({ top: 300, left: 268 }, { top: 240, left: 268 }), true)
  assert.equal(triggerMoved({ top: 300, left: 268 }, { top: 300, left: 269 }), true)
  assert.equal(triggerMoved({ top: 300, left: 268 }, { top: 300.6, left: 268 }), true)
})

test('还没有排版过（锚点为 null）⇒ 不收起', () => {
  assert.equal(triggerMoved(null, { top: 10, left: 10 }), false)
})
