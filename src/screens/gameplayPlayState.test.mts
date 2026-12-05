// 21 号票：`gameplayPlayState.ts` 的穷举转移测试——纯函数，不需要 DOM/AudioContext。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transitionPlayState, resumeGateSkipped, RESULTS_DISPLAY_DELAY_MS, menuKindFor, canRestartFrom, type GameplayPlayState } from './gameplayPlayState.ts'

function step(
  state: GameplayPlayState,
  event: Parameters<typeof transitionPlayState>[0]['event'],
  opts: { usesResumeGate?: boolean; pauseCooldownActive?: boolean; restartOnFail?: boolean } = {},
) {
  return transitionPlayState({
    state,
    event,
    usesResumeGate: opts.usesResumeGate ?? false,
    pauseCooldownActive: opts.pauseCooldownActive ?? false,
    restartOnFail: opts.restartOnFail ?? false,
  })
}

test('ready：loading → playing，无副作用；非 loading 状态收到 ready 是 no-op', () => {
  assert.deepEqual(step('loading', { type: 'ready' }), { state: 'playing', effects: [] })
  assert.deepEqual(step('playing', { type: 'ready' }), { state: 'playing', effects: [] })
})

test('requestPause：playing → paused，停时钟 + 亮暂停菜单', () => {
  const result = step('playing', { type: 'requestPause', source: 'key' })
  assert.equal(result.state, 'paused')
  assert.deepEqual(result.effects, ['pauseClock', 'showPauseMenu'])
})

test('requestPause：冷却期内（距上次暂停不足 1000ms 谱面时间）被拒绝，状态与副作用都不变', () => {
  const result = step('playing', { type: 'requestPause', source: 'key' }, { pauseCooldownActive: true })
  assert.deepEqual(result, { state: 'playing', effects: [] })
})

test('requestResume：非 osu!（无确认门）直接 paused → playing + 恢复时钟', () => {
  const result = step('paused', { type: 'requestResume' }, { usesResumeGate: false })
  assert.equal(result.state, 'playing')
  assert.deepEqual(result.effects, ['hidePauseMenu', 'resumeClock'])
})

test('requestResume：osu!（有确认门）paused → resumeGate，时钟仍不启动', () => {
  const result = step('paused', { type: 'requestResume' }, { usesResumeGate: true })
  assert.equal(result.state, 'resumeGate')
  assert.deepEqual(result.effects, ['hidePauseMenu', 'showResumeGate'])
  assert.ok(!result.effects.includes('resumeClock'), '确认门阶段时钟还不能启动')
})

// 146：官方 `OsuResumeOverlay.PopIn`（`OsuResumeOverlay.cs:67-73`）：暂停前最后一帧游玩光标是隐藏的（`GameplayCursor.LastFrameState == Hidden`，`GameplayCursorContainer.cs:12-23`），
// 或光标中心不在 drawableRuleset 内，不出门、直接 `Resume()`。只有 osu! 有这个分支（taiko / catch / mania 的 `DelayedResumeOverlay` 没有）。
test('requestResume（146）：skipResumeGate 为真时 paused → playing + 恢复时钟，不经确认门（与无确认门的分支同构）', () => {
  const result = step('paused', { type: 'requestResume', skipResumeGate: true }, { usesResumeGate: true })
  assert.equal(result.state, 'playing')
  assert.deepEqual(result.effects, ['hidePauseMenu', 'resumeClock'])
  assert.ok(!result.effects.includes('showResumeGate'))
})

test('requestResume（146）：skipResumeGate 为假或缺省仍进确认门', () => {
  for (const event of [{ type: 'requestResume' as const, skipResumeGate: false }, { type: 'requestResume' as const }]) {
    const result = step('paused', event, { usesResumeGate: true })
    assert.equal(result.state, 'resumeGate')
    assert.deepEqual(result.effects, ['hidePauseMenu', 'showResumeGate'])
  }
})

test('requestResume（146）：skipResumeGate 只在 paused 里读，其余状态仍是 no-op', () => {
  for (const s of ['loading', 'playing', 'resumeGate', 'failing', 'failed', 'resultsPending', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'requestResume', skipResumeGate: true }, { usesResumeGate: true }), { state: s, effects: [] })
  }
})

