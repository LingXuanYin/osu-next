// Pure-function gate for `toScoreInput`'s catch-mode mapping (src/difficulty/scoreInput.ts).
//
// Audit finding: catch's `countOk` used to be hardcoded to 0 regardless of `hitCounts`, discarding
// every droplet catch (LargeTickHit) from the pp calculator's numTotalHits/length-bonus terms —
// official (`CatchPerformanceCalculator`) counts LargeTickHit into num100/totalComboHits alongside
// fruit. NOTE: as of this writing `CatchRuleset.judge()` never actually populates `hitCounts.ok`
// (droplet hits only bump combo/score, not a JudgementResult bucket — see CatchRuleset.ts's
// `judge()`), so in real gameplay this still evaluates to 0 today; this test exercises the mapping
// function directly with a synthetic ScoreState to prove the mapping *itself* is no longer the
// thing zeroing it out, independent of whether CatchRuleset has been updated to populate it yet.
import { test, expect } from '@playwright/test'
import { toScoreInput } from '../src/difficulty/scoreInput'
import type { ScoreState } from '../src/modes/shared/Ruleset'

function mkScoreState(hitCounts: ScoreState['hitCounts']): ScoreState {
  return {
    score: 0,
    combo: 0,
    maxCombo: 0,
    health: 1,
    hitCounts,
    accuracy: 1,
    hasFailed: false,
  } as unknown as ScoreState
}

test.describe('toScoreInput: catch countOk (CatchPerformanceCalculator LargeTickHit parity)', () => {
  test('a non-zero hitCounts.ok flows through to countOk, not discarded to 0', () => {
    const state = mkScoreState({ great: 5, ok: 3, miss: 1 })
    const input = toScoreInput('catch', state)

    expect(input.countGreat).toBe(5)
    expect(input.countOk).toBe(3)
    expect(input.countMiss).toBe(1)
  })

  test('an absent hitCounts.ok still maps to 0 (not NaN/undefined) -- the fix reads the bucket, it does not fabricate one', () => {
    const state = mkScoreState({ great: 5, miss: 1 })
    const input = toScoreInput('catch', state)
    expect(input.countOk).toBe(0)
  })
})
