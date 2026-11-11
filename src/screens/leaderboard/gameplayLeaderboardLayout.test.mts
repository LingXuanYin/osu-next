// 40：游玩内实时排行榜的显隐、展开与版式。数字都是从官方 `DrawableGameplayLeaderboard.cs` / `DrawableGameplayLeaderboardScore.cs`
// （`pinned-b11b274d`）的常量手算出来的字面值：行高 38、行距 2.5、斜切宽 38 × 0.2 = 7.6、弹性宽度余量 10、流布局 X 偏移 7.6 + 10 = 17.6、
// 列表宽 260 + 17.6 = 277.6、高 300；左层 38 + 19 = 57（扩展 +20 = 77）；展开时右层宽 = 行宽 − 77 − 19。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leaderboardExpanded, leaderboardGeometry, leaderboardScroll, leaderboardVisible, panelGeometry, rowAppearance, rowTopUnits } from './gameplayLeaderboardLayout.ts'

test('可见性：设置值开，或 AlwaysShown；设置关且没有 AlwaysShown 就不显示', () => {
  assert.equal(leaderboardVisible({ settingOn: true, alwaysShown: false }), true)
  assert.equal(leaderboardVisible({ settingOn: false, alwaysShown: false }), false)
  assert.equal(leaderboardVisible({ settingOn: false, alwaysShown: true }), true)
})

test('展开：不折叠 || 不在 Playing 态 || 按住显示 HUD；游玩中默认折叠', () => {
  assert.equal(leaderboardExpanded({ collapseDuringGameplay: true, playingState: 'playing', holdingForHud: false }), false)
  assert.equal(leaderboardExpanded({ collapseDuringGameplay: true, playingState: 'playing', holdingForHud: true }), true)
  assert.equal(leaderboardExpanded({ collapseDuringGameplay: true, playingState: 'break', holdingForHud: false }), true)
  assert.equal(leaderboardExpanded({ collapseDuringGameplay: true, playingState: 'notPlaying', holdingForHud: false }), true)
  assert.equal(leaderboardExpanded({ collapseDuringGameplay: false, playingState: 'playing', holdingForHud: false }), true)
})

test('整块的尺寸与行位置', () => {
  const g = leaderboardGeometry()
  assert.equal(g.width, 277.6)
  assert.equal(g.height, 300)
  assert.equal(g.flowX, 17.6)
  assert.equal(g.rowHeight, 38)
  assert.equal(rowTopUnits(0), 0)
  assert.equal(rowTopUnits(1), 40.5)
  assert.equal(rowTopUnits(3), 121.5)
})

test('行的外观：第 1 名无论是不是本局都取第一名的角色并且加宽；本局其余名次取本局角色并加宽；别的行是默认角色、不加宽', () => {
  assert.deepEqual(rowAppearance({ position: 1, tracked: true }), { role: 'first', extended: true })
  assert.deepEqual(rowAppearance({ position: 1, tracked: false }), { role: 'first', extended: true })
  assert.deepEqual(rowAppearance({ position: 4, tracked: true }), { role: 'tracked', extended: true })
  assert.deepEqual(rowAppearance({ position: 2, tracked: false }), { role: 'default', extended: false })
})

test('面板几何：展开 / 折叠 × 加宽 / 不加宽', () => {
  assert.deepEqual(panelGeometry({ expanded: true, extended: true }), { x: 0, leftWidth: 77, rightWidth: 181.6, width: 258.6 })
  assert.deepEqual(panelGeometry({ expanded: true, extended: false }), { x: 20, leftWidth: 57, rightWidth: 181.6, width: 238.6 })
  assert.deepEqual(panelGeometry({ expanded: false, extended: true }), { x: 0, leftWidth: 77, rightWidth: 19, width: 96 })
  assert.deepEqual(panelGeometry({ expanded: false, extended: false }), { x: 20, leftWidth: 57, rightWidth: 19, width: 76 })
})

test('滚动：行数少到放得下就不滚；放不下时让本局那行居中，夹在 [0, 内容高 − 300]；顶 / 底渐隐看有没有滚到头', () => {
  // 7 行：7 × 38 + 6 × 2.5 = 281 ≤ 300。
  assert.deepEqual(leaderboardScroll({ rowCount: 7, trackedIndex: 6 }), { requiresScroll: false, scrollY: 0, fadeTop: false, fadeBottom: false })
  // 8 行：8 × 38 + 7 × 2.5 = 321.5 > 300，最大滚动 21.5；本局在最后一行：7 × 40.5 + 19 − 150 = 152.5，夹到 21.5。
  assert.deepEqual(leaderboardScroll({ rowCount: 8, trackedIndex: 7 }), { requiresScroll: true, scrollY: 21.5, fadeTop: true, fadeBottom: false })
  // 8 行，本局在第一行：1 × 0 + 19 − 150 < 0，夹到 0：顶不渐隐、底渐隐。
  assert.deepEqual(leaderboardScroll({ rowCount: 8, trackedIndex: 0 }), { requiresScroll: true, scrollY: 0, fadeTop: false, fadeBottom: true })
  // 20 行，本局在第 11 行（下标 10）：10 × 40.5 + 19 − 150 = 274，最大滚动 20 × 38 + 19 × 2.5 − 300 = 507.5，两头都渐隐。
  assert.deepEqual(leaderboardScroll({ rowCount: 20, trackedIndex: 10 }), { requiresScroll: true, scrollY: 274, fadeTop: true, fadeBottom: true })
})

test('滚动：旧版 taiko 容器把高度改成 170（TaikoLegacySkinTransformer.cs:72）——5 行 = 5 × 38 + 4 × 2.5 = 200 > 170 要滚', () => {
  assert.deepEqual(leaderboardScroll({ rowCount: 4, trackedIndex: 0, height: 170 }), { requiresScroll: false, scrollY: 0, fadeTop: false, fadeBottom: false }, '4 行：4 × 38 + 3 × 2.5 = 159.5 ≤ 170')
  // 5 行，本局在最后一行：4 × 40.5 + 19 − 85 = 96，最大滚动 200 − 170 = 30，夹到 30
  assert.deepEqual(leaderboardScroll({ rowCount: 5, trackedIndex: 4, height: 170 }), { requiresScroll: true, scrollY: 30, fadeTop: true, fadeBottom: false })
})
