// 21 号票：`gameplayPlayState.ts` 的穷举转移测试——纯函数，不需要 DOM/AudioContext。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transitionPlayState, type GameplayPlayState } from './gameplayPlayState.ts'

function step(state: GameplayPlayState, event: Parameters<typeof transitionPlayState>[0]['event'], opts: { usesResumeGate?: boolean; pauseCooldownActive?: boolean } = {}) {
  return transitionPlayState({
    state,
    event,
    usesResumeGate: opts.usesResumeGate ?? false,
    pauseCooldownActive: opts.pauseCooldownActive ?? false,
  })
}

test('ready：loading → playing，无副作用；非 loading 状态收到 ready 是 no-op', () => {
  assert.deepEqual(step('loading', { type: 'ready' }), { state: 'playing', effects: [] })
  assert.deepEqual(step('playing', { type: 'ready' }), { state: 'playing', effects: [] })
})

test('requestPause：playing → paused，停时钟 + 亮暂停菜单', () => {
  const result = step('playing', { type: 'requestPause' })
  assert.equal(result.state, 'paused')
  assert.deepEqual(result.effects, ['pauseClock', 'showPauseMenu'])
})

test('requestPause：冷却期内（距上次暂停不足 1000ms 谱面时间）被拒绝，状态与副作用都不变', () => {
  const result = step('playing', { type: 'requestPause' }, { pauseCooldownActive: true })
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

test('gateResumeClicked：resumeGate → playing + 恢复时钟；非 resumeGate 状态是 no-op', () => {
  const result = step('resumeGate', { type: 'gateResumeClicked' })
  assert.equal(result.state, 'playing')
  assert.deepEqual(result.effects, ['hideResumeGate', 'resumeClock'])

  assert.deepEqual(step('paused', { type: 'gateResumeClicked' }), { state: 'paused', effects: [] })
})

test('resumeGate 阶段再次 requestPause：取消恢复，回到 paused 并重新亮出暂停菜单（不重复停时钟）', () => {
  const result = step('resumeGate', { type: 'requestPause' })
  assert.equal(result.state, 'paused')
  assert.deepEqual(result.effects, ['hideResumeGate', 'showPauseMenu'])
  assert.ok(!result.effects.includes('pauseClock'), '时钟本就还没重新启动，不应该再停一次')
})

test('fail：playing → failing，触发失败演出；非 playing 状态收到 fail 静默忽略', () => {
  const result = step('playing', { type: 'fail' })
  assert.equal(result.state, 'failing')
  assert.deepEqual(result.effects, ['startFailSequence'])

  for (const s of ['loading', 'paused', 'resumeGate', 'failing', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'fail' }), { state: s, effects: [] }, `${s} 状态不应该响应 fail`)
  }
})

test('complete：playing → finished + finishRun；failing 状态收到 complete 被吃掉（fail 演出优先）', () => {
  const result = step('playing', { type: 'complete' })
  assert.equal(result.state, 'finished')
  assert.deepEqual(result.effects, ['finishRun'])

  // 这正是「taiko 恰好在最后一个物件判定失败」那条陷阱：同一帧 hasFailed 与 isComplete 同时为真时，
  // 调用方必须先派发 fail、只要还在 failing 就不能再让 complete 把它跳过 2.5 秒演出直接结束。
  assert.deepEqual(step('failing', { type: 'complete' }), { state: 'failing', effects: [] })
})

test('failAnimationComplete：failing → finished，停时钟 + finishRun；非 failing 状态是 no-op', () => {
  const result = step('failing', { type: 'failAnimationComplete' })
  assert.equal(result.state, 'finished')
  assert.deepEqual(result.effects, ['pauseClock', 'finishRun'])

  assert.deepEqual(step('playing', { type: 'failAnimationComplete' }), { state: 'playing', effects: [] })
})

test('requestPause 在 loading/paused/failing/finished 状态下都是 no-op', () => {
  for (const s of ['loading', 'paused', 'failing', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'requestPause' }), { state: s, effects: [] }, `${s} 不应该响应 requestPause`)
  }
})

test('requestResume 在 loading/playing/resumeGate/failing/finished 状态下都是 no-op', () => {
  for (const s of ['loading', 'playing', 'resumeGate', 'failing', 'finished'] as const) {
    assert.deepEqual(step(s, { type: 'requestResume' }), { state: s, effects: [] }, `${s} 不应该响应 requestResume`)
  }
})
