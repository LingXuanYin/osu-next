// osu!standard HP: DrainingHealthProcessor per docs/ALGORITHMS.md Part 4.1/4.2.
// Passive per-ms drain rate is *fit*, not a formula of HP alone: we binary-search the flat
// drain-rate scalar so that a simulated flawless playthrough's lowest health point lands at
// the HP-derived target floor (within a small tolerance), exactly as the reference engine does.

import type { Beatmap } from '../../beatmap/types'
import { difficultyRange } from '../../beatmap/difficultyRanges'
import type { AccuracyTokenKind, GameplayModel } from './gameplayObjects'

export type HealthEventKind =
  | 'miss' | 'smallTickMiss' | 'largeTickMiss'
  | 'meh' | 'ok' | 'great'
  | 'smallTickHit' | 'largeTickHit' | 'sliderTailHit'
  | 'smallBonus' | 'largeBonus'
  /**
   * A missed slider tail specifically -- NOT the same as 'largeTickMiss'. Per
   * osu.Game.Rulesets.Osu.Objects.SliderTailCircle's `TailJudgement : SliderEndJudgement { MaxResult
   * => HitResult.SliderTailHit }`, the *default* MinResult for MaxResult==SliderTailHit is
   * `HitResult.IgnoreMiss` (osu.Game/Rulesets/Judgements/Judgement.cs's MinResult switch has an
   * explicit `case HitResult.SliderTailHit: return HitResult.IgnoreMiss;`, NOT the generic
   * `default: return HitResult.Miss`/LargeTickMiss a plain tick/repeat gets). OsuHealthProcessor's
   * getHealthIncreaseFor switch has no IgnoreMiss case, so a missed tail falls through to
   * `base.GetHealthIncreaseFor` which defaults to 0 -- see healthDelta below.
   */
  | 'sliderTailMiss'

/**
 * Per-judgement health delta, docs/ALGORITHMS.md Part 4.2 (OsuHealthProcessor.getHealthIncreaseFor).
 *
 * NOTE on source ambiguity: the doc's prose for the tick/tail hit values reads
 * "SmallTickHit = +0.02, LargeTickHit/SliderTailHit = +0.02 (slider head/tail/repeat) or +0.015
 * (slider tick)" -- which assigns SmallTickHit two different values in the same sentence. Slider
 * head is judged as a normal Great/Ok/Meh/Miss result elsewhere in this codebase (not a Tick
 * type), so we resolve the ambiguity as: slider tick (SmallTickHit) = +0.015, slider repeat
 * (LargeTickHit) = +0.02, slider tail (SliderTailHit) = +0.02. Flagged as a resolved-ambiguity
 * simplification, not a verified source value.
 */
export function healthDelta(kind: HealthEventKind, hp: number): number {
  switch (kind) {
    case 'miss': return difficultyRange(hp, -0.03, -0.125, -0.2)
    case 'smallTickMiss':
    case 'largeTickMiss': return difficultyRange(hp, -0.02, -0.075, -0.14)
    case 'meh': return 0.002
    case 'ok': return 0.011
    case 'great': return 0.03
    case 'smallTickHit': return 0.015
    case 'largeTickHit': return 0.02
    case 'sliderTailHit': return 0.02
    // IgnoreMiss is deliberately inert -- see the HealthEventKind doc comment above.
    case 'sliderTailMiss': return 0
    case 'smallBonus': return 0.0085
    case 'largeBonus': return 0.01
  }
}

export type ComboQuality = 'perfect' | 'good' | 'none'
const COMBO_END_BONUS: Record<ComboQuality, number> = { perfect: 0.07, good: 0.05, none: 0.03 }

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

export interface DrainEvent { time: number; delta: number }

function nonBreakDurationMs(from: number, to: number, breaks: Beatmap['breaks']): number {
  let duration = Math.max(0, to - from)
  for (const b of breaks) {
    const overlapStart = Math.max(from, b.start)
    const overlapEnd = Math.min(to, b.end)
    if (overlapEnd > overlapStart) duration -= overlapEnd - overlapStart
  }
  return Math.max(0, duration)
}

function maxHealthKindFor(kind: AccuracyTokenKind): HealthEventKind {
  switch (kind) {
    case 'circleHead': case 'sliderHead': case 'spinnerMain': return 'great'
    case 'sliderTick': return 'smallTickHit'
    case 'sliderRepeat': return 'largeTickHit'
    case 'sliderTail': return 'sliderTailHit'
  }
}

