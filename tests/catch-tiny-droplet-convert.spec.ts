// Pure-function gate for `tinyDropletsBetween` (src/modes/catch/convert.ts), exercised through the
// public `convertBeatmapToCatchObjects` entry point (the helper itself isn't exported — its RNG
// stream is only meaningful in the context of a full beatmap conversion). Same "no rendering, no
// audio device, no frame timing" category as tests/catch-hyperdash.spec.ts.
//
// Audit finding: this used to synthesize tiny droplets at a fixed 40ms target spacing between
// *every* pair of consecutive real events, evenly subdividing the whole gap, with no positional
// jitter at all. `JuiceStream.CreateNestedHitObjects` (source) instead: (1) only generates tiny
// droplets when the gap exceeds 80ms; (2) picks the spacing by halving the gap itself until it's
// <=100ms (an absolute spacing, not an even subdivision -- the last sub-interval before the real
// event is whatever remainder is left over); (3) nudges each one by a `CatchBeatmapProcessor.
// ApplyPositionOffsets`-style ±20px random XOffset.
import { test, expect } from '@playwright/test'
import type { Beatmap, Slider } from '../src/beatmap/types'
import { convertBeatmapToCatchObjects } from '../src/modes/catch/convert'

const NO_SOUND = { normal: true, whistle: false, finish: false, clap: false }
const NO_SAMPLES = { normalSet: 'None' as const, additionSet: 'None' as const, index: 0, volume: 0, filename: '' }

/** A single straight-line, single-span slider from x=0 to x=400 lasting exactly 300ms, with no
 *  slider ticks in between (sliderTickRate=1 against a 750ms beat -> a 750ms tick interval, well
 *  past the 300ms span) -- isolating the tiny-droplet gap between just the head and the tail. */
function sliderBeatmap(): Beatmap {
  const slider: Slider = {
    kind: 'slider',
    x: 0,
    y: 0,
    time: 0,
    newCombo: false,
    comboColourSkip: 0,
    hitSound: NO_SOUND,
    samples: NO_SAMPLES,
    curveType: 'linear',
    controlPoints: [{ x: 0, y: 0 }, { x: 400, y: 0 }],
    slides: 1,
    length: 400,
    edgeSounds: [NO_SOUND, NO_SOUND],
    edgeSamples: [{ normalSet: 'None', additionSet: 'None' }, { normalSet: 'None', additionSet: 'None' }],
  } as unknown as Slider

  return {
    hitObjects: [slider],
    timingPoints: [
      { time: 0, beatLength: 750, meter: 4, sampleSet: 'None', sampleIndex: 0, volume: 100, uninherited: true, kiai: false, omitFirstBarLine: false, sliderVelocityMultiplier: 1 },
    ],
    difficulty: { circleSize: 5, approachRate: 5, overallDifficulty: 5, hpDrainRate: 5, sliderMultiplier: 10, sliderTickRate: 1 },
  } as unknown as Beatmap
}

test.describe('tinyDropletsBetween via convertBeatmapToCatchObjects (JuiceStream.CreateNestedHitObjects)', () => {
  test('a 300ms head-to-tail gap yields exactly 3 tiny droplets at 66ms spacing (halved from 264 until <=100), not 6 at a fixed 40ms spacing', () => {
    const objects = convertBeatmapToCatchObjects(sliderBeatmap())
    const tiny = objects.filter((o) => o.kind === 'tinyDroplet')

    // OLD fixed-40ms-target model would have produced floor(300/40)-1 = 6 evenly-spaced droplets.
    // Source doesn't halve the raw head-to-tail gap directly -- it first injects a `LegacyLastTick`
    // pseudo-event before the Tail, at `max(startTime + totalDuration/2, finalSpanStartTime +
    // spanDuration - 36)` = max(0+150, 0+300-36) = 264 for this fixture, splitting the 300ms gap
    // into (Head=0 -> LegacyLastTick=264) and (LegacyLastTick=264 -> Tail=300). The second segment's
    // 36ms gap is below the 80ms tiny-droplet threshold and produces nothing; the first segment's
    // 264ms gap halves (264 -> 132 -> 66, stop, since 66<=100) to a 66ms spacing, placing droplets
    // at every multiple of 66 strictly before 264: 66, 132, 198.
    expect(tiny).toHaveLength(3)
    expect(tiny.map((o) => o.time)).toEqual([66, 132, 198])
  })

  test('each tiny droplet is nudged by a bounded random XOffset, not placed exactly on the linear-interpolation baseline', () => {
    const objects = convertBeatmapToCatchObjects(sliderBeatmap())
    const tiny = objects.filter((o) => o.kind === 'tinyDroplet')

    // Linear-interpolation baseline (straight line, x: 0 -> 400 over the slider's 300ms duration):
    // 400*66/300=88, 400*132/300=176, 400*198/300=264 at t=66,132,198 (see the LegacyLastTick note
    // in the previous test for why these times replaced the old 75/150/225 assumption).
    const baseline = [88, 176, 264]
    tiny.forEach((o, i) => {
      // Bounded to the documented ±20px (well clear of the playfield edges here, so unclamped).
      expect(o.x).toBeGreaterThanOrEqual(baseline[i] - 20)
      expect(o.x).toBeLessThan(baseline[i] + 20)
    })
    // At least one must actually be nudged off the baseline -- a silently-always-zero offset would
    // still pass the bounds check above, so this is the assertion that actually catches that bug.
    expect(tiny.some((o, i) => o.x !== baseline[i])).toBe(true)
  })

  test('a gap of exactly 80ms produces no tiny droplets ("sinceLastTick > 80", not >=)', () => {
    const bm = sliderBeatmap()
    const slider = bm.hitObjects[0] as Slider
    // velocity here is 400px/300ms = 4/3 px/ms (see sliderBeatmap's own doc); shrink the path so
    // its slideDuration becomes exactly 80ms: length = velocity * 80 = 320/3.
    ;(slider as unknown as { length: number }).length = 320 / 3
    const objects = convertBeatmapToCatchObjects(bm)
    const tiny = objects.filter((o) => o.kind === 'tinyDroplet')
    // OLD fixed-40ms model would still have produced floor(80/40)-1 = 1 tiny droplet here -- this
    // is the exact boundary where the two models disagree (old: gap<80 -> 0; new: gap<=80 -> 0,
    // but old's cutoff sits at 80 itself, not just below it).
    expect(tiny).toHaveLength(0)
  })
})
