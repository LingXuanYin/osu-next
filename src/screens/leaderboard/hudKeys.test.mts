// 40：游玩里两个影响排行榜的全局键。官方 `HUDOverlay.OnPressed` / `OnReleased`（`HUDOverlay.cs:405-440`，`pinned-b11b274d`）：
//   - `ToggleInGameLeaderboard`（缺省 Tab，`GlobalActionContainer.cs:180`）翻转设置 `GameplayLeaderboard`；
//   - `HoldForHUD`（缺省单按 Control）按住为真、松开为假，按住时排行榜展开。
// 期望值手写：缺省键位、修饰键精确相等（`GlobalActionContainer.cs:22`）、改键即时生效。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hudKeyActionFor, releasesHoldForHud } from './hudKeys.ts'
import { chord, globalOverrideKey } from '../../settings/keybinds.ts'

test('Tab 是切换排行榜；Control 单按是按住显示 HUD', () => {
  assert.equal(hudKeyActionFor('tab', new Set(['tab']), {}), 'toggleInGameLeaderboard')
  assert.equal(hudKeyActionFor('control', new Set(['control']), {}), 'holdForHud')
})

test('修饰键必须精确相等：Shift+Tab（切换游戏内界面）、Ctrl+Tab 都不是切换排行榜；别的键什么也不是', () => {
  assert.equal(hudKeyActionFor('tab', new Set(['tab', 'shift']), {}), null)
  assert.equal(hudKeyActionFor('tab', new Set(['tab', 'control']), {}), null)
  assert.equal(hudKeyActionFor('h', new Set(['h']), {}), null)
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
