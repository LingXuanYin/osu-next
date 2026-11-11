// D181（43l）：`textBoxKeys.ts` 的表驱动单测。期望值逐条对着官方 `GameHost.cs:1454-1502`、`TextBox.cs`、`SearchTextBox.cs`、
// `FilterControl.cs:390,400-411` 手写，不从被测模块里导出。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyKeyTarget,
  focusedControlHandlesKey,
  textBoxHandlesKey,
  textBoxProfileOf,
  type TextBoxProfile,
  type TextKeyEventLike,
} from './textBoxKeys.ts'

/** 按「Ctrl+Shift+Left」这种写法造一个键事件；`key` 取名字（Left ⇒ ArrowLeft）或单个字符。 */
function chord(spec: string, extra: Partial<TextKeyEventLike> = {}): TextKeyEventLike {
  const parts = spec.split('+')
  const name = parts.pop()!
  const mods = new Set(parts)
  const named: Record<string, string> = { Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown' }
  const key = named[name] ?? name
  const code = key.length === 1 ? (/[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : `Digit${key}`) : key
  return {
    key,
    code,
    ctrlKey: mods.has('Ctrl'),
    shiftKey: mods.has('Shift'),
    altKey: mods.has('Alt'),
    metaKey: mods.has('Meta'),
    isComposing: false,
    keyCode: 0,
    ...extra,
  }
}

const generic: TextBoxProfile = 'generic'
const search: TextBoxProfile = 'search'
const songSelect: TextBoxProfile = 'songSelectSearch'

// 第一列：按键；其余三列：generic / search / songSelectSearch 文本框是否自己处理它。
const TABLE: [string, boolean, boolean, boolean][] = [
  // ① 会产生文字的键（Shift 不影响）
  ['a', true, true, true],
  ['Shift+A', true, true, true],
  ['5', true, true, true],
  ['.', true, true, true],
  [' ', true, true, true],
  ['你', true, true, true],
  // ③ 编辑动作（GameHost.cs 的行号）
  ['Ctrl+x', true, true, true], // :1456 Cut
  ['Ctrl+c', true, true, true], // :1457 Copy
  ['Ctrl+v', true, true, true], // :1458 Paste
  ['Shift+Delete', true, true, false], // :1459 Cut；FilterControl.cs:407 让位
  ['Ctrl+Insert', true, true, true], // :1460 Copy
  ['Shift+Insert', true, true, true], // :1461 Paste
  ['Ctrl+a', true, true, true], // :1462 SelectAll
  ['Left', true, true, false], // :1463 MoveBackwardChar；FilterControl HandleLeftRightArrows=false
  ['Right', true, true, false], // :1464
  ['Backspace', true, true, true], // :1465
  ['Delete', true, false, false], // :1466 DeleteForwardChar；SearchTextBox.cs:21-35 让位
  ['Shift+Left', true, true, false], // :1467 SelectBackwardChar；FilterControl.cs:400-404 让位
  ['Shift+Right', true, true, false], // :1468
  ['Shift+Backspace', true, true, true], // :1469
  ['Ctrl+Left', true, true, true], // :1470 MoveBackwardWord
  ['Ctrl+Right', true, true, true], // :1471
  ['Ctrl+Backspace', true, true, true], // :1472
  ['Ctrl+Delete', true, true, true], // :1473
  ['Ctrl+Shift+Left', true, true, true], // :1474
  ['Ctrl+Shift+Right', true, true, true], // :1475
  ['Home', true, false, false], // :1476 MoveBackwardLine；SearchTextBox.cs:21-35 让位
  ['End', true, false, false], // :1477
  ['Shift+Home', true, true, true], // :1478 SelectBackwardLine
  ['Shift+End', true, true, true], // :1479
  ['Meta+x', true, true, true], // Mac：Cmd 当主修饰键
  // 文本框不处理的键：全局动作可以响应
  ['Ctrl+t', false, false, false], // :1487 TabNew
  ['Ctrl+Shift+t', false, false, false], // TabRestore
  ['Ctrl+z', false, false, false], // :1479 之后 Undo，TextBox 无 case
  ['Ctrl+y', false, false, false],
  ['Ctrl+s', false, false, false],
  ['Ctrl+w', false, false, false],
  ['Ctrl+n', false, false, false],
  ['Ctrl+0', false, false, false], // ZoomDefault
  ['Ctrl+Up', false, false, false],
  ['Ctrl+Down', false, false, false],
  ['Alt+Left', false, false, false], // 修饰键不匹配任何编辑绑定
  ['Alt+x', false, false, false],
  ['Ctrl+Alt+Delete', false, false, false],
  ['Ctrl+Shift+x', false, false, false],
  ['Ctrl+Meta+x', false, false, false],
  ['Shift+Up', false, false, false],
  ['Up', false, false, false],
  ['Down', false, false, false],
  ['PageUp', false, false, false],
  ['PageDown', false, false, false],
  ['Tab', false, false, false],
  ['Shift+Tab', false, false, false],
  ['F1', false, false, false],
  ['F2', false, false, false],
  ['Shift+F2', false, false, false],
  ['F3', false, false, false],
  ['F11', false, false, false],
  ['Insert', false, false, false],
  ['Shift+Enter', true, false, false], // generic 的 Enter 提交（TextBox.cs:1222-1231）；搜索框 AllowCommit=false，不吃
  ['Enter', true, false, false],
  ['Alt+Enter', false, false, false], // :1226 全屏切换键不吃
  ['Escape', true, false, false], // TextBox.cs:1215-1220；FocusedTextBox.cs:73-74 搜索框不吃
]

for (const [spec, wantGeneric, wantSearch, wantSongSelect] of TABLE) {
  test(`textBoxHandlesKey：${spec}`, () => {
    const event = chord(spec)
    assert.equal(textBoxHandlesKey(event, generic), wantGeneric, `${spec} generic`)
    assert.equal(textBoxHandlesKey(event, search), wantSearch, `${spec} search`)
    assert.equal(textBoxHandlesKey(event, songSelect), wantSongSelect, `${spec} songSelectSearch`)
  })
}

test('textBoxHandlesKey：AltGr（Windows 报 Ctrl+Alt，但产生文字）算文字键；没有 AltGr 的 Ctrl+Alt+字母不算', () => {
  for (const profile of [generic, search, songSelect]) {
    assert.equal(textBoxHandlesKey(chord('Ctrl+Alt+q', { key: '@', altGraph: true }), profile), true)
    assert.equal(textBoxHandlesKey(chord('Ctrl+Alt+q', { key: 'q', altGraph: false }), profile), false)
  }
})

test('textBoxHandlesKey：输入法组合中的一切键都算处理（TextBox.cs:1210-1211），包括 Esc、Enter、方向键、F 键', () => {
  for (const profile of [generic, search, songSelect]) {
    for (const spec of ['Escape', 'Enter', 'Left', 'Up', 'Tab', 'F2', 'Ctrl+t', 'Home']) {
      assert.equal(textBoxHandlesKey(chord(spec, { isComposing: true }), profile), true, `${spec} isComposing ${profile}`)
      assert.equal(textBoxHandlesKey(chord(spec, { keyCode: 229 }), profile), true, `${spec} keyCode229 ${profile}`)
    }
    assert.equal(textBoxHandlesKey(chord('Process', { key: 'Process', code: '' }), profile), true)
    assert.equal(textBoxHandlesKey(chord('Dead', { key: 'Dead', code: 'Quote' }), profile), true)
  }
})

test('textBoxHandlesKey：不带修饰键的 Ctrl+字母 与 字母 区分（Ctrl+t 不是文字）', () => {
  assert.equal(textBoxHandlesKey(chord('t'), songSelect), true)
  assert.equal(textBoxHandlesKey(chord('Ctrl+t'), songSelect), false)
})

test('textBoxHandlesKey：非拉丁布局下的 Ctrl+C（key 是别的字符、code 是 KeyC）仍是复制', () => {
  assert.equal(textBoxHandlesKey(chord('Ctrl+c', { key: 'с', code: 'KeyC' }), generic), true)
})

// ---- 目标分类 ----

const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, ...extra })

