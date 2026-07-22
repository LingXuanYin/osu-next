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
// NOTE (honesty flag): ALGORITHMS.md explicitly says the base `Judgement.HealthIncrease` values
// feeding this formula were "not independently re-verified against TaikoJudgement.cs" (Open
// Questions). The BASE_HEALTH table below is a reasonable reconstruction (great > ok > tick >
// spinner-tick, miss negative) consistent with the documented formula shape, not a byte-verified
// port of exact constants.

import { difficultyRange } from '../../beatmap/difficultyRanges'

export type TaikoHealthResult = 'great' | 'ok' | 'miss' | 'tick' | 'bigTick' | 'spinnerTick'

const BASE_HEALTH: Record<TaikoHealthResult, number> = {
  great: 1,
  ok: 0.5,
  miss: -1,
  tick: 0.15,
  bigTick: 0.3,
  spinnerTick: 0.15,
}

export class AccumulatingHealthProcessor {
  private healthValue = 0
  private readonly hpMultiplier: number
  private readonly hpMissMultiplier: number
  private _hasFailed = false
  readonly requiredHealth = 0.5

  constructor(hpDrainRate: number, hitObjectCount: number) {
    const target = difficultyRange(hpDrainRate, 0.5, 0.75, 0.98)
    this.hpMultiplier = 1 / (3 * Math.max(1, hitObjectCount) * target)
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
