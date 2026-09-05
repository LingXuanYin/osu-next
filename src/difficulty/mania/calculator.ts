// osu!mania difficulty & performance calculator.
//
// Ground truth: docs/ALGORITHMS.md §5.4 ("osu!mania"). Mania's calculator
// (`ManiaDifficultyCalculator.Version = 20241007`) has not changed since
// October 2024 and is intentionally identical between the "classic" and
// "current" pp systems used elsewhere in this project — this module is
// registered under both `DifficultyCalculatorVersion` values.
//
// Star rating comes from a single `Strain` skill that tracks two decaying
// accumulators per note: a fast-decaying per-column accumulator (jacks/rolls)
// and a slower track-wide accumulator (chords/holds). Performance (pp) is a
// pure star-rating-to-pp curve gated by a 320-weighted "custom accuracy"
// figure, with a small note-count length bonus and flat NF/EZ multipliers —
// no combo or miss term at all (§5.4.2).

import type { Beatmap, HitObject, RulesetId } from '../../beatmap/types'
import type {
  DifficultyAttributes,
  DifficultyCalculator,
  DifficultyCalculatorVersion,
  ManiaDifficultyAttributes,
  PerformanceCalculator,
  ScoreInput,
} from '../types'
import { createChunkGate } from '../chunkYield'

// ---------------------------------------------------------------------------
// Shared constants (§5.0 / §5.4.1 / §5.4.2)
// ---------------------------------------------------------------------------

/** Default `StrainSkill` peak-bucketing window; mania does not override it. */
const SECTION_LENGTH_MS = 400
/** Default `StrainSkill` peak weighting; mania does not override it. */
const SECTION_DECAY_WEIGHT = 0.9

/** Per-column accumulator: decays almost completely between notes (jack-focused). */
const INDIVIDUAL_DECAY_BASE = 0.125
const INDIVIDUAL_BASE_VALUE = 2.0
/** Bonus when a note lands strictly inside a still-held hold in another column. */
const INDIVIDUAL_OVERLAP_MULTIPLIER = 1.25

/** Track-wide accumulator: decays much more slowly (chord/density-focused). */
const OVERALL_DECAY_BASE = 0.3
/** `holdFactor`: applied as `(1 + holdAddition) * holdFactor` when a still-held earlier hold note
 * fully covers this note's whole span (real base value is the literal `1.0`, not a named const). */
const OVERALL_HOLD_FACTOR_MULTIPLIER = 1.25

/** `Logistic(closestEndTime, midpointOffset=30, multiplier=0.27)` for near-simultaneous releases. */
const HOLD_RELEASE_MIDPOINT_MS = 30
const HOLD_RELEASE_STEEPNESS = 0.27
/**
 * Not part of the documented formula shape: a bound on how far back we look for a
 * "competing release" candidate. Beyond this window the logistic term is already
 * saturated at ~1 regardless of the exact distance, so pruning here only bounds
 * the working set for performance and does not change the resulting value.
 */
const HOLD_RELEASE_CANDIDATE_WINDOW_MS = 600

/** `starRating = Strain.DifficultyValue() * difficulty_multiplier`. */
const STRAIN_TO_STAR_RATING = 0.018

/** `8.0 * max(SR-0.15,0.05)^2.2 * max(0,5*accuracy-4) * lengthBonus`. */
const PP_STAR_OFFSET = 0.15
const PP_STAR_FLOOR = 0.05
const PP_STAR_EXPONENT = 2.2
const PP_BASE_SCALE = 8.0
const PP_ACCURACY_SCALE = 5
const PP_ACCURACY_OFFSET = 4
const PP_LENGTH_BONUS_SCALE = 0.1
const PP_LENGTH_BONUS_CAP_HITS = 1500
const PP_NO_FAIL_MULTIPLIER = 0.75
const PP_EASY_MULTIPLIER = 0.5

// ---------------------------------------------------------------------------
// Small math/geometry helpers
// ---------------------------------------------------------------------------

/** `DiffUtils.Logistic` (§5.0), `maxValue`-defaulted-to-1 overload. */
function logistic(x: number, midpointOffset: number, steepness: number, maxValue = 1): number {
  return maxValue / (1 + Math.exp(steepness * (midpointOffset - x)))
}

/** §2.7: native mania column count = `max(1, round(CS))`. */
function columnCountFromCircleSize(circleSize: number): number {
  return Math.max(1, Math.round(circleSize))
}