test('classifyKeyTarget：文本类 input / textarea / contenteditable 是 text', () => {
  for (const type of [undefined, 'text', 'search', 'url', 'tel', 'email', 'password', 'number', 'TEXT']) {
    assert.equal(classifyKeyTarget(el('INPUT', { type })), 'text', String(type))
  }
  assert.equal(classifyKeyTarget(el('TEXTAREA')), 'text')
  assert.equal(classifyKeyTarget(el('DIV', { isContentEditable: true })), 'text')
})

test('classifyKeyTarget：select 与非文本 input 是 widget', () => {
  assert.equal(classifyKeyTarget(el('SELECT')), 'widget')
  for (const type of ['checkbox', 'radio', 'range', 'file', 'button', 'color', 'date']) {
    assert.equal(classifyKeyTarget(el('INPUT', { type })), 'widget', type)
  }
})

test('classifyKeyTarget：带 data-key-widget 的元素（46i 共用下拉的触发器，是 button）按 widget 算：方向键、字母由它自己处理，页面热键让路', () => {
  const dropdown = { tagName: 'BUTTON', dataset: { keyWidget: '' } }
  assert.equal(classifyKeyTarget(dropdown), 'widget')
  assert.equal(focusedControlHandlesKey(dropdown, chord('Down')), true)
  assert.equal(focusedControlHandlesKey(dropdown, chord('Ctrl+T')), false, '带 Ctrl 的组合键仍放行给全局动作')
  assert.equal(focusedControlHandlesKey(dropdown, chord('F2')), false, '功能键仍放行（选歌页的 F1 / F2 / F3 在焦点停在下拉上时也要生效）')
  assert.equal(classifyKeyTarget({ tagName: 'BUTTON', dataset: {} }), 'other', '普通按钮不受影响')
})

