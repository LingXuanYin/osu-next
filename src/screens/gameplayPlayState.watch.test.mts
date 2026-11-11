// 27：观看（回放 / autoplay）时的播放状态机——回放专用暂停、逐帧前的停钟、Esc 直接退出、失焦不暂停。
// 官方出处（pinned-b11b274d）：
//   - `osu.Game/Screens/Play/ReplayPlayer.cs:190-195`（TogglePauseReplay：只 Stop()/Start() 游戏时钟，不弹暂停菜单）、
//     `:208-221`（StepFrame 先 Stop()）。
//   - `osu.Game/Screens/Play/Player.cs:1054-1060`（`pausingSupportedByCurrentState` 含 `!DrawableRuleset.HasReplayLoaded`：回放不能暂停）、
//     `:642-666`（PerformExitWithConfirmation 在不支持暂停时落到 PerformExit）、`:668-700`（PerformExit：已通关去结算，否则退出）、
//     `:567-569`（失焦暂停同样先查 `pausingSupportedByCurrentState`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transitionPlayState, menuKindFor, canRestartFrom, type GameplayPlayState, type GameplayPlayEvent } from './gameplayPlayState.ts'

const ALL_STATES: readonly GameplayPlayState[] = ['loading', 'playing', 'paused', 'resumeGate', 'replayPaused', 'failing', 'failed', 'restarting', 'resultsPending', 'finished']

const watch = (state: GameplayPlayState, event: GameplayPlayEvent) =>
  transitionPlayState({ state, event, usesResumeGate: true, pauseCooldownActive: false, watching: true, restartOnFail: false })
const live = (state: GameplayPlayState, event: GameplayPlayEvent) =>
  transitionPlayState({ state, event, usesResumeGate: true, pauseCooldownActive: false, restartOnFail: false })

test('观看中切换暂停：playing → replayPaused 只停钟（不弹暂停菜单），replayPaused → playing 只恢复时钟（不经恢复确认门）', () => {
  assert.deepEqual(watch('playing', { type: 'replayTogglePause' }), { state: 'replayPaused', effects: ['pauseClock'] })
  assert.deepEqual(watch('replayPaused', { type: 'replayTogglePause' }), { state: 'playing', effects: ['resumeClock'] })
})

test('观看中切换暂停在其余状态不响应', () => {
  for (const state of ALL_STATES.filter((s) => s !== 'playing' && s !== 'replayPaused')) {
    assert.deepEqual(watch(state, { type: 'replayTogglePause' }), { state, effects: [] }, state)
  }
})

test('逐帧前的停钟（StepFrame 先 Stop()）：playing → replayPaused；已经停着就不变', () => {
  assert.deepEqual(watch('playing', { type: 'replayPause' }), { state: 'replayPaused', effects: ['pauseClock'] })
  for (const state of ALL_STATES.filter((s) => s !== 'playing')) {
    assert.deepEqual(watch(state, { type: 'replayPause' }), { state, effects: [] }, state)
  }
})

test('实况不响应回放的两个事件', () => {
  for (const state of ALL_STATES) {
    assert.deepEqual(live(state, { type: 'replayTogglePause' }), { state, effects: [] }, state)
    assert.deepEqual(live(state, { type: 'replayPause' }), { state, effects: [] }, state)
  }
})

test('观看中按 Esc：游玩中与回放暂停中直接退出（不弹暂停菜单）', () => {
  for (const state of ['playing', 'replayPaused'] as const) {
    assert.deepEqual(watch(state, { type: 'requestPause', source: 'key' }), { state: 'finished', effects: ['quitRun'] }, state)
  }
})

test('观看中按 Esc 且已排队等结算：照官方 PerformExit 的 HasPassed 分支立即结算（与实况同一条）', () => {
  assert.deepEqual(watch('resultsPending', { type: 'requestPause', source: 'key' }), { state: 'finished', effects: ['cancelScheduledResults', 'finishRun'] })
})

test('观看中失焦不暂停：任何状态都不响应', () => {
  for (const state of ALL_STATES) {
    assert.deepEqual(watch(state, { type: 'requestPause', source: 'focus' }), { state, effects: [] }, state)
  }
})

test('实况的 Esc 不变：游玩中仍是暂停并弹菜单', () => {
  assert.deepEqual(live('playing', { type: 'requestPause', source: 'key' }), { state: 'paused', effects: ['pauseClock', 'showPauseMenu'] })
})

test('回放暂停中按「前往结算」：进 finished', () => {
  assert.deepEqual(watch('replayPaused', { type: 'replayGoToResults' }), { state: 'finished', effects: ['finishRun'] })
})

test('回放暂停不是菜单；但能按住快速重开（官方 ReplayPlayer 的 AllowRestart 缺省为真，16d）', () => {
  assert.equal(menuKindFor('replayPaused'), null)
  assert.equal(canRestartFrom('replayPaused'), true)
})
