// #160 Bounce: the judge on the `ModeRuleset` seam. Catch by position with the reach boundary included, judged only after
// T + POSITION_SETTLE_MS; the hitsound on time from the live track; autoplay (position frames) catches everything on every
// source mode; a keyboard player at dash speed reaches every fruit (the converter's reach clamp holds in play); seek equals
// playing from zero; the live input layer (drag and keyboard) records frames that replay through the codec to the same
// result, and so does autoplay.

import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap } from '../../beatmap/types.ts'
import type { RulesetSoundEvent } from '../../modes/types.ts'
import { decodeReplay, encodeReplay } from '../../replay/codec.ts'
import { attachRecordingPatch } from '../../replay/patch.ts'
import { createReplayRecorder } from '../../replay/recorder.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { attachArcadeInput } from '../core/arcadeInput.ts'
import { POSITION_SETTLE_MS } from '../core/position.ts'
import { FakeClock, FakeTarget, fakeRenderer, installFakeWindow, keyEvent, pointerEvent } from '../core/positionFixture.mts'
import { mulberry32 } from '../core/seed.ts'
import type { ArcadeInput, ArcadePositionInput } from '../core/types.ts'
import { bounceAutoplay } from './autoplay.ts'
import { BounceRuleset } from './BounceRuleset.ts'
import { fixture, play, SOURCE_MODES, synthetic } from './bounceTestKit.mts'
import { BOUNCE_DASH_SPEED, BOUNCE_WALK_SPEED, convertBounce } from './convert.ts'
import { bounceMode } from './index.ts'

const STEP = 1000 / 60

function load(beatmap: Beatmap): BounceRuleset {
  const r = bounceMode.createRuleset() as BounceRuleset
  r.loadBeatmap(beatmap)
  return r
}

function lastTime(r: BounceRuleset): number {
  return r.fruits.at(-1)!.fruit.time
}

function snapshot(r: BounceRuleset): unknown {
  const s = r.getScoreState()
  return {
    ...s,
    health: Math.round(s.health * 1e9) / 1e9,
    scoreResultCounts: [...s.scoreResultCounts].filter(([, n]) => n !== 0).sort((a, b) => a[0] - b[0]),
    maximumResultCounts: [...s.maximumResultCounts],
    hitEvents: s.hitEvents.map((e) => [e.timeOffsetMs, e.result, e.endTimeMs]),
    fruits: r.fruits.map((o) => [o.result, o.catchX]),
    positions: r.positions.samples(),
  }
}

function at(x: number, timeMs: number): ArcadePositionInput {
  return { kind: 'position', x, y: 0.5, timeMs }
}

test('catch: within reach (boundary included) is Great, beyond is Miss; judged only after T + settle', () => {
  const beatmap = fixture('osu')
  const r = load(beatmap)
  const reach = r.bounceChart!.reach
  const [a, b] = r.fruits
  r.applyInput(at(a!.fruit.x + reach, a!.fruit.time - 10))
  r.applyInput(at(b!.fruit.x - reach - 0.0002, b!.fruit.time - 10))
  r.advance(a!.fruit.time + POSITION_SETTLE_MS)
  assert.equal(r.getScoreState().judgedCount, 0, 'not judged at T + settle')
  r.advance(a!.fruit.time + POSITION_SETTLE_MS + 1)
  assert.deepEqual([a!.result, a!.catchX], [HitResult.Great, a!.fruit.x + reach])
  r.advance(b!.fruit.time + POSITION_SETTLE_MS + 1)
  assert.equal(b!.result, HitResult.Miss)
  assert.equal(r.applyInput({ kind: 'press', action: 'tap', timeMs: 1600, source: 0 }), undefined)
  assert.equal(r.positions.length, 2, 'button inputs are ignored (not tracked)')
})

test('sound: the hitsound plays when play passes T if the catcher is over the fruit; the judgement carries no samples', () => {
  const r = load(fixture('osu'))
  const events: Array<{ t: number; e: RulesetSoundEvent }> = []
  let now = 0
  r.setSoundListener((e) => events.push({ t: now, e }))
  const [a, b] = r.fruits
  r.applyInput(at(a!.fruit.x, 0))
  for (now = 0; now <= a!.fruit.time + 100; now += STEP) r.advance(now)
  const oneshots = events.filter((x) => x.e.kind === 'oneshot')
  assert.equal(oneshots.length, 1)
  assert.ok(oneshots[0]!.t > a!.fruit.time && oneshots[0]!.t < a!.fruit.time + STEP + 1e-9, 'within the frame after T')
  assert.deepEqual(oneshots[0]!.e.samples, a!.fruit.samples)
  const judgement = events.find((x) => x.e.kind === 'judgement')!
  assert.ok(judgement.t > a!.fruit.time + POSITION_SETTLE_MS)
  assert.deepEqual(judgement.e.samples, [])
  // Away from the second fruit: no hitsound, a miss judgement.
  r.applyInput(at(b!.fruit.x > 0.5 ? 0 : 1, now))
  for (; now <= b!.fruit.time + 100; now += STEP) r.advance(now)
  assert.equal(events.filter((x) => x.e.kind === 'oneshot').length, 1)
  assert.equal(b!.result, HitResult.Miss)
})