/** Events a flawless playthrough would generate: every object's max-result health gain.
 *
 *  Deliberately EXCLUDES the "colour combo end" bonus (+0.07/+0.05/+0.03, docs/ALGORITHMS.md Part
 *  4.2): `OsuHealthProcessor.GetHealthIncreaseFor` (osu.Game.Rulesets.Osu/Scoring/
 *  OsuHealthProcessor.cs) short-circuits to the plain `getHealthIncreaseFor(result)` -- no bonus --
 *  whenever `IsSimulating` is true, and `DrainingHealthProcessor.ComputeDrainRate()` (the method
 *  this function's caller reimplements) runs its whole fitting pass with `IsSimulating` set. Adding
 *  the combo-end bonus here would fit a stricter (more punishing) drain rate than the official
 *  processor ever does for the same beatmap.
 *
 *  Exported (only) so tests/osu-health-drain-fit.spec.ts can exercise this in isolation as a pure
 *  function -- not part of the module's runtime-facing API surface. */
export function buildPerfectPlayEvents(model: GameplayModel, hp: number): DrainEvent[] {
  const events: DrainEvent[] = model.accuracyTokens.map((t) => ({ time: t.time, delta: healthDelta(maxHealthKindFor(t.kind), hp) }))
  events.sort((a, b) => a.time - b.time)
  return events
}

/**
 * Binary-search fit of the flat per-ms drain rate (docs/ALGORITHMS.md Part 4.2:
 * "ComputeDrainRate() runs a doubling-step binary search ... until the lowest health point
 * ... lands within 0.01 of targetMinimumHealth"). Reimplemented here as a standard bisection
 * search over the rate value converging to the same fixed point, rather than transliterating
 * the reference's specific adjustment-doubling loop mechanics -- the fitted rate is what
 * matters, not the search's internal stepping shape.
 *
 * Exported (only) so tests/osu-health-drain-fit.spec.ts can exercise this in isolation as a pure
 * function -- not part of the module's runtime-facing API surface.
 */
