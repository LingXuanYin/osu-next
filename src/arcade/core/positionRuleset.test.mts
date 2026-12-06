// #160 Pair 2 prerequisite: position inputs on the `ModeRuleset` seam, with the test-only catcher mode
// (`positionFixture.mts`): seek restores the tracked position like it restores held buttons; the live input layer's frames
// go through the recorder and the codec and replay to the same result; position autoplay plays a perfect game.

import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap } from '../../beatmap/types.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import { decodeReplay, encodeReplay } from '../../replay/codec.ts'
import { attachPlaybackPatch, attachRecordingPatch } from '../../replay/patch.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import { createReplayRecorder } from '../../replay/recorder.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { attachArcadeInput } from './arcadeInput.ts'
import { framesFromPositionTargets } from './autoplayFrames.ts'
import { POSITION_SETTLE_MS } from './position.ts'
import {
  CATCHER_HALF_WIDTH,
  CatcherRuleset,
  catcherBeatmap,
  FakeClock,
  FakeTarget,
  fakeRenderer,
  installFakeWindow,
  keyEvent,
  pointerEvent,
} from './positionFixture.mts'
import { mulberry32 } from './seed.ts'
import type { ArcadeInput, ArcadePositionConfig, ArcadePositionInput } from './types.ts'

const STEP = 1000 / 60

function catcher(beatmap: Beatmap): CatcherRuleset {
  const r = new CatcherRuleset()
  r.loadBeatmap(beatmap)
  return r
}

function snapshot(ruleset: CatcherRuleset): unknown {
  const s = ruleset.getScoreState()
  return {
    ...s,
    scoreResultCounts: [...s.scoreResultCounts].filter(([, n]) => n !== 0).sort((a, b) => a[0] - b[0]),
    maximumResultCounts: [...s.maximumResultCounts],
    hitEvents: s.hitEvents.map((e) => [e.timeOffsetMs, e.result, e.endTimeMs]),
    objects: ruleset.catcherObjects.map((o) => o.result),
    positions: ruleset.positions.samples(),
  }
}

test('the base tracks accepted position inputs: positionAt / currentPosition read them; the judge reads the same track', () => {
  const r = catcher(catcherBeatmap([[256, 1000]]))
  assert.deepEqual(r.positionAt(0), { x: 0.5, y: 0.5 }, 'origin before any position')
  r.applyInput({ kind: 'position', x: 0.2, y: 0.5, timeMs: 900, glideTo: { x: 0.5, y: 0.5, timeMs: 1000 } })
  assert.equal(r.positionAt(950).x.toFixed(2), '0.35')
  assert.equal(r.currentPosition(2000).x, 0.5)
  r.advance(1000 + POSITION_SETTLE_MS)
  assert.equal(r.getScoreState().judgedCount, 0, 'judged strictly after the settle time')
  r.advance(1000 + POSITION_SETTLE_MS + 1)
  assert.deepEqual(r.catcherObjects.map((o) => o.result), [HitResult.Great])
})

interface Delivery {
  readonly k: number
  readonly input: ArcadeInput
}

function playRange(ruleset: ModeRuleset, deliveries: readonly Delivery[], fromK: number, toK: number): void {
  for (let k = fromK; k <= toK; k++) {
    ruleset.advance(k * STEP)
    for (const d of deliveries) if (d.k === k) ruleset.applyInput(d.input)
  }
}

