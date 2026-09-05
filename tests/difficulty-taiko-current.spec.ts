// Regression coverage for two ppy/osu-vs-project divergences in the taiko "current" star-rating
// calculator (src/difficulty/taiko/current.ts), verified against ppy/osu:
//
//  1. StrainSkill.process()'s section-boundary while loop used to apply the section-boundary decay
//     AND the full per-object deltaTime decay to the SAME persisted `currentStrain` field, so a gap
//     spanning 2+ strain sections got decayed multiple times (osu.Game/Rulesets/Difficulty/Skills/
//     StrainSkill.cs ProcessInternal + StrainDecaySkill.cs CalculateInitialStrain/StrainValueAt).
//  2. evaluateRhythm() used to be a flat per-object heuristic; the real RhythmEvaluator only scores
//     the *first* object of each `SameRhythmHitObjectGrouping` (osu.Game.Rulesets.Taiko/Difficulty/
//     Evaluators/RhythmEvaluator.cs), so every other object in a same-rhythm run should score 0 —
//     and, per a documented ppy/osu grouping quirk, a rhythm change that *speeds up* attributes the
//     scoring object to the END of the outgoing run, not the start of the incoming one.
//
// Each test below does a real A/B: it re-implements the OLD (buggy) formula inline (copied verbatim
// from the pre-fix version of current.ts) and asserts it disagrees with the current implementation,
// so this fails before the fix and passes after it — not a tautological "assert whatever it returns".
import { test, expect } from '@playwright/test'
import type { Beatmap, HitObject, HitSoundFlags } from '../src/beatmap/types'
import { buildDifficultyHitObjects, evaluateRhythm, StrainSkill } from '../src/difficulty/taiko/current'

const NO_SOUND: HitSoundFlags = { normal: true, whistle: false, finish: false, clap: false }

function circle(time: number): HitObject {
  return {
    kind: 'circle',
    x: 0,
    y: 0,
    time,
    newCombo: false,
    comboColourSkip: 0,
    hitSound: NO_SOUND,
    samples: { normalSet: 'None', additionSet: 'None', index: 0, volume: 0, filename: '' },
  }
}

function beatmapFromTimes(times: number[]): Beatmap {
  return {
    hitObjects: times.map(circle),
    timingPoints: [
      { time: 0, beatLength: 500, meter: 4, sampleSet: 'None', sampleIndex: 0, volume: 100, uninherited: true, kiai: false, omitFirstBarLine: false, sliderVelocityMultiplier: 1 },
    ],
    difficulty: { circleSize: 5, approachRate: 5, overallDifficulty: 5, hpDrainRate: 5, sliderMultiplier: 1.4, sliderTickRate: 1 },
  } as unknown as Beatmap
}

