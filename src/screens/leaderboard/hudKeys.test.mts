// 40 / 48j：游玩里由 HUD 接的三个全局键。官方 `HUDOverlay.OnPressed` / `OnReleased`（`HUDOverlay.cs:389-434`，`pinned-b11b274d`）：
//   - `ToggleInGameInterface`（缺省 Shift+Tab，`GlobalActionContainer.cs:179`）轮换设置 `HUDVisibilityMode`（48j）；
//   - `ToggleInGameLeaderboard`（缺省 Tab，`GlobalActionContainer.cs:180`）翻转设置 `GameplayLeaderboard`；
//   - `HoldForHUD`（缺省单按 Control，`:182`）按住为真、松开为假，按住时整份 HUD 显示、排行榜展开。
// 期望值手写：缺省键位、修饰键精确相等（`GlobalActionContainer.cs:22`）、改键即时生效。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hudKeyActionFor, releasesHoldForHud } from './hudKeys.ts'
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
