// Pure-function gate for `buildMovementSteps` (src/difficulty/catch/calculator.ts), the osu!catch
// Movement skill's per-object preprocessing (`CatchDifficultyHitObject.setMovementState` +
// the `StrainTime` 40ms floor, osu.Game.Rulesets.Catch/Difficulty/Preprocessing/
// CatchDifficultyHitObject.cs). Same "no rendering, no audio device, no frame timing" category as
// tests/catch-hyperdash.spec.ts.
//
// Two audit findings covered here:
//  1. `strainTime` used to floor at 1ms; source hard-floors at 40ms (the 375bpm-stream safety
//     valve) regardless of how dense the actual object spacing is.
//  2. `dist` (DistanceMoved) used to just be the raw normalized-X delta between consecutive
//     objects (source's `ExactDistanceMoved`) with no `PlayerPosition` state at all. Source clamps
//     the player's position to within `NORMALIZED_HALF_CATCHER_WIDTH - absolute_player_positioning_
//     error` (41-16=25) of the *current* object, carries that clamped position forward as the
//     basis for the *next* object's movement (not the raw object position), and snaps the player
//     exactly onto the object after a hyperdash.
import { test, expect } from '@playwright/test'
import { buildMovementSteps } from '../src/difficulty/catch/calculator'

// halfCatcherWidth=41 makes `normalize` the identity function (NORMALIZED_HALF_CATCHER_WIDTH/41 =
// 1), so raw pixel X below can be read directly as normalized "catcher widths" -- keeps every
// expected number in this file hand-checkable.
const IDENTITY_HALF_CATCHER_WIDTH = 41

test.describe('buildMovementSteps: strainTime floor (CatchDifficultyHitObject.StrainTime)', () => {
  test('a 10ms gap (denser than 375bpm streaming) is floored to 40ms, not 1ms', () => {
    const objects = [{ x: 0, time: 0 }, { x: 0, time: 10 }]
    const steps = buildMovementSteps(objects, [false], 1, IDENTITY_HALF_CATCHER_WIDTH)

    expect(steps).toHaveLength(1)
    expect(steps[0].strainTime).toBe(40)
    expect(steps[0].weightedStrainTime).toBeCloseTo(40 + 13 + 3 / 1, 12)
  })

  test('a genuinely 100ms gap is left untouched by the floor', () => {
    const objects = [{ x: 0, time: 0 }, { x: 0, time: 100 }]
    const steps = buildMovementSteps(objects, [false], 1, IDENTITY_HALF_CATCHER_WIDTH)
    expect(steps[0].strainTime).toBe(100)
  })
})

test.describe('buildMovementSteps: DistanceMoved via clamped, threaded PlayerPosition (setMovementState)', () => {
  test('DistanceMoved is clamped to the reachable margin around the object, NOT the raw object-to-object X delta', () => {
    // margin = NORMALIZED_HALF_CATCHER_WIDTH(41) - absolute_player_positioning_error(16) = 25.
    // Object jumps from x=0 to x=100: the player only needs to move to x=75 (100-25) to be within
    // catch range, not all the way to 100. The OLD implementation ("dist = normX - prevNormX", no
    // player-position state) would have returned 100 here.
    const objects = [{ x: 0, time: 0 }, { x: 100, time: 1000 }]
    const steps = buildMovementSteps(objects, [false], 1, IDENTITY_HALF_CATCHER_WIDTH)

    expect(steps[0].dist).toBeCloseTo(75, 10)
    expect(steps[0].exactDist).toBeCloseTo(100, 10) // ExactDistanceMoved: always the raw, unclamped delta.
  })

  test('the NEXT step carries the previous CLAMPED player position forward, not the previous raw object position', () => {
    // Continuing from x=75 (clamped player position after the first jump, not the object's own
    // x=100): the third object at x=80 is already within the player's [75-25, 75+25]=[50,100]
    // catch range from where they're actually standing, so DistanceMoved should be exactly 0 for
    // this step. The OLD "reset to each object's own raw X" model would instead have computed
    // 80 - 100 = -20 here (falsely claiming the player needs to move backwards).
    const objects = [{ x: 0, time: 0 }, { x: 100, time: 1000 }, { x: 80, time: 2000 }]
    const steps = buildMovementSteps(objects, [false, false], 1, IDENTITY_HALF_CATCHER_WIDTH)

    expect(steps).toHaveLength(2)
    expect(steps[1].dist).toBeCloseTo(0, 10)
    expect(steps[1].exactDist).toBeCloseTo(5, 10) // 80 - 75 (unclamped, from the actual player position).
  })

  test('a hyperdash snaps the player exactly onto the object, and THAT position (not the pre-snap clamp) carries forward', () => {
    // Same first jump as above (clamped player position would be 75), but this time the source
    // object (index 0) is flagged as a hyperdash source: "After a hyperdash we ARE in the correct
    // position. Always!" -- PlayerPosition snaps to the full 100, and the next step's margin is
    // computed around *that*, not the un-snapped 75.
    const objects = [{ x: 0, time: 0 }, { x: 100, time: 1000 }, { x: 140, time: 2000 }]
    const steps = buildMovementSteps(objects, [true, false], 1, IDENTITY_HALF_CATCHER_WIDTH)

    expect(steps).toHaveLength(2)
    // dist for the hyperdash step itself is unaffected (computed before the snap is applied).
    expect(steps[0].dist).toBeCloseTo(75, 10)
    // But the second step's margin is now centred on a player position of 100 (snapped), not 75:
    // clamp(100, 140-25, 140+25) = clamp(100, 115, 165) = 115 -> dist = 115 - 100 = 15.
    // Without the snap (bug), it would have been clamp(75, 115, 165) = 115 -> dist = 115 - 75 = 40.
    expect(steps[1].dist).toBeCloseTo(15, 10)
  })
})
