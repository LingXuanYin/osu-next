// 43m（43m-a 第一段）：`songSelectKeys.ts` 的单测。期望值对着官方 `GlobalActionContainer.cs:87-219`、`Carousel.cs:463-475`、
// `Carousel.ScrollContainer.cs:136-168`、`ScreenFooterButton.cs:225-231` 手写；默认键位表用 `keybinds.ts` 的 `resolveGlobalBindings`（数据，不是被测逻辑）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, resolveGlobalBindings, type PhysicalKey, type Slot } from '../settings/keybinds.ts'
import { matchRandomAction } from './songSelectRandom.ts'
import {
  createTraversalSlot,
  gateSongSelectKey,
  isImeKeyEvent,
  isNativeActivationTarget,
  matchFixedKey,
  matchSongSelectAction,
  pressedKeysOf,
  routeOf,
  selectIsBound,
  slotMatches,
  type GateContext,
  type GateEvent,
  type GateTarget,
  type SongSelectAction,
  type SongSelectKeyAction,
} from './songSelectKeys.ts'
import type { QueuedTraversal } from './songSelectTraversal.ts'

const GENERAL = resolveGlobalBindings('general', {})
const SONG_SELECT = resolveGlobalBindings('songSelect', {})

/** 「Shift+Left」这种写法 ⇒ 物理键集合与触发键（最后一个）。 */
function press(spec: string): { pressed: Set<PhysicalKey>; trigger: PhysicalKey } {
  const names: Record<string, PhysicalKey> = { Ctrl: 'control', Alt: 'alt', Shift: 'shift', Left: 'arrowleft', Right: 'arrowright', Up: 'arrowup', Down: 'arrowdown', Enter: 'enter', NumpadEnter: 'numpadenter', Space: 'space', Backspace: 'backspace' }
  const parts = spec.split('+').map((p) => names[p] ?? p.toLowerCase())
  return { pressed: new Set(parts), trigger: parts[parts.length - 1]! }
}

function match(spec: string, general = GENERAL, songSelect = SONG_SELECT): SongSelectAction | null {
  const { pressed, trigger } = press(spec)
  return matchSongSelectAction(general, songSelect, pressed, trigger)
}

// ---- 默认键位 ---------------------------------------------------------------------------------------------

test('默认键位逐条对官方（general 与 songSelect 两个类别合成一张表）', () => {
  const table: [string, SongSelectAction | null][] = [
    ['Up', 'selectPrevious'], // GlobalActionContainer.cs:89
    ['Down', 'selectNext'], // :90
    ['Enter', 'select'], // :93
    ['NumpadEnter', 'select'], // :94
    ['Left', 'activatePreviousSet'], // :204
    ['Right', 'activateNextSet'], // :205
    ['Shift+Left', 'expandPreviousGroup'], // :207
    ['Shift+Right', 'expandNextGroup'], // :208
    ['Shift+Enter', 'toggleCurrentGroup'], // :210
    ['F1', 'toggleModSelection'], // :212
    ['F2', 'selectNextRandom'], // :213
    ['Shift+F2', 'selectPreviousRandom'], // :214
    ['F3', 'toggleBeatmapOptions'], // :215
    ['Ctrl+Up', 'increaseModSpeed'], // :217（22i）
    ['Ctrl+Down', 'decreaseModSpeed'], // :218（22i）
  ]
  for (const [spec, want] of table) assert.equal(match(spec), want, spec)
})

test('Space 也绑在 Select 上（`:92`），但文字键槽位被丢弃：官方里它永远进了常驻焦点的搜索框，到不了轮播（leader 裁定第 4 条）', () => {
  assert.deepEqual(GENERAL.get('select'), [chord('space'), chord('enter'), chord('numpadenter')], '默认表确实有 Space 这一槽')
  assert.equal(match('Space'), null)
  assert.equal(match('Shift+Space'), null, 'Shift 不改变「产生文字」')
})

test('精确修饰键：Shift+↑↓ 不命中 SelectPrevious/Next；Ctrl+↑↓ 是 Increase/DecreaseModSpeed（上一条）；Alt+方向键是音量；其余带修饰键的组合都不命中', () => {
  const none = ['Shift+Up', 'Shift+Down', 'Ctrl+Shift+Up', 'Alt+Up', 'Alt+Down', 'Ctrl+Left', 'Alt+Left', 'Alt+Right', 'Ctrl+Shift+Left', 'Shift+F1', 'Ctrl+F1', 'Ctrl+F2', 'Alt+Shift+F2', 'Ctrl+F3', 'Shift+F3', 'Alt+Shift+Enter', 'Ctrl+Shift+Left']
  for (const spec of none) assert.equal(match(spec), null, spec)
})

