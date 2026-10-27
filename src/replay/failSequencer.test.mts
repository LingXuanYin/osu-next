// 27-2：回放失败指示器的逐帧排程（`failSequencer.ts`）单测。纯函数，不起 AudioContext。
//
// 覆盖 27 票面验收的几条逻辑面：挂上只做一次（音量不累乘、音效不重播）；回退越过 T_fail 复位、再前进按同一个
// T_fail 重新挂（路径无关）；暂停中越过 T_fail 时扫频不排、低通定格，恢复播放的那一帧按那一刻的游戏时间重排；
// T_fail 换了值整体重挂；m = 0 时不排斜坡。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stepReplayFailSequence, NO_REPLAY_FAIL_TRACK, type ReplayFailStepInput, type ReplayFailTrack, type ReplayFailAction } from './failSequencer.ts'

const T = 1000
const BASE_RATE = 1.5
const VOLUME = 0.8

function input(over: Partial<ReplayFailStepInput>): ReplayFailStepInput {
  return { nowMs: 0, failTimeMs: T, playing: true, baseRate: BASE_RATE, volume: VOLUME, clockGeneration: 0, ...over }
}

/** 连续推进多帧，返回每一帧的动作与最终状态。 */
function run(frames: Array<Partial<ReplayFailStepInput>>, start: ReplayFailTrack = NO_REPLAY_FAIL_TRACK) {
  let track = start
  const perFrame: ReplayFailAction[][] = []
  for (const f of frames) {
    const step = stepReplayFailSequence(track, input(f))
    track = step.next
    perFrame.push([...step.actions])
  }
  return { track, perFrame }
}

const kinds = (actions: readonly ReplayFailAction[]) => actions.map((a) => a.kind)

test('没有失败（T_fail 为 null）：不产生任何动作，状态保持初始值', () => {
  const step = stepReplayFailSequence(NO_REPLAY_FAIL_TRACK, input({ nowMs: 5000, failTimeMs: null }))
  assert.deepEqual(step.actions, [])
  assert.deepEqual(step.next, NO_REPLAY_FAIL_TRACK)
})

test('T_fail 之前：不挂上、不起播、不排斜坡（指示器也还没出现）', () => {
  const step = stepReplayFailSequence(NO_REPLAY_FAIL_TRACK, input({ nowMs: T - 1 }))
  assert.deepEqual(step.actions, [])
  assert.equal(step.next.engagedFailTimeMs, null)
})

test('恰好越过 T_fail（播放中）：挂上、起播音效、按 m=1 排扫频斜坡、低通跟随，顺序固定', () => {
  const step = stepReplayFailSequence(NO_REPLAY_FAIL_TRACK, input({ nowMs: T }))
  assert.deepEqual(step.actions, [
    { kind: 'engage', baseVolume: VOLUME },
    { kind: 'playSound' },
    { kind: 'rampFrequency', fromRate: BASE_RATE, failTimeMs: T },
    { kind: 'lowpassFollow', failTimeMs: T },
  ])
  assert.equal(step.next.engagedFailTimeMs, T)
  assert.equal(step.next.soundInitiated, true)
  assert.equal(step.next.rampGeneration, 0)
})

test('越过之后的每一帧只做低通跟随：不重复挂上、不重复起播、不重复排斜坡（同一代数）', () => {
  const { perFrame } = run([{ nowMs: T }, { nowMs: T + 16 }, { nowMs: T + 32 }, { nowMs: T + 600 }])
  assert.deepEqual(kinds(perFrame[1]!), ['lowpassFollow'])
  assert.deepEqual(kinds(perFrame[2]!), ['lowpassFollow'])
  assert.deepEqual(kinds(perFrame[3]!), ['lowpassFollow'])
})

test('扫频斜坡的起点乘数 = 基准 × m(g)，m(g) = 1 − (g − T)/1000（越过时刻晚于 T 也照此）', () => {
  const step = stepReplayFailSequence(NO_REPLAY_FAIL_TRACK, input({ nowMs: T + 500 }))
  const ramp = step.actions.find((a) => a.kind === 'rampFrequency')
  assert.ok(ramp && ramp.kind === 'rampFrequency')
  assert.ok(Math.abs(ramp.fromRate - BASE_RATE * 0.5) < 1e-12, `应为 ${BASE_RATE * 0.5}，实际 ${ramp.fromRate}`)
  assert.equal(ramp.failTimeMs, T, "rampFrequency 带上零点 T_fail（调用方在排斜坡的那一刻重算起点）")
})

test('m = 0（越过 T + 1000）：不再排扫频斜坡，低通照常跟随', () => {
  const step = stepReplayFailSequence(NO_REPLAY_FAIL_TRACK, input({ nowMs: T + 1000 }))
  assert.equal(
    step.actions.some((a) => a.kind === 'rampFrequency'),
    false,
  )
  assert.equal(step.actions.at(-1)?.kind, 'lowpassFollow')
})

