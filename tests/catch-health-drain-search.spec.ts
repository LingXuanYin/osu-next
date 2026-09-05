// Pure-function gate for `computeCatchHealthParams`'s drain-rate *search algorithm*
// (`LegacyDrainingHealthProcessor.ComputeDrainRate`, osu.Game/Rulesets/Scoring/
// LegacyDrainingHealthProcessor.cs) — same "no rendering, no audio device, no frame timing"
// category as tests/catch-hyperdash.spec.ts and tests/mod-difficulty-scaling.spec.ts.
//
// Audit finding: this module used to bisect `testDrop` so a simulated perfect play's lowest-ever
// HP landed *exactly* on the `lowestHpEver` threshold, pushing testDrop *up* to hug that edge
// whenever the map was easy enough that a much smaller drop would already have been fine. Source
// never does this: `testDrop` starts fixed at 0.00025 and every failed iteration only ever backs
// it *off* by a fixed geometric factor (never up), returning the untouched initial value the very
// first time all three thresholds already pass. The two searches converge to a different drain
// rate for any beatmap easy enough to pass at 0.00025 -- which is most of them.
import { test, expect } from '@playwright/test'
import { computeCatchHealthParams } from '../src/modes/catch/health'
import type { CatchObject } from '../src/modes/catch/convert'

function mkFruit(time: number): CatchObject {
  return { kind: 'fruit', time, x: 0, affectsCombo: true, comboColourIndex: 0, hyperDashTarget: null }
}

test.describe('computeCatchHealthParams drain-rate search (ComputeDrainRate)', () => {
  test('a dense, easy stream that already clears every threshold at the fixed 0.00025 start returns it completely untouched', () => {
    // 50 Great fruit hits 40ms apart: the initial testDrop=0.00025 drains only 0.01 HP per
    // interval, dwarfed by each +0.03 recovery, so HP stays pinned at/near 1 throughout --
    // lowestHpEver (DifficultyRange(5,...)=0.8), lowestHpEnd (=0.9) and hpRecoveryAvailable (=0.02)
    // are all trivially satisfied on the very first attempt. A bisection search (this module's old
    // implementation) would instead have pushed testDrop *up* to whatever value makes the lowest
    // HP dip land exactly on 0.8 -- a much larger, wrong number for a map this easy.
    const objects: CatchObject[] = []
    for (let i = 0; i < 50; i++) objects.push(mkFruit(i * 40))

    const { testDrop, hpMultiplierNormal } = computeCatchHealthParams(5, objects)

    expect(testDrop).toBe(0.00025)
    expect(hpMultiplierNormal).toBe(1)
  })

  test('zero hit objects returns the fixed initial testDrop untouched (ComputeDrainRate\'s topLevelObjectCount==0 fast path)', () => {
    // Source: `if (topLevelObjectCount == 0) return testDrop;` -- testDrop is still whatever
    // ComputeDrainRate initialised it to (0.00025), never zero.
    const { testDrop, hpMultiplierNormal } = computeCatchHealthParams(5, [])
    expect(testDrop).toBe(0.00025)
    expect(hpMultiplierNormal).toBe(1)
  })

  test('a lowestHpEnd-only failure backs testDrop off by ×0.94 and grows hpMultiplierNormal by ×1.01, distinct from the ×0.96 lowestHpEver factor', () => {
    // Two Great fruit hits 600ms apart, HP=5 (lowestHpEver=0.8, lowestHpEnd=0.9, hpRecovery=0.02).
    // At the initial testDrop=0.00025: minHp = 1 - 0.00025*600 = 0.85 (> 0.8, lowestHpEver PASSES)
    // but endHp = 0.85 + 0.03 = 0.88 (< 0.9, lowestHpEnd FAILS) -- isolating the lowestHpEnd-only
    // backoff branch (×0.94 on testDrop, ×1.01 on hpMultiplierNormal) from the lowestHpEver branch
    // (×0.96, no multiplier growth).
    //
    // This is a real fixed-point search, not a closed-form geometric decay: each backoff also grows
    // `hpMultiplierNormal`, which itself raises `endHp`/`recovery` on the next attempt (the increase
    // term is `delta * hpMultiplierNormal`), so successive failures don't shrink at a constant ratio
    // and the loop needs far more than the 3 iterations a naive "just apply the ×0.94 factor 3
    // times" reading of ComputeDrainRate would suggest. Independently re-derived by running this
    // exact fixed-point loop standalone in Node against computeCatchHealthParams' own algorithm
    // (mirrored line-for-line from LegacyDrainingHealthProcessor.ComputeDrainRate): converges after
    // 31 failed iterations, alternating between the lowestHpEnd branch and (once endHp clears 0.9
    // but recovery is still short) the hpRecoveryAvailable branch, both of which multiply
    // hpMultiplierNormal by ×1.01 -- 31 iterations lands on a much larger hpMultiplierNormal (1.01^31
    // territory) than the original comment's "3 failed iterations" assumption ever accounted for.
    const objects: CatchObject[] = [mkFruit(0), mkFruit(600)]

    const { testDrop, hpMultiplierNormal } = computeCatchHealthParams(5, objects)

    expect(testDrop).toBeCloseTo(0.00006620916252851895, 12)
    expect(hpMultiplierNormal).toBeCloseTo(1.3613274044862353, 9)
  })
})
