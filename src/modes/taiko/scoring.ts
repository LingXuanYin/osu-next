// docs/ALGORITHMS.md Part 3.2 — standardised scoring (lazer's current default), taiko row.
// Constants/formula shapes below are byte-verified against ppy/osu master:
//
//   osu.Game/Rulesets/Scoring/ScoreProcessor.cs — ComputeTotalScore, ApplyResultInternal:
//     ComputeTotalScore = 250000×comboProgress + 750000×Acc^3.6×accuracyProgress + bonusPortion
//     comboProgress    = currentComboPortion / maximumComboPortion
//     accuracyProgress = currentAccuracyJudgementCount / maximumAccuracyJudgementCount
//     Accuracy         = currentBaseScore / currentMaximumBaseScore   (running)
//     if (result.Type.IsBonus()) currentBonusPortion += GetBonusScoreChange(result)
//     else if (result.Type.IsScorable()) currentComboPortion += GetComboScoreChange(result)
//     currentMaximumBaseScore/currentAccuracyJudgementCount only advance when
//       result.Judgement.MaxResult.AffectsAccuracy() — false for SmallBonus/LargeBonus (osu.Game/
//       Rulesets/Scoring/HitResult.cs: AffectsAccuracy = IsScorable && !IsBonus), so bonus-type
//       judgements (drumroll ticks, swell completion, strong-hit finishers) never touch accuracy%.
//
//   osu.Game.Rulesets.Taiko/Scoring/TaikoScoreProcessor.cs:
//     GetComboScoreChange(result) = GetBaseScoreForResult(result.Type)
//         × clamp(log4(result.ComboAfterJudgement), 0.5, log4(400)) × strongScaleValue(result)
//     GetBonusScoreChange(result) = base.GetBonusScoreChange(result) × strongScaleValue(result)
//         (base.GetBonusScoreChange = GetBaseScoreForResult(result.Type), i.e. a FLAT value — the
//         bonus path never applies the log4-combo curve)
//     strongScaleValue(result) = result.HitObject is StrongNestedHitObject
//         ? (strong.Parent is DrumRollTick ? 3 : 7) : 1
//     GetBaseScoreForResult override: Ok => 150 (else falls through to the base table)
//
//   osu.Game/Rulesets/Scoring/ScoreProcessor.cs — GetBaseScoreForResult base table: Great/Perfect
//     300, Ok 100 (taiko overrides to 150 above), Miss 0, SmallTickHit 10, SmallBonus 10, LargeBonus 50.
//
// Judgement routing (each MaxResult, byte-verified against the individual Taiko Judgements/*.cs
// files, all `: TaikoJudgement`, base MaxResult = Great unless overridden below):
//   - Hit note (don/kat circle)         -> TaikoJudgement,           MaxResult Great   (combo path)
//   - DrumRollTick (drumroll tick)      -> TaikoDrumRollTickJudgement, MaxResult SmallBonus (bonus path,
//       flat 10, no combo/accuracy contribution at all — DrumRoll.CreateJudgement() itself is an
//       IgnoreJudgement, so the parent roll is never separately scored)
//   - StrongNestedHitObject (2nd key
//       press on a finisher note/tick)  -> TaikoStrongJudgement,      MaxResult LargeBonus (bonus path,
//       flat 50 × strongScale — 7 for a finisher hit note, 3 for a strong drumroll tick's own 2nd
//       press; HealthIncreaseFor => 0, comment "MainObject already changes HP")
//   - Swell (the whole shake-to-fill object) -> TaikoSwellJudgement, MaxResult LargeBonus (bonus path,
//       flat 50, awarded once when RequiredHits is reached — SwellTick itself is an IgnoreJudgement,
//       0 score/health per shake)
//
// No mods are modelled in this pass (scoreMultiplier is always 1) — see gap list in the final summary.

import type { TaikoObject } from './types'

export type TaikoScoreJudgement = 'great' | 'ok' | 'miss'

const BASE_SCORE: Record<TaikoScoreJudgement, number> = {
  great: 300,
  ok: 150,
  miss: 0,
}

/** SmallBonus/LargeBonus base score values (ScoreProcessor.cs's GetBaseScoreForResult table). */
const SMALL_BONUS = 10 // drumroll tick (TaikoDrumRollTickJudgement.MaxResult)
const LARGE_BONUS = 50 // strong-hit finisher / completed swell (TaikoStrongJudgement / TaikoSwellJudgement.MaxResult)

/** strongScaleValue(result): 7 for a finisher hit note's strong nested hit, 3 for a strong drumroll tick's. */
const STRONG_SCALE_HIT = 7
const STRONG_SCALE_DRUMROLL_TICK = 3

const LOG4_400 = Math.log(400) / Math.log(4)

function comboScoreChange(baseValue: number, comboAfter: number, strongScale: number): number {
  const logCombo = Math.log(comboAfter) / Math.log(4)
  const clamped = Math.min(LOG4_400, Math.max(0.5, logCombo))
  return baseValue * clamped * strongScale
}

interface ComboSlot {
  maxBase: number
  strongScale: number
}

