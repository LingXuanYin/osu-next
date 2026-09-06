// Lazer's "standardised" scoring for osu!standard, docs/ALGORITHMS.md Part 3 §3.2.
// TotalScore = round((500000*Acc*comboProgress + 500000*Acc^5*accuracyProgress + bonus) * modMultiplier)
// modMultiplier is omitted (fixed 1.0) -- no mod system is wired into ModeRuleset yet.

import type { AccuracyToken } from './gameplayObjects'

const COMBO_EXPONENT = 0.5

export class StandardisedScoring {
  private readonly maximumComboPortion: number
  private readonly maximumAccuracyJudgementCount: number

  private currentComboPortion = 0
  private currentAccuracyJudgementCount = 0
  private currentBaseScore = 0
  private currentMaximumBaseScore = 0
  private bonus = 0

  constructor(accuracyTokens: AccuracyToken[]) {
    this.maximumAccuracyJudgementCount = accuracyTokens.length
    let comboSim = 0
    let maxComboPortion = 0
    for (const token of accuracyTokens) {
      comboSim++
      maxComboPortion += token.maxBaseScore * Math.pow(comboSim, COMBO_EXPONENT)
    }
    this.maximumComboPortion = maxComboPortion
  }

  /**
   * Records one judged accuracy-relevant token (circle/slider-head/tick/repeat/tail/spinner-main).
   * osu! doesn't override GetComboScoreChange, so the *combo* portion always credits a token's
   * max base score regardless of hit quality (Great vs Ok vs Meh don't matter here, only whether
   * combo broke) -- hit-quality only shows up via `currentBaseScore` feeding `accuracy` below.
   */
  applyToken(actualBaseScore: number, maxBaseScore: number, comboAfterJudgement: number): void {
    this.currentAccuracyJudgementCount++
    this.currentBaseScore += actualBaseScore
    this.currentMaximumBaseScore += maxBaseScore
    this.currentComboPortion += maxBaseScore * Math.pow(comboAfterJudgement, COMBO_EXPONENT)
  }

  /**
   * Records a judgement whose HitResult is `IgnoreMiss` -- currently only a missed slider tail
   * (`SliderTailCircle.TailJudgement`'s MinResult is `HitResult.IgnoreMiss`, not the generic
   * Miss/LargeTickMiss default -- see Judgement.cs's MinResult switch). Per
   * osu.Game/Rulesets/Scoring/HitResult.cs's `HitResultExtensions`:
   *   - `result.Judgement.MaxResult.AffectsAccuracy()` is always true for `SliderTailHit`
   *     (`IsScorable(SliderTailHit)` has an explicit `case ... return true;`, and it's not a bonus
   *     type), so `ScoreProcessor.ApplyResultInternal` ALWAYS counts this judgement's max value
   *     toward `currentMaximumBaseScore`/`currentAccuracyJudgementCount`, hit or miss.
   *   - `result.Type.AffectsAccuracy()` is false for `IgnoreMiss` (`IsScorable(IgnoreMiss)` falls to
   *     `default: result >= Miss && result < IgnoreMiss`, which excludes IgnoreMiss itself), so
   *     `currentBaseScore` is left alone (equivalent to +0).
   *   - `result.Type.IsScorable()` is false for `IgnoreMiss`, so the `currentComboPortion +=
   *     GetComboScoreChange(result)` branch in `ApplyResultInternal` is skipped ENTIRELY -- unlike
   *     applyToken() above, nothing is added here even as a "times zero" no-op. This matters because
   *     OsuRuleset.onTailResult leaves the running combo untouched on a missed tail (AffectsCombo is
   *     also false for IgnoreMiss), so a non-zero combo^0.5 factor would otherwise wrongly inflate
   *     this to a nonzero credit if this used applyToken() instead.
   */
  applyIgnoredToken(maxBaseScore: number): void {
    this.currentAccuracyJudgementCount++
    this.currentMaximumBaseScore += maxBaseScore
  }

  /** Spinner bonus ticks (SmallBonus/LargeBonus) -- additive, outside combo/accuracy progress. */
  addBonus(points: number): void {
    this.bonus += points
  }

  get accuracy(): number {
    return this.currentMaximumBaseScore > 0 ? this.currentBaseScore / this.currentMaximumBaseScore : 1
  }

  get totalScore(): number {
    const comboProgress = this.maximumComboPortion > 0 ? this.currentComboPortion / this.maximumComboPortion : 0
    const accuracyProgress = this.maximumAccuracyJudgementCount > 0
      ? this.currentAccuracyJudgementCount / this.maximumAccuracyJudgementCount
      : 0
    const acc = this.accuracy
    const total = 500000 * acc * comboProgress + 500000 * Math.pow(acc, 5) * accuracyProgress + this.bonus
    return Math.round(total)
  }
}
