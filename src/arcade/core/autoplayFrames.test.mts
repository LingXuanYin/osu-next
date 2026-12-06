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
import { AUTOPLAY_TAP_HOLD_MS, framesFromPositionTargets, framesFromTargets, mergeArcadeFrames } from './autoplayFrames.ts'
import type { ArcadeInput, ArcadePositionInput } from './types.ts'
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

// ---- position autoplay (#160 Pair 2 prerequisite) --------------------------------------------------------------------

function positions(frames: readonly ReplayFrame[]): ArcadePositionInput[] {
  return frames.map((f) => {
    const input = f.action as ArcadeInput
    assert.equal(input.kind, 'position')
    assert.equal(input.timeMs, f.timeMs)
    return input as ArcadePositionInput
  })
}

test('position autoplay: strictly ascending frames at the chosen rate that reach every target exactly at its time', () => {
  const targets = [
    { timeMs: 1000, x: 0.2, y: 0.9 },
    { timeMs: 1500, x: 0.8, y: 0.9 },
    { timeMs: 1600, x: 0.8, y: 0.9 },
    { timeMs: 2600, x: 0.1, y: 0.4 },
  ]
  for (const fps of [30, 60, 120]) {
    const frames = positions(framesFromPositionTargets(targets, { fps }))
    const step = 1000 / fps
    for (let i = 1; i < frames.length; i++) {
      const dt = frames[i]!.timeMs - frames[i - 1]!.timeMs
      assert.ok(dt > 0, `fps ${fps}: strictly ascending at ${i}`)
    }
    for (const t of targets) {
      // The position at T is the latest frame at or before T (positions hold between frames).
      const f = frames.filter((p) => p.timeMs <= t.timeMs).at(-1)!
      assert.deepEqual([f.x, f.y], [t.x, t.y], `fps ${fps}: target reached at ${t.timeMs}`)
      if (t.timeMs !== 1600) assert.equal(f.timeMs, t.timeMs, `fps ${fps}: a moving target gets a frame at its exact time`)
    }
    const first = frames[0]!
    assert.deepEqual([first.timeMs, first.x, first.y], [0, 0.5, 0.5], 'starts at the origin one lead-in before the first target')
    // Smooth: no frame moves more than 1.5x (smoothstep's peak slope) the average speed of its segment, and while moving
    // frames are at most one step apart.
    const segments = [{ timeMs: 0, x: 0.5, y: 0.5 }, ...targets]
    for (let s = 1; s < segments.length; s++) {
      const a = segments[s - 1]!
      const b = segments[s]!
      const inside = frames.filter((f) => f.timeMs > a.timeMs && f.timeMs <= b.timeMs)
      if (a.x === b.x && a.y === b.y) {
        assert.equal(inside.length, 0, `fps ${fps}: no frames while standing still (${a.timeMs}-${b.timeMs})`)
        continue
      }
      const maxStepX = (1.5 * Math.abs(b.x - a.x) * step) / (b.timeMs - a.timeMs) + 1e-4
      let prev = frames.filter((f) => f.timeMs <= a.timeMs).at(-1)!
      let prevTimeMs = a.timeMs
      for (const f of inside) {
        assert.ok(Math.abs(f.x - prev.x) <= maxStepX, `fps ${fps}: smooth at ${f.timeMs}`)
        assert.ok(f.timeMs - prevTimeMs <= step + 1e-9, `fps ${fps}: rate at ${f.timeMs}`)
        prevTimeMs = f.timeMs
        const lo = Math.min(a.x, b.x) - 1e-9
        const hi = Math.max(a.x, b.x) + 1e-9
        assert.ok(f.x >= lo && f.x <= hi, `fps ${fps}: no overshoot at ${f.timeMs}`)
        prev = f
      }
    }
  }
})

test('position autoplay: maxMoveMs waits in place and moves only during the last part of a long gap; origin and start are options', () => {
  const frames = positions(framesFromPositionTargets([{ timeMs: 5000, x: 0.9, y: 0.5 }], { origin: { x: 0.1, y: 0.5 }, startMs: 0, maxMoveMs: 300 }))
  assert.deepEqual([frames[0]!.timeMs, frames[0]!.x], [0, 0.1])
  assert.ok(frames[1]!.timeMs > 4700 && frames[1]!.timeMs <= 4700 + 1000 / 60, `first moving frame at ${frames[1]!.timeMs}`)
  assert.deepEqual([frames.at(-1)!.timeMs, frames.at(-1)!.x], [5000, 0.9])
  assert.deepEqual(framesFromPositionTargets([]), [])
})

test('position autoplay: targets at the same time keep the later one (input order)', () => {
  const frames = positions(framesFromPositionTargets([{ timeMs: 1000, x: 0.2, y: 0.5 }, { timeMs: 1000, x: 0.7, y: 0.5 }], { startMs: 1000 }))
  assert.deepEqual(frames.map((f) => [f.timeMs, f.x]), [[1000, 0.7]])
})

test('mergeArcadeFrames: ascending; at equal times positions come first, then releases, then presses', () => {
  const buttons = framesFromTargets([{ time: 1000, endTime: 1500, action: 'drag' }, { time: 1500, endTime: 1500, action: 'drag' }])
  const moves = framesFromPositionTargets([{ timeMs: 1000, x: 0.2, y: 0.5 }, { timeMs: 1500, x: 0.4, y: 0.5 }], { fps: 10, startMs: 1000 })
  const merged = mergeArcadeFrames(buttons, moves)
  assert.equal(merged.length, buttons.length + moves.length)
  const labels = merged.filter((f) => f.timeMs === 1000 || f.timeMs === 1500).map((f) => {
    const input = f.action as ArcadeInput
    return `${f.timeMs}:${input.kind}`
  })
  assert.deepEqual(labels, ['1000:position', '1000:press', '1500:position', '1500:release', '1500:press'])
  for (let i = 1; i < merged.length; i++) assert.ok(merged[i]!.timeMs >= merged[i - 1]!.timeMs)
})
