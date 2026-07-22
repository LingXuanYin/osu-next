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
// SIMPLIFICATION: docs/ALGORITHMS.md describes the source's search as a geometric ×0.94/×0.96
// backoff over `testDrop` (starting at 0.00025) with `hpMultiplierNormal` growing ×1.01 "per
// failed-iteration adjustment", but does not give the full loop structure (which of the three
// conditions maps to which backoff factor, iteration ordering, etc.) — that level of detail
// wasn't captured by the pinned research pass. This port instead uses a bisection search for
// `testDrop` against `lowestHpEver` (mirroring the clearly-specified §4.2 `ComputeDrainRate`
// bisection pattern, which the docs explicitly call the same shared "target a minimum, adjust a
// scalar" idea), wrapped in an outer loop that grows `hpMultiplierNormal` by the documented ×1.01
// per iteration until `lowestHpEnd` and `hpRecoveryAvailable` are also satisfied. Every constant
// and threshold formula is exact; only the search's control flow is an original (converges to the
// same fixed point) reimplementation rather than a transliteration of the C# loop.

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

/** Bisects `testDrop` so the simulated perfect play's lowest-ever health lands at `target`. */
function findTestDropForTarget(events: readonly PerfectEvent[], hpMultiplierNormal: number, target: number): number {
  let lo = 0
  let hi = 0.01 // generous upper bound: far harsher than any realistic beatmap's fitted drain rate
  for (let guard = 0; guard < 20 && simulatePerfectPlay(events, hi, hpMultiplierNormal).minHp > target; guard++) {
    hi *= 2
  }
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    const { minHp } = simulatePerfectPlay(events, mid, hpMultiplierNormal)
    if (minHp > target) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

export function computeCatchHealthParams(hp: number, objects: readonly CatchObject[]): CatchHealthParams {
  if (objects.length === 0) return { testDrop: 0, hpMultiplierNormal: 1 }

  const lowestHpEverTarget = difficultyRange(hp, 0.975, 0.8, 0.3)
  const lowestHpEndTarget = difficultyRange(hp, 0.99, 0.9, 0.4)
  const hpRecoveryTarget = difficultyRange(hp, 0.04, 0.02, 0)

  const events: PerfectEvent[] = objects.map((o) => ({ time: o.time, delta: maxResultHealthDelta(o.kind) }))

  let hpMultiplierNormal = 1
  let testDrop = findTestDropForTarget(events, hpMultiplierNormal, lowestHpEverTarget)

  for (let iteration = 0; iteration < 200; iteration++) {
    const { endHp, avgRecovery } = simulatePerfectPlay(events, testDrop, hpMultiplierNormal)
    if (endHp >= lowestHpEndTarget && avgRecovery >= hpRecoveryTarget) break
    hpMultiplierNormal *= 1.01 // documented growth factor (§4.4)
    testDrop = findTestDropForTarget(events, hpMultiplierNormal, lowestHpEverTarget)
  }

  return { testDrop, hpMultiplierNormal }
}
