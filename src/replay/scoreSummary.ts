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
      // Official mapping (osu.Game/Scoring/Legacy/ScoreInfoExtensions.cs GetCount100/GetCount50/
      // GetCountKatu/GetCountMiss, ruleset id 2) is count100=LargeTickHit (droplet hits),
      // count50=SmallTickHit (tiny-droplet hits), countKatu=SmallTickMiss (tiny-droplet misses),
      // countMiss=Miss(fruit)+LargeTickMiss(droplet misses). CatchRuleset's ScoreState.hitCounts
      // only ever carries two keys for this mode though: 'great' (fruit *and* droplet hits both
      // folded into one bucket — see CatchRuleset.judge()'s `this.hitCounts.great++` shared by both
      // kinds) and 'miss' (fruit misses only — a missed droplet resets combo but is never counted
      // here, per that same method's `if (obj.kind === 'fruit') this.hitCounts.miss++` guard).
      // Neither droplet hits/misses nor tiny-droplet hits/misses are tracked as their own category
      // anywhere in CatchRuleset (tinyDropletsHit is a private running total used only for the
      // juice-percentage score bonus, never surfaced on ScoreState) — so count100/count50/countKatu
      // can't be recovered here at all, and countMiss is necessarily missing its LargeTickMiss term.
      // Fixing this for real needs CatchRuleset itself to start tracking those four categories
      // separately on ScoreState (out of this file's scope — see docs/FORMATS.md Part 4).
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

/**
 * Mirrors `LegacyScoreEncoder`'s `MaxCombo == GetMaximumAchievableCombo()` (osu.Game/Scoring/
 * Legacy/LegacyScoreEncoder.cs:113 + osu.Game/Scoring/ScoreInfoExtensions.cs's
 * GetMaximumAchievableCombo): Perfect means the combo was *never* broken across the whole play,
 * not merely "zero misses". `scoreState.hitCounts.miss === 0` alone only rules out whole-object
 * misses (circleHead/sliderHead/spinnerMain in osu!, the note/head/tail judgement in
 * taiko/mania/catch's fruit) — it can't see a break caused by a sub-object token that never
 * touches hitCounts at all (osu! slider ticks/repeats/tails via OsuRuleset.onNestedResult/
 * onTailResult, catch droplets via CatchRuleset.judge()'s unconditional `this.combo = 0`), both of
 * which still reset `combo` without ever incrementing `hitCounts.miss`.
 *
 * `scoreState.combo === scoreState.maxCombo` closes that gap for the *this-play-final-state*
 * angle: a play with zero combo breaks of any kind is always monotonically non-decreasing, so its
 * final `combo` and running `maxCombo` are trivially equal throughout (in particular at the end);
 * conversely any break leaves `combo` strictly behind `maxCombo` until (if ever) a later
 * unbroken run climbs back past the old peak. Requiring both conditions together is therefore a
 * strictly tighter *necessary* condition than either alone and never rejects a genuinely perfect
 * play — but it still isn't the official check itself: that needs the beatmap's theoretical
 * maximum achievable combo (every object's every combo-affecting token, ticks and tails included),
 * which ScoreState doesn't expose (no ruleset surfaces it, and plumbing it through would mean
 * touching each mode's Ruleset — out of this file's scope). A play that breaks combo via a
 * sub-object token and then recovers to exactly retie the historical peak by the end (the recovery
 * run being at least as long as the pre-break one) still slips through as a false "perfect" here,
 * same as it did before this fix.
 */
export function toReplayScoreSummary(mode: RulesetId, scoreState: ScoreState): ReplayScoreSummary {
  return {
    counts: toReplayCounts(mode, scoreState.hitCounts),
    totalScore: Math.round(scoreState.score),
    maxCombo: scoreState.maxCombo,
    perfect: (scoreState.hitCounts.miss ?? 0) === 0 && scoreState.combo === scoreState.maxCombo,
  }
}
