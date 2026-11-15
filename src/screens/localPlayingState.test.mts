import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deriveLocalPlayingState, isBreakTimeAt, isBreakTimeFor, isPauseCooldownActive, type DeriveLocalPlayingStateInput } from './localPlayingState.ts'

/** 基线：游玩中、没有间奏、开场时刻 0（不会触发「开场之前」）、计分未完成、谱面时间 1000。各用例只改要考的那一两项。 */
const base: DeriveLocalPlayingStateInput = {
  playState: 'playing',
  isWatching: false,
  breaks: [],
  trackTimeMs: 1000,
  gameplayStartMs: 0,
  scoreCompleted: false,
}

test('loading 状态恒 notPlaying', () => {
  assert.equal(deriveLocalPlayingState({ ...base, playState: 'loading', trackTimeMs: 0 }), 'notPlaying')
})

test('playing 且不在 break 区间 → playing', () => {
  assert.equal(deriveLocalPlayingState({ ...base, trackTimeMs: 1000 }), 'playing')
})

test('playing 且落在有效 break 区间内 → break', () => {
  const breaks = [{ startTime: 1000, endTime: 3000 }] // duration 2000 >= 650，HasEffect
  assert.equal(deriveLocalPlayingState({ ...base, breaks, trackTimeMs: 1500 }), 'break')
})

test('break 区间末尾 BREAK_FADE_DURATION（325ms）窗口内已经算 playing（闭区间，修复轮 3 F6）', () => {
  const breaks = [{ startTime: 1000, endTime: 3000 }]
  // endTime - 325 = 2675：闭区间，== 2675 仍算 break，> 2675 才退出 break
  assert.equal(deriveLocalPlayingState({ ...base, breaks, trackTimeMs: 2675 }), 'break')
  assert.equal(deriveLocalPlayingState({ ...base, breaks, trackTimeMs: 2676 }), 'playing')
})

test('时长不足 650ms 的 break（HasEffect=false）不算数', () => {
  const breaks = [{ startTime: 1000, endTime: 1400 }] // duration 400 < 650
  assert.equal(deriveLocalPlayingState({ ...base, breaks, trackTimeMs: 1200 }), 'playing')
})

test('paused/resumeGate 恒 break（IsPaused 等价）', () => {
  assert.equal(deriveLocalPlayingState({ ...base, playState: 'paused', trackTimeMs: 0 }), 'break')
  assert.equal(deriveLocalPlayingState({ ...base, playState: 'resumeGate', trackTimeMs: 0 }), 'break')
})

test('failing/failed/resultsPending/finished 恒 notPlaying（HasFailed/HasPassed 等价；失败层 21b-1 不算游玩中）', () => {
  for (const playState of ['failing', 'failed', 'resultsPending', 'finished'] as const) {
    assert.equal(deriveLocalPlayingState({ ...base, playState, trackTimeMs: 0 }), 'notPlaying')
  }
})

test('观看回放/autoplay 恒 notPlaying，即使 playState 是 playing', () => {
  assert.equal(deriveLocalPlayingState({ ...base, playState: 'playing', isWatching: true, trackTimeMs: 0 }), 'notPlaying')
})

// 57：休息判据补上 BreakTracker.cs:66 的 `time < gameplayStartTime` 与 `HasCompleted` 两支（Player.cs:548-556）。
test('57：开场时刻之前是 break，开场时刻本身起是 playing（严格小于，BreakTracker.cs:66）', () => {
  const input = { ...base, playState: 'playing', gameplayStartMs: 1000 } as const
  assert.equal(deriveLocalPlayingState({ ...input, trackTimeMs: 999 }), 'break')
  assert.equal(deriveLocalPlayingState({ ...input, trackTimeMs: 1000 }), 'playing')
})

test('57：计分已完成且 playState=playing → break（BreakTracker.cs:66 的 HasCompleted）', () => {
  assert.equal(deriveLocalPlayingState({ ...base, playState: 'playing', gameplayStartMs: 1000, trackTimeMs: 5000, scoreCompleted: true }), 'break')
})

test('57：观看回放时，开场之前与计分完成都仍是 notPlaying', () => {
  assert.equal(deriveLocalPlayingState({ ...base, isWatching: true, gameplayStartMs: 1000, trackTimeMs: 999 }), 'notPlaying')
  assert.equal(deriveLocalPlayingState({ ...base, isWatching: true, gameplayStartMs: 1000, trackTimeMs: 5000, scoreCompleted: true }), 'notPlaying')
})

test('57：paused/resumeGate 在开场之后、未计分时仍是 break', () => {
  for (const playState of ['paused', 'resumeGate'] as const) {
    assert.equal(deriveLocalPlayingState({ ...base, playState, gameplayStartMs: 1000, trackTimeMs: 5000 }), 'break')
  }
})

test('57：loading/failing/failed/resultsPending/finished 在开场之前、计分完成时也仍是 notPlaying', () => {
  for (const playState of ['loading', 'failing', 'failed', 'resultsPending', 'finished'] as const) {
    assert.equal(deriveLocalPlayingState({ ...base, playState, gameplayStartMs: 1000, trackTimeMs: 999 }), 'notPlaying')
    assert.equal(deriveLocalPlayingState({ ...base, playState, gameplayStartMs: 1000, trackTimeMs: 5000, scoreCompleted: true }), 'notPlaying')
  }
})

