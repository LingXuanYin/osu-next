// 51 R2 / P2-47：`pauseGameplay`（inGame 类，缺省鼠标中键）在实况游玩里的键位判断与落点。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey, type Slot } from '../settings/keybinds.ts'
import { pauseGameplayAction, pauseGameplayKeyHit } from './pauseGameplay.ts'

test('pauseGameplay 键位：缺省是鼠标中键；修饰键精确相等；改键之后新键生效、中键不再响应', () => {
  assert.equal(pauseGameplayKeyHit('mousemiddle', new Set(['mousemiddle']), {}), true)
  assert.equal(pauseGameplayKeyHit('mouseleft', new Set(['mouseleft']), {}), false)
  assert.equal(pauseGameplayKeyHit('mousemiddle', new Set(['mousemiddle', 'shift']), {}), false, 'Shift+中键不命中绑在中键上的槽位')
  const rebound: Record<string, readonly Slot[]> = { [globalOverrideKey('inGame', 'pauseGameplay')]: [chord('f9')] }
  assert.equal(pauseGameplayKeyHit('f9', new Set(['f9']), rebound), true)
  assert.equal(pauseGameplayKeyHit('mousemiddle', new Set(['mousemiddle']), rebound), false)
})

test('落点：游玩中请求暂停（HoldForMenuButton.cs:320-346 → PerformExit(true) → Pause），暂停层上触发第一个按钮即继续（PauseOverlay.cs:25-33）', () => {
  assert.equal(pauseGameplayAction({ menuKind: null, watching: false, repeat: false }), 'pause')
  assert.equal(pauseGameplayAction({ menuKind: 'pause', watching: false, repeat: false }), 'continue')
})

test('落点：失败层不处理（官方 PauseGameplay 只在暂停层与「按住退出」钮里处理）；观看回放不处理（交给回放播放器，HoldForMenuButton.cs:320 `ReplayLoaded` 返回 false）；按键重复不处理（:305-306）', () => {
  assert.equal(pauseGameplayAction({ menuKind: 'fail', watching: false, repeat: false }), null)
  assert.equal(pauseGameplayAction({ menuKind: null, watching: true, repeat: false }), null)
  assert.equal(pauseGameplayAction({ menuKind: 'pause', watching: true, repeat: false }), null)
  assert.equal(pauseGameplayAction({ menuKind: null, watching: false, repeat: true }), null)
})