export function computeDrainRate(
  events: DrainEvent[],
  breaks: Beatmap['breaks'],
  drainStart: number,
  drainEnd: number,
  targetMinimumHealth: number,
): number {
  if (events.length === 0 || drainEnd <= drainStart) return 0

  const simulateLowest = (rate: number): number => {
    let health = 1
    let lowest = 1
    let last = drainStart
    let breakIdx = 0
    // DrainingHealthProcessor.ComputeDrainRate() (osu.Game/Rulesets/Scoring/
    // DrainingHealthProcessor.cs): walking breaks forward in time order, ANY break whose EndTime
    // falls at-or-before the current event's time zeroes out drain for the ENTIRE interval since
    // the previous event -- not just the portion actually inside the break -- by snapping `last`
    // (its `lastTime`) up to the current event's time. This is a deliberately cruder rule than
    // "subtract the overlap": e.g. an object interval that merely CONTAINS a short break still
    // loses its whole drain, not just the break's own duration.
    const step = (currentTime: number, delta: number): void => {
      while (breakIdx < breaks.length && breaks[breakIdx].end <= currentTime) {
        last = currentTime
        breakIdx++
      }
      health = clamp01(health - rate * Math.max(0, currentTime - last))
      if (health < lowest) lowest = health
      health = clamp01(health + delta)
      if (health < lowest) lowest = health
      last = currentTime
    }
    for (const ev of events) step(ev.time, ev.delta)
    step(drainEnd, 0)
    return lowest
  }

  let hi = 1e-5
  let iterations = 0
  while (simulateLowest(hi) > targetMinimumHealth && iterations < 60) {
    hi *= 2
    iterations++
  }
  let lo = 0
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (simulateLowest(mid) > targetMinimumHealth) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

export class OsuHealthProcessor {
  private readonly hp: number
  private readonly breaks: Beatmap['breaks']
  private readonly drainStart: number
  private readonly drainEnd: number
  private readonly drainRate: number
  private _health = 1
  private lastDrainTime: number
  private _failed = false
  private comboQuality: ComboQuality = 'perfect'

  constructor(beatmap: Beatmap, model: GameplayModel) {
    this.hp = beatmap.difficulty.hpDrainRate
    this.breaks = beatmap.breaks
    this.drainStart = model.objects.length ? model.objects[0].time : 0
    this.drainEnd = model.objects.length ? model.objects[model.objects.length - 1].endTime : 0
    const targetMinimumHealth = clamp01(difficultyRange(this.hp, 0.99, 0.9, 0.4))
    this.drainRate = computeDrainRate(buildPerfectPlayEvents(model, this.hp), this.breaks, this.drainStart, this.drainEnd, targetMinimumHealth)
    this.lastDrainTime = this.drainStart
  }

  get health(): number { return this._health }
  /** `HealthProcessor.HasFailed` (osu.Game/Rulesets/Scoring/HealthProcessor.cs): a one-shot latch
   *  set the instant health first reaches ~0 (`applyDelta` below) and never cleared by a later
   *  recovery — osu!/DrainingHealthProcessor doesn't override `CheckDefaultFailCondition`, so this
   *  is already the correct "any time, no special-casing" default-condition semantics. */
  get isFailed(): boolean { return this._failed }

  /** Applies passive drain from the last call's time up to timeMs, skipping break periods. */
  advanceTo(timeMs: number): void {
    if (timeMs <= this.lastDrainTime) return
    const from = Math.max(this.lastDrainTime, this.drainStart)
    const to = Math.min(timeMs, this.drainEnd)
    if (to > from) this.applyDelta(-this.drainRate * nonBreakDurationMs(from, to, this.breaks))
    this.lastDrainTime = timeMs
  }

  applyDelta(delta: number): void {
    this._health = clamp01(this._health + delta)
    if (this._health <= 0) this._failed = true
  }

  /**
   * Applies a judgement's health delta and updates the running combo-quality tier used by the
   * colour-combo-end bonus. Mirrors `OsuHealthProcessor.getHealthIncreaseFor`'s tier-degrading
   * switch (docs/ALGORITHMS.md Part 4.2):
   * ```
   * case HitResult.LargeTickMiss:
   * case HitResult.Ok: setComboResult(ComboResult.Good); break;
   * case HitResult.Meh:
   * case HitResult.Miss: setComboResult(ComboResult.None); break;
   * ...
   * if (result.HitObject is SliderTailCircle && !result.IsHit) setComboResult(ComboResult.Good);
   * ```
   * `setComboResult` is `Math.Min(current, new)` against the `None(0) < Good(1) < Perfect(2)`
   * enum ordering, i.e. downgrade-only -- which is exactly what the `... === 'perfect'` guard below
   * implements (an 'ok'/'largeTickMiss'/'sliderTailMiss' event can only ever move the tier from
   * 'perfect' to 'good'; it can never raise a 'none' back up to 'good', nor a 'good' back to
   * 'perfect').
   */
  applyResult(kind: HealthEventKind): void {
    this.applyDelta(healthDelta(kind, this.hp))
    if (kind === 'miss' || kind === 'meh') this.comboQuality = 'none'
    else if ((kind === 'ok' || kind === 'largeTickMiss' || kind === 'sliderTailMiss') && this.comboQuality === 'perfect') this.comboQuality = 'good'
  }

  /**
   * Call right before recording the FIRST judgement of a new combo group (i.e. resets whenever
   * `obj.isFirstOfCombo`) -- `OsuHealthProcessor.getHealthIncreaseFor`: `if (combo.NewCombo)
   * currentComboResult = ComboResult.Perfect;`, evaluated before that same event's own tier-adjusting
   * switch (see applyResult above) and before any bonus check. Call this BEFORE this event's own
   * applyResult() so the reset precedes (and doesn't clobber) this event's own tier adjustment,
   * exactly mirroring official's evaluation order within one GetHealthIncreaseFor call.
   */
  resetComboQuality(): void {
    this.comboQuality = 'perfect'
  }

  /**
   * Call for the object that carries `IHasComboInformation.LastInCombo == true` for its group --
   * i.e. only ever a plain circle's own judgement, a spinner's main judgement, or a slider's TAIL
   * completion (never a slider's head: `Slider.CreateJudgement()` gives the *container* the
   * LastInCombo flag, and that container is only ever judged once its tail is, per
   * `DrawableSlider.CheckForResult`'s `!TailCircle.Judged` guard -- see OsuRuleset.onTailResult).
   *
   * `OsuHealthProcessor.getHealthIncreaseFor`: `if (combo.LastInCombo && result.Type.IsHit()) { ...
   * return getHealthIncreaseFor(result) + (0.07 | 0.05 | 0.03 depending on currentComboResult); }`.
   * The bonus is credited SYNCHRONOUSLY as part of the very same health delta as the triggering
   * judgement (not deferred to whenever the next group's first object happens to be judged, nor to
   * a special "map end" step) -- call this immediately after this event's own applyResult(). Applies
   * nothing at all (not even the worst 0.03 tier) when `isHit` is false: an entirely missed group
   * ender earns no colour-combo-end credit.
   */
  applyComboEndBonus(isHit: boolean): void {
    if (!isHit) return
    this.applyDelta(COMBO_END_BONUS[this.comboQuality])
  }
}