function seekScenario(seed: number): { beatmap: Beatmap; deliveries: Delivery[] } {
  const rng = mulberry32(seed)
  const circles: Array<[number, number]> = []
  let t = 800
  for (let i = 0; i < 24; i++) {
    circles.push([Math.floor(rng() * 512), t])
    t += 150 + Math.floor(rng() * 250)
  }
  const deliveries: Delivery[] = []
  for (const [x, time] of circles) {
    if (rng() < 0.2) continue
    const aim = Math.min(1, Math.max(0, x / 512 + (rng() < 0.25 ? 0.3 : (rng() - 0.5) * 0.1)))
    const at = time - 20 - Math.floor(rng() * 80)
    const input: ArcadePositionInput =
      rng() < 0.4
        ? { kind: 'position', x: Math.round(rng() * 1e4) / 1e4, y: 0.5, timeMs: at - 100, glideTo: { x: aim, y: 0.5, timeMs: at } }
        : { kind: 'position', x: aim, y: 0.5, timeMs: at }
    // Delivered on the next grid point or up to two frames late (the input queue), like the live clock.
    deliveries.push({ k: Math.ceil(input.timeMs / STEP) + Math.floor(rng() * 3), input })
  }
  deliveries.sort((a, b) => a.k - b.k)
  return { beatmap: catcherBeatmap(circles), deliveries }
}

test('seek: the tracked position and the state after seekTo(M) equal playing from zero to M; forward again reaches the same end', () => {
  for (const seed of [11, 12, 13, 14, 15]) {
    const { beatmap, deliveries } = seekScenario(seed)
    const endK = Math.ceil(11000 / STEP)
    const live = catcher(beatmap)
    playRange(live, deliveries, 0, endK)
    const atEnd = snapshot(live)
    const counts = live.getScoreState().scoreResultCounts
    assert.ok((counts.get(HitResult.Great) ?? 0) > 0 && (counts.get(HitResult.Miss) ?? 0) > 0, `seed ${seed}: a mixed game`)
    for (const fraction of [0.8, 0.5, 0.2]) {
      const mK = Math.floor(endK * fraction)
      live.seekTo(mK * STEP)
      const reference = catcher(beatmap)
      playRange(reference, deliveries, 0, mK)
      assert.deepEqual(snapshot(live), snapshot(reference), `seed ${seed}, M = ${mK}`)
      assert.deepEqual(live.currentPosition(mK * STEP), reference.currentPosition(mK * STEP), `seed ${seed}, current position at M = ${mK}`)
      playRange(live, deliveries, mK + 1, endK)
      assert.deepEqual(snapshot(live), atEnd, `seed ${seed}, forward again from M = ${mK}`)
    }
  }
})

test('seek back before every position input restores the origin', () => {
  const beatmap = catcherBeatmap([[100, 1000], [400, 2000]])
  const r = catcher(beatmap)
  playRange(r, [{ k: 50, input: { kind: 'position', x: 0.2, y: 0.5, timeMs: 830 } }], 0, 150)
  assert.equal(r.positionAt(2500).x, 0.2)
  r.seekTo(500)
  assert.deepEqual(r.currentPosition(500), { x: 0.5, y: 0.5 })
  assert.equal(r.positions.length, 0)
})

// ---- live input layer -> recorder -> codec -> replay ------------------------------------------------------------------

const LIVE_CONFIG: ArcadePositionConfig = {
  keyboardAxis: { axis: 'x', negativeKeys: ['arrowleft'], positiveKeys: ['arrowright'], speed: 0.002, dashKeys: ['shift'] },
}

interface Scripted {
  readonly t: number
  readonly order: number
  run(): void
}

