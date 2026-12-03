// 05b 号票：`mainMenuState.ts` 的 `node --test` 单测——两态迁移、闲置收起的 6000ms 边界
// （票面验收条件 2）、方向键索引环绕。全部用注入的 `nowMs` 假时钟，不真等。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  activateLogo,
  checkIdleCollapse,
  collapseMenu,
  IDLE_COLLAPSE_MS,
  INITIAL_MENU_STATE,
  initialMenuState,
  nextButtonIndex,
  recordInteraction,
  topLevelHotkey,
  enterPlay,
  returnToLogo,
  logoAction,
  menuButtons,
  buttonVisualState,
  type MenuStateMachine,
} from './mainMenuState.ts'

// 49x：官方 `MainMenu.LogoArriving(logo, resuming)`（`MainMenu.cs:289-291`）：`resuming` 时 `Buttons.State = TopLevel`；第一次到达（Intro 之后，`OnEntering`）不是 resuming，按钮系统停在 Initial。
test('initialMenuState：第一次到达是 INITIAL_MENU_STATE（同一个引用）；返回（resuming）是 topLevel，闲置计时从到达这一刻起算', () => {
  assert.equal(initialMenuState(false, 999), INITIAL_MENU_STATE)
  const resumed = initialMenuState(true, 1234)
  assert.equal(resumed.stage, 'topLevel')
  assert.equal(resumed.lastInteractionMs, 1234)
})

test('initialMenuState：返回后的 topLevel 照常 6000 ms 闲置收起（到达 + 5999 不收，+ 6000 收）', () => {
  const resumed = initialMenuState(true, 1000)
  assert.equal(checkIdleCollapse(resumed, 1000 + IDLE_COLLAPSE_MS - 1, false), resumed)
  assert.equal(checkIdleCollapse(resumed, 1000 + IDLE_COLLAPSE_MS, false).stage, 'initial')
})

test('activateLogo：initial 调用一次展开为 topLevel 并更新 lastInteractionMs', () => {
  const expanded = activateLogo(INITIAL_MENU_STATE, 1234)
  assert.equal(expanded.stage, 'topLevel')
  assert.equal(expanded.lastInteractionMs, 1234)
})

// 修复轮 1（leader 裁定 2026-09-23 item 1）：官方 onOsuLogo() 的 TopLevel 分支是
// `buttonsTopLevel.First().TriggerClick()`（触发 Play，见 mainMenuState.ts 头注释的完整引用），
// 不是收起——stage 必须原地保持 topLevel，只更新 lastInteractionMs。是否触发 Play 由调用方
// （MainMenu.svelte）决定，本函数只负责这条状态迁移本身。
test('activateLogo：topLevel 再次调用——stage 保持 topLevel（不收起），仅更新 lastInteractionMs', () => {
  const expanded = activateLogo(INITIAL_MENU_STATE, 1234)
  const again = activateLogo(expanded, 5678)
  assert.equal(again.stage, 'topLevel')
  assert.equal(again.lastInteractionMs, 5678)
})

test('collapseMenu：topLevel 调用收起为 initial；initial 调用是空操作且返回同一引用', () => {
  const expanded: MenuStateMachine = { stage: 'topLevel', lastInteractionMs: 100 }
  const collapsed = collapseMenu(expanded, 200)
  assert.equal(collapsed.stage, 'initial')
  assert.equal(collapsed.lastInteractionMs, 200)

  const initial: MenuStateMachine = { stage: 'initial', lastInteractionMs: 300 }
  const unchanged = collapseMenu(initial, 999)
  assert.strictEqual(unchanged, initial) // 同一引用，没有产生新对象
  assert.equal(unchanged.stage, 'initial')
})

test('checkIdleCollapse 边界：5999ms 仍展开，6000ms（阈值）与 6001ms 收起', () => {
  assert.equal(IDLE_COLLAPSE_MS, 6000)

  const expanded: MenuStateMachine = { stage: 'topLevel', lastInteractionMs: 0 }
  assert.equal(checkIdleCollapse(expanded, 5999, false).stage, 'topLevel')
  assert.equal(checkIdleCollapse(expanded, 6000, false).stage, 'initial')
  assert.equal(checkIdleCollapse(expanded, 6001, false).stage, 'initial')
})

