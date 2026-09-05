// LegacyDrainingHealthProcessor, osu!catch variant (docs/ALGORITHMS.md §4.4).
//
// Per-judgement health deltas (CatchHealthProcessor.cs, all HIT deltas scaled by a fitted
// `hpMultiplierNormal`; MISS deltas are not):
//   fruit hit        Great          +0.03
//   fruit miss       Miss           DifficultyRange(HP, -0.03, -0.125, -0.2)
//   droplet hit      LargeTickHit   +0.015
//   droplet miss     LargeTickMiss  DifficultyRange(HP, -0.03, -0.125, -0.2)  (same curve as fruit miss)
//   tiny droplet hit SmallTickHit   +0.0015
//   tiny droplet miss SmallTickMiss  0   (explicitly cannot cause fail)
//   banana hit       LargeBonus     +0.0025
//
// Drain-rate fitting: a flat per-ms `testDrop` and a positive-increase multiplier
// `hpMultiplierNormal` are solved once per beatmap so that a *simulated perfect play* satisfies
// three HP-driven DifficultyRange thresholds simultaneously:
//   lowestHpEver = DifficultyRange(HP, 0.975, 0.8, 0.3)   — health must never dip below this
//   lowestHpEnd  = DifficultyRange(HP, 0.99, 0.9, 0.4)    — health at the end must be >= this
//   hpRecoveryAvailable = DifficultyRange(HP, 0.04, 0.02, 0) — avg uncapped per-object recovery >= this
//
// `LegacyDrainingHealthProcessor.ComputeDrainRate`, ported faithfully for the search/convergence
// algorithm itself: `testDrop` starts fixed at 0.00025 and `hpMultiplierNormal` at 1; each failed
// iteration only ever backs `testDrop` off by a fixed geometric factor (×0.96 on a lowestHpEver
// breach, ×0.94 on a lowestHpEnd breach, ×0.96 on an hpRecoveryAvailable breach) and, for the
// latter two conditions only, grows `hpMultiplierNormal` ×1.01 — never the reverse (this port
// previously used a bisection search that could push `testDrop` *up* to hug the lowestHpEver
// threshold, which the source's one-directional backoff never does, and which converges to a
// different drain rate whenever the very first 0.00025 attempt already clears lowestHpEver by a
// margin). If the very first attempt (testDrop=0.00025, hpMultiplierNormal=1) already satisfies
// all three thresholds, that pair is returned completely unmodified, exactly as source does.
//
// `CatchHealthProcessor.EnumerateTopLevelHitObjects` => `h is Fruit || h is Droplet || h is
// Banana` — tiny droplets are *not* top-level, and `EnumerateNestedHitObjects` is overridden to
// always return empty for catch, so tiny droplets never enter this fitting simulation at all (they
// still drain/recover HP during real gameplay via `judgementHealthDelta` below — this only affects
// which objects the drain-*rate* search itself iterates over). Previously every judged object
// (including every tiny droplet) was folded into one flat event list here, which both change the
// per-event population `recovery`/`topLevelObjectCount` is divided by and drags the simulated
// per-object gaps closer together than official on any juice-stream-heavy beatmap (audit finding,
// high_suspicion — confirmed against source).
//
// `recovery = (currentHpUncapped - 1) / Math.Max(1, topLevelObjectCount)`: `currentHpUncapped` is
// a single running total, reduced (floored at 0, never capped above) and increased (uncapped, no
// ceiling) across the *entire* simulated play, then compared once at the very end — not an average
// of each event's own positive delta. A long low-drain stretch can push the uncapped total's net
// change for the whole play far below what a naive per-event positive-only average would give.
// Previously this port used exactly that naive average (`recoverySum += max(0, increase)` per
// event, divided by event count) instead (audit finding, high_suspicion — confirmed against
// source, ScoreProcessor's `reduceHp`/`increaseHp` locals).
//
// Breaks (`while (currentBreak < Beatmap.Breaks.Count && Beatmap.Breaks[currentBreak].EndTime <=
// h.StartTime) { lastTime = h.StartTime; currentBreak++; }`): no drain accrues for the gap between
// two objects separated by a break — `lastTime` jumps straight to the object's own StartTime
// instead of draining across the break. Previously not modelled at all (no break data was threaded
// into this module); now threaded through from CatchRuleset.ts's `beatmap.breaks`.

import { difficultyRange } from '../../beatmap/difficultyRanges'
import type { CatchObject, CatchObjectKind } from './convert'

export function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
}

export interface CatchBreakPeriod {
  start: number
  end: number
}

function maxResultHealthDelta(kind: CatchObjectKind): number {
  switch (kind) {
    case 'fruit': return 0.03
    case 'droplet': return 0.015
    case 'tinyDroplet': return 0.0015
    case 'banana': return 0.0025
  }
}

