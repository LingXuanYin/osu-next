// #160 Dash: the judgement core on the `ModeRuleset` seam (lanes, chords, the runner's lane and obstacles, seek), and
// autoplay (every judgement maximal, every obstacle dodged) including the replay round trip through the shared path
// (`generateAutoplayFrames` -> recorder -> codec -> `resimulateReplay`).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap } from '../../beatmap/types.ts'
import { createModeRuleset } from '../../modes/registry.ts'
import { generateAutoplayFrames } from '../../replay/autoplay/index.ts'
import { decodeReplay, encodeReplay } from '../../replay/codec.ts'
import { createReplayRecorder } from '../../replay/recorder.ts'
import { resimulateReplay } from '../../replay/resimulate.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { ArcadeButtonInput, ArcadeChart } from '../core/types.ts'
import { dashAutoplay, DODGE_SOURCE } from './autoplay.ts'
import { DASH_CONVERTER_VERSION, type DashLane, type DashObject, type DashObjectKind } from './convert.ts'
import { DashRuleset, INITIAL_RUNNER_LANE } from './DashRuleset.ts'
import { fixture, play, SOURCE_MODES, synthetic } from './dashTestKit.mts'

// ---- hand-made charts ------------------------------------------------------------------------------------------------

function obj(kind: DashObjectKind, time: number, lane: DashLane, extra: Partial<DashObject> = {}): DashObject {
  return { kind, time, endTime: time, lane, dual: false, accent: 'normal', samples: [], ...extra }
}

/** A ruleset over a fixed chart (bypasses the converter); OD 5: great 50, ok 95, miss 140. */
function rulesetOf(objects: DashObject[]): DashRuleset {
  const chart: ArcadeChart<DashObject> = { mode: 'dash', converterVersion: DASH_CONVERTER_VERSION, objects, breaks: [] }
  const ruleset = new DashRuleset({ id: 'dash', convert: () => chart, windowScale: 1 })
  ruleset.loadBeatmap(fixture('osu'))
  return ruleset
}

function press(action: string, timeMs: number, source = 0): ArcadeButtonInput {
  return { kind: 'press', action, timeMs, source }
}

function release(action: string, timeMs: number, source = 0): ArcadeButtonInput {
  return { kind: 'release', action, timeMs, source }
}

function counts(ruleset: DashRuleset): Record<string, number> {
  const c = ruleset.getScoreState().scoreResultCounts
  return {
    great: c.get(HitResult.Great) ?? 0,
    ok: c.get(HitResult.Ok) ?? 0,
    miss: c.get(HitResult.Miss) ?? 0,
    tickHit: c.get(HitResult.LargeTickHit) ?? 0,
    tickMiss: c.get(HitResult.LargeTickMiss) ?? 0,
  }
}

test('lanes: a press only hits its own lane; a chord needs both lanes', () => {
  const r = rulesetOf([obj('tap', 1000, 0), obj('tap', 2000, 0, { dual: true }), obj('tap', 2000, 1, { dual: true })])
  r.advance(990)
  r.applyInput(press('lane1', 1000))
  r.applyInput(release('lane1', 1040))
  r.advance(1200)
  assert.deepEqual(counts(r), { great: 0, ok: 0, miss: 1, tickHit: 0, tickMiss: 0 }, 'lane 1 does not hit the lane 0 note')
  r.applyInput(press('lane0', 2000))
  r.applyInput(press('lane1', 2010, 1))
  r.advance(2300)
  assert.deepEqual(counts(r), { great: 2, ok: 0, miss: 1, tickHit: 0, tickMiss: 0 })
  assert.ok(r.isComplete())
})

test('runner: starts in lane 0, follows the latest press (also a press that hits nothing), not releases', () => {
  const r = rulesetOf([obj('tap', 5000, 0)])
  assert.equal(r.runner().lane, INITIAL_RUNNER_LANE)
  r.advance(1000)
  r.applyInput(press('lane1', 1000))
  assert.deepEqual(r.runner(), { lane: 1, fromLane: 0, changedAtMs: 1000 })
  r.applyInput(release('lane1', 1050))
  assert.equal(r.runner().lane, 1)
  r.applyInput(press('lane1', 1100))
  assert.equal(r.runner().changedAtMs, 1000, 'pressing the lane the runner is in is not a change')
  r.applyInput(press('lane0', 1200, 1))
  assert.deepEqual(r.runner(), { lane: 0, fromLane: 1, changedAtMs: 1200 })
  assert.deepEqual(counts(r), { great: 0, ok: 0, miss: 0, tickHit: 0, tickMiss: 0 }, 'free presses are not punished')
})

