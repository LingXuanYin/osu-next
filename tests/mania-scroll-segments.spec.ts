// Pure-function gate for mania's green-line SV integral (PARITY.md #9). Same category as
// tests/mod-difficulty-scaling.spec.ts: no rendering, no audio device, no frame timing, no `page`
// fixture — just "construct a beatmap with known timing points, run it through
// buildScrollSegments/virtualTimeAt, assert the output equals the official formula's hand-computed
// numbers" (docs/SPEC.md §0.2's "trustworthy on the GPU-less dev box" category).
//
// Formula under test (see src/modes/mania/scrollSegments.ts's header for the full official
// citation chain): Multiplier(controlPoint) = ScrollSpeed * mostCommonBeatLength / BeatLength,
// integrated over real time into a piecewise-linear "virtual time" curve.
import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Beatmap, SampleSetName, TimingPoint } from '../src/beatmap/types'
import { buildScrollSegments, virtualTimeAt } from '../src/modes/mania/scrollSegments'

function tp(overrides: Partial<TimingPoint> & { time: number; uninherited: boolean }): TimingPoint {
  return {
    beatLength: 500,
    meter: 4,
    sampleSet: 'Normal' as SampleSetName,
    sampleIndex: 0,
    volume: 100,
    kiai: false,
    omitFirstBarLine: false,
    sliderVelocityMultiplier: 1,
    ...overrides,
  }
}

/** Only `timingPoints` matters to buildScrollSegments/virtualTimeAt — every other field is filled
 *  with an arbitrary-but-valid stub so the fixture type-checks as a full Beatmap. */
function makeBeatmap(timingPoints: TimingPoint[]): Beatmap {
  return {
    formatVersion: 14,
    general: {
      audioFilename: '', audioLeadIn: 0, previewTime: -1, countdown: 0,
      sampleSet: 'Normal', stackLeniency: 0.7, mode: 'mania',
      letterboxInBreaks: false, widescreenStoryboard: false,
    },
    editor: { bookmarks: [], distanceSpacing: 1, beatDivisor: 4, gridSize: 4, timelineZoom: 1 },
    metadata: {
      title: '', titleUnicode: '', artist: '', artistUnicode: '', creator: '', version: '',
      source: '', tags: [], beatmapId: 0, beatmapSetId: 0,
    },
    difficulty: { hpDrainRate: 5, circleSize: 4, overallDifficulty: 5, approachRate: 5, sliderMultiplier: 1.4, sliderTickRate: 1 },
    timingPoints,
    hitObjects: [],
    backgroundFile: null,
    breaks: [],
    comboColours: [],
  }
}