test('classifyKeyTarget：按钮、div、body、null、undefined 是 other（它们不吃热键）', () => {
  for (const target of [el('BUTTON'), el('DIV'), el('BODY'), el('MAIN'), null, undefined]) {
    assert.equal(classifyKeyTarget(target), 'other')
  }
})

test('textBoxProfileOf：读 data-text-box-profile，认不得的值退回 generic', () => {
  assert.equal(textBoxProfileOf(el('INPUT', { dataset: { textBoxProfile: 'songSelectSearch' } })), 'songSelectSearch')
  assert.equal(textBoxProfileOf(el('INPUT', { dataset: { textBoxProfile: 'search' } })), 'search')
  assert.equal(textBoxProfileOf(el('INPUT', { dataset: { textBoxProfile: 'nonsense' } })), 'generic')
  assert.equal(textBoxProfileOf(el('INPUT')), 'generic')
  assert.equal(textBoxProfileOf(null), 'generic')
})

// ---- 整体判断：焦点控件 + 键 ----

test('focusedControlHandlesKey：App 的 Ctrl+T 在各种目标上', () => {
  const ctrlT = chord('Ctrl+t')
  assert.equal(focusedControlHandlesKey(el('INPUT', { type: 'search', dataset: { textBoxProfile: 'songSelectSearch' } }), ctrlT), false, '搜索框：放行')
  assert.equal(focusedControlHandlesKey(el('INPUT', { type: 'text' }), ctrlT), false, '普通文本框：放行')
  assert.equal(focusedControlHandlesKey(el('TEXTAREA'), ctrlT), false)
  assert.equal(focusedControlHandlesKey(el('SELECT'), ctrlT), false, '下拉：带 Ctrl 的组合键放行')
  assert.equal(focusedControlHandlesKey(el('BUTTON'), ctrlT), false)
  assert.equal(focusedControlHandlesKey(null, ctrlT), false)
})

test('focusedControlHandlesKey：改动前整体拦下的那些无修饰键，在文本框 / 下拉里仍然拦', () => {
  for (const spec of ['a', 'Backspace', 'Ctrl+a', 'Ctrl+v']) {
    assert.equal(focusedControlHandlesKey(el('INPUT', { type: 'search', dataset: { textBoxProfile: 'songSelectSearch' } }), chord(spec)), true, `搜索框 ${spec}`)
    assert.equal(focusedControlHandlesKey(el('INPUT', { type: 'text' }), chord(spec)), true, `文本框 ${spec}`)
  }
  for (const spec of ['a', 'Enter', 'Left', 'Home', 'Delete', 'Escape', ' ']) {
    assert.equal(focusedControlHandlesKey(el('SELECT'), chord(spec)), true, `下拉 ${spec}`)
    assert.equal(focusedControlHandlesKey(el('INPUT', { type: 'checkbox' }), chord(spec)), true, `复选框 ${spec}`)
  }
})

