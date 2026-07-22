// Pure-function gate for the HR/EZ difficulty-scaling layer (PARITY.md #6, 决策 2). This is exactly
// the category docs/SPEC.md §0.2 says IS trustworthy on the GPU-less dev box: no rendering, no audio
// device, no frame timing — just "construct a beatmap with known CS/AR/OD/HP, run it through the
// scaling layer, assert the output equals what the official ratios (+ clamp) produce".
//
// Official constants these assertions pin to (raw source fetched + quoted in src/difficulty/
// applyMods.ts's header — do not trust this comment over that file):
//   EZ: CS/AR/OD/HP ×0.5, no clamp.
//   HR: CS ×1.3 (min 10), AR ×1.4 (min 10), OD ×1.4 (min 10), HP ×1.4 (min 10).
//   Rate: DT/NC ×1.5, HT/DC ×0.75, else 1.
import { test, expect } from '@playwright/test'
import type { Beatmap } from '../src/beatmap/types'
import { applyModsToBeatmap, scaleDifficultyForMods, clockRateForMods } from '../src/difficulty/applyMods'

function diff(cs: number, ar: number, od: number, hp: number): Beatmap['difficulty'] {
  return { circleSize: cs, approachRate: ar, overallDifficulty: od, hpDrainRate: hp, sliderMultiplier: 1.4, sliderTickRate: 1 }
}

test.describe('mod difficulty scaling (pure)', () => {
  test('nomod leaves CS/AR/OD/HP untouched', () => {
    const d = scaleDifficultyForMods(diff(4, 9, 8, 6), [])
    expect(d).toMatchObject({ circleSize: 4, approachRate: 9, overallDifficulty: 8, hpDrainRate: 6 })
    // Untouched fields pass straight through.
    expect(d.sliderMultiplier).toBe(1.4)
    expect(d.sliderTickRate).toBe(1)
  })

  test('EZ halves every stat, no clamp', () => {
    const d = scaleDifficultyForMods(diff(5, 9, 8, 6), ['EZ'])
    expect(d.circleSize).toBeCloseTo(2.5, 10)
    expect(d.approachRate).toBeCloseTo(4.5, 10)
    expect(d.overallDifficulty).toBeCloseTo(4.0, 10)
    expect(d.hpDrainRate).toBeCloseTo(3.0, 10)
  })

  test('HR: CS ×1.3, AR/OD/HP ×1.4, below the cap', () => {
    const d = scaleDifficultyForMods(diff(5, 5, 5, 5), ['HR'])
    expect(d.circleSize).toBeCloseTo(6.5, 6) // 5 * 1.3
    expect(d.approachRate).toBeCloseTo(7.0, 6) // 5 * 1.4
    expect(d.overallDifficulty).toBeCloseTo(7.0, 6)
    expect(d.hpDrainRate).toBeCloseTo(7.0, 6)
  })

  test('HR clamps each stat at 10 (and CS clamps on its own 1.3 ratio)', () => {
    // CS 8*1.3 = 10.4 -> 10; AR/OD/HP 9*1.4 = 12.6 -> 10.
    const d = scaleDifficultyForMods(diff(8, 9, 9, 9), ['HR'])
    expect(d.circleSize).toBe(10)
    expect(d.approachRate).toBe(10)
    expect(d.overallDifficulty).toBe(10)
    expect(d.hpDrainRate).toBe(10)
  })

  test('HR just under the CS cap is not clamped', () => {
    // CS 7*1.3 = 9.1 (< 10) must stay 9.1; AR 7*1.4 = 9.8 (< 10) must stay 9.8.
    const d = scaleDifficultyForMods(diff(7, 7, 3, 1), ['HR'])
    expect(d.circleSize).toBeCloseTo(9.1, 6)
    expect(d.approachRate).toBeCloseTo(9.8, 6)
    expect(d.overallDifficulty).toBeCloseTo(4.2, 6) // 3 * 1.4
    expect(d.hpDrainRate).toBeCloseTo(1.4, 6) // 1 * 1.4
  })

  test('clockRateForMods matches official SpeedChange defaults', () => {
    expect(clockRateForMods([])).toBe(1)
    expect(clockRateForMods(['DT'])).toBe(1.5)
    expect(clockRateForMods(['NC'])).toBe(1.5)
    expect(clockRateForMods(['HT'])).toBe(0.75)
    expect(clockRateForMods(['DC'])).toBe(0.75)
    // A difficulty-only mod does not change the rate.
    expect(clockRateForMods(['HR'])).toBe(1)
    expect(clockRateForMods(['EZ'])).toBe(1)
  })

  test('applyModsToBeatmap returns the SAME reference for the nomod path', () => {
    const bm = { difficulty: diff(5, 5, 5, 5) } as Beatmap
    expect(applyModsToBeatmap(bm, [])).toBe(bm)
    // Rate-only mods must not clone the beatmap either — rate lives on the clock, not the map.
    expect(applyModsToBeatmap(bm, ['DT'])).toBe(bm)
    expect(applyModsToBeatmap(bm, ['HT'])).toBe(bm)
  })

  test('applyModsToBeatmap clones + scales for HR, preserving everything else by reference', () => {
    const hitObjects = [{ kind: 'circle' as const }] as unknown as Beatmap['hitObjects']
    const bm = { difficulty: diff(5, 5, 5, 5), hitObjects } as Beatmap
    const out = applyModsToBeatmap(bm, ['HR'])
    expect(out).not.toBe(bm) // cloned
    expect(out.difficulty).not.toBe(bm.difficulty) // difficulty cloned
    expect(bm.difficulty.circleSize).toBe(5) // input not mutated
    expect(out.difficulty.circleSize).toBeCloseTo(6.5, 6)
    expect(out.difficulty.approachRate).toBeCloseTo(7.0, 6)
    expect(out.hitObjects).toBe(hitObjects) // hit objects passed through by reference (not deep-cloned)
    expect(out.difficulty.sliderMultiplier).toBe(1.4) // slider fields carried through
  })
})