test.describe('scrollSegments (pure)', () => {
  test('a) single red line, no green line: multiplier is 1 everywhere, virtualTimeAt is identity', () => {
    const beatmap = makeBeatmap([tp({ time: 0, uninherited: true, beatLength: 500 })])
    const segments = buildScrollSegments(beatmap)
    expect(segments).toHaveLength(1)
    expect(segments[0].multiplier).toBeCloseTo(1, 10)
    // No-SV regression floor: with nothing to integrate, virtual time must equal real time exactly,
    // both inside and outside the (single) control point's span.
    for (const t of [-1000, 0, 500, 123456]) {
      expect(virtualTimeAt(segments, t)).toBeCloseTo(t, 10)
    }
  })

  test('b) a green-line SV=2.0 doubles scroll speed from that point on', () => {
    const beatmap = makeBeatmap([
      tp({ time: 0, uninherited: true, beatLength: 500 }),
      tp({ time: 1000, uninherited: false, sliderVelocityMultiplier: 2.0 }),
    ])
    const segments = buildScrollSegments(beatmap)
    expect(segments).toHaveLength(2)
    expect(segments[0].multiplier).toBeCloseTo(1, 10) // 1 * 500/500
    expect(segments[1].multiplier).toBeCloseTo(2, 10) // 2 * 500/500

    // Before the green line, virtual time tracks real time 1:1.
    expect(virtualTimeAt(segments, 500)).toBeCloseTo(500, 10)
    expect(virtualTimeAt(segments, 1000)).toBeCloseTo(1000, 10)
    // After it, 500ms of real time at 2x integrates to 1000ms of virtual time.
    expect(virtualTimeAt(segments, 1500)).toBeCloseTo(2000, 10)
    expect(virtualTimeAt(segments, 2000)).toBeCloseTo(3000, 10)
  })

  test('c) a red-line BPM change alone (no green line) scales scroll speed too', () => {
    const beatmap = makeBeatmap([
      tp({ time: 0, uninherited: true, beatLength: 500 }), // 120 BPM, governs [0,2000) -> weight 2000
      tp({ time: 2000, uninherited: true, beatLength: 250 }), // 240 BPM, weight 0 (no next red line)
    ])
    const segments = buildScrollSegments(beatmap)
    // mostCommonBeatLength picks the 500ms bucket (larger weight), clamped to [250,500] -> 500.
    expect(segments[0].multiplier).toBeCloseTo(1, 10) // 1 * 500/500
    expect(segments[1].multiplier).toBeCloseTo(2, 10) // 1 * 500/250 -- BPM doubled, scroll doubled,
    // with zero green lines involved: proves red-line BPM alone drives scroll speed, not just SV.
    expect(virtualTimeAt(segments, 3000)).toBeCloseTo(4000, 10) // 2000 + 1000ms real * 2x
  })

  test('d) green-line ScrollSpeed clamps to [0.01, 10] -- NOT the [0.1, 10] slider-velocity range', () => {
    const beatmap = makeBeatmap([
      tp({ time: 0, uninherited: true, beatLength: 500 }),
      tp({ time: 1000, uninherited: false, sliderVelocityMultiplier: 0.005 }), // underflow
      tp({ time: 2000, uninherited: false, sliderVelocityMultiplier: 15 }), // overflow
    ])
    const segments = buildScrollSegments(beatmap)
    expect(segments[1].multiplier).toBeCloseTo(0.01, 10) // 0.01 * 500/500
    // Must NOT fall back to the 0.1 floor beatmap/stacking.ts's governingTiming() (slider velocity,
    // DifficultyControlPoint) uses -- EffectControlPoint.ScrollSpeed has its own [0.01,10] range.
    expect(segments[1].multiplier).not.toBe(0.1)
    expect(segments[2].multiplier).toBeCloseTo(10, 10) // 10 * 500/500
  })

  test('virtualTimeAt binary search picks the right segment among several, and extrapolates from the boundary segments', () => {
    const beatmap = makeBeatmap([
      tp({ time: 0, uninherited: true, beatLength: 1000 }), // multiplier 1
      tp({ time: 1000, uninherited: false, sliderVelocityMultiplier: 2 }), // multiplier 2
      tp({ time: 1500, uninherited: false, sliderVelocityMultiplier: 0.5 }), // multiplier 0.5
      tp({ time: 3000, uninherited: true, beatLength: 2000 }), // multiplier 1*1000/2000 = 0.5, SV reset
    ])
    const segments = buildScrollSegments(beatmap)
    expect(segments).toHaveLength(4)
    expect(segments[0].multiplier).toBeCloseTo(1, 10)
    expect(segments[1].multiplier).toBeCloseTo(2, 10)
    expect(segments[2].multiplier).toBeCloseTo(0.5, 10)
    expect(segments[3].multiplier).toBeCloseTo(0.5, 10)

    // Hand-integrated cumulative virtual time at each control point.
    expect(segments[1].cumulativeMs).toBeCloseTo(1000, 10) // 0 + (1000-0)*1
    expect(segments[2].cumulativeMs).toBeCloseTo(2000, 10) // 1000 + (1500-1000)*2
    expect(segments[3].cumulativeMs).toBeCloseTo(2750, 10) // 2000 + (3000-1500)*0.5

    // Query inside the SV=2 span [1000,1500).
    expect(virtualTimeAt(segments, 1250)).toBeCloseTo(1500, 10) // 1000 + 250*2
    // Query inside the SV=0.5 span [1500,3000).
    expect(virtualTimeAt(segments, 2000)).toBeCloseTo(2250, 10) // 2000 + 500*0.5
    // Before the first control point: extrapolate using its own multiplier (1).
    expect(virtualTimeAt(segments, -500)).toBeCloseTo(-500, 10)
    // After the last control point: extrapolate using its own multiplier (0.5).
    expect(virtualTimeAt(segments, 4000)).toBeCloseTo(3250, 10) // 2750 + 1000*0.5
  })
})

// Structural regression guard for the hard constraint that green-line SV must only ever change
// where a note is drawn, never when it's judged (see ManiaRuleset.ts's file header and
// applyAutoMiss's doc). A behavioural end-to-end check of this would be
// tests/gameplay-judgement-mania.spec.ts (real browser, real AudioClock-synced input) -- out of
// reach on the GPU-less dev box for routine iteration, so this is the fast, always-runnable
// substitute: assert the judgement-path methods' own source never references the virtual-time axis.
test.describe('ManiaRuleset judgement stays on the real-ms axis', () => {
  test('applyAutoMiss/handleKeyDown/handleKeyUp never reference virtualNow/virtualStartMs/virtualEndMs', () => {
    const source = readFileSync(join(process.cwd(), 'src/modes/mania/ManiaRuleset.ts'), 'utf8')
    for (const methodName of ['applyAutoMiss', 'handleKeyDown', 'handleKeyUp']) {
      const start = source.indexOf(`private ${methodName}(`)
      expect(start, `${methodName} not found in ManiaRuleset.ts`).toBeGreaterThanOrEqual(0)
      // Up to the next `private ` method declaration (or EOF) -- may over-include a following
      // non-judgement method when none intervenes, which only makes this check stricter, never
      // looser.
      const next = source.indexOf('\n  private ', start + 1)
      const body = next === -1 ? source.slice(start) : source.slice(start, next)
      expect(body).not.toMatch(/virtualNow|virtualStartMs|virtualEndMs/)
    }
  })
})
