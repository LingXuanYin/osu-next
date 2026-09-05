// osu!mania HP — docs/ALGORITHMS.md Part 4.4 (`ManiaHealthProcessor : LegacyDrainingHealthProcessor`).
//
// Two load-bearing facts from the doc:
//  1. The Miss penalty is note-type-dependent: hitting a hold note's Head or Tail badly costs
//     HALF as much health as missing a plain tap note (or any other non-Miss-tier penalty).
//  2. Mania overrides `ComputeDrainRate()` to unconditionally return 0 — there is NO passive
//     time-based health drain in mania, ever. Health only moves on note judgements. This module
//     makes that explicit (`computeDrainRate()` below) specifically so nothing upstream
//     accidentally wires a per-frame drain tick into mania the way osu!/catch have one.
//
// Known simplification (see task summary): the real engine additionally scales every positive
// delta by a `HpMultiplierNormal` derived from `LegacyDrainingHealthProcessor`'s per-beatmap
// geometric fitting search (adjusting a `testDrop` against lowestHpEver/lowestHpEnd/
// hpRecoveryAvailable thresholds). That search is not ported here; we use multiplier 1.

import type { JudgementResult } from '../shared/Ruleset'

/** Hold-note Head/Tail judgements get the softer penalty; plain tap notes get the full one. */
export type ManiaNoteHealthKind = 'headOrTail' | 'note'

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/** Per-judgement health delta, docs Part 4.4 mania table. `hp` is the beatmap's HP difficulty setting (0..10). */
function healthDelta(result: JudgementResult, kind: ManiaNoteHealthKind, hp: number): number {
  switch (result) {
    case 'miss':
      return -(hp + 1) * (kind === 'headOrTail' ? 0.00375 : 0.0075)
    case 'meh':
      return -(hp + 1) * 0.0016
    case 'ok':
      return 0
    case 'good':
      return 0.004 - hp * 0.0004
    case 'great':
      return 0.005 - hp * 0.0005
    case 'perfect':
      return 0.0055 - hp * 0.0005
  }
}

export class ManiaHealthProcessor {
  private readonly hp: number
  private currentHealth = 1
  private _hasFailed = false

  constructor(hpDrainRate: number) {
    this.hp = hpDrainRate
  }

  /**
   * Explicitly zero, per docs Part 4.4: mania has no passive time-based drain whatsoever.
   * Callers must NOT subtract anything from health per elapsed ms/frame for this ruleset —
   * this method exists to make that fact checkable/testable rather than silently assumed.
   */
  computeDrainRate(): number {
    return 0
  }

  applyJudgement(result: JudgementResult, kind: ManiaNoteHealthKind): void {
    // HealthProcessor.ApplyResultInternal (osu.Game/Rulesets/Scoring/HealthProcessor.cs) checks
    // `if (HasFailed) return;` BEFORE applying any health delta at all — once failed, Health.Value
    // is frozen forever at whatever it was the instant failure triggered; no later judgement (even
    // a string of Perfects) may ever move it again.
    // https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Rulesets/Scoring/HealthProcessor.cs
    if (this._hasFailed) return
    this.currentHealth = clamp01(this.currentHealth + healthDelta(result, kind, this.hp))
    // HealthProcessor.HasFailed: a one-shot latch — mania doesn't override CheckDefaultFailCondition,
    // so the base `Health<=0` check applies at any judgement, but once true it must never flip back
    // even if a later judgement recovers health above 0. Only ever set here, never cleared except by
    // reset().
    if (this.currentHealth <= 0) this._hasFailed = true
  }

  get health(): number {
    return this.currentHealth
  }

  get failed(): boolean {
    return this._hasFailed
  }

  reset(): void {
    this.currentHealth = 1
    this._hasFailed = false
  }
}
