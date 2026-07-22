// docs/ALGORITHMS.md Part 3.2 — standardised scoring (lazer's current default), taiko row:
//
//   ComputeTotalScore = 250000×comboProgress + 750000×Acc^3.6×accuracyProgress + bonus
//   comboProgress    = currentComboPortion / maximumComboPortion
//   accuracyProgress = currentAccuracyJudgementCount / maximumAccuracyJudgementCount
//   Accuracy         = currentBaseScore / currentMaximumBaseScore   (running)
//   GetComboScoreChange (taiko override) =
//       GetBaseScoreForResult(type) × clamp(log4(comboAfterJudgement), 0.5, log4(400)) × strongScale
//       strongScale = 3 (drumroll strong tick) | 7 (other strong/big hit) | 1 (otherwise)
//
// Base score table (Part 3.2): Great 300, taiko-overridden Ok 150, Miss 0, SmallTickHit 10,
// LargeTickHit 30 (used here for a "big"/strong drumroll's individual ticks), SmallBonus 10
// (spinner shake ticks — bonus-only, does not touch combo/accuracy).
//
// No mods are modelled in this pass (scoreMultiplier is always 1) — see gap list in the final summary.

import type { TaikoObject } from './types'

export type TaikoScoreJudgement = 'great' | 'ok' | 'miss' | 'tick' | 'bigTick'

const BASE_SCORE: Record<TaikoScoreJudgement, number> = {
  great: 300,
  ok: 150,
  miss: 0,
  tick: 10,
  bigTick: 30,
}

const LOG4_400 = Math.log(400) / Math.log(4)

function comboScoreChange(baseValue: number, comboAfter: number, strongScale: number): number {
  const logCombo = Math.log(comboAfter) / Math.log(4)
  const clamped = Math.min(LOG4_400, Math.max(0.5, logCombo))
  return baseValue * clamped * strongScale
}

/** Base score value for a hit-note judgement tier — exposed so callers can stash it for a later upgradeToStrong(). */
export function getBaseScore(result: 'great' | 'ok' | 'miss'): number {
  return BASE_SCORE[result]
}

interface ComboSlot {
  maxBase: number
  strongScale: number
}

/** Walks the converted object list once (load time) to build the "perfect play" combo/accuracy denominators. */
function buildMaxComboSequence(objects: TaikoObject[]): ComboSlot[] {
  const slots: ComboSlot[] = []
  for (const obj of objects) {
    if (obj.kind === 'hit') {
      slots.push({ maxBase: BASE_SCORE.great, strongScale: obj.big ? 7 : 1 })
    } else if (obj.kind === 'drumroll') {
      const slot: ComboSlot = { maxBase: obj.big ? BASE_SCORE.bigTick : BASE_SCORE.tick, strongScale: obj.big ? 3 : 1 }
      for (let i = 0; i < obj.totalTicks; i++) slots.push(slot)
    }
    // spinners contribute bonus only, excluded from combo/accuracy denominators.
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

  /** Records one successful drumroll tick (never a miss — un-tapped ticks are simply skipped, no penalty). */
  recordDrumrollTick(big: boolean): void {
    this.comboValue++
    this.maxComboValue = Math.max(this.maxComboValue, this.comboValue)
    const base = big ? BASE_SCORE.bigTick : BASE_SCORE.tick
    const strongScale = big ? 3 : 1
    this.currentComboPortion += comboScoreChange(base, this.comboValue, strongScale)
    this.currentBaseScore += base
    this.currentMaximumBaseScore += base
    this.currentAccuracyJudgementCount++
  }

  /** Records one successful spinner shake — bonus-only, does not touch combo/accuracy (matches real taiko). */
  recordSpinnerTick(): void {
    this.bonusScore += 10 // SmallBonus
  }

  /**
   * Retroactively applies the strong-hit (double-key) bonus to a hit note that was already judged
   * as a normal (strongScale=1) hit — see TaikoRuleset's tryUpgradeToStrong. Only the combo-score
   * portion changes; base score / accuracy are unaffected (matches the documented formula shape,
   * where strongScale only appears inside GetComboScoreChange).
   */
  upgradeToStrong(baseValue: number, comboAtJudgement: number): void {
    const before = comboScoreChange(baseValue, comboAtJudgement, 1)
    const after = comboScoreChange(baseValue, comboAtJudgement, 7)
    this.currentComboPortion += after - before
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