test('checkIdleCollapse：有焦点控件时闲置判定被挂起，远超阈值也不收起', () => {
  const expanded: MenuStateMachine = { stage: 'topLevel', lastInteractionMs: 0 }
  assert.equal(checkIdleCollapse(expanded, 100000, true).stage, 'topLevel')
})

test('checkIdleCollapse：initial 态调用不受影响，不论 nowMs 多大都仍是 initial', () => {
  const initial: MenuStateMachine = { stage: 'initial', lastInteractionMs: 0 }
  assert.equal(checkIdleCollapse(initial, 100000, false).stage, 'initial')
  assert.equal(checkIdleCollapse(initial, 100000, true).stage, 'initial')
})

test('recordInteraction：只更新时间戳，stage 保持不变', () => {
  const expanded: MenuStateMachine = { stage: 'topLevel', lastInteractionMs: 0 }
  const afterTop = recordInteraction(expanded, 4321)
  assert.equal(afterTop.stage, 'topLevel')
  assert.equal(afterTop.lastInteractionMs, 4321)

  const initial: MenuStateMachine = { stage: 'initial', lastInteractionMs: 10 }
  const afterInitial = recordInteraction(initial, 5000)
  assert.equal(afterInitial.stage, 'initial')
  assert.equal(afterInitial.lastInteractionMs, 5000)
})

test('nextButtonIndex：count=2 时双向环绕（含负数取模规整）', () => {
  assert.equal(nextButtonIndex(0, 1, 2), 1)
  assert.equal(nextButtonIndex(1, 1, 2), 0)
  assert.equal(nextButtonIndex(0, -1, 2), 1)
  assert.equal(nextButtonIndex(1, -1, 2), 0)
})

test('nextButtonIndex：count=0 时防御性返回 0，不抛异常', () => {
  assert.equal(nextButtonIndex(0, 1, 0), 0)
  assert.equal(nextButtonIndex(0, -1, 0), 0)
})