test('replay: the live input layer (120 Hz drag, then keyboard) records sampled frames that replay to the same result', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const installed = installFakeWindow()
  try {
    const rng = mulberry32(7)
    const dragCircles: Array<[number, number]> = []
    for (let i = 0; i < 8; i++) dragCircles.push([40 + Math.floor(rng() * 430), 600 + i * 320])
    const keyCircles: Array<[number, number]> = []
    for (let i = 0; i < 6; i++) keyCircles.push([40 + Math.floor(rng() * 430), 4000 + i * 500])
    const beatmap = catcherBeatmap([...dragCircles, ...keyCircles])
    const endMs = 7500

    const ruleset = catcher(beatmap)
    const recorder = createReplayRecorder('bounce', [], {}, 1)
    attachRecordingPatch(ruleset, (action) => recorder.record(action), () => true)
    const clock = new FakeClock()
    const target = new FakeTarget()
    const handle = attachArcadeInput(target as unknown as HTMLElement, clock.asAudioClock(), ruleset, fakeRenderer(), {}, LIVE_CONFIG)

    const script: Scripted[] = []
    for (let k = 0; k * STEP <= endMs; k++) script.push({ t: k * STEP, order: 0, run: () => ruleset.advance(k * STEP) })
    // Drag: a finger follows the circles (one of them deliberately badly), at 120 Hz, with an overshoot past each circle.
    const waypoints = [[0.5, 300] as const, ...dragCircles.map(([x, time], i) => [i === 3 ? x / 512 + 0.3 : x / 512, time] as const)]
    const fingerX = (t: number): number => {
      for (let i = 1; i < waypoints.length; i++) {
        const [x0, t0] = waypoints[i - 1]!
        const [x1, t1] = waypoints[i]!
        if (t <= t1) {
          const f = (t - t0) / (t1 - t0)
          return x0 + (x1 - x0) * f + Math.sin(f * Math.PI) * 0.05
        }
      }
      return waypoints.at(-1)![0]
    }
    let moves = 0
    script.push({ t: 300, order: 1, run: () => target.fire('pointerdown', pointerEvent({ pointerId: 3, clientX: 500, clientY: 250 })) })
    for (let t = 300 + 1000 / 120; t < 3000; t += 1000 / 120) {
      const x = Math.min(1, Math.max(0, fingerX(t)))
      script.push({ t, order: 1, run: () => (moves++, installed.window.fire('pointermove', pointerEvent({ pointerId: 3, clientX: x * 1000, clientY: 250 }))) })
    }
    script.push({ t: 3000, order: 1, run: () => installed.window.fire('pointerup', pointerEvent({ pointerId: 3, clientX: 520, clientY: 250 })) })
    // Keyboard: steer towards each later circle, sometimes with dash, sometimes too briefly.
    let x = waypoints.at(-1)![0]
    for (const [cx, time] of keyCircles) {
      const goal = cx / 512
      const dash = rng() < 0.5
      const speed = 0.002 * (dash ? 2 : 1)
      const holdMs = (Math.abs(goal - x) / speed) * (rng() < 0.2 ? 0.4 : 1)
      const start = time - 450
      const code = goal > x ? 'ArrowRight' : 'ArrowLeft'
      if (dash) script.push({ t: start - 5, order: 1, run: () => installed.window.fire('keydown', keyEvent('ShiftLeft')) })
      script.push({ t: start, order: 1, run: () => installed.window.fire('keydown', keyEvent(code)) })
      script.push({ t: start + holdMs, order: 1, run: () => installed.window.fire('keyup', keyEvent(code)) })
      if (dash) script.push({ t: start + holdMs + 5, order: 1, run: () => installed.window.fire('keyup', keyEvent('ShiftLeft')) })
      x += (goal > x ? 1 : -1) * holdMs * speed
    }
    script.sort((a, b) => a.t - b.t || a.order - b.order)
    let mockNow = 0
    for (const item of script) {
      mock.timers.tick(item.t - mockNow)
      mockNow = item.t
      clock.nowMs = item.t
      item.run()
    }
    mock.timers.tick(100)
    ruleset.advance(endMs)
    handle.detach()

    const liveState = snapshot(ruleset)
    const counts = ruleset.getScoreState().scoreResultCounts
    assert.ok((counts.get(HitResult.Great) ?? 0) >= 8, 'most circles caught')
    assert.ok((counts.get(HitResult.Miss) ?? 0) >= 1, 'the badly aimed one missed')

    const replay = decodeReplay(encodeReplay(recorder.finish()))
    assert.equal(replay.mode, 'bounce')
    const pointerFrames = replay.frames.filter((f) => f.timeMs < 3000.5).length
    assert.ok(pointerFrames < moves * 0.6, `120 Hz moves are sampled down (${pointerFrames} frames for ${moves} moves)`)
    assert.ok(pointerFrames > moves * 0.4, `but not below about 60 Hz (${pointerFrames} frames for ${moves} moves)`)

    const replayed = catcher(beatmap)
    const patch = attachPlaybackPatch(replayed)
    new ReplayPlayer(replay.frames, patch.originalApplyInput).advanceTo(replayed, endMs)
    // Health drains in steps of the advance grid (live: every 1/60 s; replay: at every frame), so it may differ in the
    // last bits of the float sum; everything else is equal bit for bit.
    const roundHealth = (state: unknown): unknown => ({ ...(state as object), health: Math.round((state as { health: number }).health * 1e9) / 1e9 })
    assert.deepEqual(roundHealth(snapshot(replayed)), roundHealth(liveState))
  } finally {
    installed.uninstall()
    mock.timers.reset()
  }
})