test('resumeGateSkipped（146）真值表：osu! 只在「最后一帧光标可见且在游玩区内」时出门，其余三格直接放行；非 osu! 恒不放行', () => {
  assert.equal(resumeGateSkipped({ mode: 'osu', cursorVisibleLastFrame: true, cursorInStage: true }), false)
  assert.equal(resumeGateSkipped({ mode: 'osu', cursorVisibleLastFrame: true, cursorInStage: false }), true)
  assert.equal(resumeGateSkipped({ mode: 'osu', cursorVisibleLastFrame: false, cursorInStage: true }), true)
  assert.equal(resumeGateSkipped({ mode: 'osu', cursorVisibleLastFrame: false, cursorInStage: false }), true)
  for (const mode of ['taiko', 'catch', 'mania'] as const) {
    for (const visible of [true, false]) {
      for (const inStage of [true, false]) {
        assert.equal(resumeGateSkipped({ mode, cursorVisibleLastFrame: visible, cursorInStage: inStage }), false, `${mode} 的倒数门官方没有放行分支`)
      }
    }
  }
})

test('gateResumeClicked：resumeGate → playing + 恢复时钟；非 resumeGate 状态是 no-op', () => {
  const result = step('resumeGate', { type: 'gateResumeClicked' })
  assert.equal(result.state, 'playing')
  assert.deepEqual(result.effects, ['hideResumeGate', 'resumeClock'])

  assert.deepEqual(step('paused', { type: 'gateResumeClicked' }), { state: 'paused', effects: [] })
})

test('resumeGate 阶段再次 requestPause：取消恢复，回到 paused 并重新亮出暂停菜单（不重复停时钟）', () => {
  const result = step('resumeGate', { type: 'requestPause', source: 'key' })
  assert.equal(result.state, 'paused')
  assert.deepEqual(result.effects, ['hideResumeGate', 'showPauseMenu'])
  assert.ok(!result.effects.includes('pauseClock'), '时钟本就还没重新启动，不应该再停一次')
})

test('fail：playing → failing，先播失败样本再开失败演出（21b-1）；非 playing 状态收到 fail 静默忽略', () => {
  const result = step('playing', { type: 'fail' })
  assert.equal(result.state, 'failing')
  assert.deepEqual(result.effects, ['playFailSound', 'startFailSequence'])

  for (const s of ['loading', 'paused', 'resumeGate', 'failing', 'failed', 'restarting', 'resultsPending', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'fail' }), { state: s, effects: [] }, `${s} 状态不应该响应 fail`)
  }
})

test('fail（22e-2b）：SD 默认（restartOnFail 假）照旧进 failing，演出两个效果都在', () => {
  const result = step('playing', { type: 'fail' }, { restartOnFail: false })
  assert.equal(result.state, 'failing')
  assert.deepEqual(result.effects, ['playFailSound', 'startFailSequence'])
})

test('fail（22e-2b）：PF 默认（restartOnFail 真）playing → restarting，停循环音并重开；不产出 playFailSound、startFailSequence（官方 Player.cs:991）', () => {
  const result = step('playing', { type: 'fail' }, { restartOnFail: true })
  // 官方 `Player.cs:1004-1005`：失败即重开调的是 `Restart(true)`，快速支。
  assert.deepEqual(result, { state: 'restarting', effects: ['suppressLoops', 'quickRestartRun'] })
  assert.ok(!result.effects.includes('playFailSound'), '失败样本不应该起播')
  assert.ok(!result.effects.includes('startFailSequence'), '失败演出不应该开始')
  assert.ok(!result.effects.includes('showFailMenu'), '不露出失败层：重开直接接在后面')
})

test('restarting（22e-2b）：只有 playing 能进入；在 restarting 里 requestPause/fail/complete 都被吃掉，ready 不回到 playing（重建完成由 requestRestart 派发 ready，那时已是 loading）', () => {
  assert.deepEqual(step('restarting', { type: 'requestPause', source: 'key' }), { state: 'restarting', effects: [] })
  assert.deepEqual(step('restarting', { type: 'complete' }), { state: 'restarting', effects: [] })
  assert.deepEqual(step('restarting', { type: 'ready' }), { state: 'restarting', effects: [] })
  assert.deepEqual(step('restarting', { type: 'failAnimationComplete' }), { state: 'restarting', effects: [] })
  assert.deepEqual(step('restarting', { type: 'requestResume' }), { state: 'restarting', effects: [] })
  assert.deepEqual(step('loading', { type: 'fail' }, { restartOnFail: true }), { state: 'loading', effects: [] })
})

