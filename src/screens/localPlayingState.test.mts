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

test('break 区间末尾 BREAK_FADE_DURATION（325ms）窗口内已经算 playing（闭区间，修复轮 3 F6）', () => {
  const breaks = [{ startTime: 1000, endTime: 3000 }]
  // endTime - 325 = 2675：闭区间，== 2675 仍算 break，> 2675 才退出 break
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: false, breaks, trackTimeMs: 2675 }), 'break')
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: false, breaks, trackTimeMs: 2676 }), 'playing')
})

test('时长不足 650ms 的 break（HasEffect=false）不算数', () => {
  const breaks = [{ startTime: 1000, endTime: 1400 }] // duration 400 < 650
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: false, breaks, trackTimeMs: 1200 }), 'playing')
})

test('paused/resumeGate 恒 break（IsPaused 等价）', () => {
  assert.equal(deriveLocalPlayingState({ playState: 'paused', isWatching: false, breaks: [], trackTimeMs: 0 }), 'break')
  assert.equal(deriveLocalPlayingState({ playState: 'resumeGate', isWatching: false, breaks: [], trackTimeMs: 0 }), 'break')
})

test('failing/failed/resultsPending/finished 恒 notPlaying（HasFailed/HasPassed 等价；失败层 21b-1 不算游玩中）', () => {
  for (const playState of ['failing', 'failed', 'resultsPending', 'finished'] as const) {
    assert.equal(deriveLocalPlayingState({ playState, isWatching: false, breaks: [], trackTimeMs: 0 }), 'notPlaying')
  }
})

test('观看回放/autoplay 恒 notPlaying，即使 playState 是 playing', () => {
  assert.equal(deriveLocalPlayingState({ playState: 'playing', isWatching: true, breaks: [], trackTimeMs: 0 }), 'notPlaying')
})

test('isBreakTimeAt 边界：起点与终点减淡出时长均闭区间算在内（修复轮 3 F6，PeriodTracker.IsInAny 两端 >=/<=）', () => {
  const breaks = [{ startTime: 100, endTime: 1100 }] // duration 1000, narrowed end = 1100-325=775
  assert.equal(isBreakTimeAt(breaks, 100), true)
  assert.equal(isBreakTimeAt(breaks, 99), false)
  assert.equal(isBreakTimeAt(breaks, 774), true)
  assert.equal(isBreakTimeAt(breaks, 775), true)
  assert.equal(isBreakTimeAt(breaks, 776), false)
})
