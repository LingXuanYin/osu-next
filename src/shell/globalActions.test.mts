// 38f 第一阶段：globalActions.ts 的单测（分发表）。
// 默认键与分类以 keybinds.ts 为准（它已逐行对过官方 GlobalActionContainer.cs:101-237）；这里只测分发的规则。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GLOBAL_ACTION_RULES,
  dispatchGlobalKey,
  resolveDispatchBindings,
  type GlobalActionHandler,
  type GlobalKeyContext,
  type GlobalKeyEvent,
} from './globalActions.ts'
import { allGlobalDefaults, chord, globalOverrideKey, type GlobalShortcutOverrides, type PhysicalKey } from '../settings/keybinds.ts'
import type { TextKeyEventLike } from '../screens/textBoxKeys.ts'

function keyOf(name: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean } = {}): TextKeyEventLike {
  return { key: name, code: name, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: false }
}

/** 按下一个键：`pressed` 是按住的全部物理键（含修饰键与触发键）。 */
function press(physical: PhysicalKey, pressed: readonly PhysicalKey[], opts: { repeat?: boolean; target?: GlobalKeyEvent['target'] } = {}): GlobalKeyEvent {
  const mods = { ctrl: pressed.includes('control'), alt: pressed.includes('alt'), shift: pressed.includes('shift') }
  return {
    target: opts.target ?? null,
    key: keyOf(physical, mods),
    physicalKey: physical,
    repeat: opts.repeat ?? false,
    pressedKeys: new Set(pressed),
  }
}

function ctxWith(overrides: GlobalShortcutOverrides = {}, ready = true): GlobalKeyContext {
  return { ready, bindings: resolveDispatchBindings(overrides) }
}

/** 记录被调用的动作，并按给定的返回值决定是否处理。每个分发表里的动作都有一个处理函数。 */
function recorder(result: (action: string) => boolean = () => true) {
  const calls: string[] = []
  const handlers: Record<string, GlobalActionHandler> = {}
  for (const rule of GLOBAL_ACTION_RULES) {
    handlers[rule.action] = (action) => {
      calls.push(action)
      return result(action)
    }
  }
  return { calls, handlers }
}

const SEARCH_BOX = { tagName: 'INPUT', type: 'search' } as const

test('分发表：每个动作一条、不重复，且都在默认键表里登记过（分类一致）', () => {
  const names = GLOBAL_ACTION_RULES.map((r) => r.action)
  assert.equal(new Set(names).size, names.length, '动作不得重复')
  const defaults = allGlobalDefaults()
  for (const rule of GLOBAL_ACTION_RULES) {
    const entry = defaults.find((d) => d.action === rule.action)
    assert.ok(entry, `${rule.action} 必须在 keybinds.ts 的默认键表里`)
    assert.equal(entry.category, rule.category, `${rule.action} 的分类`)
  }
})

test('分发表不含皮肤三条（leader 裁定：本票不做，等多皮肤库）', () => {
  const names = GLOBAL_ACTION_RULES.map((r) => r.action)
  for (const skin of ['randomSkin', 'previousSkin', 'nextSkin']) assert.equal(names.includes(skin), false, skin)
})

test('默认键：Alt+↑ 调大音量，Alt+Left/Right 切条，Ctrl+F4 静音，F12 截图，Ctrl+N 通知托盘，F1/F5/F3 与媒体键切歌', () => {
  const { calls, handlers } = recorder()
  const cases: Array<[PhysicalKey, PhysicalKey[], string]> = [
    ['arrowup', ['alt', 'arrowup'], 'increaseVolume'],
    ['arrowdown', ['alt', 'arrowdown'], 'decreaseVolume'],
    ['arrowleft', ['alt', 'arrowleft'], 'previousVolumeMeter'],
    ['arrowright', ['alt', 'arrowright'], 'nextVolumeMeter'],
    ['f4', ['control', 'f4'], 'toggleMute'],
    ['f12', ['f12'], 'takeScreenshot'],
    ['n', ['control', 'n'], 'toggleNotifications'],
    ['f1', ['f1'], 'musicPrev'],
    ['f5', ['f5'], 'musicNext'],
    ['f3', ['f3'], 'musicPlay'],
    ['mediatrackprevious', ['mediatrackprevious'], 'musicPrev'],
    ['mediaplaypause', ['mediaplaypause'], 'musicPlay'],
  ]
  for (const [physical, pressed, expected] of cases) {
    calls.length = 0
    assert.equal(dispatchGlobalKey(press(physical, pressed), ctxWith(), handlers), true, `${pressed.join('+')} 应被处理`)
    assert.deepEqual(calls, [expected], `${pressed.join('+')} 的动作`)
  }
})