/** §2.7: `clamp(floor(x * columnCount / 512), 0, columnCount - 1)`. */
function columnIndexForX(x: number, columnCount: number): number {
  const raw = Math.floor((x * columnCount) / 512)
  return Math.min(Math.max(raw, 0), columnCount - 1)
}

/** DT/NC speed the track up, HT/DC slow it down; everything else leaves clock rate at 1. */
function clockRateFromMods(mods: readonly string[] | undefined): number {
  if (!mods || mods.length === 0) return 1
  const upper = new Set(mods.map((m) => m.toUpperCase()))
  if (upper.has('DT') || upper.has('NC')) return 1.5
  if (upper.has('HT') || upper.has('DC')) return 0.75
  return 1
}

// ---------------------------------------------------------------------------
// Note model
// ---------------------------------------------------------------------------

interface ManiaNote {
  time: number
  /** Equal to `time` for a plain note; the tail time for a hold note. */
  endTime: number
  column: number
  isHold: boolean
}

function noteEnd(note: ManiaNote): number {
  return note.isHold ? note.endTime : note.time
}

function buildNotes(hitObjects: readonly HitObject[], columnCount: number): ManiaNote[] {
  const notes: ManiaNote[] = []
  for (const obj of hitObjects) {
    if (obj.kind === 'circle') {
      notes.push({ time: obj.time, endTime: obj.time, column: columnIndexForX(obj.x, columnCount), isHold: false })
    } else if (obj.kind === 'maniaHold') {
      const column = columnIndexForX(obj.x, columnCount)
      notes.push({ time: obj.time, endTime: Math.max(obj.time, obj.endTime), column, isHold: true })
    }
    // Sliders/spinners are not emitted for native mania charts; ignored defensively.
  }
  notes.sort((a, b) => a.time - b.time)
  return notes
}

/**
 * §5.4.1: `MaxCombo` sums 1 per regular note, plus `1 + floor((end-start)/100)` per hold
 * (hold-tick combo). Computed from raw hit objects, independent of column assignment.
 */
function computeMaxCombo(hitObjects: readonly HitObject[]): number {
  let combo = 0
  for (const obj of hitObjects) {
    if (obj.kind === 'circle') combo += 1
    else if (obj.kind === 'maniaHold') combo += 1 + Math.floor((obj.endTime - obj.time) / 100)
  }
  return combo
}

// ---------------------------------------------------------------------------
// Strain skill (§5.4.1)
// ---------------------------------------------------------------------------

/**
 * Tracks, for the "competing release" bonus, every hold note whose start time has
 * already been reached by the scan and whose tail is still recent enough to matter.
 */
class RecentHoldWindow {
  private readonly holds: ManiaNote[]
  private pointer = 0
  private active: ManiaNote[] = []

  constructor(allNotes: readonly ManiaNote[]) {
    this.holds = allNotes.filter((n) => n.isHold)
  }

  /** Advance the window so it contains every hold started at or before `time`, minus stale ones. */
  advanceTo(time: number): readonly ManiaNote[] {
    while (this.pointer < this.holds.length && this.holds[this.pointer].time <= time) {
      this.active.push(this.holds[this.pointer])
      this.pointer++
    }
    if (this.active.length > 0) {
      this.active = this.active.filter((h) => h.endTime >= time - HOLD_RELEASE_CANDIDATE_WINDOW_MS)
    }
    return this.active
  }
}

