// Rank/grade computation and judgement-display metadata for the results screen.
//
// Formulas per docs/ALGORITHMS.md Part 3 §3.2 ("Rank cutoffs"):
//   - Default cutoffs (osu!/taiko/mania): X=100%, S>=95%, A>=90%, B>=80%, C>=70%, else D.
//   - osu!/taiko: a single Miss downgrades an S or X result down to A.
//   - mania: X is base-S (accuracy in [0.95, 1)) upgraded to X when every judged note is Great or
//     Perfect (no Good/Ok/Meh/Miss) — reaching that accuracy band is not itself sufficient, but
//     accuracy need not be a literal 100% either, matching official's "all-Great-no-Perfect" SS
//     (see ManiaScoreProcessor.cs#L62-L78: base rank passes through unchanged unless it's S, in
//     which case S is upgraded to X iff there's no Good/Ok/Meh/Miss).
//   - catch: its own, tighter cutoffs — X=100%, S>=98%, A>=94%, B>=90%, C>=85%, else D —
//     and no Miss-downgrade rule.
//
// Note: lazer additionally distinguishes X/XH ("SS"/silver-SS) and S/SH via the Hidden mod.
// ScoreState (modes/shared/Ruleset.ts) carries no mod list, so that silver-grade distinction
// is out of scope here — this always resolves to the non-silver letter.

import type { RulesetId } from '../beatmap/types'
import type { JudgementResult } from '../modes/shared/Ruleset'

export type Rank = 'X' | 'S' | 'A' | 'B' | 'C' | 'D'

/** Display label — osu! conventionally shows the top rank as "SS" rather than "X". */
export const RANK_LABEL: Record<Rank, string> = {
  X: 'SS',
  S: 'S',
  A: 'A',
  B: 'B',
  C: 'C',
  D: 'D',
}

interface Cutoff {
  rank: Rank
  min: number
}

const DEFAULT_CUTOFFS: Cutoff[] = [
  { rank: 'X', min: 1 },
  { rank: 'S', min: 0.95 },
  { rank: 'A', min: 0.9 },
  { rank: 'B', min: 0.8 },
  { rank: 'C', min: 0.7 },
]

const CATCH_CUTOFFS: Cutoff[] = [
  { rank: 'X', min: 1 },
  { rank: 'S', min: 0.98 },
  { rank: 'A', min: 0.94 },
  { rank: 'B', min: 0.9 },
  { rank: 'C', min: 0.85 },
]

function rankFromCutoffs(accuracy: number, cutoffs: Cutoff[]): Rank {
  for (const { rank, min } of cutoffs) {
    if (accuracy >= min) return rank
  }
  return 'D'
}

export function computeRank(
  mode: RulesetId,
  accuracy: number,
  hitCounts: Partial<Record<JudgementResult, number>>,
): Rank {
  const misses = hitCounts.miss ?? 0

  if (mode === 'catch') {
    return rankFromCutoffs(accuracy, CATCH_CUTOFFS)
  }

  if (mode === 'mania') {
    const base = rankFromCutoffs(accuracy, DEFAULT_CUTOFFS)
    // Official only special-cases the S bucket: X (accuracy===1 exactly) and A/B/C/D all pass
    // through unchanged. Only when base lands on S does an all-Great/Perfect run (no
    // Good/Ok/Meh/Miss) upgrade it to X — accuracy alone reaching the S band is not sufficient.
    if (base !== 'S') return base
    const anyImperfect = (hitCounts.good ?? 0) > 0 || (hitCounts.ok ?? 0) > 0 || (hitCounts.meh ?? 0) > 0 || misses > 0
    return anyImperfect ? 'S' : 'X'
  }

  // osu! / taiko share the default cutoffs.
  const base = rankFromCutoffs(accuracy, DEFAULT_CUTOFFS)
  if ((base === 'X' || base === 'S') && misses > 0) return 'A'
  return base
}

/** Which judgement tiers exist per mode, in display order (see modes/shared/Ruleset.ts JudgementResult). */
export const MODE_JUDGEMENTS: Record<RulesetId, JudgementResult[]> = {
  osu: ['great', 'ok', 'meh', 'miss'],
  taiko: ['great', 'ok', 'miss'],
  catch: ['great', 'miss'],
  mania: ['perfect', 'great', 'good', 'ok', 'meh', 'miss'],
}

export const JUDGEMENT_LABEL: Record<JudgementResult, string> = {
  perfect: 'Perfect',
  great: 'Great',
  good: 'Good',
  ok: 'Ok',
  meh: 'Meh',
  miss: 'Miss',
}