test('focusedControlHandlesKey：搜索框按各自 profile 判（选歌页搜索框的 Left 让位、Mods 搜索框的 Left 不让位）', () => {
  const songSelectBox = el('INPUT', { type: 'search', dataset: { textBoxProfile: 'songSelectSearch' } })
  const modBox = el('INPUT', { type: 'search', dataset: { textBoxProfile: 'search' } })
  assert.equal(focusedControlHandlesKey(songSelectBox, chord('Left')), false)
  assert.equal(focusedControlHandlesKey(modBox, chord('Left')), true)
  assert.equal(focusedControlHandlesKey(songSelectBox, chord('Shift+Delete')), false)
  assert.equal(focusedControlHandlesKey(modBox, chord('Shift+Delete')), true)
  assert.equal(focusedControlHandlesKey(el('INPUT', { type: 'text' }), chord('Shift+Delete')), true)
})

// ---- 43m（leader 裁定 2026-10-18 第 5 条）：原生部件让功能键穿过 ----

test('focusedControlHandlesKey：下拉 / 复选框 / 其他非文本 input 上的 F1–F12（含 Shift）不算「控件处理了」，屏幕级热键（选歌页 F1 / F2 / Shift+F2 / F3）才能生效', () => {
  const widgets: Array<{ tagName: string; type?: string }> = [el('SELECT'), el('INPUT', { type: 'checkbox' }), el('INPUT', { type: 'radio' }), el('INPUT', { type: 'range' }), el('INPUT', { type: 'file' })]
  for (const target of widgets) {
    for (let n = 1; n <= 12; n++) {
      assert.equal(focusedControlHandlesKey(target, chord(`F${n}`)), false, `${target.tagName}/${target.type} F${n}`)
      assert.equal(focusedControlHandlesKey(target, chord(`Shift+F${n}`)), false, `${target.tagName}/${target.type} Shift+F${n}`)
    }
  }
})

test('focusedControlHandlesKey：功能键例外只覆盖 F1–F12——F13、单个字母 F（含 Shift+F）、Fn 之类的名字在原生部件上仍算控件处理', () => {
  const select = el('SELECT')
  assert.equal(focusedControlHandlesKey(select, chord('F13')), true, 'F13 不在例外里')
  assert.equal(focusedControlHandlesKey(select, chord('f')), true, '字母 f 是下拉的预选键')
  assert.equal(focusedControlHandlesKey(select, chord('Shift+F')), true)
  assert.equal(focusedControlHandlesKey(select, chord('F', { key: 'Fn' })), true)
})

test('focusedControlHandlesKey：功能键例外不改动其余目标——文本框里的 F 键本来就不算处理（TABLE 里 F1 F2 F3 F11 为 false），按钮 / body 不处理；原生部件上带 Ctrl / Alt / Meta 的功能键本来就放行', () => {
  for (const target of [el('INPUT', { type: 'search', dataset: { textBoxProfile: 'songSelectSearch' } }), el('INPUT', { type: 'text' }), el('TEXTAREA')]) {
    assert.equal(focusedControlHandlesKey(target, chord('F1')), false)
    assert.equal(focusedControlHandlesKey(target, chord('Shift+F2')), false)
  }
  assert.equal(focusedControlHandlesKey(el('BUTTON'), chord('F2')), false)
  assert.equal(focusedControlHandlesKey(null, chord('F2')), false)
  for (const spec of ['Ctrl+F4', 'Alt+F4', 'Meta+F1', 'Ctrl+F5']) assert.equal(focusedControlHandlesKey(el('SELECT'), chord(spec)), false, spec)
})

test('focusedControlHandlesKey：原有的行不变——下拉 / 复选框上无修饰键的 a、Enter、Left、Home、Delete、Escape、空格、Up、PageDown 仍算控件处理', () => {
  for (const spec of ['a', 'Enter', 'Left', 'Home', 'Delete', 'Escape', ' ', 'Up', 'Down', 'PageDown', 'End', 'Shift+Left', 'Backspace', 'Tab']) {
    assert.equal(focusedControlHandlesKey(el('SELECT'), chord(spec)), true, `下拉 ${spec}`)
    assert.equal(focusedControlHandlesKey(el('INPUT', { type: 'checkbox' }), chord(spec)), true, `复选框 ${spec}`)
  }
})