test('obstacles: being in another lane dodges (LargeTickHit), the same lane crashes (LargeTickMiss, combo break)', () => {
  const r = rulesetOf([obj('tap', 1000, 1), obj('obstacle', 1500, 0), obj('tap', 2000, 0), obj('obstacle', 2500, 0), obj('tap', 3000, 1)])
  for (const [action, at] of [
    ['lane1', 1000],
    ['lane0', 2000],
    ['lane1', 3000],
  ] as const) {
    r.advance(at)
    r.applyInput(press(action, at))
    r.applyInput(release(action, at + 40))
  }
  r.advance(3500)
  assert.deepEqual(counts(r), { great: 3, ok: 0, miss: 0, tickHit: 1, tickMiss: 1 })
  assert.equal(r.getScoreState().highestCombo, 3, 'the crash at 2500 broke the combo of 3')
  assert.deepEqual(
    r.obstacleStates.map((o) => [o.object.time, o.result, o.resultMs]),
    [
      [1500, HitResult.LargeTickHit, 1500],
      [2500, HitResult.LargeTickMiss, 2500],
    ],
  )
  assert.ok(r.isComplete())
})

test('obstacles: the lane at the obstacle time counts, even when a later press arrives before the frame that passes it', () => {
  const r = rulesetOf([obj('tap', 1000, 1), obj('obstacle', 1500, 0)])
  r.advance(1000)
  r.applyInput(press('lane1', 1000))
  r.advance(1490)
  r.applyInput(press('lane0', 1510, 1)) // after the obstacle, delivered before the frame at 1520
  r.advance(1520)
  assert.equal(r.obstacleStates[0]!.result, HitResult.LargeTickHit)
})

test('seek: back over a crash undoes it and the runner lane; replaying different input dodges', () => {
  const r = rulesetOf([obj('tap', 1000, 0), obj('obstacle', 1500, 0), obj('tap', 2500, 1)])
  r.advance(1000)
  r.applyInput(press('lane0', 1000))
  r.applyInput(release('lane0', 1040))
  r.advance(1600)
  assert.equal(r.obstacleStates[0]!.result, HitResult.LargeTickMiss)
  r.seekTo(1200)
  assert.equal(r.obstacleStates[0]!.result, null)
  assert.equal(r.runner().lane, 0, 'the press at 1000 survives the seek')
  r.applyInput(press('lane1', 1300, 1))
  r.applyInput(release('lane1', 1320, 1))
  r.advance(1600)
  assert.equal(r.obstacleStates[0]!.result, HitResult.LargeTickHit)
  r.seekTo(900)
  assert.equal(r.runner().lane, INITIAL_RUNNER_LANE, 'no press survives a seek before it')
  assert.deepEqual(counts(r), { great: 0, ok: 0, miss: 0, tickHit: 0, tickMiss: 0 })
})

test('holds: holding through the end is LargeTickHit; a lane change during a hold does not release it', () => {
  const r = rulesetOf([obj('hold', 1000, 0, { endTime: 2000 }), obj('tap', 1500, 1), obj('obstacle', 1800, 0)])
  r.advance(1000)
  r.applyInput(press('lane0', 1000))
  r.advance(1500)
  r.applyInput(press('lane1', 1500, 1))
  r.applyInput(release('lane1', 1540, 1))
  r.advance(2100)
  r.applyInput(release('lane0', 2100))
  assert.deepEqual(counts(r), { great: 2, ok: 0, miss: 0, tickHit: 2, tickMiss: 0 }, 'head, tap, tail and the dodge')
})

// ---- autoplay ------------------------------------------------------------------------------------------------------

