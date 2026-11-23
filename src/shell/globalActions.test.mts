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
function press(physical: PhysicalKey, pressed: readonly PhysicalKey[], opts: { repeat?: boolean; target?: GlobalKeyEvent['target']; handledLocally?: boolean } = {}): GlobalKeyEvent {
  const mods = { ctrl: pressed.includes('control'), alt: pressed.includes('alt'), shift: pressed.includes('shift') }
  return {
    target: opts.target ?? null,
    key: keyOf(physical, mods),
    physicalKey: physical,
    repeat: opts.repeat ?? false,
    pressedKeys: new Set(pressed),
    handledLocally: opts.handledLocally ?? false,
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

test('分发表：每个动作一条、不重复；改键表里的动作都在默认键表里登记过（分类一致）；框架动作的键写死不进改键表', () => {
  const names = GLOBAL_ACTION_RULES.map((r) => r.action)
  assert.equal(new Set(names).size, names.length, '动作不得重复')
  const defaults = allGlobalDefaults()
  for (const rule of GLOBAL_ACTION_RULES) {
    const entry = defaults.find((d) => d.action === rule.action)
    if (rule.category === 'framework') {
      assert.equal(entry, undefined, `${rule.action} 是框架动作，不在改键表里`)
      continue
    }
    assert.ok(entry, `${rule.action} 必须在 keybinds.ts 的默认键表里`)
    assert.equal(entry.category, rule.category, `${rule.action} 的分类`)
  }
})

test('分发顺序：框架动作最先（FrameworkActionContainer.Prioritised），然后 general → audioControl → overlays（GlobalActionContainer.cs:35-45）', () => {
  const order = ['framework', 'general', 'audioControl', 'overlays']
  const categories = GLOBAL_ACTION_RULES.map((r) => order.indexOf(r.category))
  assert.deepEqual(categories, [...categories].sort((a, b) => a - b))
})

test('分发表含皮肤三条（39l，官方 OsuGame.cs:1636-1657）：general 分类、在 intro 门之后、不允许按键重复', () => {
  for (const skin of ['randomSkin', 'previousSkin', 'nextSkin']) {
    const rule = GLOBAL_ACTION_RULES.find((r) => r.action === skin)
    assert.ok(rule, `${skin} 在分发表里`)
    assert.deepEqual({ category: rule.category, allowRepeat: rule.allowRepeat, needsReady: rule.needsReady }, { category: 'general', allowRepeat: false, needsReady: true }, skin)
  }
})

test('皮肤三键：默认 Ctrl+Shift+R 随机、Ctrl+Shift+E 上一个、Ctrl+Shift+T 下一个（GlobalActionContainer.cs:107-109）；按键重复与 intro 未完成都不处理', () => {
  const { calls, handlers } = recorder()
  const cases: Array<[PhysicalKey, string]> = [
    ['r', 'randomSkin'],
    ['e', 'previousSkin'],
    ['t', 'nextSkin'],
  ]
  for (const [physical, expected] of cases) {
    calls.length = 0
    assert.equal(dispatchGlobalKey(press(physical, ['control', 'shift', physical]), ctxWith(), handlers), true, `Ctrl+Shift+${physical}`)
    assert.deepEqual(calls, [expected])
    assert.equal(dispatchGlobalKey(press(physical, ['control', 'shift', physical], { repeat: true }), ctxWith(), handlers), false, '按键重复不处理')
    assert.equal(dispatchGlobalKey(press(physical, ['control', 'shift', physical]), ctxWith({}, false), handlers), false, 'intro 未完成不处理')
  }
})

test('点唱机热键 toggleNowPlaying（P2-47，官方 ToolbarMusicButton.cs:30 的 Hotkey）：overlays 分类、默认 F6、不过 intro 门、不允许按键重复、可改键', () => {
  const rule = GLOBAL_ACTION_RULES.find((r) => r.action === 'toggleNowPlaying')
  assert.ok(rule, 'toggleNowPlaying 在分发表里')
  assert.deepEqual({ category: rule.category, allowRepeat: rule.allowRepeat, needsReady: rule.needsReady }, { category: 'overlays', allowRepeat: false, needsReady: false })
  const overrides = { [globalOverrideKey('overlays', 'toggleNowPlaying')]: [chord('control', 'p')] } as GlobalShortcutOverrides
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('f6', ['f6']), ctxWith(overrides), handlers), false, '旧键 F6 不再命中')
  assert.equal(dispatchGlobalKey(press('p', ['control', 'p']), ctxWith(overrides), handlers), true, '新键 Ctrl+P 命中')
  assert.deepEqual(calls, ['toggleNowPlaying'])
})

