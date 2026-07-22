// Pure-function gate for PARITY.md #7 (catch dash + hyperdash)'s precompute half — exactly the
// category docs/SPEC.md §0.2 says IS trustworthy on the GPU-less dev box (see
// tests/mod-difficulty-scaling.spec.ts's own header for the same rationale): no rendering, no
// audio device, no frame timing, just "feed known fruit/droplet positions+times through
// computeHyperDashTargets and assert the flagged pairs match CatchBeatmapProcessor.
// initialiseHyperDash's official algorithm" (ported verbatim in src/modes/catch/convert.ts — see
// that function's own doc comment for the line-by-line source citation).
import { test, expect } from '@playwright/test'
import { computeHyperDashTargets, type CatchObject } from '../src/modes/catch/convert'
import { BASE_DASH_SPEED, BASE_WALK_SPEED, catcherPlateWidth } from '../src/modes/catch/geometry'

test.describe('BASE_WALK_SPEED / BASE_DASH_SPEED (pure, Catcher.cs constants)', () => {
  test('literally equal 0.5 / 1.0 osu!px/ms', () => {
    expect(BASE_WALK_SPEED).toBe(0.5)
    expect(BASE_DASH_SPEED).toBe(1.0)
  })

  test('dash is exactly 2x walk speed -- the ratio tests/catch-dash-speed.spec.ts asserts on catcherX deltas', () => {
    expect(BASE_DASH_SPEED / BASE_WALK_SPEED).toBe(2)
  })
})

function mk(kind: CatchObject['kind'], time: number, x: number): CatchObject {
  return { kind, time, x, affectsCombo: kind === 'fruit' || kind === 'droplet', comboColourIndex: 0, hyperDashTarget: null }
}

// CS5 -> catcherScale=1 -> catcherPlateWidth=BASE_SIZE=106.75 -> halfCatcherWidth=53.375, the same
// "full plate half-width" official's initialiseHyperDash uses (see convert.ts's doc on why
// catcherPlateWidth(cs)/2 is algebraically identical to CalculateCatchWidth/2/ALLOWED_CATCH_RANGE).
const HALF_CATCHER_WIDTH_CS5 = catcherPlateWidth(5) / 2

test.describe('computeHyperDashTargets (pure, PARITY.md #7)', () => {
  test('halfCatcherWidth(CS5) is the expected fixed, checkable number', () => {
    expect(HALF_CATCHER_WIDTH_CS5).toBeCloseTo(53.375, 6)
  })

  test('600px apart in 400ms requires a hyperdash (1.5px/ms > BASE_DASH_SPEED=1.0)', () => {
    const objs = [mk('fruit', 0, 0), mk('fruit', 400, 600)]
    computeHyperDashTargets(objs, HALF_CATCHER_WIDTH_CS5)
    expect(objs[0].hyperDashTarget).toEqual({ x: 600, time: 400 })
  })

  test('the same 600px spread over 2000ms does NOT require a hyperdash (0.3px/ms, walk-speed-reachable)', () => {
    const objs = [mk('fruit', 0, 0), mk('fruit', 2000, 600)]
    computeHyperDashTargets(objs, HALF_CATCHER_WIDTH_CS5)
    expect(objs[0].hyperDashTarget).toBeNull()
  })

  test('tinyDroplet/banana are never a hyperdash source or target, even interleaved between two fruit that need one', () => {
    const objs = [mk('fruit', 0, 0), mk('tinyDroplet', 100, 100), mk('banana', 200, 200), mk('fruit', 400, 600)]
    computeHyperDashTargets(objs, HALF_CATCHER_WIDTH_CS5)
    // Neither excluded kind is touched at all -- still exactly the null they were constructed with.
    expect(objs[1].hyperDashTarget).toBeNull()
    expect(objs[2].hyperDashTarget).toBeNull()
    // The real fruit source skips straight past both to the next *palpable* object.
    expect(objs[0].hyperDashTarget).toEqual({ x: 600, time: 400 })
  })

  test('a real slider-tick droplet counts as palpable (both source and target)', () => {
    const objs = [mk('fruit', 0, 0), mk('droplet', 400, 600), mk('fruit', 800, 1200)]
    computeHyperDashTargets(objs, HALF_CATCHER_WIDTH_CS5)
    expect(objs[0].hyperDashTarget).toEqual({ x: 600, time: 400 }) // fruit -> droplet, 600px/400ms
    expect(objs[1].hyperDashTarget).toEqual({ x: 1200, time: 800 }) // droplet -> fruit, 600px/400ms
  })

  test('reachable-at-walk-speed pairs leave hyperDashTarget null but do not throw on the last object', () => {
    const objs = [mk('fruit', 0, 0), mk('fruit', 1000, 50), mk('fruit', 2000, 100)]
    computeHyperDashTargets(objs, HALF_CATCHER_WIDTH_CS5)
    expect(objs[0].hyperDashTarget).toBeNull()
    expect(objs[1].hyperDashTarget).toBeNull()
    expect(objs[2].hyperDashTarget).toBeNull() // last object never has a "next" to target
  })
})