test('倒回越过 T_fail：指示器复位、音效停止，且停止与复位只在越过的那一帧发生一次', () => {
  const { track, perFrame } = run([{ nowMs: T }, { nowMs: T - 1 }, { nowMs: T - 100 }])
  assert.deepEqual(perFrame[1], [{ kind: 'reset', baseVolume: VOLUME }, { kind: 'stopSound' }])
  assert.deepEqual(perFrame[2], [], '已经复位之后不再重复')
  assert.equal(track.engagedFailTimeMs, null)
  assert.equal(track.soundInitiated, false)
})

test('倒回再前进：得到的动作与第一次越过完全相同（路径无关），音效重新播放一次', () => {
  const first = run([{ nowMs: T, clockGeneration: 0 }]).perFrame[0]!
  const { perFrame } = run([
    { nowMs: T, clockGeneration: 0 },
    { nowMs: T - 300, clockGeneration: 1 },
    { nowMs: T, clockGeneration: 2 },
  ])
  assert.deepEqual(perFrame[2], first.map((a) => ({ ...a })), '再前进的那一帧与第一次越过的动作逐项相同')
  assert.deepEqual(kinds(perFrame[2]!), ['engage', 'playSound', 'rampFrequency', 'lowpassFollow'])
})

test('暂停中越过 T_fail：挂上与低通定格照常，扫频不排（斜坡在不播放时不做事），音效不起播（速率为 0）', () => {
  const step = stepReplayFailSequence(NO_REPLAY_FAIL_TRACK, input({ nowMs: T + 200, playing: false }))
  assert.deepEqual(step.actions, [
    { kind: 'engage', baseVolume: VOLUME },
    { kind: 'lowpassHold', failTimeMs: T },
  ])
  assert.equal(step.next.soundInitiated, false)
  assert.equal(step.next.rampGeneration, null)
})

test('暂停中越过之后恢复播放：那一帧按那一刻的游戏时间重排斜坡（起点 = 基准 × m(g)），并补播音效', () => {
  const { perFrame, track } = run([
    { nowMs: T + 200, playing: false, clockGeneration: 0 },
    { nowMs: T + 300, playing: false, clockGeneration: 0 },
    { nowMs: T + 300, playing: true, clockGeneration: 1 }, // resume：代数已经变化
  ])
  assert.deepEqual(perFrame[1], [{ kind: 'lowpassHold', failTimeMs: T }], '暂停中每帧只定格')
  const resumed = perFrame[2]!
  assert.deepEqual(kinds(resumed), ['playSound', 'rampFrequency', 'lowpassFollow'])
  const ramp = resumed[1]!
  assert.ok(ramp.kind === 'rampFrequency')
  assert.ok(Math.abs(ramp.fromRate - BASE_RATE * 0.7) < 1e-12, `m(1300) = 0.7，应为 ${BASE_RATE * 0.7}，实际 ${ramp.fromRate}`)
  assert.equal(track.rampGeneration, 1)
})

test('播放中 seek（代数变化、仍在播放）：扫频按此刻重排，但不重新挂上、不重播音效', () => {
  const { perFrame } = run([
    { nowMs: T + 100, clockGeneration: 0 },
    { nowMs: T + 400, clockGeneration: 1 }, // seek 之后仍在播放的那一帧
  ])
  assert.deepEqual(kinds(perFrame[1]!), ['rampFrequency', 'lowpassFollow'])
  const ramp = perFrame[1]![0]!
  assert.ok(ramp.kind === 'rampFrequency')
  assert.ok(Math.abs(ramp.fromRate - BASE_RATE * 0.6) < 1e-12)
})

test('T_fail 换了一个值（回退后再次失败的时刻不同）：先复位，再按新的 T_fail 整体重挂', () => {
  const step = stepReplayFailSequence(
    { engagedFailTimeMs: T, soundInitiated: true, rampGeneration: 0, baseVolume: VOLUME },
    input({ nowMs: 2100, failTimeMs: 2000, clockGeneration: 0 }),
  )
  assert.deepEqual(kinds(step.actions), ['reset', 'stopSound', 'engage', 'playSound', 'rampFrequency', 'lowpassFollow'])
  assert.equal(step.next.engagedFailTimeMs, 2000)
})

test('音量以挂上时的基准为准：越过时的音量被记下，复位时用它（不是 0.5 倍之后的值）', () => {
  const { track, perFrame } = run([{ nowMs: T, volume: 0.6 }, { nowMs: T - 1, volume: 0.3 }])
  assert.deepEqual(perFrame[0]![0], { kind: 'engage', baseVolume: 0.6 })
  assert.deepEqual(perFrame[1]![0], { kind: 'reset', baseVolume: 0.6 })
  assert.equal(track.baseVolume, 0.6)
})