/** Per-object strain contribution and the two evaluator "overlap" flags it depends on. */
function evaluateNote(
  note: ManiaNote,
  candidates: readonly ManiaNote[],
): { individualValue: number; overallValue: number } {
  const thisEnd = noteEnd(note)

  // IndividualStrainEvaluator: strictly held-through by another column's hold.
  const heldByOtherColumn = candidates.some(
    (h) => h !== note && h.column !== note.column && h.time < note.time && h.endTime > thisEnd,
  )
  const individualValue = INDIVIDUAL_BASE_VALUE * (heldByOtherColumn ? INDIVIDUAL_OVERLAP_MULTIPLIER : 1)

  // OverallStrainEvaluator, ported from real `OverallStrainEvaluator.EvaluateDifficultyOf`.
  // `isOverlapping` (gates whether `holdAddition` applies at all) and `holdFactor` (the 1 / 1.25
  // multiplier) are two DIFFERENT conditions over the same previous-object loop, not one shared
  // "any temporal overlap" flag:
  //   isOverlapping |= DefinitelyBigger(previous.EndTime, startTime, 1)
  //                  && DefinitelyBigger(endTime, previous.EndTime, 1)
  //                  && DefinitelyBigger(startTime, previous.StartTime, 1)
  //   if (DefinitelyBigger(previous.EndTime, endTime, 1) && DefinitelyBigger(startTime, previous.StartTime, 1))
  //       holdFactor = 1.25
  //   closestEndTime = Math.Min(closestEndTime, Math.Abs(endTime - previous.EndTime))   // over ALL previous
  // `closestEndTime`'s floor is `Math.Abs(endTime - startTime)` (this note's own length), not
  // +Infinity, and `holdAddition` is only computed (via the Logistic) when `isOverlapping` is true.
  // The final value is `(1 + holdAddition) * holdFactor` — a PRODUCT — not
  // `base * multiplier + holdAddition` as previously implemented, which silently conflated the two
  // conditions into a single "heldByAnyColumn" flag (giving `holdAddition` whenever there was any
  // overlap at all, including full coverage, and giving the 1.25 multiplier for partial overlaps
  // that real source's `holdFactor` condition would never trigger for) and produced a different
  // number whenever both a nonzero `holdAddition` and `holdFactor = 1.25` applied simultaneously.
  const DEFINITELY_BIGGER_EPS = 1
  let isOverlapping = false
  let holdFactor = 1
  let closestEndDistance = Math.abs(thisEnd - note.time)
  for (const h of candidates) {
    if (h === note) continue
    if (
      h.endTime > note.time + DEFINITELY_BIGGER_EPS &&
      thisEnd > h.endTime + DEFINITELY_BIGGER_EPS &&
      note.time > h.time + DEFINITELY_BIGGER_EPS
    ) {
      isOverlapping = true
    }
    if (h.endTime > thisEnd + DEFINITELY_BIGGER_EPS && note.time > h.time + DEFINITELY_BIGGER_EPS) {
      holdFactor = OVERALL_HOLD_FACTOR_MULTIPLIER
    }
    closestEndDistance = Math.min(closestEndDistance, Math.abs(h.endTime - thisEnd))
  }
  const holdAddition = isOverlapping ? logistic(closestEndDistance, HOLD_RELEASE_MIDPOINT_MS, HOLD_RELEASE_STEEPNESS) : 0
  const overallValue = (1 + holdAddition) * holdFactor

  return { individualValue, overallValue }
}

/**
 * Reproduces `StrainSkill`/`StrainDecaySkill`'s peak-bucketing machinery (§5.0) specialised
 * to mania's `Strain` skill: `StrainDecayBase = 1` at the top level (all decay happens inside
 * the two inner accumulators), `SkillMultiplier = 1`, 400ms sections, 0.9 decay weight.
 *
 * The first hit object never produces a `DifficultyHitObject` (no predecessor to diff
 * against), matching the shared pattern used by every ruleset's calculator (§5.1.1).
 */
async function computeStrainDifficultyValue(notes: readonly ManiaNote[], columnCount: number, clockRate: number): Promise<number> {
  if (notes.length < 2) return 0

  const individualStrains = new Array<number>(columnCount).fill(0)
  let overallStrain = 0
  let currentStrain = 0

  const holdWindow = new RecentHoldWindow(notes)

  const strainPeaks: number[] = []
  let currentSectionPeak = 0
  let currentSectionEnd = Math.ceil(notes[1].time / SECTION_LENGTH_MS) * SECTION_LENGTH_MS

  // 2026-07 main-thread-freeze fix (difficulty/chunkYield.ts): mania has only this one O(N) driving
  // loop (no per-skill multi-pass structure like osu/taiko), so a single gate covers the whole
  // `calculate()` call.
  const gate = createChunkGate()
  for (let i = 1; i < notes.length; i++) {
    const previous = notes[i - 1]
    const note = notes[i]
    const deltaTime = Math.max(0, note.time - previous.time) / clockRate

    while (note.time > currentSectionEnd) {
      strainPeaks.push(currentSectionPeak)
      currentSectionPeak = currentStrain // CalculateInitialStrain: no additional decay (StrainDecayBase=1)
      currentSectionEnd += SECTION_LENGTH_MS
    }

    const candidates = holdWindow.advanceTo(note.time)
    const { individualValue, overallValue } = evaluateNote(note, candidates)

    const individualDecay = Math.pow(INDIVIDUAL_DECAY_BASE, deltaTime / 1000)
    for (let c = 0; c < columnCount; c++) individualStrains[c] *= individualDecay
    individualStrains[note.column] += individualValue
    let highestIndividual = individualStrains[0]
    for (let c = 1; c < columnCount; c++) {
      if (individualStrains[c] > highestIndividual) highestIndividual = individualStrains[c]
    }

    overallStrain *= Math.pow(OVERALL_DECAY_BASE, deltaTime / 1000)
    overallStrain += overallValue

    // Strain.StrainValueOf effectively returns `highestIndividual + overallStrain` once the
    // base StrainDecaySkill's own (identity, since StrainDecayBase=1) decay+add is folded in.
    currentStrain = highestIndividual + overallStrain
    currentSectionPeak = Math.max(currentSectionPeak, currentStrain)
    await gate.tick()
  }
  strainPeaks.push(currentSectionPeak)

  strainPeaks.sort((a, b) => b - a)
  let difficulty = 0
  let weight = 1
  for (const peak of strainPeaks) {
    difficulty += peak * weight
    weight *= SECTION_DECAY_WEIGHT
  }
  return difficulty
}