test('皮肤三键改键：重绑下一个之后走新键，旧键不再分发（先重绑再按）', () => {
  const overrides = { [globalOverrideKey('general', 'nextSkin')]: [chord('control', 'shift', 'n')] } as GlobalShortcutOverrides
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('t', ['control', 'shift', 't']), ctxWith(overrides), handlers), false, '旧键 Ctrl+Shift+T 不再命中')
  assert.deepEqual(calls, [])
  assert.equal(dispatchGlobalKey(press('n', ['control', 'shift', 'n']), ctxWith(overrides), handlers), true, '新键 Ctrl+Shift+N 命中')
  assert.deepEqual(calls, ['nextSkin'])
})

test('默认键：Alt+↑ 调大音量，Alt+Left/Right 切条，Ctrl+F4 静音，F6 点唱机，Ctrl+N 通知托盘，F1/F5/F3 与媒体键切歌', () => {
  const { calls, handlers } = recorder()
  const cases: Array<[PhysicalKey, PhysicalKey[], string]> = [
    ['arrowup', ['alt', 'arrowup'], 'increaseVolume'],
    ['arrowdown', ['alt', 'arrowdown'], 'decreaseVolume'],
    ['arrowleft', ['alt', 'arrowleft'], 'previousVolumeMeter'],
    ['arrowright', ['alt', 'arrowright'], 'nextVolumeMeter'],
    ['f4', ['control', 'f4'], 'toggleMute'],
    ['f6', ['f6'], 'toggleNowPlaying'],
    ['t', ['control', 't'], 'toggleToolbar'],
    ['o', ['control', 'o'], 'toggleSettings'],
    ['f10', ['f10'], 'toggleGameplayMouseButtons'],
    ['f7', ['control', 'f7'], 'cycleFrameSync'],
    ['f11', ['control', 'f11'], 'cycleFrameStatistics'],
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

test('按键重复：音量增减照常分发；静音、切条、切歌、点唱机、通知一律不处理（OsuGame.cs:1592-1599）', () => {
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('arrowup', ['alt', 'arrowup'], { repeat: true }), ctxWith(), handlers), true)
  assert.equal(dispatchGlobalKey(press('f4', ['control', 'f4'], { repeat: true }), ctxWith(), handlers), false)
  assert.equal(dispatchGlobalKey(press('arrowright', ['alt', 'arrowright'], { repeat: true }), ctxWith(), handlers), false)
  assert.equal(dispatchGlobalKey(press('f5', ['f5'], { repeat: true }), ctxWith(), handlers), false)
  assert.equal(dispatchGlobalKey(press('f6', ['f6'], { repeat: true }), ctxWith(), handlers), false)
  assert.deepEqual(calls, ['increaseVolume'])
})

test('未就绪（intro 未完成）：只挡 OsuGame.OnPressed 里 `introScreen == null` 之后的动作；音量增减在它之前，照常（OsuGame.cs:1592-1602）', () => {
  const { calls, handlers } = recorder()
  assert.equal(dispatchGlobalKey(press('arrowup', ['alt', 'arrowup']), ctxWith({}, false), handlers), true, 'Alt+↑ 在 intro 门之前')
  assert.equal(dispatchGlobalKey(press('arrowdown', ['alt', 'arrowdown']), ctxWith({}, false), handlers), true)
  assert.deepEqual(calls, ['increaseVolume', 'decreaseVolume'])
  calls.length = 0
  for (const [physical, pressed] of [
    ['f4', ['control', 'f4']],
    ['arrowleft', ['alt', 'arrowleft']],
    ['arrowright', ['alt', 'arrowright']],
    ['f10', ['f10']],
  ] as Array<[PhysicalKey, PhysicalKey[]]>) {
    assert.equal(dispatchGlobalKey(press(physical, pressed), ctxWith({}, false), handlers), false, `${pressed.join('+')} 在 intro 门之后，未就绪不处理`)
  }
  assert.deepEqual(calls, [])
})

test('Ctrl+F11（框架 CycleFrameStatistics）：键写死、精确匹配，改键表覆盖碰不到它；Ctrl+Shift+F11、Ctrl+Alt+F11 不命中；未就绪（intro）时也处理', () => {
  const { calls, handlers } = recorder()
  const overrides = { [globalOverrideKey('general', 'toggleToolbar')]: [chord('control', 'f11')] } as GlobalShortcutOverrides
  assert.equal(dispatchGlobalKey(press('f11', ['control', 'f11']), ctxWith(overrides), handlers), true)
  assert.deepEqual(calls, ['cycleFrameStatistics'], '框架动作先于改键表里的动作，处理了就不再往下')
  calls.length = 0
  assert.equal(dispatchGlobalKey(press('f11', ['control', 'shift', 'f11']), ctxWith(), handlers), false)
  assert.equal(dispatchGlobalKey(press('f11', ['control', 'alt', 'f11']), ctxWith(), handlers), false)
  assert.deepEqual(calls, [])
  assert.equal(dispatchGlobalKey(press('f11', ['control', 'f11']), ctxWith({}, false), handlers), true, '框架热键不等 intro 门')
  assert.deepEqual(calls, ['cycleFrameStatistics'])
})

test('未就绪时：工具栏按钮的热键（含 F6 点唱机）、音乐热键、框架热键不归 OsuGame.OnPressed 的 intro 门管（它们在别的处理器里）', () => {
  const { calls, handlers } = recorder()
  for (const [physical, pressed] of [
    ['f6', ['f6']],
    ['f5', ['f5']],
    ['f7', ['control', 'f7']],
  ] as Array<[PhysicalKey, PhysicalKey[]]>) {
    assert.equal(dispatchGlobalKey(press(physical, pressed), ctxWith({}, false), handlers), true, pressed.join('+'))
  }
  assert.deepEqual(calls, ['toggleNowPlaying', 'musicNext', 'cycleFrameSync'])
})

test('Ctrl+F7（框架 CycleFrameSync）键写死：改键表里的覆盖碰不到它；Ctrl+Alt+F7（CycleExecutionMode）不命中', () => {
  const { calls, handlers } = recorder()
  const overrides = { [globalOverrideKey('general', 'toggleToolbar')]: [chord('control', 'f7')] } as GlobalShortcutOverrides
  assert.equal(dispatchGlobalKey(press('f7', ['control', 'f7']), ctxWith(overrides), handlers), true)
  assert.deepEqual(calls, ['cycleFrameSync'], '框架动作先于改键表里的动作，处理了就不再往下')
  calls.length = 0
  assert.equal(dispatchGlobalKey(press('f7', ['control', 'alt', 'f7']), ctxWith(), handlers), false)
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

test('屏幕已经处理了的键（选歌页 F1 开 Mods、F3 开 Options）：audioControl 与 overlays 不再分发；general 与框架热键照常（GlobalActionContainer.cs:35-45 排序 + 框架 KeyBindingContainer.cs:292-294 处理了就停）', () => {
  const { calls, handlers } = recorder()
  // 官方 songSelect 类排在 audioControl 之前：选歌页收了 F1（ToggleModSelection），MusicPrev 不再触发。
  assert.equal(dispatchGlobalKey(press('f1', ['f1'], { handledLocally: true }), ctxWith(), handlers), false, 'F1 已被选歌页处理')
  assert.equal(dispatchGlobalKey(press('f3', ['f3'], { handledLocally: true }), ctxWith(), handlers), false, 'F3 已被选歌页处理')
  assert.equal(dispatchGlobalKey(press('n', ['control', 'n'], { handledLocally: true }), ctxWith(), handlers), false, 'overlays 排在最后')
  assert.deepEqual(calls, [])
  // general 与框架热键排在屏幕的键之前（`globalKeyBindings` 是 Concat 的第一段；框架容器 Prioritised），不受屏幕是否处理影响。
  assert.equal(dispatchGlobalKey(press('t', ['control', 't'], { handledLocally: true }), ctxWith(), handlers), true)
  assert.equal(dispatchGlobalKey(press('f7', ['control', 'f7'], { handledLocally: true }), ctxWith(), handlers), true)
  assert.deepEqual(calls, ['toggleToolbar', 'cycleFrameSync'])
  // 对照：屏幕没处理（Mods 浮层开着时的 F3、壳层浮层开着时的 F1）⇒ 照常落到音乐热键。
  calls.length = 0
  assert.equal(dispatchGlobalKey(press('f1', ['f1']), ctxWith(), handlers), true)
  assert.deepEqual(calls, ['musicPrev'])
})

test('处理函数返回 false 时继续往下找同一个键的动作（官方 KeyBindingContainer 逐个调用）', () => {
  const overrides = { [globalOverrideKey('general', 'toggleToolbar')]: [chord('control', 'n')] } as GlobalShortcutOverrides
  const { calls, handlers } = recorder((action) => action !== 'toggleToolbar')
  assert.equal(dispatchGlobalKey(press('n', ['control', 'n']), ctxWith(overrides), handlers), true)
  assert.deepEqual(calls, ['toggleToolbar', 'toggleNotifications'], 'general 先于 overlays')
})

test('没有处理函数的动作不处理，也不阻断后面的动作', () => {
  const overrides = { [globalOverrideKey('general', 'toggleToolbar')]: [chord('control', 'n')] } as GlobalShortcutOverrides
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