test('autoplay: position frames catch every fruit of every source mode (acc 1, full combo, complete)', () => {
  for (const mode of SOURCE_MODES) {
    for (const beatmap of [fixture(mode), synthetic(mode, 21)]) {
      const r = load(beatmap)
      const frames = bounceMode.autoplay(r)
      assert.ok(frames.every((f) => (f.action as ArcadeInput).kind === 'position'), 'position frames only')
      play(r, frames, lastTime(r) + 1000)
      const s = r.getScoreState()
      assert.equal(s.accuracy, 1, mode)
      assert.equal(s.highestCombo, r.fruits.length, mode)
      assert.equal(r.isComplete(), true, mode)
      assert.ok(r.fruits.every((o) => o.result === HitResult.Great), mode)
    }
  }
})

test('reachability in play: a keyboard player gliding at dash speed from fruit to fruit catches everything', () => {
  for (const mode of SOURCE_MODES) {
    for (const seed of [31, 32]) {
      const beatmap = synthetic(mode, seed, 220, { cs: 10 })
      const r = load(beatmap)
      const frames: ReplayFrame[] = []
      let x = 0.5
      let from = r.fruits[0]!.fruit.time - 2000
      for (const s of r.fruits) {
        const dt = s.fruit.time - from
        const goal = s.fruit.x
        const reachable = Math.min(Math.abs(goal - x), BOUNCE_DASH_SPEED * dt)
        const next = x + Math.sign(goal - x) * reachable
        if (next !== x) {
          const input: ArcadePositionInput = { kind: 'position', x, y: 0.5, timeMs: from, glideTo: { x: next, y: 0.5, timeMs: from + reachable / BOUNCE_DASH_SPEED } }
          frames.push({ timeMs: input.timeMs, action: input })
        }
        x = next
        from = s.fruit.time
      }
      play(r, frames, lastTime(r) + 1000)
      assert.equal(r.getScoreState().accuracy, 1, `${mode} seed ${seed}`)
    }
  }
  assert.equal(BOUNCE_DASH_SPEED, BOUNCE_WALK_SPEED * 2)
})

function playRange(r: BounceRuleset, deliveries: ReadonlyArray<{ k: number; input: ArcadeInput }>, fromK: number, toK: number): void {
  for (let k = fromK; k <= toK; k++) {
    r.advance(k * STEP)
    for (const d of deliveries) if (d.k === k) r.applyInput(d.input)
  }
}

test('seek: the state after seekTo(M) equals playing from zero to M; forward again reaches the same end', () => {
  for (const seed of [41, 42, 43]) {
    const beatmap = synthetic('osu', seed, 60)
    const fruits = convertBounce({ beatmap, difficulty: beatmap.difficulty }).objects
    const rng = mulberry32(seed)
    const deliveries: Array<{ k: number; input: ArcadeInput }> = []
    for (const f of fruits) {
      if (rng() < 0.2) continue
      const aim = Math.min(1, Math.max(0, f.x + (rng() < 0.25 ? 0.3 : (rng() - 0.5) * 0.1)))
      const t = f.time - 30 - Math.floor(rng() * 60)
      deliveries.push({ k: Math.ceil(t / STEP) + Math.floor(rng() * 3), input: at(Math.round(aim * 1e4) / 1e4, t) })
    }
    deliveries.sort((a, b) => a.k - b.k)
    const endK = Math.ceil((fruits.at(-1)!.time + 500) / STEP)
    const live = load(beatmap)
    playRange(live, deliveries, 0, endK)
    const atEnd = snapshot(live)
    const counts = live.getScoreState().scoreResultCounts
    assert.ok((counts.get(HitResult.Great) ?? 0) > 0 && (counts.get(HitResult.Miss) ?? 0) > 0, `seed ${seed}: a mixed game`)
    for (const fraction of [0.75, 0.4, 0.1]) {
      const mK = Math.floor(endK * fraction)
      live.seekTo(mK * STEP)
      const reference = load(beatmap)
      playRange(reference, deliveries, 0, mK)
      assert.deepEqual(snapshot(live), snapshot(reference), `seed ${seed}, M = ${mK}`)
      playRange(live, deliveries, mK + 1, endK)
      assert.deepEqual(snapshot(live), atEnd, `seed ${seed}, forward again from M = ${mK}`)
    }
  }
})