test('57：开场时刻之后、间奏内仍是 break，间奏之外是 playing（间奏边界沿用 2675/2676）', () => {
  const breaks = [{ startTime: 1000, endTime: 3000 }]
  const input = { ...base, playState: 'playing', breaks, gameplayStartMs: 500 } as const
  assert.equal(deriveLocalPlayingState({ ...input, trackTimeMs: 2675 }), 'break')
  assert.equal(deriveLocalPlayingState({ ...input, trackTimeMs: 2676 }), 'playing')
})

test('isBreakTimeAt 边界：起点与终点减淡出时长均闭区间算在内（修复轮 3 F6，PeriodTracker.IsInAny 两端 >=/<=）', () => {
  const breaks = [{ startTime: 100, endTime: 1100 }] // duration 1000, narrowed end = 1100-325=775
  assert.equal(isBreakTimeAt(breaks, 100), true)
  assert.equal(isBreakTimeAt(breaks, 99), false)
  assert.equal(isBreakTimeAt(breaks, 774), true)
  assert.equal(isBreakTimeAt(breaks, 775), true)
  assert.equal(isBreakTimeAt(breaks, 776), false)
})

// isBreakTimeFor：官方 BreakTracker.updateBreakTime（BreakTracker.cs:54-68）的完整判据，
// 三支 = 有效间奏区间 || time < gameplayStartTime || scoreProcessor.HasCompleted。
test('isBreakTimeFor：开场之前算 break，即使谱面没有间奏（BreakTracker.cs:66 的 time < gameplayStartTime）', () => {
  assert.equal(isBreakTimeFor([], 999, { gameplayStartMs: 1000, scoreCompleted: false }), true)
})

test('isBreakTimeFor：开场时刻本身不算 break（官方是严格小于）', () => {
  assert.equal(isBreakTimeFor([], 1000, { gameplayStartMs: 1000, scoreCompleted: false }), false)
})

test('isBreakTimeFor：计分完成之后算 break（BreakTracker.cs:66 的 HasCompleted）', () => {
  assert.equal(isBreakTimeFor([], 5000, { gameplayStartMs: 1000, scoreCompleted: true }), true)
})

test('isBreakTimeFor：落在谱面间奏内算 break，与开场、计分状态无关（BreakTracker.cs:58-60）', () => {
  const breaks = [{ startTime: 1000, endTime: 3000 }]
  assert.equal(isBreakTimeFor(breaks, 1500, { gameplayStartMs: 0, scoreCompleted: false }), true)
})

test('isBreakTimeFor：开场后、未计分、不在间奏内时为 false', () => {
  assert.equal(isBreakTimeFor([], 2000, { gameplayStartMs: 1000, scoreCompleted: false }), false)
})

test('isBreakTimeFor：时长不足 650ms 的间奏不算（沿用 isBreakTimeAt 的 HasEffect）', () => {
  const breaks = [{ startTime: 1000, endTime: 1400 }]
  assert.equal(isBreakTimeFor(breaks, 1200, { gameplayStartMs: 0, scoreCompleted: false }), false)
})

test('isBreakTimeFor：间奏末尾闭区间沿用 isBreakTimeAt（2675 仍算，2676 不算）', () => {
  const breaks = [{ startTime: 1000, endTime: 3000 }]
  assert.equal(isBreakTimeFor(breaks, 2675, { gameplayStartMs: 0, scoreCompleted: false }), true)
  assert.equal(isBreakTimeFor(breaks, 2676, { gameplayStartMs: 0, scoreCompleted: false }), false)
})

// 70：暂停冷却只在本地游玩状态为 playing 时生效（官方 `Player.cs:1046-1047` 的 `PauseCooldownActive`）。
const cooldown = { lastPauseTrackTimeMs: 5000, cooldownMs: 1000 } as const

test('70：playing 状态下，距上次暂停不足 1000 ms 谱面时间被冷却挡住；满 1000 ms 起放行（严格小于）', () => {
  assert.equal(isPauseCooldownActive({ ...cooldown, localPlayingState: 'playing', trackTimeMs: 5000 }), true)
  assert.equal(isPauseCooldownActive({ ...cooldown, localPlayingState: 'playing', trackTimeMs: 5999 }), true)
  assert.equal(isPauseCooldownActive({ ...cooldown, localPlayingState: 'playing', trackTimeMs: 6000 }), false)
})

test('70：break 状态（间奏、开场之前、计分完成、暂停 / 恢复确认门）里不冷却，立刻可以再暂停', () => {
  assert.equal(isPauseCooldownActive({ ...cooldown, localPlayingState: 'break', trackTimeMs: 5000 }), false)
  assert.equal(isPauseCooldownActive({ ...cooldown, localPlayingState: 'break', trackTimeMs: 5500 }), false)
})

test('70：notPlaying 状态不冷却；从没暂停过（-Infinity）也不冷却', () => {
  assert.equal(isPauseCooldownActive({ ...cooldown, localPlayingState: 'notPlaying', trackTimeMs: 5500 }), false)
  assert.equal(isPauseCooldownActive({ localPlayingState: 'playing', trackTimeMs: 0, lastPauseTrackTimeMs: -Infinity, cooldownMs: 1000 }), false)
})
