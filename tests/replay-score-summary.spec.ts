// Regression coverage for replay/scoreSummary.ts's toReplayScoreSummary/toReplayCounts — pure
// mode-agnostic mapping functions with no DOM/gameplay dependency, so this runs entirely in Node
// (no `page` fixture) unlike this suite's other specs.
//
// Bug context (audit finding #1): the exported .osr's Perfect flag was computed as "zero misses
// in ScoreState.hitCounts", but official `LegacyScoreEncoder` (osu.Game/Scoring/Legacy/
// LegacyScoreEncoder.cs:113) defines Perfect as `MaxCombo == GetMaximumAchievableCombo()` — the
// combo was *never* broken across the whole play. ScoreState.hitCounts.miss only counts
// whole-object misses (a circle/slider-head/spinner-main miss in osu!, the note/head/tail
// judgement in taiko/mania/catch's fruit) — it stays 0 even when a sub-object token silently
// resets `combo` without ever touching `hitCounts` (osu! slider ticks/repeats/tails via
// OsuRuleset.onNestedResult/onTailResult, catch droplets via CatchRuleset.judge()'s unconditional
// `this.combo = 0` for a missed droplet). The fixed check additionally requires
// `scoreState.combo === scoreState.maxCombo` (the play's final combo actually reached its own
// historical peak) — a necessary condition for "never broken" that the old "zero miss" check
// couldn't see, since it only looked at hitCounts.
import { test, expect } from '@playwright/test'
import { toReplayScoreSummary } from '../src/replay/scoreSummary'
import type { ScoreState } from '../src/modes/shared/Ruleset'

function makeScoreState(overrides: Partial<ScoreState>): ScoreState {
  return {
    score: 900_000,
    combo: 0,
    maxCombo: 0,
    health: 1,
    hitCounts: {},
    accuracy: 1,
    hasFailed: false,
    hitEvents: [],
    hitWindowsMs: {},
    ...overrides,
  }
}

test.describe('replay/scoreSummary.ts — Perfect flag matches official MaxCombo==theoretical-max semantics', () => {
  // The A/B case this bug was actually about: a play with zero *whole-object* misses recorded in
  // hitCounts, but whose combo was broken by something hitCounts can't see (a slider tick/tail in
  // osu!, a droplet in catch) and never recovered back up to the historical peak by the end of the
  // play. Modelled directly on ScoreState (mode-agnostic — the same shape OsuRuleset/CatchRuleset
  // both return), so this doesn't need a specific ruleset to reproduce.
  test('a combo break invisible to hitCounts.miss must not be reported as Perfect', () => {
    const brokenButZeroRecordedMisses = makeScoreState({
      combo: 3, // final combo, after the break, never climbed back to the old peak of 12
      maxCombo: 12,
      hitCounts: { great: 40 }, // no 'miss' entry at all — the break came from an untracked sub-object token
    })

    const summary = toReplayScoreSummary('osu', brokenButZeroRecordedMisses)

    // Pre-fix behaviour (`hitCounts.miss ?? 0 === 0`) would have reported `perfect: true` here —
    // this is the exact false-positive the audit finding described. Confirms the "zero miss" check
    // alone is no longer sufficient.
    expect(brokenButZeroRecordedMisses.hitCounts.miss ?? 0).toBe(0)
    expect(summary.perfect, 'combo (3) != maxCombo (12) means the run never actually reached its own peak again — not a Perfect').toBe(false)
  })

  // Sibling positive case: a genuine no-break play (combo strictly climbed to its own peak and
  // stayed there) must still be reported Perfect — the tightened check must not introduce false
  // negatives for real full-combo plays.
  test('a real never-broken play is still reported Perfect', () => {
    const genuineFullCombo = makeScoreState({
      combo: 40,
      maxCombo: 40,
      hitCounts: { great: 40 },
    })

    const summary = toReplayScoreSummary('osu', genuineFullCombo)
    expect(summary.perfect).toBe(true)
  })

  // A whole-object miss (the case the old check already caught correctly) must still be rejected
  // even if, coincidentally, the final combo re-ties the historical peak.
  test('a whole-object miss is never Perfect, even if the recovery run re-ties the old peak', () => {
    const missThenRecoveredToTie = makeScoreState({
      combo: 3,
      maxCombo: 3, // recovered exactly back up to the pre-miss peak
      hitCounts: { great: 6, miss: 1 },
    })

    const summary = toReplayScoreSummary('taiko', missThenRecoveredToTie)
    expect(summary.perfect).toBe(false)
  })

  test('an empty (zero-object) play is trivially Perfect', () => {
    const empty = makeScoreState({})
    expect(toReplayScoreSummary('mania', empty).perfect).toBe(true)
  })
})

test.describe("replay/scoreSummary.ts — catch's toReplayCounts still only carries what CatchRuleset's ScoreState exposes", () => {
  // Documents the known-incomplete catch mapping (audit finding #2): CatchRuleset's ScoreState
  // never tracks droplet/tiny-droplet hit/miss as their own category (only a combined 'great'
  // bucket for fruit+droplet hits, and 'miss' for fruit misses only), so count100/count50/countKatu
  // can't be recovered here and countMiss is missing its droplet-miss (LargeTickMiss) term. This
  // pins the current (best-available) behaviour so a future CatchRuleset change that starts
  // tracking those categories has an executable prompt to come back and finish this mapping.
  test('count100/count50/countKatu stay 0, countMiss only reflects fruit misses', () => {
    const state = makeScoreState({
      combo: 10,
      maxCombo: 10,
      hitCounts: { great: 10, miss: 2 },
    })
    const summary = toReplayScoreSummary('catch', state)
    expect(summary.counts).toEqual({
      count300: 10,
      count100: 0,
      count50: 0,
      countGeki: 0,
      countKatu: 0,
      countMiss: 2,
    })
  })
})
