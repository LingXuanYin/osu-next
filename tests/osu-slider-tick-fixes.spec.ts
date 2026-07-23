// Pure-function A/B regression test for two slider-tick bugs found by an official-source audit of
// src/modes/osu/gameplayObjects.ts against osu.Game.Rulesets.Scoring.ScoreProcessor,
// osu.Game.Rulesets.Osu.Judgements.SliderTickJudgement, and osu.Game.Rulesets.Objects.
// SliderEventGenerator. No `page` fixture -- same "trustworthy on the GPU-less dev box" pure-function
// category as tests/mod-difficulty-scaling.spec.ts and tests/mania-scroll-segments.spec.ts.
//
// Bug A (MAX_BASE_SCORE.sliderTick): a regular slider tick's judgement (`SliderTickJudgement`) has
// `MaxResult = HitResult.LargeTickHit`, whose base score (`ScoreProcessor.GetBaseScoreForResult`) is
// 30 -- NOT 10 (`SmallTickHit`'s value). Previously this project used 10, underweighting every
// slider tick's contribution to accuracy% and score by 3x.
//
// Bug B (reversed-span tick timing): `SliderEventGenerator.generateTicks()` always walks tick
// *distance* from the START OF THE PATH regardless of span direction (so a repeat span's ticks sit
// at the identical physical positions as a forward span's), but on a reversed (odd-indexed) span the
// *time* each is placed at is mirrored about the span's midpoint (`timeProgress = reversed ? 1 -
// pathProgress : pathProgress`). Previously this project placed a reversed span's ticks at the same
// elapsed-time-from-span-start as a forward span, which is only correct for forward spans.
import { test, expect } from '@playwright/test'
import type { Beatmap, SampleSetName, Slider, TimingPoint } from '../src/beatmap/types'
import { buildGameplayObjects, MAX_BASE_SCORE, type SliderGameplayObject } from '../src/modes/osu/gameplayObjects'

function tp(overrides: Partial<TimingPoint> & { time: number; uninherited: boolean }): TimingPoint {
  return {
    beatLength: 1000,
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

/** A single 2-slide (one repeat) straight-line slider: BPM 60 (beatLength 1000), sliderMultiplier 1,
 *  sliderTickRate 1 => pixelsPerBeat = 100, path length 350 => singleSlideDuration = 350*1000/100 =
 *  3500ms, tickInterval = 1000/1 = 1000ms. Ticks generate at t = 1000, 2000, 3000 within each span
 *  (the loop's own MIN_TICK_LEAD_MS=10 cutoff stops before t=4000, since 4000 is not < 3490). */
function makeSliderBeatmap(): Beatmap {
  const slider: Slider = {
    x: 0, y: 0, time: 0,
    newCombo: true, comboColourSkip: 0,
    hitSound: { normal: true, whistle: false, finish: false, clap: false },
    samples: { normalSet: 'Normal', additionSet: 'Normal', index: 0, volume: 0, filename: '' },
    kind: 'slider',
    curveType: 'linear',
    controlPoints: [{ x: 0, y: 0 }, { x: 350, y: 0 }],
    slides: 2,
    length: 350,
    edgeSounds: [
      { normal: true, whistle: false, finish: false, clap: false },
      { normal: true, whistle: false, finish: false, clap: false },
    ],
    edgeSamples: [
      { normalSet: 'Normal', additionSet: 'Normal' },
      { normalSet: 'Normal', additionSet: 'Normal' },
    ],
  }
  return {
    formatVersion: 14,
    general: {
      audioFilename: '', audioLeadIn: 0, previewTime: -1, countdown: 0,
      sampleSet: 'Normal', stackLeniency: 0.7, mode: 'osu',
      letterboxInBreaks: false, widescreenStoryboard: false,
    },
    editor: { bookmarks: [], distanceSpacing: 1, beatDivisor: 4, gridSize: 4, timelineZoom: 1 },
    metadata: {
      title: '', titleUnicode: '', artist: '', artistUnicode: '', creator: '', version: '',
      source: '', tags: [], beatmapId: 0, beatmapSetId: 0,
    },
    difficulty: { hpDrainRate: 5, circleSize: 4, overallDifficulty: 5, approachRate: 5, sliderMultiplier: 1, sliderTickRate: 1 },
    timingPoints: [tp({ time: 0, uninherited: true, beatLength: 1000 })],
    hitObjects: [slider],
    backgroundFile: null,
    breaks: [],
    comboColours: [],
  }
}

test.describe('slider tick base score (ScoreProcessor.GetBaseScoreForResult / SliderTickJudgement)', () => {
  test('a regular slider tick scores as LargeTickHit (30), not SmallTickHit (10)', () => {
    expect(MAX_BASE_SCORE.sliderTick).toBe(30)

    const { accuracyTokens } = buildGameplayObjects(makeSliderBeatmap())
    const tickTokens = accuracyTokens.filter((t) => t.kind === 'sliderTick')
    expect(tickTokens.length).toBeGreaterThan(0)
    for (const token of tickTokens) expect(token.maxBaseScore).toBe(30)
  })
})

test.describe('reversed-span (repeat) slider tick timing mirrors SliderEventGenerator.generateTicks', () => {
  test('the second (reversed) span\'s ticks are mirrored in time -- and share physical positions with the forward span', () => {
    const { objects } = buildGameplayObjects(makeSliderBeatmap())
    const slider = objects[0] as SliderGameplayObject
    const ticks = slider.nested.filter((n) => n.kind === 'tick').sort((a, b) => a.time - b.time)

    // Forward span (slide 0): un-mirrored, ticks fall at t = 1000/2000/3000 with x = t/10.
    // Reversed span (slide 1, singleSlideDuration = 3500): per SliderEventGenerator, ticks share
    // the SAME set of physical x-positions as the forward span (100/200/300) but at MIRRORED times
    // -- spanStart(3500) + (3500 - t) = 4000/5000/6000, paired so the smallest `t` (closest to the
    // path start) lands latest in the span.
    //
    // The bug being regressed here placed the reversed span's ticks at the SAME un-mirrored
    // elapsed offsets as the forward span (3500+1000=4500, +2000=5500, +3000=6500), with positions
    // 350-x instead (250/150/50) -- both the times AND the positions would be wrong.
    expect(ticks).toHaveLength(6)

    const times = ticks.map((t) => t.time)
    expect(times).toEqual([1000, 2000, 3000, 4000, 5000, 6000])

    const xs = ticks.map((t) => Math.round(t.position.x * 1e6) / 1e6)
    expect(xs).toEqual([100, 200, 300, 300, 200, 100])

    // Explicitly rule out the old (buggy) un-mirrored schedule for the reversed span.
    const buggyTimes = [1000, 2000, 3000, 4500, 5500, 6500]
    expect(times).not.toEqual(buggyTimes)
  })
})
