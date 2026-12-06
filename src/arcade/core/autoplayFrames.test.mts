// #160 S1: generic autoplay frames and the provisional autoplay round trip through the shared replay path
// (`generateAutoplayFrames` -> ruleset; recorder -> codec -> resimulate).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../../beatmap/types.ts'
import { createModeRuleset } from '../../modes/registry.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import { generateAutoplayFrames } from '../../replay/autoplay/index.ts'
import { decodeReplay, encodeReplay } from '../../replay/codec.ts'
import { createReplayRecorder } from '../../replay/recorder.ts'
import { resimulateReplay } from '../../replay/resimulate.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { AUTOPLAY_TAP_HOLD_MS, framesFromTargets } from './autoplayFrames.ts'
import { provisionalMode } from './provisional.ts'
import { arcadeModeDef } from '../registry.ts'

function fixture(mode: RulesetId): Beatmap {
  return parseBeatmap(readFileSync(new URL(`./fixtures/${mode}-mini.osu`, import.meta.url), 'utf8'), { onWarning: () => {} })
}

function play(ruleset: ModeRuleset, frames: readonly ReplayFrame[], endMs: number): void {
  for (const f of frames) {
    ruleset.advance(f.timeMs)
    ruleset.applyInput(f.action)
  }
  ruleset.advance(endMs)
}

test('framesFromTargets: press at time, release at max(time + 40, end); overlapping targets of one action use separate sources', () => {
  const frames = framesFromTargets([
    { time: 1000, endTime: 1000, action: 'tap' },
    { time: 1020, endTime: 1500, action: 'tap' },
    { time: 1100, endTime: 1100, action: 'lane1' },
    { time: 1200, endTime: 1200, action: 'tap' },
  ])
  assert.deepEqual(
    frames.map((f) => f.action),
    [
      { kind: 'press', action: 'tap', timeMs: 1000, source: 0 },
      { kind: 'press', action: 'tap', timeMs: 1020, source: 1 },
      { kind: 'release', action: 'tap', timeMs: 1000 + AUTOPLAY_TAP_HOLD_MS, source: 0 },
      { kind: 'press', action: 'lane1', timeMs: 1100, source: 0 },
      { kind: 'release', action: 'lane1', timeMs: 1140, source: 0 },
      { kind: 'press', action: 'tap', timeMs: 1200, source: 0 },
      { kind: 'release', action: 'tap', timeMs: 1240, source: 0 },
      { kind: 'release', action: 'tap', timeMs: 1500, source: 1 },
    ],
  )
  assert.ok(frames.every((f) => f.timeMs === (f.action as { timeMs: number }).timeMs))
})

test('framesFromTargets: a release and a press at the same time keep release first and reuse the source', () => {
  const frames = framesFromTargets([
    { time: 1000, endTime: 1000, action: 'tap' },
    { time: 1040, endTime: 1040, action: 'tap' },
  ])
  assert.deepEqual(
    frames.map((f) => f.action),
    [
      { kind: 'press', action: 'tap', timeMs: 1000, source: 0 },
      { kind: 'release', action: 'tap', timeMs: 1040, source: 0 },
      { kind: 'press', action: 'tap', timeMs: 1040, source: 0 },
      { kind: 'release', action: 'tap', timeMs: 1080, source: 0 },
    ],
  )
})

test('provisional autoplay on all four source fixtures: every judgement maximal, accuracy 1, full combo, complete', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    const beatmap = fixture(mode)
    // Built directly, not from the registry: each arcade id is swapped for its real mode as its lane lands.
    for (const [label, def] of [
      ['taps', provisionalMode('trace', { available: true })],
      ['holds', provisionalMode('trace', { available: true, holdSpans: true })],
    ] as const) {
      const ruleset = def.createRuleset()
      ruleset.loadBeatmap(beatmap)
      const frames = def.autoplay(ruleset)
      play(ruleset, frames, 10000)
      const state = ruleset.getScoreState()
      const where = `${mode} ${label}`
      assert.equal(state.accuracy, 1, where)
      assert.equal(state.judgedCount, state.totalCount, where)
      assert.ok(ruleset.isComplete(), where)
      assert.equal(state.scoreResultCounts.get(HitResult.Miss) ?? 0, 0, where)
      assert.equal(state.scoreResultCounts.get(HitResult.Ok) ?? 0, 0, where)
      assert.equal(state.highestCombo, state.totalCount, where)
      assert.equal(state.totalScore, 1_000_000, where)
    }
  }
})

// Goes through the registry on purpose (that is the path a stored arcade replay takes), so it holds for whichever dash mode is registered.
test('autoplay replay round trip: recorder -> codec -> resimulate gives the same final state; converter version is carried', () => {
  const beatmap = fixture('mania')
  const version = arcadeModeDef('dash').converterVersion
  const live = createModeRuleset('dash')
  live.loadBeatmap(beatmap, { mods: ['DT'] })
  const frames = generateAutoplayFrames('dash', live)
  const recorder = createReplayRecorder('dash', ['DT'], {}, version)
  for (const f of frames) recorder.record(f.action)
  play(live, frames, 10000)
  const replay = decodeReplay(encodeReplay(recorder.finish()))
  assert.equal(replay.mode, 'dash')
  assert.equal(replay.converterVersion, version)
  const again = resimulateReplay(beatmap, replay)
  const final = live.getScoreState()
  assert.equal(again.totalScore, final.totalScore)
  assert.equal(again.accuracy, 1)
  assert.equal(again.highestCombo, final.highestCombo)
  assert.deepEqual([...again.scoreResultCounts], [...final.scoreResultCounts])
})
