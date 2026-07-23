// Maps the mode-agnostic ScoreState (modes/shared/Ruleset.ts) onto the ScoreInput shape
// PerformanceCalculator.calculate() needs (difficulty/types.ts). Judgement-tier granularity is
// coarser than some modes' real tiers — mania has 6 (perfect/great/good/ok/meh/miss), ScoreInput
// only has 4 count buckets (great/ok/meh/miss) — but every calculator that reads mania's counts
// only ever sums them into a totalHits denominator alongside the separately-supplied
// score.accuracy (verified by reading every difficulty/*/[classic|current].ts's score.count*
// usages: mania's calculator never inspects an individual bucket), so bucketing perfect+great and
// good+ok together is exact for what's actually consulted, even though the bucket *names* don't
// map 1:1 to mania's own judgement labels.
import type { RulesetId } from '../beatmap/types'
import type { JudgementResult, ScoreState } from '../modes/shared/Ruleset'
import type { ScoreInput } from './types'

function count(hitCounts: Partial<Record<JudgementResult, number>>, ...keys: JudgementResult[]): number {
  return keys.reduce((sum, k) => sum + (hitCounts[k] ?? 0), 0)
}

export function toScoreInput(mode: RulesetId, scoreState: ScoreState, mods: string[] = []): ScoreInput {
  const hc = scoreState.hitCounts
  const base = { accuracy: scoreState.accuracy, maxCombo: scoreState.maxCombo, mods }
  switch (mode) {
    case 'osu':
      return { ...base, countGreat: count(hc, 'great'), countOk: count(hc, 'ok'), countMeh: count(hc, 'meh'), countMiss: count(hc, 'miss') }
    case 'taiko':
      return { ...base, countGreat: count(hc, 'great'), countOk: count(hc, 'ok'), countMeh: 0, countMiss: count(hc, 'miss') }
    case 'catch':
      // countOk == LargeTickHit (droplet catches) per CatchPerformanceCalculator/CatchJudgement —
      // pulled from hitCounts.ok exactly like osu!/taiko above, not hardcoded to 0. NOTE: as of
      // this writing CatchRuleset.judge() only ever populates hitCounts.great/miss (fruit) and
      // never records a per-droplet hit/miss count into `ok`, so this still evaluates to 0 in
      // practice until CatchRuleset gains its own droplet counter — this mapping is just no longer
      // the thing actively throwing that count away once it exists.
      return { ...base, countGreat: count(hc, 'great'), countOk: count(hc, 'ok'), countMeh: 0, countMiss: count(hc, 'miss') }
    case 'mania':
      return {
        ...base,
        countGreat: count(hc, 'perfect', 'great'),
        countOk: count(hc, 'good', 'ok'),
        countMeh: count(hc, 'meh'),
        countMiss: count(hc, 'miss'),
      }
  }
}
