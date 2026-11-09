// 27-2：回放失败指示器的「前往结算」事件（`replayGoToResults`）在播放状态机里的转移。
// 照官方 `ReplayPlayer.cs:132-141` 的 `GoToResults`：从游戏画面进结算，不走实况的 `resultsPending` 延迟。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transitionPlayState, type GameplayPlayState } from './gameplayPlayState.ts'

const goToResults = (state: GameplayPlayState) =>
  transitionPlayState({ state, event: { type: 'replayGoToResults' }, usesResumeGate: true, pauseCooldownActive: false, restartOnFail: false })

test('游玩中按「前往结算」：直接进 finished，效果只有 finishRun（不排结算延迟）', () => {
  assert.deepEqual(goToResults('playing'), { state: 'finished', effects: ['finishRun'] })
})

test('暂停中按「前往结算」同样进 finished', () => {
  assert.deepEqual(goToResults('paused'), { state: 'finished', effects: ['finishRun'] })
})

test('恢复确认门、loading、失败演出、失败层、结算延迟、已结束期间不响应：状态与效果都不变', () => {
  for (const state of ['loading', 'resumeGate', 'failing', 'failed', 'resultsPending', 'finished'] as const) {
    assert.deepEqual(goToResults(state), { state, effects: [] }, `状态 ${state} 下不应响应`)
  }
})
