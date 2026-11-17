// 40 / 48j：游玩里由 HUD 接的三个全局键。官方 `HUDOverlay.OnPressed` / `OnReleased`（`HUDOverlay.cs:389-434`，`pinned-b11b274d`）：
//   - `ToggleInGameInterface`（缺省 Shift+Tab，`GlobalActionContainer.cs:179`）轮换设置 `HUDVisibilityMode`（48j）；
//   - `ToggleInGameLeaderboard`（缺省 Tab，`GlobalActionContainer.cs:180`）翻转设置 `GameplayLeaderboard`；
//   - `HoldForHUD`（缺省单按 Control，`:182`）按住为真、松开为假，按住时整份 HUD 显示、排行榜展开。
// 期望值手写：缺省键位、修饰键精确相等（`GlobalActionContainer.cs:22`）、改键即时生效。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hudKeyActionFor, hudKeyOutcome, releasesHoldForHud, type HudKeyContext } from './hudKeys.ts'
import { chord, globalOverrideKey } from '../../settings/keybinds.ts'

test('Tab 是切换排行榜；Control 单按是按住显示 HUD', () => {
  assert.equal(hudKeyActionFor('tab', new Set(['tab']), {}), 'toggleInGameLeaderboard')
  assert.equal(hudKeyActionFor('control', new Set(['control']), {}), 'holdForHud')
})

test('修饰键必须精确相等：Ctrl+Tab 不是切换排行榜；别的键什么也不是', () => {
  assert.equal(hudKeyActionFor('tab', new Set(['tab', 'control']), {}), null)
  assert.equal(hudKeyActionFor('h', new Set(['h']), {}), null)
})

// 48j：`ToggleInGameInterface`（缺省 Shift+Tab，`GlobalActionContainer.cs:179`）也由 `HUDOverlay.OnPressed` 接（`HUDOverlay.cs:400-416`）。
test('Shift+Tab 是切换游戏内界面，不是切换排行榜；Ctrl+Shift+Tab 什么也不是', () => {
  assert.equal(hudKeyActionFor('tab', new Set(['tab', 'shift']), {}), 'toggleInGameInterface')
  assert.equal(hudKeyActionFor('tab', new Set(['tab', 'shift', 'control']), {}), null)
})

test('改键即时生效：把切换游戏内界面改绑到 I 后，Shift+Tab 不再是它，I 是', () => {
  const overrides = { [globalOverrideKey('inGame', 'toggleInGameInterface')]: [chord('i')] }
  assert.equal(hudKeyActionFor('i', new Set(['i']), overrides), 'toggleInGameInterface')
  assert.equal(hudKeyActionFor('tab', new Set(['tab', 'shift']), overrides), null)
})

test('改键即时生效：把切换排行榜改绑到 L 后，Tab 不再是它，L 是', () => {
  const overrides = { [globalOverrideKey('inGame', 'toggleInGameLeaderboard')]: [chord('l')] }
  assert.equal(hudKeyActionFor('l', new Set(['l']), overrides), 'toggleInGameLeaderboard')
  assert.equal(hudKeyActionFor('tab', new Set(['tab']), overrides), null)
})

test('松开按住键（默认 Control）就算松开；松开别的键不算', () => {
  assert.equal(releasesHoldForHud('control', {}), true)
  assert.equal(releasesHoldForHud('tab', {}), false)
})

// 106：官方 `HUDOverlay.OnPressed`（`HUDOverlay.cs:389-424`）不看暂停层 / 失败层；`GameplayMenuOverlay.OnPressed`（`:209-231`）只吃 上 / 下 / 确认 / 返回。
// 没有处理者的键官方什么也不做，所以改走之后空出来的 Tab / Shift+Tab 不能让浏览器挪焦点（焦点离开页面会触发窗口失焦而暂停）。
const PLAYING: HudKeyContext = { metaKey: false, repeat: false, loading: false, menuShown: false }
const MENU: HudKeyContext = { ...PLAYING, menuShown: true }

// 菜单露出时 Tab / Shift+Tab 还要给菜单的键盘焦点循环（21b-1 裁定 g、C-11），所以动作执行、按键不吃；没有菜单时吃。
test('106：暂停层 / 失败层露出时，Shift+Tab 与 Tab 照样执行（不吃按键，留给菜单的焦点循环）；没有菜单时吃掉', () => {
  const shiftTab = new Set(['tab', 'shift'])
  assert.deepEqual(hudKeyOutcome('tab', shiftTab, {}, MENU), { act: 'toggleInGameInterface', preventDefault: false })
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab']), {}, MENU), { act: 'toggleInGameLeaderboard', preventDefault: false })
  assert.deepEqual(hudKeyOutcome('tab', shiftTab, {}, PLAYING), { act: 'toggleInGameInterface', preventDefault: true })
  assert.deepEqual(hudKeyOutcome('control', new Set(['control']), {}, MENU), { act: 'holdForHud', preventDefault: false })
})

test('106：自动重复不再执行，但绑定了的键照样吃掉；加载中与 Meta 一概不管', () => {
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab']), {}, { ...PLAYING, repeat: true }), { act: null, preventDefault: true })
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab']), {}, { ...MENU, repeat: true }), { act: null, preventDefault: false })
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab']), {}, { ...PLAYING, loading: true }), { act: null, preventDefault: false })
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab']), {}, { ...PLAYING, metaKey: true }), { act: null, preventDefault: false })
})

test('106：把两个动作都改走后，播放中没人处理的 Tab / Shift+Tab 要吃掉浏览器的焦点移动', () => {
  const overrides = {
    [globalOverrideKey('inGame', 'toggleInGameInterface')]: [chord('f8')],
    [globalOverrideKey('inGame', 'toggleInGameLeaderboard')]: [chord('l')],
  }
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab']), overrides, PLAYING), { act: null, preventDefault: true })
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab', 'shift']), overrides, PLAYING), { act: null, preventDefault: true })
  assert.deepEqual(hudKeyOutcome('f8', new Set(['f8']), overrides, PLAYING), { act: 'toggleInGameInterface', preventDefault: true })
})

test('106：菜单露出时没人处理的 Tab 留给菜单的焦点循环；Ctrl / Alt+Tab 是浏览器与系统的；别的键不管', () => {
  const overrides = { [globalOverrideKey('inGame', 'toggleInGameLeaderboard')]: [chord('l')] }
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab']), overrides, MENU), { act: null, preventDefault: false })
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab', 'control']), overrides, PLAYING), { act: null, preventDefault: false })
  assert.deepEqual(hudKeyOutcome('tab', new Set(['tab', 'alt']), overrides, PLAYING), { act: null, preventDefault: false })
  assert.deepEqual(hudKeyOutcome('h', new Set(['h']), overrides, PLAYING), { act: null, preventDefault: false })
})
