// 44 段 C（C7 屏幕退出音）：一次离开屏幕的导航该不该响退出音。官方 `OsuScreen.OnExiting`（`OsuScreen.cs:245-253`，`pinned-b11b274d`）：
//   `ValidForResume && PlayExitSound && e.Next == e.Destination` 才播——一次导航只有「直接落在目标上方的那一屏」满足 `Next == Destination`
//   （framework `ScreenStack.cs:230-262` 的 `MakeCurrent` 逐屏退出，每屏收到的 `Destination` 都是最终目标）；`this.Exit()` 退出自己时 `Destination` 取 `Next`。
//   `PlayExitSound` 为假的：`MainMenu.cs:95`、`IntroScreen.cs:71`、联机子屏、`Player` 重开时（`Player.cs:65`）。
//   `ValidForResume`：`PlayerLoader` 在把 `Player` 推上去之前置假（`PlayerLoader.cs:724`）；`Player` 通关后置假（`Player.cs:824-866`）；其余缺省为真。
//   官方栈：主菜单 → 选歌页 → 过渡屏 →（游玩）→ 结算页；从排行榜点开的成绩详情页直接叠在选歌页上。
// 期望值手写，不用被测的栈模型推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exitSoundPlays, type ExitScreen } from './screenExitSounds.ts'

const ALL: readonly ExitScreen[] = ['intro', 'menu', 'select', 'loader', 'player', 'results', 'resultsDetail']

test('退出当前屏（Back、暂停菜单退出、过渡屏 Esc 等 `this.Exit()`）：主菜单与片头不响，其余都响', () => {
  const want: Record<ExitScreen, boolean> = { intro: false, menu: false, select: true, loader: true, player: true, results: true, resultsDetail: true }
  for (const screen of ALL) assert.equal(exitSoundPlays(screen, { kind: 'exit' }), want[screen], `从 ${screen} 退出`)
})

test('回主菜单（工具栏首页，`MakeCurrent`）：只有紧挨在主菜单上方的选歌页响一次，不管从多深的屏回来；已在主菜单不退出任何屏', () => {
  const want: Record<ExitScreen, boolean> = { intro: false, menu: false, select: true, loader: true, player: true, results: true, resultsDetail: true }
  for (const screen of ALL) assert.equal(exitSoundPlays(screen, { kind: 'makeCurrent', target: 'menu' }), want[screen], `从 ${screen} 回主菜单`)
})

test('回选歌页（`MakeCurrent` 到选歌页，如点开「导入完成」通知）：紧挨选歌页上方的屏有效才响——过渡屏有效，推上 Player 之后的过渡屏无效，成绩详情页有效', () => {
  const want: Record<ExitScreen, boolean> = { intro: false, menu: false, select: false, loader: true, player: false, results: false, resultsDetail: true }
  for (const screen of ALL) assert.equal(exitSoundPlays(screen, { kind: 'makeCurrent', target: 'select' }), want[screen], `从 ${screen} 回选歌页`)
})

test('结算页重试（`Player.Restart` → `MakeCurrent` 到 Player）：结算页紧挨在 Player 上方，有效，响一次', () => {
  assert.equal(exitSoundPlays('results', { kind: 'makeCurrent', target: 'player' }), true)
})

test('目标不在栈里（片头没有别的屏）：什么都不退出，不响', () => {
  assert.equal(exitSoundPlays('intro', { kind: 'makeCurrent', target: 'select' }), false)
})
