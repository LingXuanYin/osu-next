// Regression coverage for a resultsRank.ts mania-rank parity bug found against official
// osu!lazer: `computeRank`'s mania branch required a literal accuracy===100% (accuracy >= 1) to
// award X/SS, but official `ManiaScoreProcessor.RankFromScore` (osu.Game.Rulesets.Mania/Scoring/
// ManiaScoreProcessor.cs lines 62-78) upgrades *any* base-S result (accuracy in [0.95, 1)) to X as
// long as every judged note was Great or Perfect (no Good/Ok/Meh/Miss) -- the well-known
// "all-Great, no-Perfect SS" case, which does not require a literal 100.00% accuracy figure.
//
// Pure closed-form check -- no `page`, no gameplay drive, no GPU -- resultsRank.ts has no prior
// dedicated spec file, so this is a new one rather than edits to an existing shared spec.
import { test, expect } from '@playwright/test'
import { computeRank } from '../src/ui/resultsRank'
import type { JudgementResult } from '../src/modes/shared/Ruleset'

test.describe('computeRank: mania all-Great-no-Perfect SS parity', () => {
  test('all-Great (no Perfect, no Good/Ok/Meh/Miss) at S-band accuracy (<100%, >=95%) resolves to X, not S', () => {
    // Accuracy deliberately short of a literal 100% (mania's accuracy formula weighs Great below
    // Perfect), but every judged note is Great: no Good/Ok/Meh/Miss anywhere. Official awards X
    // here (base rank S upgraded because there's no imperfect judgement); the old bug required
    // accuracy >= 1 exactly and gave S instead.
    const hitCounts: Partial<Record<JudgementResult, number>> = { great: 100 }
    expect(computeRank('mania', 0.97, hitCounts)).toBe('X')
  })

  test('a single Ok among otherwise-all-Great at the same accuracy band keeps it at S (does not upgrade to X)', () => {
    const hitCounts: Partial<Record<JudgementResult, number>> = { great: 99, ok: 1 }
    expect(computeRank('mania', 0.97, hitCounts)).toBe('S')
  })

  test('a literal 100% accuracy (all Perfect) still resolves to X, independent of the S-upgrade path', () => {
    const hitCounts: Partial<Record<JudgementResult, number>> = { perfect: 100 }
    expect(computeRank('mania', 1, hitCounts)).toBe('X')
  })

  test('accuracy below the S band (e.g. A-band) is unaffected by the all-Great upgrade rule, even with zero imperfect hits', () => {
    const hitCounts: Partial<Record<JudgementResult, number>> = { great: 100 }
    expect(computeRank('mania', 0.92, hitCounts)).toBe('A')
  })

  test('any Miss among otherwise-all-Great at S-band accuracy keeps it at S', () => {
    const hitCounts: Partial<Record<JudgementResult, number>> = { great: 99, miss: 1 }
    expect(computeRank('mania', 0.96, hitCounts)).toBe('S')
  })
})