test('complete：playing → resultsPending + scheduleResults（21c：通关不立即进结算，官方 progressToResults(true) 带 1000ms 延迟）；failing 状态收到 complete 被吃掉（fail 演出优先）', () => {
  const result = step('playing', { type: 'complete' })
  assert.equal(result.state, 'resultsPending')
  assert.deepEqual(result.effects, ['scheduleResults'])
  assert.ok(!result.effects.includes('pauseClock'), '通关路径不停时钟——官方只有 onFailComplete 才 Stop()（Player.cs:1022）')

  // 这正是「taiko 恰好在最后一个物件判定失败」那条陷阱：同一帧 hasFailed 与 isComplete 同时为真时，
  // 调用方必须先派发 fail、只要还在 failing 就不能再让 complete 把它跳过 2.5 秒演出直接结束。
  assert.deepEqual(step('failing', { type: 'complete' }), { state: 'failing', effects: [] })
})

test('complete 带 withDelay:false（37c 尾声跳过，官方 `RequestSkip = () => progressToResults(false)`，Player.cs:516、:868）：playing → finished + finishRun，不排 1000ms 延迟；非 playing 状态仍被吃掉', () => {
  assert.deepEqual(step('playing', { type: 'complete', withDelay: false }), { state: 'finished', effects: ['finishRun'] })
  // 显式 withDelay:true 与缺省同形：官方 `checkScoreCompleted` 末尾的 `progressToResults(true)`。
  assert.deepEqual(step('playing', { type: 'complete', withDelay: true }), { state: 'resultsPending', effects: ['scheduleResults'] })
  assert.deepEqual(step('failing', { type: 'complete', withDelay: false }), { state: 'failing', effects: [] })
  assert.deepEqual(step('resultsPending', { type: 'complete', withDelay: false }), { state: 'resultsPending', effects: [] })
})

test('resultsDelayElapsed：resultsPending → finished + finishRun（延迟到点才进结算）；非 resultsPending 状态是 no-op', () => {
  const result = step('resultsPending', { type: 'resultsDelayElapsed' })
  assert.equal(result.state, 'finished')
  assert.deepEqual(result.effects, ['finishRun'])

  for (const s of ['loading', 'playing', 'paused', 'resumeGate', 'failing', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'resultsDelayElapsed' }), { state: s, effects: [] }, `${s} 状态不应该响应 resultsDelayElapsed`)
  }
})

test('incomplete：resultsPending → playing + cancelScheduledResults（对应官方回放被倒回、HasCompleted 翻回 false 取消已排队的结算延迟）；非 resultsPending 状态是 no-op', () => {
  const result = step('resultsPending', { type: 'incomplete' })
  assert.equal(result.state, 'playing')
  assert.deepEqual(result.effects, ['cancelScheduledResults'])

  for (const s of ['loading', 'playing', 'paused', 'resumeGate', 'failing', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'incomplete' }), { state: s, effects: [] }, `${s} 状态不应该响应 incomplete`)
  }
})

test('resultsPending 期间 fail/complete/requestResume/gateResumeClicked/ready 全是 no-op（不会再有新判定，Pause() 这条分支也走不通）', () => {
  assert.deepEqual(step('resultsPending', { type: 'fail' }), { state: 'resultsPending', effects: [] })
  assert.deepEqual(step('resultsPending', { type: 'complete' }), { state: 'resultsPending', effects: [] })
  assert.deepEqual(step('resultsPending', { type: 'requestResume' }), { state: 'resultsPending', effects: [] })
  assert.deepEqual(step('resultsPending', { type: 'gateResumeClicked' }), { state: 'resultsPending', effects: [] })
  assert.deepEqual(step('resultsPending', { type: 'ready' }), { state: 'resultsPending', effects: [] })
})

test('resultsPending 期间 requestPause（source: key，即 Esc）不是 no-op——官方 PerformExitWithConfirmation() 在 Pause() 分支走不通时落到 PerformExit()，其 :684-686 对已通关实例强制立即 progressToResults(false)：resultsPending → finished，取消已排队的延迟 + 直接结算', () => {
  const result = step('resultsPending', { type: 'requestPause', source: 'key' })
  assert.equal(result.state, 'finished')
  assert.deepEqual(result.effects, ['cancelScheduledResults', 'finishRun'])
})

// 21c 核实修复：refuted「失焦/隐藏没有官方对应路径」——`Player.cs:567-579`
// `updatePauseOnFocusLostState()` 自己的 `:569` `if (!pausingSupportedByCurrentState) return;`，
// `resultsPending` 期间 `ValidForResume===false` ⇒ 直接吃掉，延迟照常走完。这条测试对着修复前的
// 实现（`source==='focus'` 与 `'key'` 走同一条分支）会红：修复前两者都返回
// `{ state: 'finished', effects: [...] }`，与这里断言的 NO_OP 矛盾。
test('resultsPending 期间 requestPause（source: focus，即窗口失焦/文档不可见）是 no-op——与 source: key 行为不同', () => {
  const result = step('resultsPending', { type: 'requestPause', source: 'focus' })
  assert.deepEqual(result, { state: 'resultsPending', effects: [] })
})

