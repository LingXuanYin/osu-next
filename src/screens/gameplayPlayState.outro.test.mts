// 48a：通关、等故事板尾声（尾声跳过按钮在场）这段窗口里的返回键与失焦。
// 官方（pinned-b11b274d）：`Player.checkScoreCompleted` 在 `storyboardStillRunning` 时已经 `HasPassed = true`（`Player.cs:833`）、`ValidForResume = false`（`:837`），
// 只亮出尾声按钮、不排结算（`:839-847`）。于是 `pausingSupportedByCurrentState`（`:1054-1060`，要求 `ValidForResume`）为假：
//   - 返回键 / 暂停键 → `PerformExitWithConfirmation`（`:642-666`）不能暂停，落到 `PerformExit`，`HasPassed` 分支立即结算（`:684-688`，`progressToResults(false)`）；
//   - 失焦 → `updatePauseOnFocusLostState` 第一句就返回（`:569`），什么都不做，尾声放完照常结算；
//   - 按住快速退出 → `PerformExit(skipTransition: true)`，同一个 `HasPassed` 分支。
// 实况与观看一样（回放的 `HasReplayLoaded` 让 `pausingSupportedByCurrentState` 本来就为假，走的是同一个 `PerformExit`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transitionPlayState, type GameplayPlayState, type GameplayPlayEvent } from './gameplayPlayState.ts'

const step = (state: GameplayPlayState, event: GameplayPlayEvent, opts: { watching?: boolean; awaitingOutro?: boolean; pauseCooldownActive?: boolean } = {}) =>
  transitionPlayState({
    state,
    event,
    usesResumeGate: true,
    pauseCooldownActive: opts.pauseCooldownActive ?? false,
    watching: opts.watching ?? false,
    awaitingOutro: opts.awaitingOutro ?? false,
    restartOnFail: false,
  })

const KEY: GameplayPlayEvent = { type: 'requestPause', source: 'key' }
const FOCUS: GameplayPlayEvent = { type: 'requestPause', source: 'focus' }

test('实况等尾声时按返回键：直接结算（finished + finishRun），不停钟、不弹暂停菜单、不排结算延迟；暂停冷却挡不住（它不在 pausingSupportedByCurrentState 里）', () => {
  assert.deepEqual(step('playing', KEY, { awaitingOutro: true }), { state: 'finished', effects: ['finishRun'] })
  assert.deepEqual(step('playing', KEY, { awaitingOutro: true, pauseCooldownActive: true }), { state: 'finished', effects: ['finishRun'] })
})

test('实况等尾声时失焦 / 页面隐藏：什么都不做', () => {
  assert.deepEqual(step('playing', FOCUS, { awaitingOutro: true }), { state: 'playing', effects: [] })
})

test('观看等尾声时按返回键：去结算（finishRun），不是退回选歌页（quitRun）；回放暂停着也一样', () => {
  for (const state of ['playing', 'replayPaused'] as const) {
    assert.deepEqual(step(state, KEY, { watching: true, awaitingOutro: true }), { state: 'finished', effects: ['finishRun'] }, state)
  }
})

test('观看等尾声时失焦：什么都不做', () => {
  for (const state of ['playing', 'replayPaused'] as const) {
    assert.deepEqual(step(state, FOCUS, { watching: true, awaitingOutro: true }), { state, effects: [] }, state)
  }
})

test('等尾声时按住快速退出：同一个 HasPassed 分支，去结算', () => {
  assert.deepEqual(step('playing', { type: 'quickExit' }, { awaitingOutro: true }), { state: 'finished', effects: ['finishRun'] })
  assert.deepEqual(step('replayPaused', { type: 'quickExit' }, { watching: true, awaitingOutro: true }), { state: 'finished', effects: ['finishRun'] })
})

test('等尾声时重开不受影响（官方 Restart 先置 isRestarting，PerformExit 的 HasPassed 分支让路）', () => {
  assert.deepEqual(step('playing', { type: 'restart', quick: false }, { awaitingOutro: true }), { state: 'restarting', effects: ['restartRun'] })
})

test('不在等尾声时一切照旧：实况返回键暂停并弹菜单，失焦也暂停；观看返回键退出', () => {
  assert.deepEqual(step('playing', KEY), { state: 'paused', effects: ['pauseClock', 'showPauseMenu'] })
  assert.deepEqual(step('playing', FOCUS), { state: 'paused', effects: ['pauseClock', 'showPauseMenu'] })
  assert.deepEqual(step('playing', KEY, { watching: true }), { state: 'finished', effects: ['quitRun'] })
  assert.deepEqual(step('playing', { type: 'quickExit' }), { state: 'finished', effects: ['quitRun'] })
})