// 117（A-12）：展开态按钮的字母热键（官方 `ButtonSystem.cs:112` 设置 `Key.O, Key.S`；`:178` 开始游玩 `Key.P, Key.M, Key.L`；
// `MainMenuButton.OnKeyDown`（`MainMenuButton.cs:269-280`）排除 Repeat 与 Ctrl / Shift / Alt / Super，命中 TriggerKeys 就触发，
// 且只在按钮是 Expanded 时收得到（`:296`）。按物理键位（`KeyboardEvent.code`）判，与输入法、键盘布局无关。
test('topLevelHotkey：P / M / L → 开始游玩，O / S → 设置；带修饰键、连发、Initial 态、别的键都不算', () => {
  const key = (code: string, extra: Partial<{ repeat: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({
    code,
    repeat: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...extra,
  })
  for (const c of ['KeyP', 'KeyM', 'KeyL']) assert.equal(topLevelHotkey('topLevel', key(c)), 'play', c)
  for (const c of ['KeyO', 'KeyS']) assert.equal(topLevelHotkey('topLevel', key(c)), 'settings', c)
  assert.equal(topLevelHotkey('topLevel', key('KeyQ')), null, '别的字母')
  assert.equal(topLevelHotkey('topLevel', key('Enter')), null, 'Enter 交给按钮自己')
  assert.equal(topLevelHotkey('initial', key('KeyP')), null, 'Initial 态按钮没展开（任意键展开走另一条路）')
  assert.equal(topLevelHotkey('topLevel', key('KeyP', { repeat: true })), null, '连发')
  assert.equal(topLevelHotkey('topLevel', key('KeyP', { ctrlKey: true })), null, 'Ctrl')
  assert.equal(topLevelHotkey('topLevel', key('KeyO', { shiftKey: true })), null, 'Shift')
  assert.equal(topLevelHotkey('topLevel', key('KeyS', { altKey: true })), null, 'Alt')
  assert.equal(topLevelHotkey('topLevel', key('KeyP', { metaKey: true })), null, 'Super')
})

// #87：Play 子菜单（官方 `ButtonSystemState.Play`，`ButtonSystem.cs:152-159`、`:178-182`）。迁移逐条照方案 §3.1 的迁移表。
const hk = (code: string) => ({ code, repeat: false, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false })
const at = (stage: 'initial' | 'topLevel' | 'play', ms = 0): MenuStateMachine => ({ stage, lastInteractionMs: ms })

test('#87 logo / Enter / Space：initial → 展开；topLevel → 触发 Play（进 play 态）；play → 触发 Solo（`ButtonSystem.cs:390-407`）', () => {
  assert.equal(logoAction('initial'), 'expand')
  assert.equal(logoAction('topLevel'), 'play')
  assert.equal(logoAction('play'), 'solo')
})

test('#87 enterPlay：topLevel → play 并记活跃；initial 与 play 是空操作（同一引用）', () => {
  const next = enterPlay(at('topLevel', 1), 50)
  assert.deepEqual(next, { stage: 'play', lastInteractionMs: 50 })
  const initial = at('initial')
  assert.equal(enterPlay(initial, 50), initial)
  const play = at('play')
  assert.equal(enterPlay(play, 50), play)
})

test('#87 collapseMenu（Back / Esc，官方 `goBack`，`ButtonSystem.cs:357-375`）：play → topLevel，topLevel → initial，initial 空操作', () => {
  assert.deepEqual(collapseMenu(at('play'), 9), { stage: 'topLevel', lastInteractionMs: 9 })
  assert.deepEqual(collapseMenu(at('topLevel'), 9), { stage: 'initial', lastInteractionMs: 9 })
  const initial = at('initial')
  assert.equal(collapseMenu(initial, 9), initial)
})

test('#87 returnToLogo：任何展开态直接回 initial（首次运行向导前的 `ReturnToOsuLogo`）', () => {
  assert.equal(returnToLogo(at('play'), 3).stage, 'initial')
  assert.equal(returnToLogo(at('topLevel'), 3).stage, 'initial')
  const initial = at('initial')
  assert.equal(returnToLogo(initial, 3), initial)
})

test('#87 闲置：play 态闲置 6000 ms 直接回 initial（官方 `:270-277` 从任何非 Exit / EnteringMode 态回 Initial）', () => {
  assert.equal(checkIdleCollapse(at('play', 0), IDLE_COLLAPSE_MS - 1, false).stage, 'play')
  assert.equal(checkIdleCollapse(at('play', 0), IDLE_COLLAPSE_MS, false).stage, 'initial')
  assert.equal(checkIdleCollapse(at('play', 0), IDLE_COLLAPSE_MS * 3, true).stage, 'play', '有焦点控件时挂起')
})

test('#87 热键：play 态 P → solo、R → roam；O / S / M / L 在 play 态无效（设置与开始游玩已 Exploded，不接输入，`MainMenuButton.cs:296`）', () => {
  assert.equal(topLevelHotkey('play', hk('KeyP')), 'solo')
  assert.equal(topLevelHotkey('play', hk('KeyR')), 'roam')
  for (const c of ['KeyO', 'KeyS', 'KeyM', 'KeyL']) assert.equal(topLevelHotkey('play', hk(c)), null, c)
  assert.equal(topLevelHotkey('topLevel', hk('KeyR')), null, 'topLevel 态没有 roam')
})

test('#87 方向键的按钮集合：topLevel 是 [设置, 开始游玩]，play 是 [返回, Solo, Roam]（三个），initial 没有', () => {
  assert.deepEqual(menuButtons('topLevel'), ['settings', 'play'])
  assert.deepEqual(menuButtons('play'), ['back', 'solo', 'roam'])
  assert.deepEqual(menuButtons('initial'), [])
  assert.equal(nextButtonIndex(2, 1, menuButtons('play').length), 0)
  assert.equal(nextButtonIndex(0, -1, menuButtons('play').length), 2)
})

test('#87 按钮的三种状态（官方 `MainMenuButton.UpdateState`，`MainMenuButton.cs:377-400`）：区间内 Expanded，低于区间 Contracted，高于区间 Exploded；initial 全 Contracted', () => {
  for (const k of ['settings', 'back', 'play', 'solo', 'roam'] as const) assert.equal(buttonVisualState(k, 'initial'), 'contracted', k)
  assert.equal(buttonVisualState('settings', 'topLevel'), 'expanded')
  assert.equal(buttonVisualState('play', 'topLevel'), 'expanded')
  for (const k of ['back', 'solo', 'roam'] as const) assert.equal(buttonVisualState(k, 'topLevel'), 'contracted', k)
  assert.equal(buttonVisualState('settings', 'play'), 'exploded')
  assert.equal(buttonVisualState('play', 'play'), 'exploded')
  for (const k of ['back', 'solo', 'roam'] as const) assert.equal(buttonVisualState(k, 'play'), 'expanded', k)
})
