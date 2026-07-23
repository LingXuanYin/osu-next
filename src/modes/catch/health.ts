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
// SIMPLIFICATION (unchanged from before, not part of this pass): the source iterates *top-level*
// hit objects (draining once per object's own span, then applying all of its nested judgements'
// increases in one shot) and treats break periods specially; docs/ALGORITHMS.md doesn't capture
// that structure so this port instead flattens every judgement (fruit/droplet/tinyDroplet/banana)
// into one time-ordered event list and drains linearly between consecutive events. `hpOverkill`
// (long nested-tick runs overkilling HP faster at low drain than the source's capped-HP model
// would) is likewise not modelled. Breaks are not modelled at all (no break data is threaded into
// this module).

import { difficultyRange } from '../../beatmap/difficultyRanges'
import type { CatchObject, CatchObjectKind } from './convert'

export function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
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

interface PerfectEvent {
  time: number
  delta: number
}

function simulatePerfectPlay(events: readonly PerfectEvent[], testDrop: number, hpMultiplierNormal: number) {
  let hp = 1
  let minHp = 1
  let prevTime = events.length > 0 ? events[0].time : 0
  let recoverySum = 0

  for (const ev of events) {
    const dt = Math.max(0, ev.time - prevTime)
    hp = clamp01(hp - testDrop * dt)
    minHp = Math.min(minHp, hp)

    const increase = ev.delta * hpMultiplierNormal
    recoverySum += Math.max(0, increase)
    hp = clamp01(hp + increase)
    minHp = Math.min(minHp, hp)

    prevTime = ev.time
  }

  return { minHp, endHp: hp, avgRecovery: events.length > 0 ? recoverySum / events.length : 0 }
}

/** `ComputeDrainRate`'s zero-hitobject fast path: returns the untouched initial `testDrop` (source
 *  never enters the loop body at all when there are no top-level hit objects). */
const INITIAL_TEST_DROP = 0.00025

export function computeCatchHealthParams(hp: number, objects: readonly CatchObject[]): CatchHealthParams {
  if (objects.length === 0) return { testDrop: INITIAL_TEST_DROP, hpMultiplierNormal: 1 }

  const lowestHpEverTarget = difficultyRange(hp, 0.975, 0.8, 0.3)
  const lowestHpEndTarget = difficultyRange(hp, 0.99, 0.9, 0.4)
  const hpRecoveryTarget = difficultyRange(hp, 0.04, 0.02, 0)

  const events: PerfectEvent[] = objects.map((o) => ({ time: o.time, delta: maxResultHealthDelta(o.kind) }))

  let testDrop = INITIAL_TEST_DROP
  let hpMultiplierNormal = 1

  // Source loops `while (true)`; a very generous bound just guards against a genuinely divergent
  // input hanging the tab (Number.isFinite(hpMultiplierNormal) below is the source's own guard and
  // will fire long before this is ever reached for any real beatmap).
  for (let iteration = 0; iteration < 100_000; iteration++) {
    const { minHp, endHp, avgRecovery } = simulatePerfectPlay(events, testDrop, hpMultiplierNormal)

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

    if (!fail && avgRecovery < hpRecoveryTarget) {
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