test('触发键是修饰键：按住 F2 再按 Shift 不命中 Shift+F2（只认纯修饰键的绑定，框架 `KeyBindingContainer.cs:239-247`）', () => {
  assert.equal(matchSongSelectAction(GENERAL, SONG_SELECT, new Set<PhysicalKey>(['f2', 'shift']), 'shift'), null)
  assert.equal(matchSongSelectAction(GENERAL, SONG_SELECT, new Set<PhysicalKey>(['shift', 'f2']), 'f2'), 'selectPreviousRandom')
})

test('按住别的非修饰键不碍事（框架 `KeyCombination.cs:144-152`）：按住 ↓ 再按 ←，←（无修饰）命中', () => {
  assert.equal(matchSongSelectAction(GENERAL, SONG_SELECT, new Set<PhysicalKey>(['arrowdown', 'arrowleft']), 'arrowleft'), 'activatePreviousSet')
})

// ---- absoluteScrollSongList（43m-b 并进来）----------------------------------------------------------------

test('absoluteScrollSongList：官方默认表里最后一条且缺省未绑（`GlobalActionContainer.cs:219` 是 InputKey.None）⇒ 按 F8 什么都不命中', () => {
  assert.deepEqual(SONG_SELECT.get('absoluteScrollSongList'), [null])
  assert.equal(match('F8'), null)
})

test('absoluteScrollSongList：玩家绑到 F8 之后命中；修饰键精确（Shift+F8 / Ctrl+F8 不命中）；按住别的非修饰键不碍事；绑成带修饰键的组合也命中', () => {
  const bound = new Map(SONG_SELECT)
  bound.set('absoluteScrollSongList', [chord('f8')])
  assert.equal(match('F8', GENERAL, bound), 'absoluteScrollSongList')
  assert.equal(match('Shift+F8', GENERAL, bound), null)
  assert.equal(match('Ctrl+F8', GENERAL, bound), null)
  assert.equal(matchSongSelectAction(GENERAL, bound, new Set<PhysicalKey>(['arrowdown', 'f8']), 'f8'), 'absoluteScrollSongList')
  bound.set('absoluteScrollSongList', [chord('control', 'f8')])
  assert.equal(match('Ctrl+F8', GENERAL, bound), 'absoluteScrollSongList')
  assert.equal(match('F8', GENERAL, bound), null)
})

test('absoluteScrollSongList：绑成会产生文字的单键（如字母 A）⇒ 槽位被丢弃，永远到不了轮播（leader 裁定第 4 条）；带 Ctrl 的字母不丢弃', () => {
  const bound = new Map(SONG_SELECT)
  bound.set('absoluteScrollSongList', [chord('a')])
  assert.equal(match('A', GENERAL, bound), null)
  bound.set('absoluteScrollSongList', [chord('control', 'a')])
  assert.equal(match('Ctrl+A', GENERAL, bound), 'absoluteScrollSongList')
})

test('absoluteScrollSongList：与别的动作绑在同一个组合上时，别的动作赢（官方默认表里它排最后）', () => {
  const bound = new Map(SONG_SELECT)
  bound.set('absoluteScrollSongList', [chord('f2')])
  assert.equal(match('F2', GENERAL, bound), 'selectNextRandom')
})

// ---- Enter 的写死特判（`Carousel.cs:463-475`）-------------------------------------------------------------

test('Ctrl+Enter、Ctrl+Shift+Enter 不命中任何绑定，由官方的写死特判兜住 ⇒ 同样是 Select；小键盘 Enter 同', () => {
  assert.equal(match('Ctrl+Enter'), 'select')
  assert.equal(match('Ctrl+Shift+Enter'), 'select')
  assert.equal(match('Ctrl+NumpadEnter'), 'select')
  assert.equal(match('Shift+NumpadEnter'), 'select', 'Shift+小键盘 Enter 没有 ToggleCurrentGroup 绑定（那条只绑 Shift+Enter），特判兜住')
})

test('Alt+Enter 不处理（框架把它绑成全屏切换，`FrameworkActionContainer.cs:20`，到不了轮播）', () => {
  assert.equal(match('Alt+Enter'), null)
  assert.equal(match('Ctrl+Alt+Enter'), null)
})

test('Enter 的特判是写死的：玩家把 Select 改走了，Enter 仍然激活；Shift+Enter 在 ToggleCurrentGroup 被解绑后落到特判', () => {
  const rebound = new Map(GENERAL)
  rebound.set('select', [chord('f9')])
  assert.equal(match('F9', rebound), 'select')
  assert.equal(match('Enter', rebound), 'select', '写死特判与改键表无关')
  const unbound = new Map(SONG_SELECT)
  unbound.set('toggleCurrentGroup', [null])
  assert.equal(match('Shift+Enter', GENERAL, unbound), 'select')
})