test.describe('StrainSkill section-boundary decay (StrainSkill.cs / StrainDecaySkill.cs parity)', () => {
  test('a gap spanning 3+ strain sections is decayed once against the pre-gap strain, not compounded per boundary', () => {
    const decayBase = 0.4
    const multiplier = 1.0
    // Object 0 sits in the [0,400) section; object 1's 1200ms gap crosses the 400/800/1200 section
    // boundaries before landing in [1200,1600).
    const events = [
      { startTime: 100, deltaTime: 0, raw: 10 },
      { startTime: 1300, deltaTime: 1200, raw: 5 },
    ]

    const skill = new StrainSkill(decayBase, multiplier)
    for (const e of events) skill.process(e.startTime, e.deltaTime, e.raw)
    skill.finish()
    const actualPeaks = skill.sectionPeaks()

    // Independent reference re-implementation of the OFFICIAL algorithm (kept deliberately separate
    // from current.ts's StrainSkill so this checks real behaviour, not a tautology): the section
    // boundary's "initial strain for the new section" is `currentStrain (as of the previous object)
    // * decay(sectionEnd - previousStartTime)`, computed fresh each iteration WITHOUT mutating
    // currentStrain — only the one `currentStrain *= decay(deltaTime)` after the loop actually
    // advances the persisted strain.
    function officialPeaks(): number[] {
      const decay = (ms: number) => Math.pow(decayBase, ms / 1000)
      let currentStrain = 0
      let currentSectionPeak = 0
      let currentSectionEnd = 0
      let previousStartTime = 0
      const peaks: number[] = []

      events.forEach((e, index) => {
        if (index === 0) {
          currentSectionEnd = Math.ceil(e.startTime / 400) * 400
        } else {
          while (e.startTime > currentSectionEnd) {
            peaks.push(currentSectionPeak)
            currentSectionPeak = currentStrain * decay(currentSectionEnd - previousStartTime)
            currentSectionEnd += 400
          }
        }
        currentStrain *= decay(e.deltaTime)
        currentStrain += e.raw * multiplier
        currentSectionPeak = Math.max(currentSectionPeak, currentStrain)
        previousStartTime = e.startTime
      })

      peaks.push(currentSectionPeak)
      return peaks
    }

    // Verbatim copy of the pre-fix (buggy) current.ts StrainSkill.process() section-boundary loop:
    // it decayed AND reassigned `currentStrain` itself on every boundary crossed, so a 3-boundary
    // gap applied the decay-to-boundary factor three times on top of the final full-deltaTime decay.
    function buggyPeaks(): number[] {
      const decay = (ms: number) => Math.pow(decayBase, ms / 1000)
      let currentStrain = 0
      let currentSectionPeak = 0
      let currentSectionEnd = 0
      let previousStartTime = 0
      const peaks: number[] = []

      events.forEach((e, index) => {
        if (index === 0) {
          currentSectionEnd = Math.ceil(e.startTime / 400) * 400
        } else {
          while (e.startTime > currentSectionEnd) {
            peaks.push(currentSectionPeak)
            currentStrain *= decay(currentSectionEnd - previousStartTime) // BUG: mutates + compounds
            currentSectionPeak = currentStrain
            currentSectionEnd += 400
          }
        }
        currentStrain *= decay(e.deltaTime)
        currentStrain += e.raw * multiplier
        currentSectionPeak = Math.max(currentSectionPeak, currentStrain)
        previousStartTime = e.startTime
      })

      peaks.push(currentSectionPeak)
      return peaks
    }

    const expectedPeaks = officialPeaks()
    const wrongPeaks = buggyPeaks()

    // Real A/B: the bug's own arithmetic must actually diverge from the correct answer for this
    // scenario, otherwise the test would prove nothing.
    expect(wrongPeaks).not.toEqual(expectedPeaks)

    expect(actualPeaks.length).toBe(expectedPeaks.length)
    for (let i = 0; i < expectedPeaks.length; i++) expect(actualPeaks[i]).toBeCloseTo(expectedPeaks[i], 9)

    // And the current (fixed) implementation must NOT match the buggy one at the diverging peaks.
    expect(actualPeaks[2]).not.toBeCloseTo(wrongPeaks[2], 3)
    expect(actualPeaks[3]).not.toBeCloseTo(wrongPeaks[3], 3)
  })
})

