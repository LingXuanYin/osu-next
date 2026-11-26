// 43l：`songSelectSearchFocus.ts` 的表驱动单测。期望值按票面裁定与官方出处手写。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  caretAtEnd,
  focusDestinationAfterClose,
  isForwardableKey,
  modsOpenFocusTarget,
  openOriginOfClick,
  shouldForwardKey,
  shouldHandleModHotkey,
  shouldOpenDeleteDialog,
  shouldRestoreAfterClick,
  shouldRestoreAfterSelectChange,
  type DeleteEventLike,
  type ForwardContext,
  type RestoreContext,
} from './songSelectSearchFocus.ts'

function key(spec: string, extra: Partial<DeleteEventLike & { defaultPrevented: boolean }> = {}): DeleteEventLike & { defaultPrevented: boolean } {
  const parts = spec.split('+')
  const name = parts.pop()!
  const mods = new Set(parts)
  return {
    key: name,
    code: name.length === 1 ? `Key${name.toUpperCase()}` : name,
    ctrlKey: mods.has('Ctrl'),
    shiftKey: mods.has('Shift'),
    altKey: mods.has('Alt'),
    metaKey: mods.has('Meta'),
    isComposing: false,
    keyCode: 0,
    repeat: false,
    defaultPrevented: false,
    ...extra,
  }
}

// ---- 打开来源与关闭后的焦点去向（Q1） ----

test('openOriginOfClick：键盘 / 鼠标 / 程序（P0 实测形状）', () => {
  assert.equal(openOriginOfClick({ detail: 0, pointerType: '' }, true), 'keyboard', '键盘 Enter / Space：detail 0、pointerType 空、按钮是焦点')
  assert.equal(openOriginOfClick({ detail: 1, pointerType: 'mouse' }, true), 'other', '真鼠标')
  assert.equal(openOriginOfClick({ detail: 1, pointerType: 'pen' }, true), 'other', '笔')
  assert.equal(openOriginOfClick({ detail: 0, pointerType: '' }, false), 'other', '程序 el.click()，按钮没有焦点')
  assert.equal(openOriginOfClick({ detail: 0 }, true), 'keyboard', 'dispatchEvent 的 click 没有 pointerType 字段：按空处理，仍须按钮有焦点')
  assert.equal(openOriginOfClick({ detail: 0 }, false), 'other')
  assert.equal(openOriginOfClick({ detail: 2, pointerType: 'mouse' }, true), 'other', '双击')
  assert.equal(openOriginOfClick({ detail: 0, pointerType: 'touch' }, true), 'other', '触屏')
})

test('focusDestinationAfterClose：键盘打开 ⇒ 还给页脚按钮；其余 ⇒ 搜索框', () => {
  assert.equal(focusDestinationAfterClose('keyboard'), 'opener')
  assert.equal(focusDestinationAfterClose('other'), 'search')
})

// ---- T4 转发 ----

const baseForward: ForwardContext = {
  searchAvailable: true,
  coarsePointer: false,
  overlayOpen: false,
  targetInScope: true,
  targetIsSearch: false,
  targetKind: 'other',
}