test('requestPause 的 key/focus 两种来源在 resultsPending 与 failing 之外的状态下行为完全一致', () => {
  for (const s of ['loading', 'playing', 'paused', 'resumeGate', 'failed', 'finished'] as const) {
    assert.deepEqual(
      step(s, { type: 'requestPause', source: 'key' }),
      step(s, { type: 'requestPause', source: 'focus' }),
      `${s} 状态下 key/focus 应该走同一条分支`,
    )
  }
})

test('failAnimationComplete：failing → failed，停时钟 + 弹失败层，不进结算（21b-1，取代 finished + finishRun）；非 failing 状态是 no-op', () => {
  const result = step('failing', { type: 'failAnimationComplete' })
  assert.equal(result.state, 'failed')
  assert.deepEqual(result.effects, ['pauseClock', 'showFailMenu'])
  assert.ok(!result.effects.includes('finishRun'), '失败的一局不进结算——官方 onFailComplete 只停钟、弹失败层（Player.cs:1020-1025）')

  assert.deepEqual(step('playing', { type: 'failAnimationComplete' }), { state: 'playing', effects: [] })
})

test('requestPause 在 loading/paused/failed/finished 状态下都是 no-op（resultsPending 与 failing 不是 no-op，见专门用例）', () => {
  for (const s of ['loading', 'paused', 'failed', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'requestPause', source: 'key' }), { state: s, effects: [] }, `${s} 不应该响应 requestPause`)
  }
})

test('requestResume 在 loading/playing/resumeGate/failing/failed/resultsPending/finished 状态下都是 no-op', () => {
  for (const s of ['loading', 'playing', 'resumeGate', 'failing', 'failed', 'resultsPending', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'requestResume' }), { state: s, effects: [] }, `${s} 不应该响应 requestResume`)
  }
})

test('RESULTS_DISPLAY_DELAY_MS === 1000（Player.cs:51 RESULTS_DISPLAY_DELAY）', () => {
  assert.equal(RESULTS_DISPLAY_DELAY_MS, 1000)
})

// 21b-1 号票：失败层与失败后的流程。
test('failing 中按返回键（source: key）：演出直接跳到结束、停钟、弹失败层，不进结算、不退出（官方 PerformExitWithConfirmation 的 FinishTransforms(true)，Player.cs:650-653）', () => {
  const result = step('failing', { type: 'requestPause', source: 'key' })
  assert.equal(result.state, 'failed')
  assert.deepEqual(result.effects, ['finishFailAnimation', 'pauseClock', 'showFailMenu'])
  assert.ok(!result.effects.includes('finishRun'), '失败层不是结算')
})

test('failing 中失焦（source: focus）是 NO_OP：失败后 pausingSupportedByCurrentState 为假（Player.cs:1055-1060），演出照常走完', () => {
  assert.deepEqual(step('failing', { type: 'requestPause', source: 'focus' }), { state: 'failing', effects: [] })
})

test('failed 状态：暂停（key/focus）、恢复、恢复确认门、失败、完成、结算延迟、判定回退全部不响应（Player.cs:1055-1066）', () => {
  const events = [
    { type: 'requestPause', source: 'key' },
    { type: 'requestPause', source: 'focus' },
    { type: 'requestResume' },
    { type: 'gateResumeClicked' },
    { type: 'fail' },
    { type: 'complete' },
    { type: 'failAnimationComplete' },
    { type: 'resultsDelayElapsed' },
    { type: 'incomplete' },
    { type: 'ready' },
  ] as const
  for (const event of events) {
    assert.deepEqual(step('failed', event), { state: 'failed', effects: [] }, `failed 不应该响应 ${event.type}`)
  }
})

test('fail 的效果顺序：失败样本排在频率补间之前（21b-1；28b 验收第 2 条：时序在补间开始的同时或之前）', () => {
  const effects = step('playing', { type: 'fail' }).effects
  assert.ok(effects.indexOf('playFailSound') >= 0, '进入失败演出时必须播失败样本')
  assert.ok(effects.indexOf('playFailSound') < effects.indexOf('startFailSequence'))
})