test('position autoplay: frames from the circle targets catch everything (acc 1, full combo, complete)', () => {
  const circles: Array<[number, number]> = [[50, 1000], [450, 1300], [460, 1350], [100, 2000], [300, 2010]]
  const beatmap = catcherBeatmap(circles)
  const ruleset = catcher(beatmap)
  const frames = framesFromPositionTargets(ruleset.chartObjects.map((o) => ({ timeMs: o.time, x: o.x, y: 0.5 })))
  const patch = attachPlaybackPatch(ruleset)
  new ReplayPlayer(frames, patch.originalApplyInput).advanceTo(ruleset, 3000)
  const state = ruleset.getScoreState()
  assert.equal(state.accuracy, 1)
  assert.equal(state.highestCombo, circles.length)
  assert.equal(ruleset.isComplete(), true)
  assert.ok(CATCHER_HALF_WIDTH < 0.1)
})

test('replay: a turning point sent late (with the next move) is still judged the same live and in the replay (settle time)', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const installed = installFakeWindow()
  try {
    // Circle at 1000 ms, x = 0.6. The finger passes over it at 990 ms and turns back; the 990 ms sample is held back by the
    // interval and only sent with the 1001 ms move, after the live clock has passed 1000 ms.
    const beatmap = catcherBeatmap([[307.2, 1000]])
    const ruleset = catcher(beatmap)
    const recorder = createReplayRecorder('bounce', [], {}, 1)
    attachRecordingPatch(ruleset, (action) => recorder.record(action), () => true)
    const clock = new FakeClock()
    const target = new FakeTarget()
    const handle = attachArcadeInput(target as unknown as HTMLElement, clock.asAudioClock(), ruleset, fakeRenderer(), {})
    const move = (t: number, x: number, type = 'pointermove'): void => {
      clock.nowMs = t
      const event = pointerEvent({ pointerId: 1, clientX: x * 1000, clientY: 250 })
      if (type === 'pointerdown') target.fire(type, event)
      else installed.window.fire(type, event)
    }
    move(980, 0.3, 'pointerdown')
    ruleset.advance(980)
    move(990, 0.6)
    ruleset.advance(1000.5)
    move(1001, 0.3)
    for (let t = 1001; t <= 1100; t += 5) ruleset.advance(t)
    mock.timers.tick(100)
    ruleset.advance(2000)
    handle.detach()
    assert.deepEqual(ruleset.catcherObjects.map((o) => o.result), [HitResult.Great], 'live: the late turning point counts')

    const replay = decodeReplay(encodeReplay(recorder.finish()))
    const replayed = catcher(beatmap)
    const patch = attachPlaybackPatch(replayed)
    new ReplayPlayer(replay.frames, patch.originalApplyInput).advanceTo(replayed, 2000)
    assert.deepEqual(replayed.catcherObjects.map((o) => o.result), [HitResult.Great])
  } finally {
    installed.uninstall()
    mock.timers.reset()
  }
})
