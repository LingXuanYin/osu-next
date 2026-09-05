// docs/ALGORITHMS.md Part 4.3 — AccumulatingHealthProcessor (taiko's lazer-default HealthProcessor).
// Starts at 0 (not 1), no passive time-based drain, only changes on judgements.
// Pass condition, exposed via `passed`: final Health >= requiredHealth (0.5).
//
// Fail condition — AccumulatingHealthProcessor.cs overrides CheckDefaultFailCondition to
// `JudgedHits == MaxHits && Health.Value < requiredHealth`: taiko checks for failure exactly ONCE,
// at the moment the very last object is judged, never mid-song. `finalize()` below is that one
// check; callers (TaikoRuleset.update()) must call it exactly once, only after every object has
// been dispatched and none remain active — see that file's own comment at the call site. Until
// finalize() runs, `hasFailed` stays false no matter how low health has dipped.
//
// Base health-increase constants byte-verified against ppy/osu master
// (osu.Game.Rulesets.Taiko/Judgements/TaikoJudgement.cs.HealthIncreaseFor):
//   Miss => -1.0, Ok => 1.1, Great => 3.0.
// Drumroll/big-drumroll ticks and spinner (swell) shakes carry ZERO health effect of their own —
// TaikoDrumRollTickJudgement.HealthIncreaseFor and TaikoStrongJudgement.HealthIncreaseFor both
// `=> 0`, and SwellTick.CreateJudgement() is an IgnoreJudgement (never even reaches
// HealthIncreaseFor) — so this file's callers simply never invoke applyResult() for those events.
// The one swell-specific health effect is `swellFail`: TaikoSwellJudgement.HealthIncreaseFor
// returns -0.65 for the HitResult.IgnoreMiss case (an incomplete swell at its endTime), 0 on a
// completed swell (default branch) — see TaikoRuleset.ts's tickSpinner() for where that -0.65 is
// applied, once, only when a swell's endTime passes without reaching requiredHits.

import { difficultyRange } from '../../beatmap/difficultyRanges'

export type TaikoHealthResult = 'great' | 'ok' | 'miss' | 'swellFail'

const BASE_HEALTH: Record<TaikoHealthResult, number> = {
  great: 3.0,
  ok: 1.1,
  miss: -1.0,
  swellFail: -0.65,
}

export class AccumulatingHealthProcessor {
  private healthValue = 0
  private readonly hpMultiplier: number
  private readonly hpMissMultiplier: number
  private _hasFailed = false
  readonly requiredHealth = 0.5

  /**
   * `hitNoteCount` must be ONLY the count of plain don/kat hit circles (`Hit` objects) — NOT
   * drumrolls or spinners/swells. Byte-verified against ppy/osu master
   * (osu.Game.Rulesets.Taiko/Scoring/TaikoHealthProcessor.cs.ApplyBeatmap):
   * `hpMultiplier = 1 / (object_count_factor[=3] * Math.Max(1, beatmap.HitObjects.OfType<Hit>().Count())
   * * DifficultyRange(DrainRate, 0.5, 0.75, 0.98))` — the `OfType<Hit>()` filter explicitly excludes
   * DrumRoll/Swell from the denominator; passing the full object count (as this used to) inflates the
   * denominator on any beatmap containing drumrolls/spinners, shrinking every hit's health gain.
   */
  constructor(hpDrainRate: number, hitNoteCount: number) {
    const target = difficultyRange(hpDrainRate, 0.5, 0.75, 0.98)
    this.hpMultiplier = 1 / (3 * Math.max(1, hitNoteCount) * target)
    this.hpMissMultiplier = difficultyRange(hpDrainRate, 0.0018, 0.0075, 0.012)
  }

  applyResult(result: TaikoHealthResult): void {
    const base = BASE_HEALTH[result]
    const increase = base >= 0 ? base * this.hpMultiplier : base * this.hpMissMultiplier
    this.healthValue = Math.min(1, Math.max(0, this.healthValue + increase))
  }

  get health(): number {
    return this.healthValue
  }

  get passed(): boolean {
    return this.healthValue >= this.requiredHealth
  }

  /** The one and only fail check (see file header) — call exactly once, after the last object has
   *  been judged and nothing remains active. Latches `hasFailed`; never called again means it never
   *  moves, so a caller that (incorrectly) invokes this more than once is still safe — the
   *  underlying health value can only get here once per play regardless. */
  finalize(): void {
    this._hasFailed = this.healthValue < this.requiredHealth
  }

  get hasFailed(): boolean {
    return this._hasFailed
  }
}