test('menuKindFor：暂停层与失败层分开，其余状态不露菜单（恢复确认门不是菜单）', () => {
  assert.equal(menuKindFor('paused'), 'pause')
  assert.equal(menuKindFor('failed'), 'fail')
  for (const s of ['loading', 'playing', 'resumeGate', 'failing', 'resultsPending', 'finished'] as const) {
    assert.equal(menuKindFor(s), null, `${s} 不露菜单`)
  }
})

test('canRestartFrom（16d）：除装配中、已离开、已在重开之外的状态都能重开——官方 `Player.Restart` 只看 AllowRestart，暂停只停游戏时钟、不挡快捷键', () => {
  for (const s of ['playing', 'paused', 'resumeGate', 'replayPaused', 'failing', 'failed', 'resultsPending'] as const) {
    assert.equal(canRestartFrom(s), true, `${s} 能重开`)
  }
  for (const s of ['loading', 'restarting', 'finished'] as const) {
    assert.equal(canRestartFrom(s), false, `${s} 不能重开`)
  }
})

test('restart（16d）：能重开的状态都进 restarting，效果是 restartRun（普通）或 quickRestartRun（快速）；已在重开、装配中、已离开静默忽略', () => {
  for (const s of ['playing', 'paused', 'resumeGate', 'replayPaused', 'failing', 'failed'] as const) {
    assert.deepEqual(step(s, { type: 'restart', quick: false }), { state: 'restarting', effects: ['restartRun'] }, `${s} 普通`)
    assert.deepEqual(step(s, { type: 'restart', quick: true }), { state: 'restarting', effects: ['quickRestartRun'] }, `${s} 快速`)
  }
  for (const s of ['loading', 'restarting', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'restart', quick: true }), { state: s, effects: [] }, `${s} 不响应`)
  }
})

test('restart（16d）：已通关等结算时重开，先撤掉排好的结算（官方 `Restart` 先置 isRestarting，`PerformExit` 不再强推结算，`Player.cs:681-685`）', () => {
  assert.deepEqual(step('resultsPending', { type: 'restart', quick: true }), { state: 'restarting', effects: ['cancelScheduledResults', 'quickRestartRun'] })
  assert.deepEqual(step('resultsPending', { type: 'restart', quick: false }), { state: 'restarting', effects: ['cancelScheduledResults', 'restartRun'] })
})

test('quickExit（16d）：游玩中、暂停、失败层等直接退出回选歌页（quitRun）；已通关等结算时与 Esc 同样，立即结算（官方 `PerformExit` 的 HasPassed 分支）；装配中、重开中、已离开忽略', () => {
  for (const s of ['playing', 'paused', 'resumeGate', 'replayPaused', 'failing', 'failed'] as const) {
    assert.deepEqual(step(s, { type: 'quickExit' }), { state: 'finished', effects: ['quitRun'] }, s)
  }
  assert.deepEqual(step('resultsPending', { type: 'quickExit' }), { state: 'finished', effects: ['cancelScheduledResults', 'finishRun'] })
  for (const s of ['loading', 'restarting', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'quickExit' }), { state: s, effects: [] }, `${s} 不响应`)
  }
})


// #121：漫游实况局的 Backspace 回退 10 秒（能不能回退由 `Gameplay.svelte` 判，见 `radioAuto.ts` 的 `rewindKeyAction`）。
// 有意偏离官方，见 #121：官方单人游玩没有回退，失败是终局（`Player.cs:989-1025`、`FailAnimationContainer.cs`）。
test('#121 rewind：游玩中原地回退（不停钟）；失败演出中撤掉演出再回退；失败层上撤掉演出、回退、恢复时钟；其余状态与观看局不响应', () => {
  assert.deepEqual(step('playing', { type: 'rewind' }), { state: 'playing', effects: ['rewindRun'] })
  assert.deepEqual(step('failing', { type: 'rewind' }), { state: 'playing', effects: ['cancelFailSequence', 'rewindRun'] })
  assert.deepEqual(step('failed', { type: 'rewind' }), { state: 'playing', effects: ['cancelFailSequence', 'rewindRun', 'resumeClock'] })
  for (const state of ['loading', 'paused', 'resumeGate', 'replayPaused', 'restarting', 'resultsPending', 'finished'] as const) {
    assert.deepEqual(step(state, { type: 'rewind' }), { state, effects: [] }, state)
  }
  for (const state of ['playing', 'failing', 'failed'] as const) {
    const watched = transitionPlayState({ state, event: { type: 'rewind' }, usesResumeGate: false, pauseCooldownActive: false, restartOnFail: false, watching: true })
    assert.deepEqual(watched, { state, effects: [] }, `观看局 ${state}`)
  }
})
