// Standardised scoring (docs/ALGORITHMS.md §3.2), osu!catch row:
//
//   ComputeTotalScore = comboPortion×comboProgress + dropletsPortion×dropletsHitRatio + bonus
//   comboPortion    = 600000 + 400000×(1 − tinyDropletRatio)
//   dropletsPortion = 400000×tinyDropletRatio
//
// GetBaseScoreForResult override (catch): Great/LargeTickHit/SmallTickHit = 300, LargeBonus = 200
// (used for the running `Accuracy = currentBaseScore/currentMaximumBaseScore`, and for catch's
// own rank cutoffs, both documented in the same section).
//
// GetComboScoreChange override (catch): fixed 300 (fruit) or 100 (droplet) ×
// clamp(log₄(comboAfterJudgement), 0.5, log₄(200)).
//
// INTERPRETATION NOTE (not verbatim-quoted in the docs, inferred from the formula shape): the
// doc only gives the log4-clamped override for Great/LargeTickHit (fruit/droplet) — tiny droplets
// have no combo of their own in real osu!catch gameplay (missing one never breaks combo, per the
// HP section's "cannot cause fail" note), so this port keeps `comboPortion`/`comboProgress` driven
// solely by fruit+droplet judgements, and treats `dropletsPortion`/`dropletsHitRatio` as a fully
// separate tiny-droplet-only channel (simple hit-ratio, no log/combo scaling). `bonus` is a flat
// running sum of LargeBonus base-score contributions (bananas — unused here, see convert.ts).

import type { CatchObject, CatchObjectKind } from './convert'

const COMBO_LOG_BASE = 4
const COMBO_CAP_FOR_LOG = 200

function log4(x: number): number {
  return Math.log(x) / Math.log(COMBO_LOG_BASE)
}

/** Max achievable base score for a judged object's kind (accuracy denominator contribution). */
export function maxBaseScoreForKind(kind: CatchObjectKind): number {
  return kind === 'banana' ? 200 : 300
}

/** Actual base score contribution once judged (accuracy numerator contribution). */
export function baseScoreForResult(kind: CatchObjectKind, hit: boolean): number {
  return hit ? maxBaseScoreForKind(kind) : 0
}

/** GetComboScoreChange override for fruit/droplet, applied at the combo value AFTER this judgement. */
export function comboScoreChange(kind: 'fruit' | 'droplet', comboAfterJudgement: number): number {
  const base = kind === 'fruit' ? 300 : 100
  const raw = comboAfterJudgement > 0 ? log4(comboAfterJudgement) : 0
  const clamped = Math.min(log4(COMBO_CAP_FOR_LOG), Math.max(0.5, raw))
  return base * clamped
}

/** Precomputed once per beatmap load: the combo-portion score of a flawless play. */
export function computeMaximumComboPortion(objects: readonly CatchObject[]): number {
  let combo = 0
  let total = 0
  for (const obj of objects) {
    if (!obj.affectsCombo) continue
    combo++
    total += comboScoreChange(obj.kind === 'fruit' ? 'fruit' : 'droplet', combo)
  }
  return total > 0 ? total : 1
}

/**
 * `CatchScoreProcessor.Reset`'s `fruitTinyScale`: `SmallTickHit_max / (SmallTickHit_max +
 * Great_max)` — the denominator is tiny droplets + fruit *only*; droplets (LargeTickHit) are
 * "*purposefully* not counted to match stable" (source's own comment). Sizes comboPortion vs
 * dropletsPortion (§3.2). Previously this counted every non-banana object (fruit + droplet + tiny
 * droplet) in the denominator, which shrinks the ratio on any beatmap with juice-stream droplets
 * and shifts the comboPortion/dropletsPortion 600000/400000 split away from official (audit
 * finding, confirmed_bug).
 */
export function computeTinyDropletRatio(objects: readonly CatchObject[]): number {
  let tiny = 0
  let fruit = 0
  for (const obj of objects) {
    if (obj.kind === 'tinyDroplet') tiny++
    else if (obj.kind === 'fruit') fruit++
  }
  const divisor = tiny + fruit
  return divisor > 0 ? tiny / divisor : 0
}

export interface CatchScoreInputs {
  comboPortion: number
  maximumComboPortion: number
  tinyDropletsHit: number
  totalTinyDroplets: number
  tinyDropletRatio: number
  bonus: number
}

/** §3.2 catch row, with `scoreMultiplier` folded in (1.0 — no mod system wired into this module). */
export function computeTotalScore(inputs: CatchScoreInputs): number {
  const comboProgress = inputs.maximumComboPortion > 0 ? inputs.comboPortion / inputs.maximumComboPortion : 0
  const dropletsHitRatio = inputs.totalTinyDroplets > 0 ? inputs.tinyDropletsHit / inputs.totalTinyDroplets : 0
  const comboPortionMax = 600000 + 400000 * (1 - inputs.tinyDropletRatio)
  const dropletsPortionMax = 400000 * inputs.tinyDropletRatio
  return Math.round(comboPortionMax * comboProgress + dropletsPortionMax * dropletsHitRatio + inputs.bonus)
}

export function computeAccuracy(currentBaseScore: number, currentMaximumBaseScore: number): number {
  return currentMaximumBaseScore > 0 ? currentBaseScore / currentMaximumBaseScore : 1
}

export type CatchRank = 'X' | 'S' | 'A' | 'B' | 'C' | 'D'

/** Catch's own (tighter) rank cutoffs, §3.2: X=100%, S>=98%, A>=94%, B>=90%, C>=85%, D otherwise. */
export function catchRank(accuracy: number): CatchRank {
  if (accuracy >= 1) return 'X'
  if (accuracy >= 0.98) return 'S'
  if (accuracy >= 0.94) return 'A'
  if (accuracy >= 0.9) return 'B'
  if (accuracy >= 0.85) return 'C'
  return 'D'
}