/**
 * Walks the converted object list once (load time) to build the "perfect play" combo/accuracy
 * denominators. Only plain hit notes contribute — drumroll ticks (SmallBonus) and swells
 * (LargeBonus) are bonus-type judgements, which AffectsAccuracy()/AffectsCombo() both classify as
 * false (see file header), so official excludes them from maximumComboPortion and
 * maximumAccuracyJudgementCount entirely.
 */
function buildMaxComboSequence(objects: TaikoObject[]): ComboSlot[] {
  const slots: ComboSlot[] = []
  for (const obj of objects) {
    if (obj.kind === 'hit') {
      slots.push({ maxBase: BASE_SCORE.great, strongScale: obj.big ? STRONG_SCALE_HIT : 1 })
    }
    // drumrolls/spinners contribute bonus only, excluded from combo/accuracy denominators.
  }
  return slots
}

export class TaikoScoreProcessor {
  private readonly maxSequence: ComboSlot[]
  private readonly maximumComboPortion: number
  private readonly maximumAccuracyJudgementCount: number

  private currentComboPortion = 0
  private currentBaseScore = 0
  private currentMaximumBaseScore = 0
  private currentAccuracyJudgementCount = 0
  private bonusScore = 0

  private comboValue = 0
  private maxComboValue = 0
  private missCount = 0

  constructor(objects: TaikoObject[]) {
    this.maxSequence = buildMaxComboSequence(objects)
    this.maximumAccuracyJudgementCount = this.maxSequence.length
    let running = 0
    let portion = 0
    for (const slot of this.maxSequence) {
      running += 1
      portion += comboScoreChange(slot.maxBase, running, slot.strongScale)
    }
    this.maximumComboPortion = portion
  }

  get combo(): number {
    return this.comboValue
  }

  get maxCombo(): number {
    return this.maxComboValue
  }

  get misses(): number {
    return this.missCount
  }

  /** Records a hit-note (don/kat circle) judgement. */
  recordHit(result: TaikoScoreJudgement, strong: boolean): void {
    if (result === 'miss') {
      this.comboValue = 0
      this.missCount++
    } else {
      this.comboValue++
      this.maxComboValue = Math.max(this.maxComboValue, this.comboValue)
    }
    const strongScale = strong ? 7 : 1
    const base = BASE_SCORE[result]
    this.currentComboPortion += comboScoreChange(base, this.comboValue, strongScale)
    this.currentBaseScore += base
    this.currentMaximumBaseScore += BASE_SCORE.great
    this.currentAccuracyJudgementCount++
  }

  /**
   * Records one successful drumroll tick (never a miss — un-tapped ticks are simply skipped, no
   * penalty). Bonus-only, flat (no log4-combo scaling), and does NOT touch combo/base-score/
   * accuracy — TaikoDrumRollTickJudgement.MaxResult is SmallBonus, which AffectsCombo()/
   * AffectsAccuracy() both classify as false (see file header). `big` grants the strong-tick's own
   * nested-hit bonus (flat LargeBonus×3) automatically alongside the tick, since this engine has no
   * separate per-tick dual-key input state to gate a real second press on (unlike hit notes' own
   * tryUpgradeToStrong, which does require one) — a documented simplification, not a magnitude error.
   */
  recordDrumrollTick(big: boolean): void {
    this.bonusScore += SMALL_BONUS + (big ? LARGE_BONUS * STRONG_SCALE_DRUMROLL_TICK : 0)
  }

  /**
   * Records the swell (spinner) being completed — i.e. RequiredHits reached. Bonus-only, flat,
   * awarded once (TaikoSwellJudgement.MaxResult is LargeBonus; the per-shake SwellTick itself is an
   * IgnoreJudgement worth 0, so individual shakes never call this or touch score at all).
   */
  recordSwellComplete(): void {
    this.bonusScore += LARGE_BONUS
  }

  /**
   * Applies the strong-hit (double-key) finisher bonus once the second key lands within the window
   * — see TaikoRuleset's tryUpgradeToStrong. Bonus-only, flat, and independent of the parent note's
   * own base value/combo: official judges this as a wholly separate StrongNestedHitObject result
   * (TaikoStrongJudgement, MaxResult LargeBonus) routed through GetBonusScoreChange = LargeBonus ×
   * strongScaleValue(7) — never GetComboScoreChange, so it never touches currentComboPortion.
   */
  upgradeToStrong(): void {
    this.bonusScore += LARGE_BONUS * STRONG_SCALE_HIT
  }

  get accuracy(): number {
    return this.currentMaximumBaseScore > 0 ? this.currentBaseScore / this.currentMaximumBaseScore : 1
  }

  get totalScore(): number {
    const comboProgress = this.maximumComboPortion > 0 ? this.currentComboPortion / this.maximumComboPortion : 0
    const accuracyProgress =
      this.maximumAccuracyJudgementCount > 0 ? this.currentAccuracyJudgementCount / this.maximumAccuracyJudgementCount : 0
    const acc = this.accuracy
    const total = 250_000 * comboProgress + 750_000 * Math.pow(acc, 3.6) * accuracyProgress + this.bonusScore
    return Math.round(total)
  }
}
