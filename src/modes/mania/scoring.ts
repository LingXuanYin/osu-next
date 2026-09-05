// osu!mania standardised scoring — docs/ALGORITHMS.md Part 3.2.
//
// The one real subtlety this file exists to get right: mania's `GetBaseScoreForResult` gives
// Perfect a value of 305 (used for the running `Accuracy` ratio), but `GetComboScoreChange`'s
// own `baseComboScore` table treats Perfect as 300 for combo-portion purposes (i.e. hitting
// Perfect instead of Great grows your displayed accuracy but not your combo-portion score any
// faster). These are two different tables and must not be collapsed into one.
//
// Mania has no bonus-type hit results (no spinners/bananas), so `bonusPortion` is always 0 here.

import type { JudgementResult } from '../shared/Ruleset'

/** GetBaseScoreForResult, mania override: Perfect=305 for accuracy purposes. */
const ACCURACY_BASE_SCORE: Record<JudgementResult, number> = {
  perfect: 305,
  great: 300,
  good: 200,
  ok: 100,
  meh: 50,
  miss: 0,
}

/** GetComboScoreChange's baseComboScore table: Perfect=300 (NOT 305) here. */
const COMBO_BASE_SCORE: Record<JudgementResult, number> = {
  perfect: 300,
  great: 300,
  good: 200,
  ok: 100,
  meh: 50,
  miss: 0,
}

const COMBO_LOG_BASE = 4
const COMBO_LOG_MIN = 0.5
const COMBO_LOG_CAP = Math.log(400) / Math.log(COMBO_LOG_BASE)

/** clamp(log4(comboAfterJudgement), 0.5, log4(400)) — shared by the combo-portion accrual below. */
function comboLogWeight(comboAfterJudgement: number): number {
  const raw = Math.log(comboAfterJudgement) / Math.log(COMBO_LOG_BASE) // -Infinity at combo=0, harmless: clamp below floors it
  return Math.min(COMBO_LOG_CAP, Math.max(COMBO_LOG_MIN, raw))
}

function computeMaximumComboPortion(totalJudgements: number): number {
  let sum = 0
  for (let combo = 1; combo <= totalJudgements; combo++) {
    sum += COMBO_BASE_SCORE.perfect /* == great == 300, the max attainable per-note combo base */ * comboLogWeight(combo)
  }
  return sum
}

export type ManiaRank = 'X' | 'S' | 'A' | 'B' | 'C' | 'D'

/** docs Part 3.2 rank cutoffs. ManiaScoreProcessor.RankFromScore: base.RankFromScore's X cutoff is
 *  `accuracy == 1` exactly, but mania upgrades ANY S-rank (accuracy >= 0.95) to X as long as every
 *  judgement was Great/Perfect (no Good/Ok/Meh/Miss at all) — it does NOT require accuracy to be
 *  exactly 1. A perfect all-Great run (no Perfects) sits at accuracy ~0.9836 (300/305) and must
 *  still rank X.
 *  https://raw.githubusercontent.com/ppy/osu/master/osu.Game.Rulesets.Mania/Scoring/ManiaScoreProcessor.cs */
export function computeManiaRank(accuracy: number, hitCounts: Partial<Record<JudgementResult, number>>): ManiaRank {
  const belowGreatCount =
    (hitCounts.good ?? 0) + (hitCounts.ok ?? 0) + (hitCounts.meh ?? 0) + (hitCounts.miss ?? 0)
  if (accuracy >= 0.95 && belowGreatCount === 0) return 'X'
  if (accuracy >= 0.95) return 'S'
  if (accuracy >= 0.9) return 'A'
  if (accuracy >= 0.8) return 'B'
  if (accuracy >= 0.7) return 'C'
  return 'D'
}

/**
 * Running standardised-score state for a mania play. `totalJudgements` must be the exact count
 * of judgement events the loaded beatmap will produce — tap notes contribute 1 (their single
 * judgement), hold notes contribute 2 (head + tail), see ManiaRuleset.
 */
export class ManiaScoreProcessor {
  private readonly totalJudgements: number
  private readonly maximumComboPortion: number

  private currentComboPortion = 0
  private accuracyNumerator = 0
  private judgedCount = 0
  private currentCombo = 0
  private bestCombo = 0
  private readonly hitCounts: Partial<Record<JudgementResult, number>> = {}

  constructor(totalJudgements: number) {
    this.totalJudgements = totalJudgements
    this.maximumComboPortion = computeMaximumComboPortion(totalJudgements)
  }

  registerJudgement(result: JudgementResult): void {
    this.judgedCount++
    this.hitCounts[result] = (this.hitCounts[result] ?? 0) + 1
    this.accuracyNumerator += ACCURACY_BASE_SCORE[result]
    this.currentCombo = result === 'miss' ? 0 : this.currentCombo + 1
    if (this.currentCombo > this.bestCombo) this.bestCombo = this.currentCombo
    this.currentComboPortion += COMBO_BASE_SCORE[result] * comboLogWeight(this.currentCombo)
  }

  /** Running accuracy (0..1) = currentBaseScore / currentMaximumBaseScore, both using the accuracy table (max per judgement is always 305 in mania). */
  get accuracy(): number {
    const maxSoFar = ACCURACY_BASE_SCORE.perfect * this.judgedCount
    return maxSoFar > 0 ? this.accuracyNumerator / maxSoFar : 1
  }

  get combo(): number {
    return this.currentCombo
  }

  get maxCombo(): number {
    return this.bestCombo
  }

  get counts(): Readonly<Partial<Record<JudgementResult, number>>> {
    return this.hitCounts
  }

  /**
   * docs Part 3.2 / ScoreProcessor.updateScore(): TWO independent roundings, not one —
   * `TotalScoreWithoutMods = round(ComputeTotalScore(comboProgress, accuracyProgress, bonus))`,
   * THEN `TotalScore = round(TotalScoreWithoutMods * scoreMultiplier)`. Collapsing this into a
   * single `round(withoutMods * scoreMultiplier)` is wrong whenever scoreMultiplier != 1 (matches
   * by coincidence only at the default multiplier of 1).
   * mania row: `150000*comboProgress + 850000*Acc^(2+2*Acc)*accuracyProgress + bonus`, bonus always 0 here.
   * `scoreMultiplier` is the product of active mods' score multipliers (1.0 with no mods).
   * https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Rulesets/Scoring/ScoreProcessor.cs
   */
  totalScore(scoreMultiplier = 1): number {
    if (this.totalJudgements <= 0) return 0
    const comboProgress = this.currentComboPortion / (this.maximumComboPortion || 1)
    const accuracyProgress = this.judgedCount / this.totalJudgements
    const acc = this.accuracy
    const withoutMods = 150_000 * comboProgress + 850_000 * Math.pow(acc, 2 + 2 * acc) * accuracyProgress
    const totalScoreWithoutMods = Math.round(withoutMods)
    return Math.round(totalScoreWithoutMods * scoreMultiplier)
  }

  rank(): ManiaRank {
    return computeManiaRank(this.accuracy, this.hitCounts)
  }
}