/** Runtime per-judgement HP delta, applied once per catch object as it's judged. */
export function judgementHealthDelta(hp: number, kind: CatchObjectKind, hit: boolean, hpMultiplierNormal: number): number {
  if (hit) return maxResultHealthDelta(kind) * hpMultiplierNormal
  if (kind === 'tinyDroplet') return 0 // SmallTickMiss: explicitly cannot cause fail
  return difficultyRange(hp, -0.03, -0.125, -0.2) // LargeTickMiss/Miss share this curve
}

export interface CatchHealthParams {
  testDrop: number
  hpMultiplierNormal: number
}

interface TopLevelEvent {
  time: number
  delta: number
}

/**
 * `ComputeDrainRate`'s per-iteration simulation body: drains `testDrop` per elapsed ms between
 * consecutive top-level events (skipping break spans), then applies each event's own max-result
 * increase scaled by `hpMultiplierNormal`. `currentHpUncapped` mirrors the source's local of the
 * same name — floored at 0 on drain, never capped above 1 on increase — so `recovery` (computed by
 * the caller from the *final* value) can reflect a long net-negative stretch the same way official
 * does, unlike a naive per-event average of positive deltas.
 */
function simulatePerfectPlay(events: readonly TopLevelEvent[], testDrop: number, hpMultiplierNormal: number, breaks: readonly CatchBreakPeriod[]) {
  let hp = 1
  let hpUncapped = 1
  let minHp = 1
  let lastTime = events.length > 0 ? events[0].time : 0
  let breakIndex = 0

  for (const ev of events) {
    while (breakIndex < breaks.length && breaks[breakIndex].end <= ev.time) {
      lastTime = ev.time
      breakIndex++
    }

    const dt = Math.max(0, ev.time - lastTime)
    hpUncapped = Math.max(0, hpUncapped - testDrop * dt)
    hp = Math.max(0, hp - testDrop * dt)
    if (hp < minHp) minHp = hp

    const increase = ev.delta * hpMultiplierNormal
    hpUncapped += increase
    hp = clamp01(hp + increase)

    lastTime = ev.time
  }

  const recovery = events.length > 0 ? (hpUncapped - 1) / Math.max(1, events.length) : 0
  return { minHp, endHp: hp, recovery }
}

/** `ComputeDrainRate`'s zero-hitobject fast path: returns the untouched initial `testDrop` (source
 *  never enters the loop body at all when there are no top-level hit objects). */
const INITIAL_TEST_DROP = 0.00025

export function computeCatchHealthParams(
  hp: number,
  objects: readonly CatchObject[],
  breaks: readonly CatchBreakPeriod[] = [],
): CatchHealthParams {
  // `EnumerateTopLevelHitObjects` => Fruit/Droplet/Banana only; tiny droplets are excluded from the
  // fitting simulation entirely (see this file's header doc).
  const topLevel = objects.filter((o) => o.kind !== 'tinyDroplet')
  if (topLevel.length === 0) return { testDrop: INITIAL_TEST_DROP, hpMultiplierNormal: 1 }

  const lowestHpEverTarget = difficultyRange(hp, 0.975, 0.8, 0.3)
  const lowestHpEndTarget = difficultyRange(hp, 0.99, 0.9, 0.4)
  const hpRecoveryTarget = difficultyRange(hp, 0.04, 0.02, 0)

  const events: TopLevelEvent[] = topLevel.map((o) => ({ time: o.time, delta: maxResultHealthDelta(o.kind) }))
  const sortedBreaks = [...breaks].sort((a, b) => a.start - b.start)

  let testDrop = INITIAL_TEST_DROP
  let hpMultiplierNormal = 1

  // Source loops `while (true)`; a very generous bound just guards against a genuinely divergent
  // input hanging the tab (Number.isFinite(hpMultiplierNormal) below is the source's own guard and
  // will fire long before this is ever reached for any real beatmap).
  for (let iteration = 0; iteration < 100_000; iteration++) {
    const { minHp, endHp, recovery } = simulatePerfectPlay(events, testDrop, hpMultiplierNormal, sortedBreaks)

    let fail = false

    if (minHp <= lowestHpEverTarget) {
      fail = true
      testDrop *= 0.96
    }

    if (!fail && endHp < lowestHpEndTarget) {
      fail = true
      testDrop *= 0.94
      hpMultiplierNormal *= 1.01
    }

    if (!fail && recovery < hpRecoveryTarget) {
      fail = true
      testDrop *= 0.96
      hpMultiplierNormal *= 1.01
    }

    if (!fail && !Number.isFinite(hpMultiplierNormal)) {
      // "Drain computation algorithm diverged to infinity. PASSING with zero drop, resetting HP
      // multiplier to 1." — ComputeDrainRate's own divergence guard.
      return { testDrop: 0, hpMultiplierNormal: 1 }
    }

    if (!fail) return { testDrop, hpMultiplierNormal }
  }

  return { testDrop, hpMultiplierNormal }
}