function assertPerfect(ruleset: DashRuleset, where: string): void {
  const state = ruleset.getScoreState()
  assert.ok(ruleset.isComplete(), `${where}: complete`)
  assert.equal(state.judgedCount, state.totalCount, where)
  assert.equal(state.accuracy, 1, `${where}: accuracy`)
  assert.equal(state.highestCombo, state.totalCount, `${where}: full combo`)
  assert.equal(state.totalScore, 1_000_000, `${where}: score`)
  for (const bad of [HitResult.Ok, HitResult.Miss, HitResult.LargeTickMiss]) assert.equal(state.scoreResultCounts.get(bad) ?? 0, 0, `${where}: no ${bad}`)
  const obstacles = ruleset.obstacleStates
  assert.ok(obstacles.every((o) => o.result === HitResult.LargeTickHit), `${where}: every obstacle dodged`)
}

test('autoplay on the four fixtures and synthetic beatmaps: all maximal, accuracy 1, full combo, every obstacle dodged', () => {
  for (const mode of SOURCE_MODES) {
    for (const [label, beatmap] of [
      ['fixture', fixture(mode)],
      ['synthetic', synthetic(mode, 9, 240)],
    ] as const) {
      const ruleset = createModeRuleset('dash') as DashRuleset
      ruleset.loadBeatmap(beatmap)
      assert.ok(ruleset.obstacleStates.length > 0, `${mode} ${label}: has obstacles`)
      const frames = generateAutoplayFrames('dash', ruleset)
      assert.ok(frames.every((f) => (f.action as ArcadeButtonInput).source !== DODGE_SOURCE), `${mode} ${label}: converted charts need no extra dodge`)
      play(ruleset, frames, lastTime(beatmap) + 5000)
      assertPerfect(ruleset, `${mode} ${label}`)
    }
  }
})

function lastTime(beatmap: Beatmap): number {
  return beatmap.hitObjects.reduce((latest, o) => Math.max(latest, o.time + 10_000), 0)
}

test('autoplay switches lane before an obstacle the note presses would run into, without touching any note', () => {
  // Lane 1 tap at 1000 leaves the runner in lane 1; the obstacle at 1500 is in lane 1 too.
  const objects = [obj('tap', 1000, 1), obj('obstacle', 1500, 1), obj('tap', 1700, 0), obj('tap', 2200, 1)]
  const r = rulesetOf(objects)
  const frames = dashAutoplay(r)
  const dodges = frames.filter((f) => (f.action as ArcadeButtonInput).source === DODGE_SOURCE)
  assert.equal(dodges.length, 2, 'one dodge press and its release')
  const dodge = dodges[0]!.action as ArcadeButtonInput
  assert.equal(dodge.kind, 'press')
  assert.equal(dodge.action, 'lane0')
  assert.ok(dodge.timeMs > 1000 && dodge.timeMs <= 1500, `dodge at ${dodge.timeMs}`)
  assert.ok(frames.every((f, i) => i === 0 || f.timeMs >= frames[i - 1]!.timeMs), 'frames stay in time order')
  play(r, frames, 4000)
  assertPerfect(r, 'hand chart')
})

test('autoplay replay round trip: recorder -> codec -> resimulate gives the same final state', () => {
  for (const mode of SOURCE_MODES) {
    const beatmap = synthetic(mode, 21, 200)
    const live = createModeRuleset('dash')
    live.loadBeatmap(beatmap, { mods: ['DT'] })
    const frames: ReplayFrame[] = generateAutoplayFrames('dash', live)
    const recorder = createReplayRecorder('dash', ['DT'], {}, DASH_CONVERTER_VERSION)
    for (const f of frames) recorder.record(f.action)
    play(live, frames, lastTime(beatmap) + 5000)
    const replay = decodeReplay(encodeReplay(recorder.finish()))
    assert.equal(replay.mode, 'dash')
    assert.equal(replay.converterVersion, DASH_CONVERTER_VERSION)
    const again = resimulateReplay(beatmap, replay)
    const final = live.getScoreState()
    assert.equal(final.accuracy, 1, mode)
    assert.equal(again.totalScore, final.totalScore, mode)
    assert.equal(again.accuracy, final.accuracy, mode)
    assert.equal(again.highestCombo, final.highestCombo, mode)
    assert.deepEqual([...again.scoreResultCounts], [...final.scoreResultCounts], mode)
  }
})