// ---------------------------------------------------------------------------
// DifficultyCalculator
// ---------------------------------------------------------------------------

export class ManiaDifficultyCalculator implements DifficultyCalculator {
  readonly mode: RulesetId = 'mania'

  constructor(readonly version: DifficultyCalculatorVersion) {}

  async calculate(beatmap: Beatmap, mods?: string[]): Promise<ManiaDifficultyAttributes> {
    if (beatmap.general.mode !== 'mania') {
      throw new Error(`ManiaDifficultyCalculator received a non-mania beatmap (mode=${beatmap.general.mode})`)
    }

    const columnCount = columnCountFromCircleSize(beatmap.difficulty.circleSize)
    const clockRate = clockRateFromMods(mods)
    const notes = buildNotes(beatmap.hitObjects, columnCount)

    const strainValue = await computeStrainDifficultyValue(notes, columnCount, clockRate)
    const starRating = strainValue * STRAIN_TO_STAR_RATING

    return {
      mode: 'mania',
      version: this.version,
      starRating,
      maxCombo: computeMaxCombo(beatmap.hitObjects),
    }
  }
}

// ---------------------------------------------------------------------------
// PerformanceCalculator
// ---------------------------------------------------------------------------

export class ManiaPerformanceCalculator implements PerformanceCalculator {
  readonly mode: RulesetId = 'mania'

  constructor(readonly version: DifficultyCalculatorVersion) {}

  calculate(attributes: DifficultyAttributes, score: ScoreInput): number {
    // §5.4.2's `customAccuracy` is a 320-weighted rainbow-judgement figure over mania's six
    // judgement tiers (Perfect/Great/Good/Ok/Meh/Miss). The shared `ScoreInput` contract only
    // carries four generic tiers (countGreat/countOk/countMeh/countMiss, no Perfect/Good slot),
    // so it cannot represent that figure exactly — see summary for this documented gap. We use
    // the already-computed `score.accuracy` (expected to be supplied by the mania ruleset using
    // mania's own accuracy definition) as the stand-in for `customAccuracy`.
    const customAccuracy = Math.min(1, Math.max(0, score.accuracy))
    const totalHits = score.countGreat + score.countOk + score.countMeh + score.countMiss

    const starFactor = Math.max(attributes.starRating - PP_STAR_OFFSET, PP_STAR_FLOOR)
    const accuracyFactor = Math.max(0, PP_ACCURACY_SCALE * customAccuracy - PP_ACCURACY_OFFSET)
    const lengthBonus = 1 + PP_LENGTH_BONUS_SCALE * Math.min(1, totalHits / PP_LENGTH_BONUS_CAP_HITS)

    const difficultyValue = PP_BASE_SCALE * Math.pow(starFactor, PP_STAR_EXPONENT) * accuracyFactor * lengthBonus

    const mods = new Set((score.mods ?? []).map((m) => m.toUpperCase()))
    let multiplier = 1
    if (mods.has('NF')) multiplier *= PP_NO_FAIL_MULTIPLIER
    if (mods.has('EZ')) multiplier *= PP_EASY_MULTIPLIER

    return difficultyValue * multiplier
  }
}

// ---------------------------------------------------------------------------
// Registered instances — identical implementation shared by both version tags.
// ---------------------------------------------------------------------------

export const maniaDifficultyCalculatorClassic: DifficultyCalculator = new ManiaDifficultyCalculator('classic')
export const maniaDifficultyCalculatorCurrent: DifficultyCalculator = new ManiaDifficultyCalculator('current')
export const maniaPerformanceCalculatorClassic: PerformanceCalculator = new ManiaPerformanceCalculator('classic')
export const maniaPerformanceCalculatorCurrent: PerformanceCalculator = new ManiaPerformanceCalculator('current')