test('Enter 先看绑定、再看特判：玩家把 Enter 绑给别的动作时，那个动作赢', () => {
  const rebound = new Map(SONG_SELECT)
  rebound.set('activateNextSet', [chord('enter')])
  assert.equal(match('Enter', GENERAL, rebound), 'select', '优先级：general 的 select 在 songSelect 的动作之前（官方声明顺序）')
  const generalWithout = new Map(GENERAL)
  generalWithout.set('select', [chord('space')])
  assert.equal(match('Enter', generalWithout, rebound), 'activateNextSet')
})

test('selectIsBound：只有绑定命中的 Select 才算（精确修饰键）；Ctrl+Enter 靠写死特判命中、不算——它在没有键盘选中项时什么都不做，不落到用全局选中开局（第二段审查第 1 条）', () => {
  const bound = (spec: string, general = GENERAL): boolean => {
    const { pressed, trigger } = press(spec)
    return selectIsBound(general, pressed, trigger)
  }
  assert.equal(bound('Enter'), true)
  assert.equal(bound('NumpadEnter'), true)
  assert.equal(bound('Ctrl+Enter'), false)
  assert.equal(bound('Shift+NumpadEnter'), false)
  assert.equal(bound('Ctrl+Shift+Enter'), false)
  assert.equal(bound('Space'), false, '文字键槽位已丢弃')
  const rebound = new Map(GENERAL)
  rebound.set('select', [chord('control', 'q')])
  assert.equal(bound('Ctrl+Q', rebound), true, '玩家改成带修饰键的槽位：绑定命中，照样落到全局选中开局')
  assert.equal(bound('Enter', rebound), false, 'Enter 此时只靠特判命中')
  assert.equal(selectIsBound(new Map(), new Set(['enter']), 'enter'), false, '没有 select 表项不报错')
})

// ---- 改键 --------------------------------------------------------------------------------------------------

test('改键：selectNext 改到 F5，旧键 ↓ 不再命中；改键走的是改键表，不是写死的 ArrowDown（TR17）', () => {
  const general = new Map(GENERAL)
  general.set('selectNext', [chord('f5')])
  assert.equal(match('F5', general), 'selectNext')
  assert.equal(match('Down', general), null)
  assert.equal(match('Up', general), 'selectPrevious')
})

test('改键：一个动作两个槽位，任一命中；空槽位（null）不命中任何键', () => {
  const song = new Map(SONG_SELECT)
  song.set('activateNextSet', [null, chord('control', 'arrowright')])
  assert.equal(match('Ctrl+Right', GENERAL, song), 'activateNextSet')
  assert.equal(match('Right', GENERAL, song), null)
  const allEmpty = new Map(SONG_SELECT)
  allEmpty.set('toggleBeatmapOptions', [null])
  assert.equal(match('F3', GENERAL, allEmpty), null)
})

test('改键：只有一个键、按下会产生文字的槽位一律丢弃（字母、数字、标点、空格），带 Ctrl / Alt 的不丢；Shift+字母也丢（官方里同样是文字）', () => {
  const text: PhysicalKey[] = ['j', 'a', '5', 'space', 'semicolon', 'comma', 'period', 'minus', 'equal', 'backquote', 'bracketleft']
  for (const key of text) {
    const general = new Map(GENERAL)
    general.set('selectNext', [chord(key)])
    assert.equal(matchSongSelectAction(general, SONG_SELECT, new Set([key]), key), null, `${key} 单键`)
    const shifted = new Map(GENERAL)
    shifted.set('selectNext', [chord('shift', key)])
    assert.equal(matchSongSelectAction(shifted, SONG_SELECT, new Set(['shift', key]), key), null, `Shift+${key}`)
    const withCtrl = new Map(GENERAL)
    withCtrl.set('selectNext', [chord('control', key)])
    assert.equal(matchSongSelectAction(withCtrl, SONG_SELECT, new Set(['control', key]), key), 'selectNext', `Ctrl+${key} 不产生文字`)
  }
  for (const key of ['f5', 'arrowdown', 'enter', 'home', 'tab', 'escape', 'backspace']) {
    const general = new Map(GENERAL)
    general.set('selectNext', [chord(key)])
    assert.equal(matchSongSelectAction(general, SONG_SELECT, new Set([key]), key), 'selectNext', `${key} 不产生文字`)
  }
})

test('同一组合绑给两个动作：取声明顺序靠前的（general 在前，songSelect 按官方顺序）', () => {
  const song = new Map(SONG_SELECT)
  song.set('activateNextSet', [chord('arrowdown')])
  assert.equal(match('Down', GENERAL, song), 'selectNext')
  const song2 = new Map(SONG_SELECT)
  song2.set('toggleBeatmapOptions', [chord('f1')])
  assert.equal(match('F1', GENERAL, song2), 'toggleModSelection')
})

