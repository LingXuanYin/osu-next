// Pure-function A/B regression test for two HP-drain-rate-fitting bugs found by an official-source
// audit of src/modes/osu/health.ts against osu.Game.Rulesets.Osu/Scoring/OsuHealthProcessor.cs and
// osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs. No `page` fixture -- same "trustworthy on
// the GPU-less dev box" pure-function category as tests/mod-difficulty-scaling.spec.ts.
//
// Bug A (buildPerfectPlayEvents): the fitting simulation must NOT include the "colour combo end"
// bonus (+0.07/+0.05/+0.03). `OsuHealthProcessor.GetHealthIncreaseFor` short-circuits to the
// bonus-less `getHealthIncreaseFor(result)` whenever `IsSimulating` is true, and
// `DrainingHealthProcessor.ComputeDrainRate()` runs its whole fitting pass with `IsSimulating` set.
// Previously this project's `buildPerfectPlayEvents` added a +0.07 event at every combo-group
// boundary, fitting an artificially harsher (higher) drain rate than official ever does.
//
// Bug B (computeDrainRate's break handling): `DrainingHealthProcessor.ComputeDrainRate()` walks
// breaks forward in time order and, for each break whose EndTime falls at-or-before the current
// event's time, zeroes drain for the ENTIRE interval since the previous event -- not just the
// portion actually inside the break. Previously this project instead subtracted only the actual
// overlap between the interval and each break, which is a materially different (and, per the
// A/B math below, more lenient-looking-but-actually-wrong-in-the-other-direction) rule whenever an
// interval merely CONTAINS a break shorter than itself.
import { test, expect } from '@playwright/test'
import type { AccuracyToken, CircleGameplayObject, GameplayModel } from '../src/modes/osu/gameplayObjects'
import { buildPerfectPlayEvents, computeDrainRate, type DrainEvent } from '../src/modes/osu/health'

function minimalCircleObject(): CircleGameplayObject {
  return {
    index: 0,
    hitObject: {
      kind: 'circle',
      x: 0, y: 0, time: 0,
      newCombo: true, comboColourSkip: 0,
      hitSound: { normal: true, whistle: false, finish: false, clap: false },
      samples: { normalSet: 'Normal', additionSet: 'Normal', index: 0, volume: 0, filename: '' },
    },
    time: 0,
    endTime: 0,
    position: { x: 0, y: 0 },
    comboIndex: 0,
    colourIndex: 0,
    isFirstOfCombo: true,
    comboNumber: 1,
    kind: 'circle',
    radius: 30,
    judged: false,
    result: null,
    shakeStartMs: null,
  }
}

test.describe('buildPerfectPlayEvents excludes the combo-end bonus (IsSimulating short-circuit)', () => {
  test('a single-object model yields exactly one event (the token itself), never a trailing bonus event', () => {
    const token: AccuracyToken = { parentIndex: 0, kind: 'circleHead', time: 0, maxBaseScore: 300 }
    const model: GameplayModel = { objects: [minimalCircleObject()], accuracyTokens: [token] }

    const events = buildPerfectPlayEvents(model, /* hp */ 5)

    // Pre-fix, this pushed a SECOND event (the +0.07 perfect-combo-end bonus at `groupEndTime`)
    // purely because `model.objects.length > 0` -- independent of how many accuracy tokens exist.
    // A regression back to that would make this length 2, not 1.
    expect(events).toHaveLength(1)
    expect(events[0].time).toBe(0)
    // 'great' is the max-result health delta for a circleHead token at HP=5 (docs/ALGORITHMS.md
    // Part 4.2) -- 0.03 flat, un-bonused.
    expect(events[0].delta).toBeCloseTo(0.03, 10)
  })
})

test.describe('computeDrainRate zeroes an entire interval whenever a break ends inside it', () => {
  test('a break shorter than its containing interval still zeroes the WHOLE interval\'s drain, not just its own overlap', () => {
    // One health-neutral marker event at t=1000 (just a time boundary for the fitting walk), a
    // break [100, 900] fully inside [0, 1000], and a final unbroken 1000ms tail to drainEnd=2000.
    // Because `delta` is 0, health only ever decreases, so the simulation's lowest point is
    // reached at the very end -- making the fitted rate solvable in closed form for each
    // candidate break rule, letting this test tell the two apart unambiguously.
    const events: DrainEvent[] = [{ time: 1000, delta: 0 }]
    const breaks = [{ start: 100, end: 900 }]
    const target = 0.5

    const rate = computeDrainRate(events, breaks, /* drainStart */ 0, /* drainEnd */ 2000, target)

    // Official rule: the break's EndTime (900) <= the event's time (1000), so the ENTIRE [0, 1000]
    // interval drains for 0ms (not 1000 - 800 = 200ms). Only the un-broken [1000, 2000] tail (1000ms)
    // ever drains, so `1 - rate * 1000 = target` => rate = 0.0005 exactly.
    const officialRate = (1 - target) / 1000
    expect(rate).toBeCloseTo(officialRate, 9)

    // The bug this regresses: subtracting only the break's own overlap (1000 - (900-100) = 200ms of
    // real drain in the first interval, plus the same 1000ms tail = 1200ms total) would fit a
    // *lower* rate instead. Assert we are nowhere near that wrong answer.
    const overlapOnlyRate = (1 - target) / 1200
    expect(Math.abs(rate - overlapOnlyRate)).toBeGreaterThan(1e-6)
  })
})
