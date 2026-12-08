// #160 Trace on the `ModeRuleset` seam: the registry builds it, autoplay plays every chart perfectly with one finger,
// a single finger can play holds and the next node, and an autoplay replay survives recorder -> codec -> resimulate.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap } from '../../beatmap/types.ts'
import { createModeRuleset } from '../../modes/registry.ts'
import type { ModeRuleset, ModeRulesetScoreState } from '../../modes/types.ts'
import { generateAutoplayFrames } from '../../replay/autoplay/index.ts'
import { decodeReplay, encodeReplay } from '../../replay/codec.ts'
import { createReplayRecorder } from '../../replay/recorder.ts'
import { resimulateReplay } from '../../replay/resimulate.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { arcadeModeDef } from '../registry.ts'
import type { ArcadeButtonInput } from '../core/types.ts'
import { TRACE_ACTION, TRACE_CONVERTER_VERSION } from './convert.ts'
import { traceMode, TRACE_KEYS } from './index.ts'
import { TraceRuleset } from './TraceRuleset.ts'
import { randomBeatmap, SOURCE_MODES, sourceFixture, traceShapesBeatmap } from './traceFixtures.mts'

function play(ruleset: ModeRuleset, frames: readonly ReplayFrame[], endMs: number): void {
  for (const f of frames) {
    ruleset.advance(f.timeMs)
    ruleset.applyInput(f.action)
  }
  ruleset.advance(endMs)
}

function count(state: ModeRulesetScoreState, result: HitResult): number {
  return state.scoreResultCounts.get(result) ?? 0
}

function lastEnd(ruleset: TraceRuleset): number {
  return Math.max(0, ...ruleset.traceObjects.map((o) => o.endTime)) + 2000
}

test('registry: trace is the Trace ruleset, with one action on space and every letter', () => {
  assert.equal(arcadeModeDef('trace'), traceMode)
  assert.ok(createModeRuleset('trace') instanceof TraceRuleset)
  assert.equal(traceMode.converterVersion, TRACE_CONVERTER_VERSION)
  assert.deepEqual(traceMode.keyCounterActions, [TRACE_ACTION])
  assert.deepEqual(traceMode.keyBindings[TRACE_ACTION], TRACE_KEYS)
  assert.equal(TRACE_KEYS.length, 27)
  assert.ok(TRACE_KEYS.includes('space') && TRACE_KEYS.includes('z') && TRACE_KEYS.includes('a'))
  assert.deepEqual(traceMode.resultKinds, [HitResult.Great, HitResult.Ok, HitResult.Miss, HitResult.LargeTickHit, HitResult.LargeTickMiss])
})

test('autoplay on every fixture: every judgement maximal, accuracy 1, full combo, complete, one finger only', () => {
  const maps: Array<[string, Beatmap]> = [...SOURCE_MODES.map((m): [string, Beatmap] => [m, sourceFixture(m)]), ['shapes', traceShapesBeatmap()], ['random', randomBeatmap(5)]]
  for (const [where, beatmap] of maps) {
    const ruleset = createModeRuleset('trace') as TraceRuleset
    ruleset.loadBeatmap(beatmap)
    const frames = generateAutoplayFrames('trace', ruleset)
    assert.ok(frames.length > 0, where)
    assert.ok(
      frames.every((f) => (f.action as ArcadeButtonInput).source === 0),
      `${where}: the converter leaves room to lift after every hold, so autoplay never needs a second finger`,
    )
    play(ruleset, frames, lastEnd(ruleset))
    const state = ruleset.getScoreState()
    assert.equal(state.accuracy, 1, where)
    assert.equal(state.judgedCount, state.totalCount, where)
    assert.ok(ruleset.isComplete(), where)
    assert.equal(count(state, HitResult.Miss) + count(state, HitResult.Ok) + count(state, HitResult.LargeTickMiss), 0, where)
    assert.equal(state.highestCombo, state.totalCount, where)
    assert.equal(state.totalScore, 1_000_000, where)
    const holds = ruleset.traceObjects.filter((o) => o.kind !== 'tap').length
    assert.equal(count(state, HitResult.LargeTickHit), holds, where)
  }
})

test('one finger: hold through a hold, lift, tap the next node; releasing a hold early breaks it', () => {
  const ruleset = createModeRuleset('trace') as TraceRuleset
  ruleset.loadBeatmap(traceShapesBeatmap())
  // Objects 2 (hold 1500..1890) and 3 (tap 2000).
  const press = (timeMs: number): ArcadeButtonInput => ({ kind: 'press', action: TRACE_ACTION, timeMs, source: 0 })
  const release = (timeMs: number): ArcadeButtonInput => ({ kind: 'release', action: TRACE_ACTION, timeMs, source: 0 })
  for (const [t, input] of [
    [1000, press(1000)],
    [1040, release(1040)],
    [1250, press(1250)],
    [1290, release(1290)],
    [1500, press(1500)],
    [1950, release(1950)],
    [2000, press(2000)],
    [2040, release(2040)],
    [2250, press(2250)],
    [2300, release(2300)],
  ] as const) {
    ruleset.advance(t)
    ruleset.applyInput(input)
  }
  ruleset.advance(2600)
  const lane = ruleset.laneObjects
  assert.deepEqual(
    lane.slice(0, 5).map((o) => [o.headResult, o.tailResult]),
    [
      [HitResult.Great, null],
      [HitResult.Great, null],
      [HitResult.Great, HitResult.LargeTickHit],
      [HitResult.Great, null],
      [HitResult.Great, HitResult.LargeTickMiss],
    ],
  )
})

test('isHeld follows the fingers: reference-counted across sources', () => {
  const ruleset = createModeRuleset('trace') as TraceRuleset
  ruleset.loadBeatmap(traceShapesBeatmap())
  assert.equal(ruleset.isHeld, false)
  ruleset.advance(900)
  ruleset.applyInput({ kind: 'press', action: TRACE_ACTION, timeMs: 900, source: 0 })
  ruleset.applyInput({ kind: 'press', action: TRACE_ACTION, timeMs: 901, source: 1 })
  ruleset.applyInput({ kind: 'release', action: TRACE_ACTION, timeMs: 902, source: 0 })
  assert.equal(ruleset.isHeld, true)
  ruleset.applyInput({ kind: 'release', action: TRACE_ACTION, timeMs: 903, source: 1 })
  assert.equal(ruleset.isHeld, false)
})

test('autoplay replay round trip: recorder -> codec -> resimulate gives the same final state; converter version is carried', () => {
  for (const [beatmap, mods] of [
    [traceShapesBeatmap(), ['DT']],
    [sourceFixture('mania'), ['EZ', 'NF']],
  ] as const) {
    const live = createModeRuleset('trace') as TraceRuleset
    live.loadBeatmap(beatmap, { mods })
    const frames = generateAutoplayFrames('trace', live)
    const recorder = createReplayRecorder('trace', mods, {}, traceMode.converterVersion)
    for (const f of frames) recorder.record(f.action)
    play(live, frames, lastEnd(live))
    const replay = decodeReplay(encodeReplay(recorder.finish()))
    assert.equal(replay.mode, 'trace')
    assert.equal(replay.converterVersion, TRACE_CONVERTER_VERSION)
    const again = resimulateReplay(beatmap, replay)
    const final = live.getScoreState()
    assert.equal(again.totalScore, final.totalScore)
    assert.equal(again.accuracy, 1)
    assert.equal(again.highestCombo, final.highestCombo)
    assert.equal(again.judgedCount, final.judgedCount)
    assert.deepEqual([...again.scoreResultCounts], [...final.scoreResultCounts])
  }
})