test('没有绑定表项（缺动作）不报错', () => {
  assert.equal(matchSongSelectAction(new Map(), new Map(), new Set<PhysicalKey>(['arrowdown']), 'arrowdown'), null)
})

// ---- 与 43h 的 `matchRandomAction` 同一口径（差分）---------------------------------------------------------------

test('与 `matchRandomAction`（43h）同口径：F2 / Shift+F2 在全部修饰键组合 × 触发键下，两个函数的结论一致（默认键位与改键之后）', () => {
  const rebound = new Map(SONG_SELECT)
  rebound.set('selectNextRandom', [chord('f4')])
  rebound.set('selectPreviousRandom', [chord('control', 'f4'), chord('shift', 'f2')])
  for (const bindings of [SONG_SELECT, rebound]) {
    const modifierSets: PhysicalKey[][] = [[], ['shift'], ['control'], ['alt'], ['shift', 'control'], ['shift', 'alt'], ['control', 'alt'], ['shift', 'control', 'alt']]
    let compared = 0
    for (const mods of modifierSets) {
      for (const trigger of ['f2', 'f4', 'f3', 'shift', 'control', 'alt'] as PhysicalKey[]) {
        for (const held of [[], ['f2'], ['f4']] as PhysicalKey[][]) {
          const pressed = new Set<PhysicalKey>([...mods, ...held, trigger])
          const old = matchRandomAction(bindings, pressed, trigger)
          const now = matchSongSelectAction(GENERAL, bindings, pressed, trigger)
          const mapped = now === 'selectNextRandom' ? 'next' : now === 'selectPreviousRandom' ? 'previous' : null
          // 其余动作（F1/F3 等）也可能命中同一组合，那种情形不属于随机动作，跳过比较。
          if (now !== null && mapped === null) continue
          assert.equal(mapped, old, `mods=${mods.join('+')} held=${held.join('+')} trigger=${trigger}`)
          compared++
        }
      }
    }
    assert.ok(compared > 100, `只比较了 ${compared} 组`)
  }
})

test('`slotMatches` 是两边共用的那一份：空槽位、触发键不在槽里、没按全、修饰键多了或少了，都不命中', () => {
  const s = chord('shift', 'f2')
  const keys = (...k: PhysicalKey[]) => new Set<PhysicalKey>(k)
  assert.equal(slotMatches(s, keys('shift', 'f2'), 'f2'), true)
  assert.equal(slotMatches(null, keys('f2'), 'f2'), false)
  assert.equal(slotMatches(s, keys('shift', 'f2'), 'f3'), false, '触发键不在槽里')
  assert.equal(slotMatches(s, keys('f2'), 'f2'), false, '没按全')
  assert.equal(slotMatches(s, keys('shift', 'control', 'f2'), 'f2'), false, '修饰键多了')
  assert.equal(slotMatches(chord('f2'), keys('shift', 'f2'), 'f2'), false, '修饰键多了（槽里没有 Shift）')
  assert.equal(slotMatches(chord('shift', 'f2'), keys('f2'), 'f2'), false, '修饰键少了')
})

test('pressedKeysOf：按住的非修饰键 + 事件上的修饰键 + 触发键本身', () => {
  const held = new Set<PhysicalKey>(['arrowdown'])
  assert.deepEqual([...pressedKeysOf(held, 'arrowleft', { shiftKey: true, ctrlKey: false, altKey: false })].sort(), ['arrowdown', 'arrowleft', 'shift'])
  assert.deepEqual([...pressedKeysOf(new Set(), 'enter', { shiftKey: false, ctrlKey: true, altKey: true })].sort(), ['alt', 'control', 'enter'])
  assert.equal(held.size, 1, '不改入参')
})

// ---- Home / End / PageUp / PageDown ------------------------------------------------------------------------