test('isForwardableKey：可打印字符与 Backspace 转发；Space、Enter、Tab、Esc、F 键、方向键、Dead、Process 不转发', () => {
  for (const spec of ['a', 'A', 'Shift+a', '5', '.', '你', 'Backspace', 'Shift+Backspace']) assert.equal(isForwardableKey(key(spec)), true, spec)
  for (const spec of [' ', 'Enter', 'Tab', 'Escape', 'F1', 'F2', 'F5', 'ArrowLeft', 'ArrowUp', 'Delete', 'Home', 'Dead', 'Process', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock']) {
    assert.equal(isForwardableKey(key(spec)), false, spec)
  }
})

test('isForwardableKey：Ctrl / Meta / Alt 组合不转发；AltGr 产生的字符转发', () => {
  for (const spec of ['Ctrl+a', 'Meta+a', 'Alt+a', 'Ctrl+Backspace', 'Alt+Backspace', 'Meta+Backspace', 'Ctrl+5']) assert.equal(isForwardableKey(key(spec)), false, spec)
  assert.equal(isForwardableKey(key('Ctrl+Alt+q', { key: '@', altGraph: true })), true)
  assert.equal(isForwardableKey(key('Ctrl+Alt+q', { key: 'q', altGraph: false })), false)
})

test('shouldForwardKey：基线（焦点停在按钮 / 行 / body 上的 a）转发', () => {
  assert.equal(shouldForwardKey(key('a'), baseForward), true)
  assert.equal(shouldForwardKey(key('Backspace'), baseForward), true)
})

test('shouldForwardKey：下列每一项单独成立都不转发', () => {
  const cases: [string, Partial<ForwardContext> | null, ReturnType<typeof key>][] = [
    ['搜索框不可用（空库 / 加载中）', { searchAvailable: false }, key('a')],
    ['触屏（pointer: coarse）', { coarsePointer: true }, key('a')],
    ['浮层开着（面板 / 对话框 / 壳层）', { overlayOpen: true }, key('a')],
    ['目标不在选歌页范围内', { targetInScope: false }, key('a')],
    ['目标就是搜索框', { targetIsSearch: true, targetKind: 'text' }, key('a')],
    ['目标是别的文本框', { targetKind: 'text' }, key('a')],
    ['事件已被处理（defaultPrevented）', null, key('a', { defaultPrevented: true })],
    ['输入法组合中（isComposing）', null, key('a', { isComposing: true })],
    ['输入法 Process 键（keyCode 229）', null, key('a', { keyCode: 229 })],
    ['Space', null, key(' ')],
    ['Ctrl+字母', null, key('Ctrl+a')],
    ['Alt+字母', null, key('Alt+a')],
  ]
  for (const [name, patch, event] of cases) {
    assert.equal(shouldForwardKey(event, { ...baseForward, ...(patch ?? {}) }), false, name)
  }
})

test('shouldForwardKey：下拉、复选框（widget）上的字母也转发（官方没有 Tab 焦点，字母一律进搜索框）', () => {
  assert.equal(shouldForwardKey(key('g'), { ...baseForward, targetKind: 'widget' }), true)
})

// ---- T2 / T3 ----

const baseRestore: RestoreContext = {
  searchAvailable: true,
  coarsePointer: false,
  overlayOpen: false,
  pointerType: 'mouse',
  targetInScope: true,
  targetKind: 'other',
  targetIsSelect: false,
  defaultPrevented: false,
  hasTextSelection: false,
  focusIsBodyOrClicked: true,
}

test('shouldRestoreAfterClick：鼠标 / 笔点在按钮、行上且焦点没被挪走 ⇒ 收回', () => {
  assert.equal(shouldRestoreAfterClick(baseRestore), true)
  assert.equal(shouldRestoreAfterClick({ ...baseRestore, pointerType: 'pen' }), true)
})

test('shouldRestoreAfterClick：点复选框、滑块这类非下拉的原生部件照常收回', () => {
  assert.equal(shouldRestoreAfterClick({ ...baseRestore, targetKind: 'widget', targetIsSelect: false }), true)
})

test('shouldRestoreAfterClick：下列每一项单独成立都不收回', () => {
  const cases: [string, Partial<RestoreContext>][] = [
    ['键盘激活（pointerType 空）', { pointerType: '' }],
    ['触屏点击', { pointerType: 'touch' }],
    ['搜索框不可用', { searchAvailable: false }],
    ['粗指针', { coarsePointer: true }],
    ['浮层开着', { overlayOpen: true }],
    ['目标不在选歌页内', { targetInScope: false }],
    ['点的是文本框', { targetKind: 'text' }],
    ['点的是下拉（留给 T3）', { targetKind: 'widget', targetIsSelect: true }],
    ['点击被 preventDefault', { defaultPrevented: true }],
    ['页面上有文字选区', { hasTextSelection: true }],
    ['焦点已被应用挪到别处（面板关闭后还给页脚按钮）', { focusIsBodyOrClicked: false }],
  ]
  for (const [name, patch] of cases) assert.equal(shouldRestoreAfterClick({ ...baseRestore, ...patch }), false, name)
})

test('shouldRestoreAfterSelectChange：鼠标开的下拉、其间没按过键、change 来自下拉 ⇒ 收回；其余不收回', () => {
  const base = { searchAvailable: true, coarsePointer: false, overlayOpen: false, openedByPointerWithoutKeys: true, changedTargetKind: 'widget' as const }
  assert.equal(shouldRestoreAfterSelectChange(base), true)
  assert.equal(shouldRestoreAfterSelectChange({ ...base, openedByPointerWithoutKeys: false }), false, '键盘改的下拉：留给 T4')
  assert.equal(shouldRestoreAfterSelectChange({ ...base, changedTargetKind: 'text' }), false)
  assert.equal(shouldRestoreAfterSelectChange({ ...base, searchAvailable: false }), false)
  assert.equal(shouldRestoreAfterSelectChange({ ...base, coarsePointer: true }), false)
  assert.equal(shouldRestoreAfterSelectChange({ ...base, overlayOpen: true }), false)
})

// ---- Delete（Q2） ----

const searchBox = { tagName: 'INPUT', type: 'search', dataset: { textBoxProfile: 'songSelectSearch' } }
const otherText = { tagName: 'INPUT', type: 'text' }
const select = { tagName: 'SELECT' }
const button = { tagName: 'BUTTON' }
const caret = (start: number, end: number, value: string) => ({ selectionStart: start, selectionEnd: end, value })

test('caretAtEnd：折叠且在末尾（含空框）才算', () => {
  assert.equal(caretAtEnd(caret(0, 0, '')), true)
  assert.equal(caretAtEnd(caret(3, 3, 'abc')), true)
  assert.equal(caretAtEnd(caret(1, 1, 'abc')), false)
  assert.equal(caretAtEnd(caret(0, 3, 'abc')), false, '全选不算折叠')
  assert.equal(caretAtEnd(caret(2, 3, 'abc')), false, '末尾一段选中，终点在末尾但不折叠')
  assert.equal(caretAtEnd({ selectionStart: null, selectionEnd: null, value: '' }), false)
})

test('shouldOpenDeleteDialog：Shift+Delete 从搜索框、按钮、下拉、body 都开；其他文本框里是剪切，不开', () => {
  const event = key('Shift+Delete')
  assert.equal(shouldOpenDeleteDialog(event, searchBox, caret(1, 1, 'abc')), true, '搜索框，光标在中间也开')
  assert.equal(shouldOpenDeleteDialog(event, searchBox, caret(0, 3, 'abc')), true, '搜索框，有选区也开')
  assert.equal(shouldOpenDeleteDialog(event, button, null), true)
  assert.equal(shouldOpenDeleteDialog(event, select, null), true)
  assert.equal(shouldOpenDeleteDialog(event, null, null), true)
  assert.equal(shouldOpenDeleteDialog(event, otherText, caret(0, 0, '')), false)
})

test('shouldOpenDeleteDialog：无修饰 Delete——搜索框只在光标折叠且在末尾时开；按钮、body 照旧开；下拉与其他文本框不开', () => {
  const event = key('Delete')
  assert.equal(shouldOpenDeleteDialog(event, searchBox, caret(0, 0, '')), true, '空框')
  assert.equal(shouldOpenDeleteDialog(event, searchBox, caret(3, 3, 'abc')), true, '末尾')
  assert.equal(shouldOpenDeleteDialog(event, searchBox, caret(1, 1, 'abc')), false, '中间：原生删字符')
  assert.equal(shouldOpenDeleteDialog(event, searchBox, caret(0, 3, 'abc')), false, '有选区：原生删选区')
  assert.equal(shouldOpenDeleteDialog(event, searchBox, null), false, '读不到光标：保守不开')
  assert.equal(shouldOpenDeleteDialog(event, button, null), true)
  assert.equal(shouldOpenDeleteDialog(event, null, null), true)
  assert.equal(shouldOpenDeleteDialog(event, select, null), false)
  assert.equal(shouldOpenDeleteDialog(event, otherText, caret(0, 0, '')), false)
})

test('shouldOpenDeleteDialog：Ctrl / Alt / Meta、按键重复、输入法组合、别的键都不开', () => {
  for (const spec of ['Ctrl+Delete', 'Alt+Delete', 'Meta+Delete', 'Ctrl+Shift+Delete']) assert.equal(shouldOpenDeleteDialog(key(spec), button, null), false, spec)
  assert.equal(shouldOpenDeleteDialog(key('Delete', { repeat: true }), button, null), false)
  assert.equal(shouldOpenDeleteDialog(key('Shift+Delete', { repeat: true }), searchBox, caret(0, 0, '')), false)
  assert.equal(shouldOpenDeleteDialog(key('Delete', { isComposing: true }), searchBox, caret(0, 0, '')), false)
  assert.equal(shouldOpenDeleteDialog(key('Delete', { keyCode: 229 }), searchBox, caret(0, 0, '')), false)
  assert.equal(shouldOpenDeleteDialog(key('Delete', { isComposing: true }), button, null), false, '非文本目标上组合中的 Delete 同样不开')
  assert.equal(shouldOpenDeleteDialog(key('Delete', { keyCode: 229 }), null, null), false)
  assert.equal(shouldOpenDeleteDialog(key('Backspace'), button, null), false)
  assert.equal(shouldOpenDeleteDialog(key('x'), button, null), false)
})

// ---- Mods 热键（第 7 条） ----

test('shouldHandleModHotkey：只在 Mods 面板开着时响应', () => {
  assert.equal(shouldHandleModHotkey(key('q'), button, true), true)
  assert.equal(shouldHandleModHotkey(key('q'), button, false), false)
  assert.equal(shouldHandleModHotkey(key('q'), null, false), false)
})

test('shouldHandleModHotkey：Ctrl / Alt / Meta、按键重复、输入法组合不响应（ModColumn.cs:348-349）；Shift 响应（Classic 的 Shift 循环）', () => {
  for (const spec of ['Ctrl+q', 'Alt+q', 'Meta+q']) assert.equal(shouldHandleModHotkey(key(spec), button, true), false, spec)
  assert.equal(shouldHandleModHotkey(key('q', { repeat: true }), button, true), false)
  assert.equal(shouldHandleModHotkey(key('q', { isComposing: true }), button, true), false)
  assert.equal(shouldHandleModHotkey(key('q', { keyCode: 229 }), button, true), false)
  assert.equal(shouldHandleModHotkey(key('Shift+q'), button, true), true)
})

test('shouldHandleModHotkey：焦点在 Mods 搜索框 / 别的文本框 / 下拉里，字母归它们', () => {
  const modSearch = { tagName: 'INPUT', type: 'search', dataset: { textBoxProfile: 'search' } }
  assert.equal(shouldHandleModHotkey(key('q'), modSearch, true), false)
  assert.equal(shouldHandleModHotkey(key('q'), otherText, true), false)
  assert.equal(shouldHandleModHotkey(key('q'), select, true), false)
  assert.equal(shouldHandleModHotkey(key('q'), { tagName: 'INPUT', type: 'checkbox' }, true), false)
})

// ---- D180 ----

// 43u（D183）：搜索框常显，设置只管打开时聚不聚焦（官方 `ModSelectOverlay.cs:189-193` 常显、`:536` `setTextBoxFocus(textSearchStartsActive)`）。
// 原值：`modsOpenFocusTarget(startsActive, searchBoxShown)`，设置开且搜索框显示着才聚焦；新值：单参数，搜索框恒在，设置开 ⇒ 搜索框，关 ⇒ 关闭钮。
test('modsOpenFocusTarget：设置开 ⇒ 搜索框；设置关 ⇒ 关闭钮（搜索框恒显示，不参与判断）', () => {
  assert.equal(modsOpenFocusTarget(true), 'search')
  assert.equal(modsOpenFocusTarget(false), 'close')
})