test('replay: autoplay frames through the recorder and the codec replay to the same result', () => {
  const beatmap = synthetic('catch', 51)
  const live = load(beatmap)
  const recorder = createReplayRecorder('bounce', [], {}, bounceMode.converterVersion)
  attachRecordingPatch(live, (action) => recorder.record(action), () => true)
  const frames = bounceAutoplay(live)
  for (let k = 0, i = 0; k * STEP <= lastTime(live) + 500; k++) {
    while (i < frames.length && frames[i]!.timeMs <= k * STEP) live.applyInput(frames[i++]!.action as ArcadeInput)
    live.advance(k * STEP)
  }
  const replay = decodeReplay(encodeReplay(recorder.finish()))
  assert.equal(replay.mode, 'bounce')
  assert.equal(replay.converterVersion, bounceMode.converterVersion)
  assert.equal(replay.frames.length, frames.length)
  const replayed = load(beatmap)
  play(replayed, replay.frames, lastTime(live) + 500)
  assert.deepEqual(snapshot(replayed), snapshot(live))
  assert.equal(live.getScoreState().accuracy, 1)
})

test('replay: a live drag then keyboard game (with misses) records frames that replay through the codec to the same result', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const installed = installFakeWindow()
  try {
    const beatmap = synthetic('osu', 61, 40)
    const ruleset = load(beatmap)
    const fruits = ruleset.fruits.map((s) => s.fruit)
    const endMs = fruits.at(-1)!.time + 500
    const half = fruits[Math.floor(fruits.length / 2)]!.time
    const recorder = createReplayRecorder('bounce', [], {}, bounceMode.converterVersion)
    attachRecordingPatch(ruleset, (action) => recorder.record(action), () => true)
    const clock = new FakeClock()
    const target = new FakeTarget()
    const handle = attachArcadeInput(target as unknown as HTMLElement, clock.asAudioClock(), ruleset, fakeRenderer(), bounceMode.keyBindings, bounceMode.position)

    type Scripted = { t: number; order: number; run(): void }
    const script: Scripted[] = []
    for (let k = 0; k * STEP <= endMs; k++) script.push({ t: k * STEP, order: 0, run: () => ruleset.advance(k * STEP) })
    // First half: a finger at 120 Hz following the fruits, every fifth one deliberately off.
    const dragFruits = fruits.filter((f) => f.time < half)
    const fingerX = (t: number): number => {
      let prev = { x: 0.5, t: 0 }
      for (const [i, f] of dragFruits.entries()) {
        const x = i % 5 === 4 ? Math.min(1, f.x + 0.35) : f.x
        if (t <= f.time) return prev.x + (x - prev.x) * Math.min(1, (t - prev.t) / Math.max(1, Math.min(150, f.time - prev.t)))
        prev = { x, t: f.time }
      }
      return prev.x
    }
    script.push({ t: 200, order: 1, run: () => target.fire('pointerdown', pointerEvent({ pointerId: 2, clientX: 500, clientY: 400 })) })
    for (let t = 200 + 1000 / 120; t < half; t += 1000 / 120) {
      const x = Math.min(1, Math.max(0, fingerX(t)))
      script.push({ t, order: 1, run: () => installed.window.fire('pointermove', pointerEvent({ pointerId: 2, clientX: x * 1000, clientY: 400 })) })
    }
    script.push({ t: half, order: 1, run: () => installed.window.fire('pointerup', pointerEvent({ pointerId: 2, clientX: fingerX(half) * 1000, clientY: 400 })) })
    // Second half: arrow keys towards each fruit, with dash when far, sometimes too short.
    let x = fingerX(half)
    const rng = mulberry32(61)
    let from = half
    for (const f of fruits.filter((g) => g.time > half)) {
      const dash = Math.abs(f.x - x) > 0.2
      const speed = BOUNCE_WALK_SPEED * (dash ? 2 : 1)
      const start = from + 5
      const holdMs = Math.min(f.time - start - 5, (Math.abs(f.x - x) / speed) * (rng() < 0.2 ? 0.3 : 1))
      if (holdMs > 1) {
        const code = f.x > x ? 'ArrowRight' : 'ArrowLeft'
        if (dash) script.push({ t: start - 1, order: 1, run: () => installed.window.fire('keydown', keyEvent('ShiftLeft')) })
        script.push({ t: start, order: 1, run: () => installed.window.fire('keydown', keyEvent(code)) })
        script.push({ t: start + holdMs, order: 1, run: () => installed.window.fire('keyup', keyEvent(code)) })
        if (dash) script.push({ t: start + holdMs + 1, order: 1, run: () => installed.window.fire('keyup', keyEvent('ShiftLeft')) })
        x += Math.sign(f.x - x) * holdMs * speed
      }
      from = f.time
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

    const counts = ruleset.getScoreState().scoreResultCounts
    assert.ok((counts.get(HitResult.Great) ?? 0) > fruits.length / 2, 'most fruits caught')
    assert.ok((counts.get(HitResult.Miss) ?? 0) >= 2, 'the deliberately missed ones')

    const replay = decodeReplay(encodeReplay(recorder.finish()))
    const replayed = load(beatmap)
    play(replayed, replay.frames, endMs)
    assert.deepEqual(snapshot(replayed), snapshot(ruleset))
  } finally {
    installed.uninstall()
    mock.timers.reset()
  }
})

test('dispose clears the judge state', () => {
  const r = load(fixture('mania'))
  assert.ok(r.fruits.length > 0)
  r.dispose()
  assert.deepEqual(r.fruits, [])
  assert.equal(r.bounceChart, null)
})