test('Home / End：只认无修饰键（平台绑定表里是无修饰键的 Home / End；Shift+Home 是选区，Alt+Home 是 Home 动作）', () => {
  const ev = (code: string, mods: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({ code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods })
  assert.equal(matchFixedKey(ev('Home')), 'listStart')
  assert.equal(matchFixedKey(ev('End')), 'listEnd')
  for (const mod of ['ctrlKey', 'shiftKey', 'altKey', 'metaKey'] as const) {
    assert.equal(matchFixedKey(ev('Home', { [mod]: true })), null, `Home + ${mod}`)
    assert.equal(matchFixedKey(ev('End', { [mod]: true })), null, `End + ${mod}`)
  }
})

test('PageUp / PageDown：官方只看按键本身；Ctrl / Alt / Meta 是浏览器快捷键，不吃；Shift 放行', () => {
  const ev = (code: string, mods: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({ code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods })
  assert.equal(matchFixedKey(ev('PageUp')), 'pagePrevious')
  assert.equal(matchFixedKey(ev('PageDown')), 'pageNext')
  assert.equal(matchFixedKey(ev('PageUp', { shiftKey: true })), 'pagePrevious')
  assert.equal(matchFixedKey(ev('PageDown', { shiftKey: true })), 'pageNext')
  for (const mod of ['ctrlKey', 'altKey', 'metaKey'] as const) {
    assert.equal(matchFixedKey(ev('PageUp', { [mod]: true })), null, `PageUp + ${mod}`)
    assert.equal(matchFixedKey(ev('PageDown', { [mod]: true })), null, `PageDown + ${mod}`)
  }
  assert.equal(matchFixedKey(ev('Numpad9')), null)
  assert.equal(matchFixedKey(ev('ArrowDown')), null)
  assert.equal(matchFixedKey(ev('')), null)
})

// ---- 动作路由 ------------------------------------------------------------------------------------------------

test('每个动作恰好走一条路：遍历进每帧合并槽，Select / ToggleCurrentGroup 同步，页脚热键、随机、按住型绝对滚动各走各的', () => {
  const all: SongSelectKeyAction[] = [
    'selectPrevious', 'selectNext', 'select', 'activatePreviousSet', 'activateNextSet', 'expandPreviousGroup', 'expandNextGroup', 'toggleCurrentGroup',
    'toggleModSelection', 'toggleBeatmapOptions', 'selectNextRandom', 'selectPreviousRandom', 'absoluteScrollSongList', 'listStart', 'listEnd', 'pagePrevious', 'pageNext',
    'increaseModSpeed', 'decreaseModSpeed',
  ]
  const expected: Record<SongSelectKeyAction, unknown> = {
    selectPrevious: { route: 'queue', request: { kind: 'keyboard', dir: -1 } },
    selectNext: { route: 'queue', request: { kind: 'keyboard', dir: 1 } },
    activatePreviousSet: { route: 'queue', request: { kind: 'set', dir: -1 } },
    activateNextSet: { route: 'queue', request: { kind: 'set', dir: 1 } },
    expandPreviousGroup: { route: 'queue', request: { kind: 'group', dir: -1 } },
    expandNextGroup: { route: 'queue', request: { kind: 'group', dir: 1 } },
    pagePrevious: { route: 'queue', request: { kind: 'page', dir: -1 } },
    pageNext: { route: 'queue', request: { kind: 'page', dir: 1 } },
    listStart: { route: 'queue', request: { kind: 'edge', dir: -1 } },
    listEnd: { route: 'queue', request: { kind: 'edge', dir: 1 } },
    select: { route: 'now', op: { kind: 'select' } },
    toggleCurrentGroup: { route: 'now', op: { kind: 'toggleGroup' } },
    toggleModSelection: { route: 'footer', panel: 'mods' },
    toggleBeatmapOptions: { route: 'footer', panel: 'options' },
    selectNextRandom: { route: 'random', rewind: false },
    selectPreviousRandom: { route: 'random', rewind: true },
    absoluteScrollSongList: { route: 'absoluteScroll' },
    // 22i：官方 `SongSelect.cs:1047-1051` 以 ±0.05 调 `ModSpeedHotkeyHandler.ChangeSpeed`。
    increaseModSpeed: { route: 'modSpeed', delta: 0.05 },
    decreaseModSpeed: { route: 'modSpeed', delta: -0.05 },
  }
  for (const action of all) assert.deepEqual(routeOf(action), expected[action], action)
  assert.equal(Object.keys(expected).length, all.length)
})

// ---- 守卫 ------------------------------------------------------------------------------------------------

const BASE_CTX: GateContext = { target: null, inScope: true, footerPanel: null, blockingOverlay: false, starting: false }

function ev(spec: string, extra: Partial<GateEvent> = {}): GateEvent {
  const parts = spec.split('+')
  const name = parts.pop()!
  const mods = new Set(parts)
  const named: Record<string, string> = { Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown' }
  const key = named[name] ?? name
  return {
    key,
    code: key,
    ctrlKey: mods.has('Ctrl'),
    shiftKey: mods.has('Shift'),
    altKey: mods.has('Alt'),
    metaKey: mods.has('Meta'),
    isComposing: false,
    keyCode: 0,
    defaultPrevented: false,
    repeat: false,
    ...extra,
  }
}

function gate(action: SongSelectKeyAction, spec: string, ctx: Partial<GateContext> = {}, extra: Partial<GateEvent> = {}) {
  return gateSongSelectKey(action, ev(spec, extra), { ...BASE_CTX, ...ctx })
}

const ALL_ACTIONS: SongSelectKeyAction[] = [
  'selectPrevious', 'selectNext', 'select', 'activatePreviousSet', 'activateNextSet', 'expandPreviousGroup', 'expandNextGroup', 'toggleCurrentGroup',
  'toggleModSelection', 'toggleBeatmapOptions', 'selectNextRandom', 'selectPreviousRandom', 'absoluteScrollSongList', 'listStart', 'listEnd', 'pagePrevious', 'pageNext',
  'increaseModSpeed', 'decreaseModSpeed',
]
const SAMPLE_KEY: Record<SongSelectKeyAction, string> = {
  selectPrevious: 'Up', selectNext: 'Down', select: 'Enter', activatePreviousSet: 'Left', activateNextSet: 'Right', expandPreviousGroup: 'Shift+Left',
  expandNextGroup: 'Shift+Right', toggleCurrentGroup: 'Shift+Enter', toggleModSelection: 'F1', toggleBeatmapOptions: 'F3', selectNextRandom: 'F2',
  selectPreviousRandom: 'Shift+F2', absoluteScrollSongList: 'F8', listStart: 'Home', listEnd: 'End', pagePrevious: 'PageUp', pageNext: 'PageDown',
  increaseModSpeed: 'Ctrl+Up', decreaseModSpeed: 'Ctrl+Down',
}

test('守卫：空闲态、焦点在 body 上，十九个动作都执行', () => {
  for (const action of ALL_ACTIONS) assert.equal(gate(action, SAMPLE_KEY[action]), 'handle', action)
})

test('守卫：输入法组合中（isComposing / keyCode 229 / Process / Dead）一律不处理、也不 preventDefault', () => {
  for (const action of ALL_ACTIONS) {
    assert.equal(gate(action, SAMPLE_KEY[action], {}, { isComposing: true }), 'pass', `${action} isComposing`)
    assert.equal(gate(action, SAMPLE_KEY[action], {}, { keyCode: 229 }), 'pass', `${action} 229`)
    assert.equal(gate(action, SAMPLE_KEY[action], {}, { key: 'Process' }), 'pass', `${action} Process`)
    assert.equal(gate(action, SAMPLE_KEY[action], {}, { key: 'Dead' }), 'pass', `${action} Dead`)
  }
  assert.equal(isImeKeyEvent({ isComposing: false, keyCode: 13, key: 'Enter' }), false)
})

test('守卫：Meta 按住（Win 键 / Cmd）不触发（43h 的约定；官方的 Super+Enter 会激活，已登记的偏离）', () => {
  for (const action of ALL_ACTIONS) assert.equal(gate(action, SAMPLE_KEY[action], {}, { metaKey: true }), 'pass', action)
})

test('守卫：事件目标在选歌页之外、defaultPrevented（排在前面的处理器处理过了）都不处理', () => {
  for (const action of ALL_ACTIONS) {
    assert.equal(gate(action, SAMPLE_KEY[action], { inScope: false }), 'pass', `${action} 作用域`)
    assert.equal(gate(action, SAMPLE_KEY[action], {}, { defaultPrevented: true }), 'pass', `${action} defaultPrevented`)
  }
})

test('守卫：确认框、壳层浮层开着（独占输入）：十九个动作全不处理，F1 也不例外', () => {
  for (const action of ALL_ACTIONS) assert.equal(gate(action, SAMPLE_KEY[action], { blockingOverlay: true }), 'pass', action)
  for (const panel of ['mods', 'options'] as const) assert.equal(gate('toggleModSelection', 'F1', { blockingOverlay: true, footerPanel: panel }), 'pass')
})

test('守卫：Mods 浮层开着——只有 F1 通过（关闭它，`ModSelectOverlay.cs:582-598`）；遍历、Select、F2、F3、四个固定键都不处理（`BlockNonPositionalInput`、`ScreenFooter.cs:256-266`）', () => {
  for (const action of ALL_ACTIONS) {
    const want = action === 'toggleModSelection' ? 'handle' : 'pass'
    assert.equal(gate(action, SAMPLE_KEY[action], { footerPanel: 'mods' }), want, action)
  }
})

test('守卫：Options 弹层开着不挡键盘（43h 已定）：十九个动作照常（F1 切到 Mods，F3 再按关闭；绝对滚动键照常，43m-b 并进来之后与遍历键同一张表）', () => {
  for (const action of ALL_ACTIONS) assert.equal(gate(action, SAMPLE_KEY[action], { footerPanel: 'options' }), 'handle', action)
})

test('守卫：开局中（starting）所有键都不处理——DOM 才有的异步间隙', () => {
  for (const action of ALL_ACTIONS) assert.equal(gate(action, SAMPLE_KEY[action], { starting: true }), 'pass', action)
})

const searchBox: GateTarget = { tagName: 'INPUT', type: 'search', dataset: { textBoxProfile: 'songSelectSearch' } }
const genericText: GateTarget = { tagName: 'INPUT', type: 'text' }
const modsSearch: GateTarget = { tagName: 'INPUT', type: 'search', dataset: { textBoxProfile: 'search' } }
const selectEl: GateTarget = { tagName: 'SELECT' }
const checkbox: GateTarget = { tagName: 'INPUT', type: 'checkbox' }
const button: GateTarget = { tagName: 'BUTTON' }
const roleButton: GateTarget = { tagName: 'DIV', role: 'button' }

test('守卫：搜索框有焦点——方向键、Home / End、PageUp / PageDown、Enter、Shift+←/→、F 键照样处理（搜索框不吃，`SearchTextBox.cs:21-64`、`FilterControl.cs:390,400-411`）', () => {
  for (const action of ALL_ACTIONS) assert.equal(gate(action, SAMPLE_KEY[action], { target: searchBox }), 'handle', action)
})

test('守卫：普通文本框（generic）吃 ←/→、Enter、Shift+←/→、Home / End（文字编辑），不吃 ↑↓、PageUp/Down、F 键', () => {
  const eaten: SongSelectKeyAction[] = ['activatePreviousSet', 'activateNextSet', 'expandPreviousGroup', 'expandNextGroup', 'select', 'toggleCurrentGroup', 'listStart', 'listEnd']
  for (const action of ALL_ACTIONS) {
    assert.equal(gate(action, SAMPLE_KEY[action], { target: genericText }), eaten.includes(action) ? 'pass' : 'handle', action)
  }
})

test('守卫：Mods 搜索框（search profile）让出 Home / End / Enter，仍吃 ←/→；Mods 开着时只有 F1 能到这一步', () => {
  assert.equal(gate('toggleModSelection', 'F1', { target: modsSearch, footerPanel: 'mods' }), 'handle')
  assert.equal(gate('activatePreviousSet', 'Left', { target: modsSearch, footerPanel: 'options' }), 'pass')
  assert.equal(gate('listStart', 'Home', { target: modsSearch, footerPanel: 'options' }), 'handle')
})

test('守卫：焦点在下拉 / 复选框上——方向键、Enter、Home / End、PageUp/Down 归原生控件，F1–F12（含 Shift+F2）穿过（textBoxKeys 的 widget 分支，Q5）', () => {
  const native: SongSelectKeyAction[] = ['selectPrevious', 'selectNext', 'select', 'activatePreviousSet', 'activateNextSet', 'expandPreviousGroup', 'expandNextGroup', 'toggleCurrentGroup', 'listStart', 'listEnd', 'pagePrevious', 'pageNext']
  const functionKeys: SongSelectKeyAction[] = ['toggleModSelection', 'selectNextRandom', 'selectPreviousRandom', 'toggleBeatmapOptions', 'absoluteScrollSongList']
  for (const target of [selectEl, checkbox]) {
    for (const action of native) assert.equal(gate(action, SAMPLE_KEY[action], { target }), 'pass', `${target.tagName} ${action}`)
    for (const action of functionKeys) assert.equal(gate(action, SAMPLE_KEY[action], { target }), 'handle', `${target.tagName} ${action}`)
  }
  // 带 Ctrl 的 Enter 不是原生部件处理的键，下拉里照样走到 Select
  assert.equal(gate('select', 'Ctrl+Enter', { target: selectEl }), 'handle')
})

test('守卫：原生激活控件（button、[role=button]……）上的 Enter 让给浏览器（否则一次 Enter 既 click 又开局）；Shift+Enter、方向键照常处理', () => {
  for (const target of [button, roleButton, { tagName: 'A', href: 'https://x.test/' }, { tagName: 'SUMMARY' }, { tagName: 'DIV', role: 'switch' }] as GateTarget[]) {
    assert.equal(gate('select', 'Enter', { target }), 'pass', `${target.tagName}/${target.role} Enter`)
    assert.equal(gate('select', 'Ctrl+Enter', { target }), 'pass', `${target.tagName}/${target.role} Ctrl+Enter`)
    assert.equal(gate('toggleCurrentGroup', 'Shift+Enter', { target }), 'handle', `${target.tagName}/${target.role} Shift+Enter`)
    assert.equal(gate('selectNext', 'Down', { target }), 'handle', `${target.tagName}/${target.role} Down`)
  }
  // 普通 div、没有 href 的 a：不是原生激活控件
  assert.equal(gate('select', 'Enter', { target: { tagName: 'DIV' } }), 'handle')
  assert.equal(gate('select', 'Enter', { target: { tagName: 'A' } }), 'handle')
})

test('isNativeActivationTarget：判别表', () => {
  const yes: GateTarget[] = [{ tagName: 'BUTTON' }, { tagName: 'button' }, { tagName: 'SUMMARY' }, { tagName: 'A', href: 'x' }, { tagName: 'INPUT', type: 'checkbox' }, { tagName: 'INPUT', type: 'radio' }, { tagName: 'INPUT', type: 'file' }, { tagName: 'INPUT', type: 'submit' }, { tagName: 'DIV', role: 'button' }, { tagName: 'DIV', role: 'menuitem' }, { tagName: 'SPAN', role: 'checkbox' }]
  const no: GateTarget[] = [{ tagName: 'DIV' }, { tagName: 'A' }, { tagName: 'A', href: '' }, { tagName: 'INPUT', type: 'text' }, { tagName: 'INPUT' }, { tagName: 'SELECT' }, { tagName: 'BODY' }, { tagName: 'DIV', role: 'listitem' }]
  for (const t of yes) assert.equal(isNativeActivationTarget(t), true, JSON.stringify(t))
  for (const t of no) assert.equal(isNativeActivationTarget(t), false, JSON.stringify(t))
  assert.equal(isNativeActivationTarget(null), false)
  assert.equal(isNativeActivationTarget(undefined), false)
})

test('守卫：按键重复——F1 / F2 / Shift+F2 / F3 吃掉但不执行（官方过滤 Repeat），绝对滚动键同（按住型：自动重复不重新开始）；遍历与激活不过滤（leader 裁定第 3 条），按住照样每次都走', () => {
  for (const action of ['toggleModSelection', 'toggleBeatmapOptions', 'selectNextRandom', 'selectPreviousRandom', 'absoluteScrollSongList'] as const) {
    assert.equal(gate(action, SAMPLE_KEY[action], {}, { repeat: true }), 'consume', action)
  }
  for (const action of ['selectPrevious', 'selectNext', 'select', 'activatePreviousSet', 'activateNextSet', 'expandPreviousGroup', 'expandNextGroup', 'toggleCurrentGroup', 'listStart', 'listEnd', 'pagePrevious', 'pageNext', 'increaseModSpeed', 'decreaseModSpeed'] as const) {
    // 22i：速度热键官方也不过滤 Repeat（`SongSelect.cs:1026-1051` 没有 `e.Repeat` 判断），按住 Ctrl+↑ 一路加速。
    assert.equal(gate(action, SAMPLE_KEY[action], {}, { repeat: true }), 'handle', action)
  }
})

test('守卫：重复键遇到更前面的条件仍然是 pass（Mods 开着的 F3 重复、IME 中的 F1 重复不会被「吃掉」）', () => {
  assert.equal(gate('toggleBeatmapOptions', 'F3', { footerPanel: 'mods' }, { repeat: true }), 'pass')
  assert.equal(gate('toggleModSelection', 'F1', {}, { repeat: true, isComposing: true }), 'pass')
  assert.equal(gate('selectNextRandom', 'F2', { starting: true }, { repeat: true }), 'pass')
})

// ---- 每帧合并槽 ------------------------------------------------------------------------------------------

test('合并槽：同一帧里多次入槽只取最后一次；取出后清空；空槽取出是 null', () => {
  const slot = createTraversalSlot()
  assert.equal(slot.take(), null)
  const down: QueuedTraversal = { kind: 'keyboard', dir: 1 }
  const up: QueuedTraversal = { kind: 'keyboard', dir: -1 }
  slot.queue(down)
  slot.queue(up)
  assert.equal(slot.pending, up)
  assert.equal(slot.take(), up, '一帧内先 ↓ 再 ↑ ⇒ 只执行 ↑')
  assert.equal(slot.take(), null)
  assert.equal(slot.pending, null)
})

test('合并槽：官方所有遍历共用一条队列（同一个 traverseFromKey 任务），不同种类的请求互相覆盖，不是各留一条', () => {
  const slot = createTraversalSlot()
  slot.queue({ kind: 'keyboard', dir: 1 })
  slot.queue({ kind: 'page', dir: -1 })
  slot.queue({ kind: 'set', dir: 1 })
  assert.deepEqual(slot.take(), { kind: 'set', dir: 1 })
  assert.equal(slot.take(), null)
})

test('合并槽：queue 返回「入槽之前是空的」——为真时调用方要安排一次 rAF，槽里已有待办说明这一帧已经排过了', () => {
  const slot = createTraversalSlot()
  assert.equal(slot.queue({ kind: 'keyboard', dir: 1 }), true)
  assert.equal(slot.queue({ kind: 'keyboard', dir: -1 }), false)
  assert.equal(slot.queue({ kind: 'edge', dir: 1 }), false)
  slot.take()
  assert.equal(slot.queue({ kind: 'keyboard', dir: 1 }), true, '取出之后下一帧又是新的一轮')
})

test('合并槽：两个槽互相独立', () => {
  const a = createTraversalSlot()
  const b = createTraversalSlot()
  a.queue({ kind: 'edge', dir: 1 })
  assert.equal(b.take(), null)
  assert.deepEqual(a.take(), { kind: 'edge', dir: 1 })
})

// 保证 `Slot` 类型被用到（改键表的槽位类型），免得 import 被当成多余
const _slotTypeCheck: Slot = null
void _slotTypeCheck