test('改键：重绑音量加之后走新键，旧键不再分发（先重绑再按）', () => {
  const overrides = { [globalOverrideKey('audioControl', 'increaseVolume')]: [chord('control', 'arrowup')] } as GlobalShortcutOverrides
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('arrowup', ['alt', 'arrowup']), ctxWith(overrides), handlers), false, '旧键 Alt+↑ 不再命中')
  assert.deepEqual(calls, [])
  assert.equal(dispatchGlobalKey(press('arrowup', ['control', 'arrowup']), ctxWith(overrides), handlers), true, '新键 Ctrl+↑ 命中')
  assert.deepEqual(calls, ['increaseVolume'])
})

test('修饰键必须完全一致：多按一个 Shift 不命中（KeyCombinationMatchingMode.Modifiers）', () => {
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('arrowup', ['alt', 'shift', 'arrowup']), ctxWith(), handlers), false)
  assert.deepEqual(calls, [])
})

test('按键重复：音量增减照常分发；静音、切条、切歌、截图、通知一律不处理（OsuGame.cs:1592-1599）', () => {
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('arrowup', ['alt', 'arrowup'], { repeat: true }), ctxWith(), handlers), true)
  assert.equal(dispatchGlobalKey(press('f4', ['control', 'f4'], { repeat: true }), ctxWith(), handlers), false)
  assert.equal(dispatchGlobalKey(press('arrowright', ['alt', 'arrowright'], { repeat: true }), ctxWith(), handlers), false)
  assert.equal(dispatchGlobalKey(press('f5', ['f5'], { repeat: true }), ctxWith(), handlers), false)
  assert.equal(dispatchGlobalKey(press('f12', ['f12'], { repeat: true }), ctxWith(), handlers), false)
  assert.deepEqual(calls, ['increaseVolume'])
})

test('未就绪（intro 未完成）时什么都不分发（OsuGame.cs:1602）', () => {
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('arrowup', ['alt', 'arrowup']), ctxWith({}, false), handlers), false)
  assert.deepEqual(calls, [])
})

test('焦点在文本框里：文本框自己处理的键不分发（D181）；它不处理的修饰键组合照常分发', () => {
  // 把 Ctrl+N 之外的一个普通字母绑到通知托盘，专门验证文本框的让路。
  const overrides = { [globalOverrideKey('overlays', 'toggleNotifications')]: [chord('a')] } as GlobalShortcutOverrides
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('a', ['a'], { target: SEARCH_BOX }), ctxWith(overrides), handlers), false, '文本框会打字，不分发')
  assert.deepEqual(calls, [])
  assert.equal(dispatchGlobalKey(press('a', ['a']), ctxWith(overrides), handlers), true, '焦点在 body 时分发')
  assert.deepEqual(calls, ['toggleNotifications'])

  calls.length = 0
  assert.equal(dispatchGlobalKey(press('arrowup', ['alt', 'arrowup'], { target: SEARCH_BOX }), ctxWith(), handlers), true, '搜索框不处理 Alt+↑，照常分发')
  assert.deepEqual(calls, ['increaseVolume'])
})

test('处理函数返回 false 时继续往下找同一个键的动作（官方 KeyBindingContainer 逐个调用）', () => {
  const overrides = { [globalOverrideKey('general', 'takeScreenshot')]: [chord('control', 'n')] } as GlobalShortcutOverrides
  const { calls, handlers } = recorder((action) => action !== 'takeScreenshot')
  assert.equal(dispatchGlobalKey(press('n', ['control', 'n']), ctxWith(overrides), handlers), true)
  assert.deepEqual(calls, ['takeScreenshot', 'toggleNotifications'], 'general 先于 overlays')
})

test('没有处理函数的动作不处理，也不阻断后面的动作', () => {
  const overrides = { [globalOverrideKey('general', 'takeScreenshot')]: [chord('control', 'n')] } as GlobalShortcutOverrides
  const calls: string[] = []
  const handlers: Record<string, GlobalActionHandler> = {
    toggleNotifications: (action) => {
      calls.push(action)
      return true
    },
  }
  assert.equal(dispatchGlobalKey(press('n', ['control', 'n']), ctxWith(overrides), handlers), true)
  assert.deepEqual(calls, ['toggleNotifications'])
})

test('默认键里没有绑定的动作（toggleFpsDisplay 默认无键）不会因为空槽而误触发', () => {
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('f', ['f']), ctxWith(), handlers), false)
  assert.deepEqual(calls, [])
})
