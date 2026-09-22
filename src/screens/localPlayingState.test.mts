import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deriveLocalPlayingState, isBreakTimeAt } from './localPlayingState.ts'

test('loading 状态恒 notPlaying', () => {
  assert.equal(deriveLocalPlayingState({ playState: 'loading', isWatching: false, breaks: [], trackTimeMs: 0 }), 'notPlaying')
})

test('playing 且不在 break 区间 → playing', () => {
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: false, breaks: [], trackTimeMs: 1000 }), 'playing')
})

test('playing 且落在有效 break 区间内 → break', () => {
  const breaks = [{ startTime: 1000, endTime: 3000 }] // duration 2000 >= 650，HasEffect
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: false, breaks, trackTimeMs: 1500 }), 'break')
})

test('break 区间末尾 BREAK_FADE_DURATION（325ms）窗口内已经算 playing', () => {
  const breaks = [{ startTime: 1000, endTime: 3000 }]
  // endTime - 325 = 2675：>= 2675 已经退出 break
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: false, breaks, trackTimeMs: 2674 }), 'break')
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: false, breaks, trackTimeMs: 2675 }), 'playing')
})

test('时长不足 650ms 的 break（HasEffect=false）不算数', () => {
  const breaks = [{ startTime: 1000, endTime: 1400 }] // duration 400 < 650
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: false, breaks, trackTimeMs: 1200 }), 'playing')
})

test('paused/resumeGate 恒 break（IsPaused 等价）', () => {
  assert.equal(deriveLocalPlayingState({ playState: 'paused', isWatching: false, breaks: [], trackTimeMs: 0 }), 'break')
  assert.equal(deriveLocalPlayingState({ playState: 'resumeGate', isWatching: false, breaks: [], trackTimeMs: 0 }), 'break')
})

test('failing/resultsPending/finished 恒 notPlaying（HasFailed/HasPassed 等价）', () => {
  for (const playState of ['failing', 'resultsPending', 'finished'] as const) {
    assert.equal(deriveLocalPlayingState({ playState, isWatching: false, breaks: [], trackTimeMs: 0 }), 'notPlaying')
  }
})

test('观看回放/autoplay 恒 notPlaying，即使 playState 是 playing', () => {
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: true, breaks: [], trackTimeMs: 0 }), 'notPlaying')
})

test('isBreakTimeAt 边界：起点算在内、终点减淡出时长不算在内', () => {
  const breaks = [{ startTime: 100, endTime: 1100 }] // duration 1000, fade窗=100-1100-325=775起
  assert.equal(isBreakTimeAt(breaks, 100), true)
  assert.equal(isBreakTimeAt(breaks, 99), false)
  assert.equal(isBreakTimeAt(breaks, 774), true)
  assert.equal(isBreakTimeAt(breaks, 775), false)
})
