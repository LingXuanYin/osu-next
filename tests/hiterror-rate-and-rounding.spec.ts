// Regression coverage for two hitErrorStats.ts parity bugs found against official osu!lazer:
//
//   1. `computeUnstableRate` must normalise each offset by the active clock-rate mod (DT/NC/HT/DC)
//      before computing mean/variance, exactly like official `HitEventExtensions
//      .CalculateUnstableRate`'s `e.TimeOffset / e.GameplayRate!.Value` division — otherwise a
//      rate mod silently inflates/deflates the displayed Unstable Rate relative to what the player
//      actually felt. See src/ui/hitErrorStats.ts's `computeUnstableRate` doc comment and official
//      `osu.Game/Rulesets/Scoring/HitEventExtensions.cs` lines 24-55.
//
//   2. `buildDistributionBins`'s exact-half-bin-boundary tie-break must alternate between
//      "away from zero" and "towards zero" — the same interpretation for both positive and
//      negative offsets — matching official `HitEventTimingDistributionGraph.updateDisplay`'s
//      `(int)binOffset + Math.Sign(binOffset) * (roundUp ? 1 : 0)` (built on C#'s
//      truncate-towards-zero `(int)` cast). A naive `Math.floor`-based toggle (floor rounds
//      towards negative infinity, not towards zero) ends up mirrored for negative offsets. See
//      official `osu.Game/Screens/Ranking/Statistics/HitEventTimingDistributionGraph.cs` lines
//      85-107.
//
// Both checks are plain closed-form arithmetic over hand-built HitEvent arrays — no `page`, no
// gameplay drive, no GPU — same style as tests/gameplay-hiterror.spec.ts's own pure-function
// section (this is a separate file purely to avoid touching that spec, which another task in this
// session owns concurrently).
import { test, expect } from '@playwright/test'
import { computeUnstableRate, buildDistributionBins, CENTRE_BIN_INDEX } from '../src/ui/hitErrorStats'
import type { HitEvent } from '../src/modes/shared/Ruleset'

function hitEvent(offsetMs: number, result: HitEvent['result'] = 'great'): HitEvent {
  return { atMs: 0, offsetMs, result }
}

test.describe('computeUnstableRate: rate normalisation (DT/NC/HT/DC parity)', () => {
  test('offsets recorded under a 1.5x clock rate must be divided by 1.5 before computing UR, exactly like official TimeOffset / GameplayRate', () => {
    // Chosen so the *unnormalised* population stddev is a round 10 (as in this file's sibling
    // [-10,-10,10,10] case), then every offset is pre-scaled by 1.5x as if it had been recorded
    // during 1.5x-rate gameplay (DT-like): the raw numbers a rate mod would actually produce.
    const rate = 1.5
    const events = [hitEvent(-15), hitEvent(-15), hitEvent(15), hitEvent(15)]

    // Passing the real rate must undo that scaling and recover the same UR=100 as the 1x case.
    expect(computeUnstableRate(events, rate)).toBeCloseTo(100, 9)

    // Sanity: at the default rate=1 (back-compat, no caller passing it yet), the raw scaled
    // offsets yield a proportionally larger, WRONG-if-used-as-final-UR figure (10 * 15 = 150) —
    // demonstrating this is a real, non-trivial rescaling and not a no-op.
    expect(computeUnstableRate(events)).toBeCloseTo(150, 9)
  })

  test('rate=1 (the default) reproduces prior no-mod behaviour exactly, for backward compatibility', () => {
    const events = [hitEvent(-10), hitEvent(-10), hitEvent(10), hitEvent(10)]
    expect(computeUnstableRate(events)).toBeCloseTo(100, 9)
    expect(computeUnstableRate(events, 1)).toBeCloseTo(100, 9)
  })

  test('a 0.75x (HT-like) rate also normalises correctly', () => {
    const rate = 0.75
    // Offsets as they'd be recorded at 0.75x speed for an underlying UR=100 (population stddev 10
    // at 1x): scale the 1x-equivalent offsets up by the rate's reciprocal effect — i.e. divide by
    // rate should bring them back to +-10.
    const events = [hitEvent(-7.5), hitEvent(-7.5), hitEvent(7.5), hitEvent(7.5)]
    expect(computeUnstableRate(events, rate)).toBeCloseTo(100, 9)
  })
})

test.describe('buildDistributionBins: symmetric away-from-zero/towards-zero tie-break at exact half-bin boundaries', () => {
  test('a lone early (negative) exact-half-bin offset resolves away from zero first, mirroring a lone late (positive) one', () => {
    // binSize = Math.max(1, Math.ceil(maxAbs/50)) = 1 for maxAbs=0.5, so raw offset == bin offset
    // directly and 0.5 is an exact half-bin boundary. `roundUp` starts `true` (the very first tie
    // any fresh call encounters), so a single event here always takes the away-from-zero branch.
    // Official: away-from-zero from -0.5 is bin -1 (index CENTRE-1, i.e. one bin *earlier*); a
    // Math.floor-based (rather than Math.trunc-based) implementation instead sends it to bin 0
    // (index CENTRE, i.e. "on time") -- the mirrored bug this test pins down.
    const early = buildDistributionBins([hitEvent(-0.5, 'great')])
    const late = buildDistributionBins([hitEvent(0.5, 'great')])

    expect(early.bins[CENTRE_BIN_INDEX - 1]).toEqual({ great: 1 })
    expect(early.bins[CENTRE_BIN_INDEX]).toEqual({})
    expect(late.bins[CENTRE_BIN_INDEX + 1]).toEqual({ great: 1 })
    expect(late.bins[CENTRE_BIN_INDEX]).toEqual({})
  })

  test('the away-from-zero/towards-zero toggle assigns judgement tiers to mirror-image bins for negative vs. positive exact-half-bin sequences', () => {
    // Two distinct judgement tiers at the exact same |offset| so which bin gets which tag is
    // directly observable (a same-tier pair would tally identically under either rounding
    // direction, silently hiding the bug -- see this test's own history for that false-negative
    // shape). First event always takes the away-from-zero branch (roundUp starts true); the second
    // takes towards-zero.
    const negative = buildDistributionBins([hitEvent(-0.5, 'great'), hitEvent(-0.5, 'ok')])
    const positive = buildDistributionBins([hitEvent(0.5, 'great'), hitEvent(0.5, 'ok')])

    // Negative: away-from-zero (first, 'great') -> CENTRE-1; towards-zero (second, 'ok') -> CENTRE.
    expect(negative.bins[CENTRE_BIN_INDEX - 1]).toEqual({ great: 1 })
    expect(negative.bins[CENTRE_BIN_INDEX]).toEqual({ ok: 1 })

    // Positive: away-from-zero (first, 'great') -> CENTRE+1; towards-zero (second, 'ok') -> CENTRE.
    expect(positive.bins[CENTRE_BIN_INDEX + 1]).toEqual({ great: 1 })
    expect(positive.bins[CENTRE_BIN_INDEX]).toEqual({ ok: 1 })
  })
})