test.describe('evaluateRhythm grouping (RhythmEvaluator.cs parity)', () => {
  test('only the first object of a same-rhythm group scores; a speed-up attributes it to the outgoing run\'s last object', async () => {
    // Preamble: 5 notes at a constant 500ms interval (one SameRhythmHitObjectGrouping).
    // Then a speed-up to a constant 350ms interval for 6 more notes (a second grouping).
    // Per ppy/osu's IntervalGroupingUtils quirk, a *decreasing* interval change is NOT absorbed into
    // the outgoing group, so the anchor/first object of the *new* 350ms grouping is the last object
    // of the 500ms run, and the first note actually run at 350ms scores 0.
    //
    // buildDifficultyHitObjects mirrors TaikoDifficultyCalculator.CreateDifficultyHitObjects's real
    // `for (int i = 2; ...)` loop start (a P0 parity fix — this project's own code used to start at
    // i=0, generating 2 extra difficulty objects per beatmap), so the 11 raw hit objects below
    // produce a 9-element difficulty-object array (raw indices 2..10 map to array indices 0..8) —
    // every index below is expressed in that trimmed array's own indexing, not the raw time list's.
    const times = [0, 500, 1000, 1500, 2000, 2350, 2700, 3050, 3400, 3750, 4100]
    const beatmap = beatmapFromTimes(times)
    const objects = buildDifficultyHitObjects(beatmap, 1)
    const staminaRaw = objects.map(() => 1.0) // saturate the stamina gate so it's a no-op multiplier
    const greatHitWindow = 50

    const values = await evaluateRhythm(objects, greatHitWindow, staminaRaw)

    // Structural invariant from the grouped evaluator: exactly one object scores.
    const nonZero = values.map((v, i) => [i, v] as const).filter(([, v]) => v > 0)
    expect(nonZero.length).toBe(1)
    expect(nonZero[0][0]).toBe(2)
    expect(nonZero[0][1]).toBeGreaterThan(0)

    for (const i of [0, 1, 3, 4, 5, 6, 7, 8]) expect(values[i]).toBe(0)

    // Verbatim copy of the pre-fix (flat, per-object) evaluateRhythm heuristic, run over the same
    // objects, to prove this is a real A/B: the old code scores index 5 (the object whose own
    // deltaTime-ratio changed) instead of index 4, and disagrees with the grouped evaluator overall.
    function ratioDifficultyOf(ratio: number, terms = 8): number {
      if (!Number.isFinite(ratio)) ratio = 0
      let difficulty = 0
      for (let d = 1; d <= terms; d++) difficulty += -Math.pow(Math.cos(d * Math.PI * ratio), 4)
      difficulty += terms / (1 + ratio)
      const bell = (x: number, mean: number, width: number) => Math.exp(Math.E * -Math.pow((x - mean) / width, 2))
      difficulty += bell(ratio, 1, 0.5) - bell(ratio, 1, 0.3)
      difficulty = Math.max(difficulty, 0)
      return difficulty / Math.sqrt(terms)
    }
    function smoothstep(x: number, start: number, end: number): number {
      const t = Math.min(1, Math.max(0, (x - start) / (end - start)))
      return t * t * (3 - 2 * t)
    }
    function logistic(x: number, midpointOffset: number, mult: number): number {
      return 1 / (1 + Math.exp(mult * (midpointOffset - x)))
    }
    function clamp(x: number, lo: number, hi: number) {
      return x < lo ? lo : x > hi ? hi : x
    }
    function oldFlatEvaluateRhythm(): number[] {
      const out = new Array(objects.length).fill(0)
      for (let i = 2; i < objects.length; i++) {
        const ratio = objects[i].rhythmRatio
        let ratioDifficulty = ratioDifficultyOf(ratio)
        const from = Math.max(0, i - 3)
        let sumSq = 0
        let n = 0
        for (let k = from; k <= i; k++) {
          const d = objects[k].rhythmRatio - 1
          sumSq += d * d
          n++
        }
        const repeatedIntervalPenalty = n > 0 ? 1 - 0.4 * (1 - clamp(Math.sqrt(sumSq / n) * 3, 0, 1)) : 1
        const durationGate = smoothstep(objects[i].deltaTime, greatHitWindow * 0.5, greatHitWindow * 1.6)
        const longGapPenalty = 1 - 0.3 * smoothstep(ratio, 4, 8)
        ratioDifficulty *= repeatedIntervalPenalty * durationGate * longGapPenalty
        const staminaGate = logistic(staminaRaw[i] - 0.5, 1 / 15, 50)
        out[i] = ratioDifficulty * staminaGate
      }
      return out
    }

    const oldValues = oldFlatEvaluateRhythm()

    // Real A/B: the old flat heuristic scores the wrong object (3, not 2, in this trimmed array's own
    // indexing) for this speed-up, and its whole output array disagrees with the grouped evaluator's.
    expect(oldValues[3]).toBeGreaterThan(0)
    expect(oldValues[2]).toBe(0)
    expect(oldValues).not.toEqual(values)
  })
})
