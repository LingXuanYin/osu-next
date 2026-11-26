// 27-3a-1：watchKeys.ts 的单测。只写在 watchActionFor 与 watchActionAcceptsRepeat 上。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey } from '../settings/keybinds.ts'
import type { GlobalShortcutOverrides } from '../settings/keybinds.ts'
import { watchActionAcceptsRepeat, watchActionFor } from './watchKeys.ts'
import type { WatchAction } from './watchKeys.ts'

const none: GlobalShortcutOverrides = {}
const press = (...keys: string[]): ReadonlySet<string> => new Set(keys)

test('默认键位：每个默认键一例（GlobalActionContainer.cs:190-200）', () => {
  const cases: [trigger: string, held: string[], want: WatchAction][] = [
    ['space', ['space'], 'togglePauseReplay'],
    ['mousemiddle', ['mousemiddle'], 'togglePauseReplay'],
    ['shift', ['shift'], 'fastForwardReplay'],
    ['arrowleft', ['arrowleft'], 'seekReplayBackward'],
    ['arrowright', ['arrowright'], 'seekReplayForward'],
    ['comma', ['comma'], 'stepReplayBackward'],
    ['period', ['period'], 'stepReplayForward'],
    ['h', ['control', 'h'], 'toggleReplaySettings'],
  ]
  for (const [trigger, held, want] of cases) {
    assert.equal(watchActionFor(trigger, press(...held), none), want, held.join('+'))
  }
})

test('修饰键精确相等：Shift+← 不命中 ←；单按 H 不命中；Ctrl+H 命中', () => {
  assert.equal(watchActionFor('arrowleft', press('shift', 'arrowleft'), none), null)
  assert.equal(watchActionFor('h', press('h'), none), null)
  assert.equal(watchActionFor('h', press('control', 'h'), none), 'toggleReplaySettings')
})

test('修饰键作触发键：按住 ← 时按 Shift 触发快进；先按住 H 再按 Ctrl 不触发 Ctrl+H', () => {
  assert.equal(watchActionFor('shift', press('arrowleft', 'shift'), none), 'fastForwardReplay')
  assert.equal(watchActionFor('control', press('h', 'control'), none), null)
})

test('改键之后旧键不命中，新键命中，其余默认键不受影响', () => {
  const overrides: GlobalShortcutOverrides = {
    [globalOverrideKey('replay', 'seekReplayBackward')]: [chord('a')],
  }
  assert.equal(watchActionFor('arrowleft', press('arrowleft'), overrides), null)
  assert.equal(watchActionFor('a', press('a'), overrides), 'seekReplayBackward')
  assert.equal(watchActionFor('arrowright', press('arrowright'), overrides), 'seekReplayForward')
})

test('按住重复键表：快进与 Ctrl+H 不接受重复，其余接受（ReplayPlayer.cs:174-199；ReplayOverlay.cs:64-65）', () => {
  const table: [WatchAction, boolean][] = [
    ['togglePauseReplay', true],
    ['fastForwardReplay', false],
    ['seekReplayBackward', true],
    ['seekReplayForward', true],
    ['stepReplayBackward', true],
    ['stepReplayForward', true],
    ['toggleReplaySettings', false],
  ]
  for (const [action, want] of table) assert.equal(watchActionAcceptsRepeat(action), want, action)
})
