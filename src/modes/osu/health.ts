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
    case 'smallBonus': return 0.0085
    case 'largeBonus': return 0.01
  }
}

export type ComboQuality = 'perfect' | 'good' | 'none'
const COMBO_END_BONUS: Record<ComboQuality, number> = { perfect: 0.07, good: 0.05, none: 0.03 }

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

interface DrainEvent { time: number; delta: number }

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

/** Events a flawless playthrough would generate: every object's max-result health gain, plus the
 *  "colour combo end" perfect-tier bonus (docs/ALGORITHMS.md Part 4.2) at every combo boundary. */
function buildPerfectPlayEvents(model: GameplayModel, hp: number): DrainEvent[] {
  const events: DrainEvent[] = model.accuracyTokens.map((t) => ({ time: t.time, delta: healthDelta(maxHealthKindFor(t.kind), hp) }))
  let groupEndTime = -Infinity
  for (let i = 0; i < model.objects.length; i++) {
    const obj = model.objects[i]
    if (obj.isFirstOfCombo && i > 0) events.push({ time: groupEndTime, delta: COMBO_END_BONUS.perfect })
    groupEndTime = obj.endTime
  }
  if (model.objects.length > 0) events.push({ time: groupEndTime, delta: COMBO_END_BONUS.perfect })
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
 */
function computeDrainRate(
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
    const step = (dt: number, delta: number): void => {
      health = clamp01(health - rate * dt)
      if (health < lowest) lowest = health
      health = clamp01(health + delta)
      if (health < lowest) lowest = health
    }
    for (const ev of events) {
      step(nonBreakDurationMs(last, ev.time, breaks), ev.delta)
      last = ev.time
    }
    step(nonBreakDurationMs(last, drainEnd, breaks), 0)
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

  /** Applies a judgement's health delta and updates the running combo-quality tier used by
   *  the colour-combo-end bonus (docs/ALGORITHMS.md Part 4.2). */
  applyResult(kind: HealthEventKind): void {
    this.applyDelta(healthDelta(kind, this.hp))
    if (kind === 'miss' || kind === 'meh') this.comboQuality = 'none'
    else if ((kind === 'ok' || kind === 'largeTickMiss') && this.comboQuality === 'perfect') this.comboQuality = 'good'
  }

  /** Call when a new combo group starts (or the beatmap ends) to award the previous group's
   *  colour-combo-end bonus and reset quality tracking for the next group. */
  finalizeComboGroup(): void {
    this.applyDelta(COMBO_END_BONUS[this.comboQuality])
    this.comboQuality = 'perfect'
  }
}
