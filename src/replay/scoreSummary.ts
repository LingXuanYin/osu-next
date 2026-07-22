// Maps the mode-agnostic ScoreState (modes/shared/Ruleset.ts) onto the .osr-format score-header
// fields ReplayRecorder.stop() needs (see recorder.ts's ReplayScoreSummary doc). The six
// count300/count100/count50/countGeki/countKatu/countMiss fields are osu!standard terminology
// reused with different per-mode meanings — docs/FORMATS.md Part 4's score-data table:
//   count100 = "150s" in taiko; countGeki = "Max 300s" in mania, countKatu = "200s" in mania.
import type { RulesetId } from '../beatmap/types'
import type { JudgementResult, ScoreState } from '../modes/shared/Ruleset'
import type { ReplayData } from './types'
import type { ReplayScoreSummary } from './recorder'

function countOf(hitCounts: Partial<Record<JudgementResult, number>>, key: JudgementResult): number {
  return hitCounts[key] ?? 0
}

export function toReplayCounts(mode: RulesetId, hitCounts: Partial<Record<JudgementResult, number>>): ReplayData['counts'] {
  switch (mode) {
    case 'taiko':
      return {
        count300: countOf(hitCounts, 'great'),
        count100: countOf(hitCounts, 'ok'),
        count50: 0,
        countGeki: 0,
        countKatu: 0,
        countMiss: countOf(hitCounts, 'miss'),
      }
    case 'mania':
      return {
        count300: countOf(hitCounts, 'great'),
        count100: countOf(hitCounts, 'ok'),
        count50: countOf(hitCounts, 'meh'),
        countGeki: countOf(hitCounts, 'perfect'),
        countKatu: countOf(hitCounts, 'good'),
        countMiss: countOf(hitCounts, 'miss'),
      }
    case 'osu':
      return {
        count300: countOf(hitCounts, 'great'),
        count100: countOf(hitCounts, 'ok'),
        count50: countOf(hitCounts, 'meh'),
        countGeki: 0,
        countKatu: 0,
        countMiss: countOf(hitCounts, 'miss'),
      }
    case 'catch':
      return {
        count300: countOf(hitCounts, 'great'),
        count100: 0,
        count50: 0,
        countGeki: 0,
        countKatu: 0,
        countMiss: countOf(hitCounts, 'miss'),
      }
  }
}

/** `perfect` is approximated as "zero misses" — ScoreState alone doesn't expose the beatmap's
 *  theoretical max combo needed for the stricter official MaxCombo-matches-beatmap definition. */
export function toReplayScoreSummary(mode: RulesetId, scoreState: ScoreState): ReplayScoreSummary {
  return {
    counts: toReplayCounts(mode, scoreState.hitCounts),
    totalScore: Math.round(scoreState.score),
    maxCombo: scoreState.maxCombo,
    perfect: (scoreState.hitCounts.miss ?? 0) === 0,
  }
}
