// osu!taiko difficulty & performance calculator — "current" (mid-2026 rework) version.
//
// Ported (in original structure/wording, not transliterated) from the description in
// docs/ALGORITHMS.md §5.2, which itself summarizes `osu.Game.Rulesets.Taiko/Difficulty/*`
// at ppy/osu commit b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d (TaikoDifficultyCalculator.Version
// = 20260706). The doc is a narrative summary rather than a line-by-line source dump, so several
// gating/shaping constants that aren't given as exact numbers in the doc are reasonable
// approximations tuned to match the *described shape* of each curve — every such spot is called
// out in a comment starting with "APPROX:". Formulas that the doc gives as explicit numbers
// (skill multipliers, the p-norm combine, the log rescale, the pp curves) are implemented exactly
// as specified.
//
// Pipeline overview (see §5.2.1-5.2.4):
//   1. Flatten the beatmap's hittable circles (don/kat) into TaikoDifficultyHitObjects.
//   2. Build colour-pattern grouping (MonoStreak -> AlternatingMonoPattern -> RepeatingHitPattern).
//   3. Evaluate 5 skills' raw per-object difficulty (Rhythm, Reading, Colour, Stamina, mono-Stamina).
//   4. Feed each skill's raw values through a StrainSkill-style decaying peak accumulator.
//   5. Combine the 4 star-rating skills' section peaks via a nested p-norm, log-rescale to SR.
//   6. Apportion SR back across the 4 skills for display, compute ConsistencyFactor and
//      MonoStaminaFactor.
//   7. Performance: deviation/UR-based pp with a rhythm penalty and mono-stamina accuracy gate.

import type { Beatmap, HitObject, TimingPoint } from '../../beatmap/types'
import { difficultyRange } from '../../beatmap/difficultyRanges'
import type {
  DifficultyAttributes,
  DifficultyCalculator,
  DifficultyCalculatorVersion,
  PerformanceCalculator,
  ScoreInput,
  TaikoDifficultyAttributes,
} from '../types'
import { createChunkGate } from '../chunkYield'

// ---------------------------------------------------------------------------------------------
// Shared math primitives (docs/ALGORITHMS.md §5.0 `DiffUtils`)
// ---------------------------------------------------------------------------------------------

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x
}

function reverseLerp(x: number, start: number, end: number): number {
  if (end === start) return x >= end ? 1 : 0
  return clamp((x - start) / (end - start), 0, 1)
}

function smoothstep(x: number, start: number, end: number): number {
  const t = reverseLerp(x, start, end)
  return t * t * (3 - 2 * t)
}

/** Logistic(x, midpointOffset, multiplier, maxValue=1) = maxValue / (1 + e^(multiplier*(midpointOffset-x))). */
function logistic(x: number, midpointOffset: number, multiplier: number, maxValue = 1): number {
  return maxValue / (1 + Math.exp(multiplier * (midpointOffset - x)))
}

/** BellCurve(x,mean,width,mult) = mult * exp(e * -((x-mean)/width)^2) — note the literal `e *` factor from source. */
function bellCurve(x: number, mean: number, width: number, mult = 1): number {
  const z = (x - mean) / width
  return mult * Math.exp(Math.E * -(z * z))
}

/** Norm(p, ...values) = (sum |v_i|^p)^(1/p), the generalised p-norm used for skill combination. */
function pnorm(p: number, ...values: number[]): number {
  let sum = 0
  for (const v of values) sum += Math.pow(Math.abs(v), p)
  return Math.pow(sum, 1 / p)
}

/** Abramowitz-Stegun 7.1.26 approximation of the error function (max abs error ~1.5e-7). */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const a1 = 0.254829592
  const a2 = -0.284496736
  const a3 = 1.421413741
  const a4 = -1.453152027
  const a5 = 1.061405429
  const p = 0.3275911
  const t = 1 / (1 + p * ax)
  const poly = ((((a5 * t + a4) * t) + a3) * t + a2) * t + a1
  const y = 1 - poly * t * Math.exp(-ax * ax)
  return sign * y
}

/**
 * Winitzki closed-form approximation of erf^-1, ported exactly from real `DiffUtils.ErfInv`:
 * a rational (a=0.147) approximation plus a correction term for x>=0.85 ("reduces max error from
 * -0.005 to -0.00045", per the source comment) — NOT refined by any Newton-Raphson iteration.
 * The previous implementation added two Newton steps against our local `erf()` (converging toward
 * the mathematically exact inverse) and omitted the x>=0.85 correction term entirely; since taiko
 * pp leans on `erfInv` throughout the deviation/UR pipeline, that made results diverge from real
 * source's specific (slightly-off-from-exact) approximation rather than reproducing it bit-for-bit.
 */
function erfInv(x: number): number {
  if (x <= -1) return -Infinity
  if (x >= 1) return Infinity
  if (x === 0) return 0

  const a = 0.147
  const sgn = Math.sign(x)
  const ax = Math.abs(x)

  const ln = Math.log(1 - ax * ax)
  const t1 = 2 / (Math.PI * a) + ln / 2
  const t2 = ln / a
  const baseApprox = Math.sqrt(t1 * t1 - t2) - t1

  const c = ax >= 0.85 ? Math.pow((ax - 0.85) / 0.293, 8) : 0
  return sgn * (Math.sqrt(baseApprox) + c)
}

// ---------------------------------------------------------------------------------------------
// Mods -> clock rate / difficulty-setting adjustments
//
// The shared ScoreInput/calculate() mod list is a plain string[] (e.g. "DT","HR","HD"). This
// module implements only the subset of mod behaviour that feeds the taiko difficulty/pp maths;
// it is not a general mod-application engine (that lives in modes/taiko, out of this file's scope).
// ---------------------------------------------------------------------------------------------

interface ModAdjustments {
  clockRate: number
  odMultiplier: number
  hidden: boolean
  flashlight: boolean
}

function resolveMods(mods: string[] | undefined): ModAdjustments {
  const set = new Set((mods ?? []).map((m) => m.toUpperCase()))
  let clockRate = 1
  if (set.has('DT') || set.has('NC')) clockRate = 1.5
  else if (set.has('HT') || set.has('DC')) clockRate = 0.75

  let odMultiplier = 1
  if (set.has('HR')) odMultiplier = 1.4
  else if (set.has('EZ')) odMultiplier = 0.5

  return {
    clockRate,
    odMultiplier,
    hidden: set.has('HD'),
    flashlight: set.has('FL'),
  }
}

// ---------------------------------------------------------------------------------------------
// Preprocessing: flatten hittable circles into TaikoDifficultyHitObjects
// ---------------------------------------------------------------------------------------------

type HitType = 'don' | 'kat'

export interface TaikoDifficultyHitObject {
  index: number
  startTime: number // ms, clock-rate adjusted
  hitType: HitType
  deltaTime: number // ms since previous circle (any colour), clock-rate adjusted, floor 1ms
  rhythmRatio: number // deltaTime / previous deltaTime, 1 for the first two objects (no ratio defined)
  effectiveBPM: number // APPROX: scroll-speed-adjusted BPM used by the Reading evaluator
  density: number // expectedDeltaTime/DeltaTime — verified exact formula against ReadingEvaluator.cs; NOT clamped to [0,1]
}

/** Advances a pointer through a beatmap's timing points to answer "current beatLength / SV at time T". */
class TimingLookup {
  private readonly points: TimingPoint[]
  private idx = 0
  private beatLength = 500 // fallback: 120 BPM
  private sv = 1

  constructor(points: TimingPoint[]) {
    this.points = [...points].sort((a, b) => a.time - b.time)
  }

  at(time: number): { beatLength: number; sv: number } {
    while (this.idx < this.points.length && this.points[this.idx].time <= time) {
      const tp = this.points[this.idx]
      if (tp.uninherited) this.beatLength = tp.beatLength
      this.sv = tp.sliderVelocityMultiplier
      this.idx++
    }
    return { beatLength: this.beatLength, sv: this.sv }
  }
}

export function buildDifficultyHitObjects(beatmap: Beatmap, clockRate: number): TaikoDifficultyHitObject[] {
  const circles = (beatmap.hitObjects as HitObject[])
    .filter((h): h is Extract<HitObject, { kind: 'circle' }> => h.kind === 'circle')
    .sort((a, b) => a.time - b.time)

  const timing = new TimingLookup(beatmap.timingPoints)
  const sliderMultiplier = beatmap.difficulty.sliderMultiplier || 1.4

  const result: TaikoDifficultyHitObject[] = []
  let previousDeltaTime = 0

  // Verified against real `TaikoDifficultyCalculator.CreateDifficultyHitObjects`: the loop is
  // `for (int i = 2; i < beatmap.HitObjects.Count; i++)` — the first two hit objects of the whole
  // beatmap never get a `TaikoDifficultyHitObject` and don't participate in any skill evaluation.
  // `circles[i-1]` is still used as the DeltaTime reference for the first produced object (i=2),
  // exactly as real `TaikoDifficultyHitObject`'s base-class DeltaTime is derived from `lastObject`
  // (`beatmap.HitObjects[i-1]`) regardless of whether that earlier object itself got an entry.
  for (let i = 2; i < circles.length; i++) {
    const circle = circles[i]
    const startTime = circle.time / clockRate
    const hitType: HitType = circle.hitSound.whistle || circle.hitSound.clap ? 'kat' : 'don'

    const rawDeltaTime = (circle.time - circles[i - 1].time) / clockRate
    const deltaTime = Math.max(rawDeltaTime, 1)

    const rhythmRatio = previousDeltaTime <= 0 ? 1 : clamp(deltaTime / previousDeltaTime, 0.1, 10)

    // APPROX: EffectiveBPM = underlying BPM * current SV multiplier * beatmap slider multiplier.
    // The doc names this quantity but does not spell out the exact composition; this reproduces
    // "faster scroll speed -> higher effective BPM" using the documented inputs (BPM, SV).
    const { beatLength, sv } = timing.at(circle.time)
    const bpm = beatLength > 0 ? 60000 / beatLength : 120
    const effectiveBPM = bpm * sv * sliderMultiplier

    // density = expectedDeltaTime / DeltaTime, verified exactly against real ReadingEvaluator.cs
    // (`expectedDeltaTime = 21000.0 / effectiveBPM`) — the 21000 constant, and the fact that this
    // ratio is NOT itself clamped to [0,1] (the downstream Logistic call bounds it instead), are
    // both taken directly from source rather than reconstructed from the doc's paraphrase.
    const expectedDeltaTime = effectiveBPM > 0 ? 21000 / effectiveBPM : deltaTime
    const density = expectedDeltaTime / Math.max(1, deltaTime)

    result.push({
      index: result.length,
      startTime,
      hitType,
      deltaTime,
      rhythmRatio,
      effectiveBPM,
      density,
    })

    previousDeltaTime = deltaTime
  }

  return result
}

// ---------------------------------------------------------------------------------------------
// Colour grouping: MonoStreak -> AlternatingMonoPattern -> RepeatingHitPattern
// ---------------------------------------------------------------------------------------------

interface MonoStreak {
  startIndex: number // index into the TaikoDifficultyHitObject array
  length: number
  hitType: HitType
}

interface AlternatingPattern {
  streakIndices: number[] // indices into the monoStreaks array
}

interface RepeatingPattern {
  patternIndices: number[] // indices into the alternatingPatterns array
}

interface ColourData {
  monoStreaks: MonoStreak[]
  alternating: AlternatingPattern[]
  repeating: RepeatingPattern[]
  /** For each object: which mono streak it belongs to, and its 0-based position within that streak. */
  streakOf: number[]
  localMonoIndex: number[]
  /** Parallel to `repeating`: distance (in # of repeating-pattern groups) since a group of the
   * same "shape" (alternating-pattern streak-count) last occurred — our proxy for real
   * `RepeatingHitPatterns.RepetitionInterval` (see `repeatingPatternFactor`). */
  repetitionInterval: number[]
}

async function buildColourData(objects: TaikoDifficultyHitObject[]): Promise<ColourData> {
  const monoStreaks: MonoStreak[] = []
  const streakOf: number[] = new Array(objects.length).fill(-1)
  const localMonoIndex: number[] = new Array(objects.length).fill(0)

  const gate = createChunkGate()
  for (let i = 0; i < objects.length; i++) {
    const prev = monoStreaks[monoStreaks.length - 1]
    if (!prev || prev.hitType !== objects[i].hitType) {
      monoStreaks.push({ startIndex: i, length: 1, hitType: objects[i].hitType })
    } else {
      prev.length++
    }
    streakOf[i] = monoStreaks.length - 1
    localMonoIndex[i] = monoStreaks[monoStreaks.length - 1].length - 1
    await gate.tick()
  }

  // AlternatingMonoPattern: consecutive mono streaks of equal length (e.g. d-d-k-k-d-d all length 2).
  const alternating: AlternatingPattern[] = []
  for (let i = 0; i < monoStreaks.length; i++) {
    const last = alternating[alternating.length - 1]
    if (last && monoStreaks[last.streakIndices[0]].length === monoStreaks[i].length) {
      last.streakIndices.push(i)
    } else {
      alternating.push({ streakIndices: [i] })
    }
  }

  // RepeatingHitPattern: consecutive alternating patterns with the same streak-count "shape".
  const repeating: RepeatingPattern[] = []
  for (let i = 0; i < alternating.length; i++) {
    const last = repeating[repeating.length - 1]
    if (last && alternating[last.patternIndices[0]].streakIndices.length === alternating[i].streakIndices.length) {
      last.patternIndices.push(i)
    } else {
      repeating.push({ patternIndices: [i] })
    }
  }

  // repetitionInterval[i] = how many repeating-pattern groups ago a group of the same "shape"
  // (streakIndices.length) last occurred; a shape seen for the first time gets a large interval
  // (repeating.length), matching the intent that "never repeated before" should read as maximally
  // novel/hard, not as interval=0 (which `repeatingPatternFactor` would read as "just repeated,
  // trivially easy" — the opposite of intended).
  const repetitionInterval: number[] = new Array(repeating.length).fill(0)
  const lastGroupIndexForShape = new Map<number, number>()
  for (let i = 0; i < repeating.length; i++) {
    const shape = alternating[repeating[i].patternIndices[0]].streakIndices.length
    const prev = lastGroupIndexForShape.get(shape)
    repetitionInterval[i] = prev === undefined ? repeating.length : i - prev
    lastGroupIndexForShape.set(shape, i)
  }

  return { monoStreaks, alternating, repeating, streakOf, localMonoIndex, repetitionInterval }
}

/**
 * S-curve: high (near 1) for small repeat-depth, decaying toward 0 as the structure repeats more.
 * Verified exact against real `ColourEvaluator.evaluateMonoStreakDifficulty`/
 * `evaluateAlternatingMonoPatternDifficulty`, which both use `DiffUtils.Logistic(exponent: e*index - 2e)`
 * — equivalent to our (x, midpointOffset, multiplier) form with midpointOffset=2, multiplier=-e.
 * (Previously an unverified guess of multiplier=-1.2, i.e. a ~2.3x softer/shallower curve than real.)
 */
function repeatDepthFactor(index: number): number {
  return logistic(index, 2, -Math.E)
}

/**
 * Real `evaluateRepeatingHitPatternsDifficulty` = `2 * (1 - Logistic(exponent: e*interval - 2e))` —
 * note the OPPOSITE direction from `repeatDepthFactor`: this *increases* toward 2 as `interval`
 * grows (a pattern shape that hasn't repeated in a while is *more* novel/harder), where `interval`
 * is `RepeatingHitPatterns.RepetitionInterval` — how long since an identical pattern shape last
 * occurred. APPROX: we don't have the source for how RepetitionInterval itself is computed (it's
 * defined in a Preprocessing class not fetched for this audit); the caller passes
 * `colour.repetitionInterval` (see `buildColourData`) — a same-shape-group distance we compute
 * ourselves — as a stand-in. This at least gets the *direction* and *scale* right (a
 * never-before-seen shape reads as maximally novel, not as "just repeated"), which an earlier
 * version of this proxy (reusing `altDepth`, in-group position) got backwards for the common
 * first-occurrence case.
 */
function repeatingPatternFactor(intervalProxy: number): number {
  return 2 * (1 - logistic(intervalProxy, 2, -Math.E))
}

function consistentRatioPenalty(objects: TaikoDifficultyHitObject[], index: number): number {
  // APPROX: penalize colour difficulty when the last few rhythm ratios have been ~1 (predictable).
  const lookback = 4
  const from = Math.max(1, index - lookback + 1)
  let variance = 0
  let count = 0
  for (let i = from; i <= index; i++) {
    const d = objects[i].rhythmRatio - 1
    variance += d * d
    count++
  }
  if (count === 0) return 1
  const consistency = 1 - clamp(Math.sqrt(variance / count) * 2, 0, 1) // 1 = perfectly consistent
  return 1 - 0.5 * consistency
}

/**
 * Verified against real `ColourEvaluator.EvaluateDifficultyOf`: the three grouping levels'
 * contributions are ADDED at the top level (each only when the current object is that grouping's
 * *first* object), not multiplied together as a single nested product — a mono-streak-start note
 * that also happens to start its alternating pattern and repeating pattern gets all three summed.
 * Each level's own value nests the next level in multiplicatively (mono = monoLogistic *
 * altValue * 0.5 — the trailing `*0.5` is a real, previously-unmodelled scalar; alt = altLogistic
 * * repeatingValue), which is preserved here even though only the *sum* of applicable levels is
 * stored per object.
 */
async function evaluateColourDifficulty(objects: TaikoDifficultyHitObject[], colour: ColourData): Promise<number[]> {
  const values = new Array(objects.length).fill(0)

  const gate = createChunkGate()
  for (let streakIdx = 0; streakIdx < colour.monoStreaks.length; streakIdx++) {
    const streak = colour.monoStreaks[streakIdx]
    const firstObjectIndex = streak.startIndex

    // Find this streak's position within its alternating pattern, and that pattern's position
    // within its repeating pattern.
    const altPatternIdx = colour.alternating.findIndex((p) => p.streakIndices.includes(streakIdx))
    const altPattern = colour.alternating[altPatternIdx]
    const monoDepth = altPattern ? altPattern.streakIndices.indexOf(streakIdx) : 0

    const repPatternIdx = colour.repeating.findIndex((p) => p.patternIndices.includes(altPatternIdx))
    const repPattern = colour.repeating[repPatternIdx]
    const altDepth = repPattern ? repPattern.patternIndices.indexOf(altPatternIdx) : 0

    const repetitionInterval = repPatternIdx >= 0 ? colour.repetitionInterval[repPatternIdx] : 0
    const repeatingValue = repeatingPatternFactor(repetitionInterval)
    const altValue = repeatDepthFactor(altDepth) * repeatingValue
    const monoValue = repeatDepthFactor(monoDepth) * altValue * 0.5

    let difficulty = monoValue // this note always starts its mono streak, by loop construction
    if (monoDepth === 0) difficulty += altValue // ...and also starts its alternating pattern
    if (monoDepth === 0 && altDepth === 0) difficulty += repeatingValue // ...and its repeating pattern

    values[firstObjectIndex] = difficulty * consistentRatioPenalty(objects, firstObjectIndex)
    await gate.tick()
  }

  return values
}

// ---------------------------------------------------------------------------------------------
// Evaluators
// ---------------------------------------------------------------------------------------------

/**
 * Real `RhythmEvaluator.ratioDifficulty(ratio, terms=8)`, verified exact against source — this
 * replaces the previous unverified `1 - avg(cos^4)` + ad-hoc bell-curve-bonus reconstruction.
 * Note this can be legitimately 0 for many "simple" ratios (the `terms/(1+ratio)` term and the
 * cos^4 penalty sum cancel out before the final `max(difficulty, 0)` clamp for e.g. ratio=1, 1.5, 2).
 */
function ratioDifficultyOf(ratio: number, terms = 8): number {
  if (!Number.isFinite(ratio)) ratio = 0
  let difficulty = 0
  for (let d = 1; d <= terms; d++) {
    difficulty += -Math.pow(Math.cos(d * Math.PI * ratio), 4)
  }
  difficulty += terms / (1 + ratio)
  difficulty += bellCurve(ratio, 1, 0.5) - bellCurve(ratio, 1, 0.3)
  difficulty = Math.max(difficulty, 0)
  return difficulty / Math.sqrt(terms)
}

// ---------------------------------------------------------------------------------------------
// Rhythm grouping: `SameRhythmHitObjectGrouping` -> `SamePatternsGroupedHitObjects`
// (ppy/osu `TaikoRhythmDifficultyPreprocessor` + `IntervalGroupingUtils` + `DeltaTimeNormaliser`).
// ---------------------------------------------------------------------------------------------

const GROUP_MARGIN_OF_ERROR = 5.0

function almostEquals(a: number, b: number, margin = GROUP_MARGIN_OF_ERROR): boolean {
  return Math.abs(a - b) <= margin
}

/**
 * Direct port of `IntervalGroupingUtils.GroupByInterval`/`createNextGroup`: walks a sequence of
 * `n` items (addressed only via `intervalOf(index)`) and splits it into contiguous runs of "same
 * interval" items. Deliberately preserves the documented quirks: the first two items of a run are
 * never compared against each other, an item whose interval *increased* past the tolerance is
 * still absorbed into the outgoing run, and the trailing pair-of-the-whole-list check uses the
 * absolute last two items (`n-1`/`n-2`), not ones relative to the current run.
 */
function groupByInterval(n: number, intervalOf: (index: number) => number): { start: number; end: number }[] {
  const groups: { start: number; end: number }[] = []
  let i = 0
  while (i < n) {
    const { end, next } = createNextGroup(n, i, intervalOf)
    groups.push({ start: i, end })
    i = next
  }
  return groups
}

/** One call of `createNextGroup`: returns the last index absorbed into the group and the index
 * the next group should start at. Note the early-return paths (mismatch found, with or without
 * absorbing the next element) must skip the trailing whole-list check entirely — only a loop that
 * runs to completion without finding a mismatch reaches it. */
function createNextGroup(
  n: number,
  start: number,
  intervalOf: (index: number) => number,
): { end: number; next: number } {
  let last = start
  let i = start + 1

  for (; i < n - 1; i++) {
    if (!almostEquals(intervalOf(i), intervalOf(i + 1))) {
      if (intervalOf(i + 1) > intervalOf(i) + GROUP_MARGIN_OF_ERROR) {
        last = i
        i++
      }
      return { end: last, next: i }
    }
    last = i
  }

  if (n > 2 && i < n && almostEquals(intervalOf(n - 1), intervalOf(n - 2))) {
    last = i
    i++
  }

  return { end: last, next: i }
}

interface RhythmGroup {
  startIndex: number // first object index (into the flat `objects` array) in this group
  endIndex: number // last object index (inclusive)
  length: number
  startTime: number
  duration: number
  hitObjectInterval: number | null // normalised modal delta between this group's objects
  hitObjectIntervalRatio: number
  interval: number // gap from the previous group's startTime; Infinity for the first group
  previousGroupIndex: number // -1 if none
}

/** Port of `DeltaTimeNormaliser.Normalise`, scoped to one group's own delta-time values. */
function normaliseDeltaTimes(deltaTimes: number[], marginOfError = GROUP_MARGIN_OF_ERROR): Map<number, number> {
  const distinct = Array.from(new Set(deltaTimes)).sort((a, b) => a - b)
  const sets: number[][] = []
  let current: number[] | null = null
  for (const value of distinct) {
    if (current && Math.abs(value - current[0]) <= marginOfError) {
      current.push(value)
      continue
    }
    current = [value]
    sets.push(current)
  }

  const medianLookup = new Map<number, number>()
  for (const set of sets) {
    set.sort((a, b) => a - b)
    const mid = Math.floor(set.length / 2)
    const median = set.length % 2 === 1 ? set[mid] : (set[mid - 1] + set[mid]) / 2
    for (const v of set) medianLookup.set(v, median)
  }
  return medianLookup
}

function buildRhythmGroups(objects: TaikoDifficultyHitObject[]): RhythmGroup[] {
  const ranges = groupByInterval(objects.length, (i) => objects[i].deltaTime)
  const groups: RhythmGroup[] = []

  for (const { start, end } of ranges) {
    const length = end - start + 1
    const startTime = objects[start].startTime
    const duration = objects[end].startTime - startTime

    const previousGroupIndex = groups.length - 1
    const previous = previousGroupIndex >= 0 ? groups[previousGroupIndex] : null

    const memberDeltaTimes: number[] = []
    for (let k = start; k <= end; k++) memberDeltaTimes.push(objects[k].deltaTime)
    const medianLookup = normaliseDeltaTimes(memberDeltaTimes)

    let hitObjectInterval: number | null = null
    if (length > 1) {
      const firstNormalised = medianLookup.get(objects[start + 1].deltaTime) ?? objects[start + 1].deltaTime
      const modalDelta = Math.round(firstNormalised)
      hitObjectInterval =
        previous?.hitObjectInterval != null && Math.abs(modalDelta - previous.hitObjectInterval) <= GROUP_MARGIN_OF_ERROR
          ? previous.hitObjectInterval
          : modalDelta
    }

    const hitObjectIntervalRatio =
      previous?.hitObjectInterval != null && hitObjectInterval != null
        ? hitObjectInterval / previous.hitObjectInterval
        : 1.0

    let interval: number
    if (!previous) interval = Infinity
    else interval = Math.abs(startTime - previous.startTime) <= GROUP_MARGIN_OF_ERROR ? 0 : startTime - previous.startTime

    groups.push({
      startIndex: start,
      endIndex: end,
      length,
      startTime,
      duration,
      hitObjectInterval,
      hitObjectIntervalRatio,
      interval,
      previousGroupIndex,
    })
  }

  return groups
}

interface PatternGroup {
  firstGroupIndex: number // first rhythm-group index (into `rhythmGroups`) belonging to this pattern
  lastGroupIndex: number // last rhythm-group index (inclusive)
  groupInterval: number
  intervalRatio: number
}

function buildPatternGroups(rhythmGroups: RhythmGroup[]): PatternGroup[] {
  const ranges = groupByInterval(rhythmGroups.length, (i) => rhythmGroups[i].interval)
  const patterns: PatternGroup[] = []

  for (const { start, end } of ranges) {
    // `GroupInterval => Groups.Count > 1 ? Groups[1].Interval : Groups[0].Interval`
    const secondGroupIndex = end > start ? start + 1 : start
    const groupInterval = rhythmGroups[secondGroupIndex].interval
    const previous = patterns[patterns.length - 1]
    const intervalRatio = previous ? groupInterval / previous.groupInterval : 1.0
    patterns.push({ firstGroupIndex: start, lastGroupIndex: end, groupInterval, intervalRatio })
  }

  return patterns
}

/** `RhythmEvaluator.repeatedIntervalPenalty`: penalises rhythm groups whose interval matches one
 * from a fixed lookback window of previous groups (a "no surprises here" signal). */
function repeatedIntervalPenalty(groups: RhythmGroup[], groupIndex: number, hitWindow: number, threshold = 0.1): number {
  const group = groups[groupIndex]

  const sameInterval = (intervalCount: number): number => {
    const collected: (number | null)[] = []
    let idx = groupIndex
    for (let i = 0; i < intervalCount && idx >= 0; i++) {
      collected.push(groups[idx].hitObjectInterval)
      idx = groups[idx].previousGroupIndex
    }
    const intervals = collected.filter((v): v is number => v != null)
    if (intervals.length < intervalCount) return 1.0

    for (let a = 0; a < intervals.length; a++) {
      for (let b = a + 1; b < intervals.length; b++) {
        const ratio = intervals[a] / intervals[b]
        if (Math.abs(1 - ratio) <= threshold) return 0.8
      }
    }
    return 1.0
  }

  const longIntervalPenalty = sameInterval(3)
  const shortIntervalPenalty = group.length < 6 ? sameInterval(4) : 1.0
  const durationPenalty = Math.max(1 - (group.duration * 2) / hitWindow, 0.5)

  return Math.min(longIntervalPenalty, shortIntervalPenalty) * durationPenalty
}

/** `RhythmEvaluator.longGapPenalty`. */
function longGapPenalty(objects: TaikoDifficultyHitObject[], groups: RhythmGroup[], previousGroupIndex: number): number {
  if (previousGroupIndex < 0) return 1.0

  const previous = groups[previousGroupIndex]
  const gapInterval = objects[previous.startIndex].deltaTime
  const rhythmInterval = previous.hitObjectInterval ?? gapInterval
  const rhythmLength = previous.length

  const gapRatio = gapInterval / Math.max(rhythmInterval, 1)
  const gapFactor = logistic(gapRatio, 1.75, 20)
  const lengthFactor = reverseLerp(rhythmLength, 8, 2)

  return 1.0 - 0.75 * gapFactor * lengthFactor
}

/** `RhythmEvaluator.evaluateDifficultyOf` (the `SameRhythmHitObjectGrouping` half). */
function sameRhythmGroupDifficulty(groups: RhythmGroup[], groupIndex: number, hitWindow: number): number {
  const group = groups[groupIndex]
  let intervalDifficulty = ratioDifficultyOf(group.hitObjectIntervalRatio)
  const previous = group.previousGroupIndex >= 0 ? groups[group.previousGroupIndex] : null

  intervalDifficulty *= repeatedIntervalPenalty(groups, groupIndex, hitWindow)

  if (previous?.hitObjectInterval != null && group.length > 1) {
    const expectedDurationFromPrevious = previous.hitObjectInterval * group.length
    const durationDifference = group.duration - expectedDurationFromPrevious
    if (durationDifference > 0) {
      intervalDifficulty *= logistic(durationDifference / hitWindow, 0.35, 2, 1)
    }
  }

  // Penalise patterns that can be hit within a single hit window.
  intervalDifficulty *= logistic(group.duration / hitWindow, 0.3, 2, 1)

  return Math.pow(intervalDifficulty, 0.75)
}

/**
 * `RhythmEvaluator.EvaluateDifficultyOf`, verified exact against source: only the *first* object of
 * each `SameRhythmHitObjectGrouping` (a run of objects with no interval change) scores anything —
 * every other object in the run gets 0. That first object's difficulty is
 * `max(10x its group's own interval-ratio difficulty, 1.15x its enclosing same-interval-run-of-
 * groups' ratio difficulty) * repeatedIntervalPenalty * longGapPenalty` (not the previous flat
 * per-object heuristic that scored every note independently).
 */
export async function evaluateRhythm(objects: TaikoDifficultyHitObject[], greatHitWindow: number, staminaRaw: number[]): Promise<number[]> {
  const values = new Array(objects.length).fill(0)
  if (objects.length === 0) return values

  const rhythmGroups = buildRhythmGroups(objects)
  const patternGroups = buildPatternGroups(rhythmGroups)

  const rhythmGroupOf = new Array<number>(objects.length).fill(-1)
  rhythmGroups.forEach((g, gi) => {
    for (let k = g.startIndex; k <= g.endIndex; k++) rhythmGroupOf[k] = gi
  })

  const patternGroupOf = new Array<number>(rhythmGroups.length).fill(-1)
  patternGroups.forEach((pg, pi) => {
    for (let gi = pg.firstGroupIndex; gi <= pg.lastGroupIndex; gi++) patternGroupOf[gi] = pi
  })

  const gate = createChunkGate()
  for (let i = 0; i < objects.length; i++) {
    const gi = rhythmGroupOf[i]
    const group = rhythmGroups[gi]
    if (group.startIndex !== i) { await gate.tick(); continue } // only the first object of a same-rhythm group scores

    const sameRhythm = 10.0 * sameRhythmGroupDifficulty(rhythmGroups, gi, greatHitWindow)
    const intervalPenalty = repeatedIntervalPenalty(rhythmGroups, gi, greatHitWindow)
    const gapPenalty = longGapPenalty(objects, rhythmGroups, group.previousGroupIndex)

    const pi = patternGroupOf[gi]
    const pattern = patternGroups[pi]
    const samePattern = pattern.firstGroupIndex === gi ? 1.15 * ratioDifficultyOf(pattern.intervalRatio) : 0

    const difficulty = Math.max(sameRhythm, samePattern) * intervalPenalty * gapPenalty

    // Gated by a logistic function of "stamina difficulty minus 0.5" (per-object raw stamina value
    // used here as a stand-in for the doc's "stamina difficulty"). Constants verified exact against
    // real `Rhythm.StrainValueOf`: `Logistic(staminaDifficulty, 1/15.0, 50.0)`.
    const staminaGate = logistic(staminaRaw[i] - 0.5, 1 / 15, 50)

    values[i] = difficulty * staminaGate
    await gate.tick()
  }

  return values
}

/**
 * ReadingEvaluator, verified exact against real `ReadingEvaluator.EvaluateDifficultyOf`: two
 * logistic "velocity bumps" (mid-velocity centred at 420 effective BPM, high-velocity centred at
 * 560 but shifted/dampened by a density penalty), replacing the previously-guessed logistic
 * widths (0.02) and high-centre dampening (600 - 40*density) with the real ranges/constants.
 */
async function evaluateReading(objects: TaikoDifficultyHitObject[], colour: ColourData): Promise<number[]> {
  const values = new Array(objects.length).fill(0)

  const midCentre = 420, midRange = 120 // VelocityRange(360, 480)
  const highCentreBase = 560, highRange = 160 // VelocityRange(480, 640)

  const gate = createChunkGate()
  for (let i = 0; i < objects.length; i++) {
    const effectiveBPM = Math.max(1, objects[i].effectiveBPM)
    const objectDensity = objects[i].density

    const midVelocityDifficulty = 0.5 * logistic(effectiveBPM, midCentre, 1 / (midRange / 10))

    const densityPenalty = logistic(objectDensity, 0.925, 15)
    const highVelocityDifficulty = (1 - 0.33 * densityPenalty) *
      logistic(effectiveBPM, highCentreBase + 8 * densityPenalty, (1 + 0.5 * densityPenalty) / (highRange / 10))

    let value = midVelocityDifficulty + highVelocityDifficulty

    // The real `Reading` skill applies this attenuation to the *accumulated strain* inside a
    // two-layer EMA (`currentStrain *= Logistic(index,4,-1/25,0.5)+0.5` before decay+add), which
    // this module approximates with a per-object multiplicative attenuation of the same shape
    // instead of reimplementing the nested EMA (documented simplification).
    const localIndex = colour.localMonoIndex[i]
    const monoAttenuation = logistic(localIndex, 4, -1 / 25, 0.5) + 0.5
    value *= monoAttenuation

    values[i] = value
    await gate.tick()
  }

  return values
}

interface StaminaContext {
  prevMonoDelta: (number | null)[]
  prevAnyDelta: (number | null)[]
  availableFingers: number[]
}

async function buildStaminaContext(objects: TaikoDifficultyHitObject[], colour: ColourData): Promise<StaminaContext> {
  const prevMonoDelta: (number | null)[] = new Array(objects.length).fill(null)
  const prevAnyDelta: (number | null)[] = new Array(objects.length).fill(null)
  const availableFingers: number[] = new Array(objects.length).fill(8)
  const lastOfType: Partial<Record<HitType, number>> = {}

  const gate = createChunkGate()
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i]
    const lastSame = lastOfType[obj.hitType]
    if (lastSame !== undefined) prevMonoDelta[i] = obj.startTime - objects[lastSame].startTime
    if (i > 0) prevAnyDelta[i] = obj.startTime - objects[i - 1].startTime
    lastOfType[obj.hitType] = i

    // "grants 2 fingers ... consecutive same-colour taps within 300ms of a colour change ...
    // vs 8 fingers otherwise" — modelled as: early in a mono streak (still close to the last
    // colour switch) => 2 fingers (harder); well into a long streak => 8 fingers (easier).
    const streak = colour.monoStreaks[colour.streakOf[i]]
    const timeSinceStreakStart = obj.startTime - objects[streak.startIndex].startTime
    availableFingers[i] = timeSinceStreakStart < 300 ? 2 : 8
    await gate.tick()
  }

  return { prevMonoDelta, prevAnyDelta, availableFingers }
}

function speedBonus(interval: number): number {
  return 20 / Math.max(interval, 1)
}

async function evaluateStamina(objects: TaikoDifficultyHitObject[], ctx: StaminaContext, singleColour: boolean): Promise<number[]> {
  const values = new Array(objects.length).fill(0)

  const gate = createChunkGate()
  for (let i = 0; i < objects.length; i++) {
    const mono = ctx.prevMonoDelta[i]
    if (mono === null) {
      values[i] = 0
      await gate.tick()
      continue
    }

    const fingers = ctx.availableFingers[i]
    const effInterval = mono * (fingers / 2)

    let value = 0.5 + speedBonus(effInterval)

    if (!singleColour) {
      const any = ctx.prevAnyDelta[i]
      if (any !== null) value += 0.5 * speedBonus(any)
    }
    // Mono-isolated variant's "extra logistic damping once mono-streak index > 10" is applied
    // afterwards in applyMonoStaminaDamping (needs colour grouping, not available in this loop).

    values[i] = value
    await gate.tick()
  }

  return values
}

function applyMonoStaminaDamping(values: number[], colour: ColourData): void {
  for (let i = 0; i < values.length; i++) {
    const localIndex = colour.localMonoIndex[i]
    const damp = 1 - 0.5 * smoothstep(localIndex, 10, 30)
    values[i] *= damp
  }
}

// ---------------------------------------------------------------------------------------------
// StrainSkill: decaying strain accumulator with 400ms section peaks (docs/ALGORITHMS.md §5.0)
// ---------------------------------------------------------------------------------------------

export class StrainSkill {
  private static readonly SECTION_LENGTH = 400
  private static readonly DECAY_WEIGHT = 0.9

  private currentStrain = 0
  private currentSectionPeak = 0
  private currentSectionEnd = 0
  private started = false
  private previousStartTime = 0
  private readonly peaks: number[] = []
  readonly objectStrains: number[] = []

  constructor(private readonly decayBase: number, private readonly multiplier: number) {}

  private decay(ms: number): number {
    return Math.pow(this.decayBase, ms / 1000)
  }

  process(startTime: number, deltaTime: number, rawDifficulty: number): number {
    if (!this.started) {
      this.currentSectionEnd = Math.ceil(startTime / StrainSkill.SECTION_LENGTH) * StrainSkill.SECTION_LENGTH
      this.started = true
    } else {
      while (startTime > this.currentSectionEnd) {
        this.peaks.push(this.currentSectionPeak)
        this.currentSectionPeak = this.currentStrain * this.decay(this.currentSectionEnd - this.previousStartTime)
        this.currentSectionEnd += StrainSkill.SECTION_LENGTH
      }
    }

    this.currentStrain *= this.decay(deltaTime)
    this.currentStrain += rawDifficulty * this.multiplier
    this.currentSectionPeak = Math.max(this.currentSectionPeak, this.currentStrain)
    this.previousStartTime = startTime
    this.objectStrains.push(this.currentStrain)
    return this.currentStrain
  }

  finish(): void {
    if (this.started) this.peaks.push(this.currentSectionPeak)
  }

  sectionPeaks(): readonly number[] {
    return this.peaks
  }

  difficultyValue(): number {
    const sorted = this.peaks.filter((p) => p > 0).sort((a, b) => b - a)
    let difficulty = 0
    let weight = 1
    for (const p of sorted) {
      difficulty += p * weight
      weight *= StrainSkill.DECAY_WEIGHT
    }
    return difficulty
  }

  /**
   * Verified against the generic `StrainSkill.CountTopWeightedStrains` base-class formula
   * (docs/ALGORITHMS.md §5.1.4, and confirmed structurally identical for taiko): `consistentTop =
   * DifficultyValue() * (1 - DecayWeight)`, NOT `max(objectStrain)/10` as previously implemented.
   * The two coincide only when a single peak dominates; for long, consistently-hard maps
   * `DifficultyValue()` is itself a ~10x-geometric-sum of many similar peaks, so the old formula
   * undercounted `consistentTop` by up to ~10x — inflating this count (and the length bonus it
   * feeds) for exactly the maps it was meant to reward more conservatively.
   */
  countTopWeightedStrains(): number {
    if (this.objectStrains.length === 0) return 0
    const consistentTop = this.difficultyValue() * (1 - StrainSkill.DECAY_WEIGHT)
    if (consistentTop <= 0) return this.objectStrains.length
    let sum = 0
    for (const s of this.objectStrains) {
      sum += 1.1 / (1 + Math.exp(-10 * (s / consistentTop - 0.88)))
    }
    return sum
  }
}

// ---------------------------------------------------------------------------------------------
// Skill combination constants (docs/ALGORITHMS.md §5.2.1 / §5.2.3)
// ---------------------------------------------------------------------------------------------

const DIFFICULTY_MULTIPLIER = 0.084375
const X_RHYTHM = 0.77
const X_READING = 0.1
const X_COLOUR = 0.375
const X_STAMINA = 0.445

const RHYTHM_DECAY = 0.4
const READING_DECAY = 0.4
const COLOUR_DECAY = 0.8
const STAMINA_DECAY = 0.4

const RHYTHM_SKILL_MULTIPLIER = 1.0
const READING_SKILL_MULTIPLIER = 1.0
const COLOUR_SKILL_MULTIPLIER = 0.12
const STAMINA_SKILL_MULTIPLIER = 1.1

// ---------------------------------------------------------------------------------------------
// Extended attribute shape: carries internal fields the PerformanceCalculator needs
// (great hit window, ConsistencyFactor, MonoStaminaFactor) that aren't part of the shared,
// already-fixed TaikoDifficultyAttributes contract. Structurally compatible with it (superset),
// so it can be returned wherever a TaikoDifficultyAttributes/DifficultyAttributes is expected.
// ---------------------------------------------------------------------------------------------

export interface TaikoDifficultyAttributesCurrent extends TaikoDifficultyAttributes {
  version: 'current'
  /** ms, clock-rate adjusted, already floor(...)-0.5'd. */
  greatHitWindow: number
  consistencyFactor: number
  monoStaminaFactor: number
}

const FALLBACK_GREAT_HIT_WINDOW = 34.5 // OD5, clockRate 1 — used only if a caller supplies bare attributes.

function isCurrentTaikoAttributes(a: DifficultyAttributes): a is TaikoDifficultyAttributesCurrent {
  return a.mode === 'taiko' && typeof (a as Partial<TaikoDifficultyAttributesCurrent>).greatHitWindow === 'number'
}

// ---------------------------------------------------------------------------------------------
// Difficulty calculator
// ---------------------------------------------------------------------------------------------

export class TaikoDifficultyCalculatorCurrent implements DifficultyCalculator {
  readonly version: DifficultyCalculatorVersion = 'current'
  readonly mode = 'taiko' as const

  async calculate(beatmap: Beatmap, mods?: string[]): Promise<TaikoDifficultyAttributesCurrent> {
    const modAdjust = resolveMods(mods)
    const od = clamp(beatmap.difficulty.overallDifficulty * modAdjust.odMultiplier, 0, 10)

    const rawGreat = difficultyRange(od, 50, 35, 20)
    const greatHitWindow = (Math.floor(rawGreat) - 0.5) / modAdjust.clockRate

    const circleCount = beatmap.hitObjects.filter((h) => h.kind === 'circle').length
    const objects = buildDifficultyHitObjects(beatmap, modAdjust.clockRate)

    if (objects.length === 0) {
      return {
        starRating: 0,
        maxCombo: circleCount,
        mode: 'taiko',
        version: 'current',
        rhythmRating: 0,
        colourRating: 0,
        staminaRating: 0,
        readingRating: 0,
        monoStaminaRating: 0,
        greatHitWindow,
        consistencyFactor: 0,
        monoStaminaFactor: 0,
      }
    }

    // 2026-07 main-thread-freeze fix (difficulty/chunkYield.ts): every one of these pre-processing
    // passes and the unified per-object skill loop below now yields internally/at this call site —
    // same sequential order as before, just each `await`ed in turn.
    const colour = await buildColourData(objects)
    const staminaCtx = await buildStaminaContext(objects, colour)

    const staminaRaw = await evaluateStamina(objects, staminaCtx, false)
    const monoStaminaRaw = await evaluateStamina(objects, staminaCtx, true)
    applyMonoStaminaDamping(monoStaminaRaw, colour)

    const rhythmRaw = await evaluateRhythm(objects, greatHitWindow, staminaRaw)
    const readingRaw = await evaluateReading(objects, colour)
    const colourRaw = await evaluateColourDifficulty(objects, colour)

    const rhythmSkill = new StrainSkill(RHYTHM_DECAY, RHYTHM_SKILL_MULTIPLIER)
    const readingSkill = new StrainSkill(READING_DECAY, READING_SKILL_MULTIPLIER)
    const colourSkill = new StrainSkill(COLOUR_DECAY, COLOUR_SKILL_MULTIPLIER)
    const staminaSkill = new StrainSkill(STAMINA_DECAY, STAMINA_SKILL_MULTIPLIER)
    const monoStaminaSkill = new StrainSkill(STAMINA_DECAY, STAMINA_SKILL_MULTIPLIER)

    const skillLoopGate = createChunkGate()
    for (let i = 0; i < objects.length; i++) {
      const { startTime, deltaTime } = objects[i]
      rhythmSkill.process(startTime, deltaTime, rhythmRaw[i])
      readingSkill.process(startTime, deltaTime, readingRaw[i])
      colourSkill.process(startTime, deltaTime, colourRaw[i])
      staminaSkill.process(startTime, deltaTime, staminaRaw[i])
      monoStaminaSkill.process(startTime, deltaTime, monoStaminaRaw[i])
      await skillLoopGate.tick()
    }
    rhythmSkill.finish()
    readingSkill.finish()
    colourSkill.finish()
    staminaSkill.finish()
    monoStaminaSkill.finish()

    // patternMultiplier / strainLengthBonus (§5.2.3 steps 2-3). Verified against real
    // `TaikoDifficultyCalculator.CreateDifficultyAttributes`: the `staminaSkill`/`colourSkill`
    // values fed into `patternMultiplier` are the skills' `DifficultyValue()` already scaled by
    // their calculator-level `X * difficulty_multiplier` weights (e.g. `stamina_skill_multiplier
    // = 0.445 * 0.084375`) — previously this used the raw, unscaled `difficultyValue()`, which is
    // orders of magnitude larger and skewed `patternMultiplier` well above its real range.
    const staminaSkillScaled = staminaSkill.difficultyValue() * X_STAMINA * DIFFICULTY_MULTIPLIER
    const colourSkillScaled = colourSkill.difficultyValue() * X_COLOUR * DIFFICULTY_MULTIPLIER
    // Verified against real `TaikoDifficultyCalculator.CreateDifficultyAttributes`:
    // `patternMultiplier = DiffUtils.Pow(staminaSkill * colourSkill, 0.10)` with no epsilon guard —
    // `DiffUtils.Pow(double,double)` is plain `Math.Pow`, and `Math.Pow(0, 0.1) == 0` (not NaN,
    // since the exponent is positive), so a zero stamina/colour skill is meant to zero this out.
    // The previous `Math.max(x, 1e-9)` floor on each factor was an unnecessary guard against a
    // NaN risk that doesn't exist here, and it corrupted this value (and the `rhythmP` peaks that
    // depend on it) whenever either skill was genuinely 0.
    const patternMultiplier = Math.pow(staminaSkillScaled * colourSkillScaled, 0.1)
    const staminaDifficultStrains = staminaSkill.countTopWeightedStrains()
    const strainLengthBonus = 1 + 0.15 * reverseLerp(staminaDifficultStrains, 1000, 1555)

    // Combine per-section peaks via nested p-norm (§5.2.3 step 4-5)
    const rhythmPeaks = rhythmSkill.sectionPeaks()
    const readingPeaks = readingSkill.sectionPeaks()
    const colourPeaks = colourSkill.sectionPeaks()
    const staminaPeaks = staminaSkill.sectionPeaks()
    const sectionCount = Math.max(rhythmPeaks.length, readingPeaks.length, colourPeaks.length, staminaPeaks.length)

    const combinedPeaks: number[] = []
    for (let s = 0; s < sectionCount; s++) {
      const rhythmP = (rhythmPeaks[s] ?? 0) * X_RHYTHM * DIFFICULTY_MULTIPLIER * patternMultiplier
      const readingP = (readingPeaks[s] ?? 0) * X_READING * DIFFICULTY_MULTIPLIER
      const colourP = (colourPeaks[s] ?? 0) * X_COLOUR * DIFFICULTY_MULTIPLIER
      const staminaP = (staminaPeaks[s] ?? 0) * X_STAMINA * DIFFICULTY_MULTIPLIER * strainLengthBonus

      const mechanical = pnorm(1.5, colourP, staminaP)
      const combined = pnorm(2, mechanical, rhythmP, readingP)
      if (combined > 0) combinedPeaks.push(combined)
    }

    combinedPeaks.sort((a, b) => b - a)
    let combinedRating = 0
    let weight = 1
    for (const p of combinedPeaks) {
      combinedRating += p * weight
      weight *= 0.9
    }

    const starRating = 10.43 * Math.log((combinedRating * 1.4) / 8 + 1)

    // Apportion star rating across the 4 skills for display (§5.2.3 step 7)
    const skillSumRhythm = rhythmSkill.difficultyValue() * X_RHYTHM * DIFFICULTY_MULTIPLIER * patternMultiplier
    const skillSumReading = readingSkill.difficultyValue() * X_READING * DIFFICULTY_MULTIPLIER
    const skillSumColour = colourSkill.difficultyValue() * X_COLOUR * DIFFICULTY_MULTIPLIER
    const skillSumStamina = staminaSkill.difficultyValue() * X_STAMINA * DIFFICULTY_MULTIPLIER * strainLengthBonus
    const totalSkillSum = skillSumRhythm + skillSumReading + skillSumColour + skillSumStamina
    const skillRating = totalSkillSum > 0 ? starRating / totalSkillSum : 0

    const rhythmRating = skillSumRhythm * skillRating
    const readingRating = skillSumReading * skillRating
    const colourRating = skillSumColour * skillRating
    const staminaRating = skillSumStamina * skillRating

    // ConsistencyFactor (§5.2.3 step 8): combine per-object raw difficulties the same way peaks
    // are combined, take the top-5%-average, and measure how much of the map's difficulty is
    // consistently present vs. concentrated in a few hard spots.
    const perObjectCombined: number[] = new Array(objects.length)
    const combineGate = createChunkGate()
    for (let i = 0; i < objects.length; i++) {
      const rhythmP = rhythmRaw[i] * RHYTHM_SKILL_MULTIPLIER * X_RHYTHM * DIFFICULTY_MULTIPLIER * patternMultiplier
      const readingP = readingRaw[i] * READING_SKILL_MULTIPLIER * X_READING * DIFFICULTY_MULTIPLIER
      const colourP = colourRaw[i] * COLOUR_SKILL_MULTIPLIER * X_COLOUR * DIFFICULTY_MULTIPLIER
      const staminaP =
        staminaRaw[i] * STAMINA_SKILL_MULTIPLIER * X_STAMINA * DIFFICULTY_MULTIPLIER * strainLengthBonus
      const mechanical = pnorm(1.5, colourP, staminaP)
      perObjectCombined[i] = pnorm(2, mechanical, rhythmP, readingP)
      await combineGate.tick()
    }
    const sortedObjDiff = [...perObjectCombined].sort((a, b) => b - a)
    // Verified against real `combinedDifficultyValue`:
    // `hitObjectStrainPeaks.OrderDescending().Take(1 + hitObjectStrainPeaks.Count / 20).Average()`
    // — integer (floor) division, then +1, NOT `ceil(count * 0.05)`. These only coincide when
    // `count` isn't a multiple of 20; at multiples of 20 (a common object count) real source takes
    // one more object than `ceil(count/20)` does.
    const topCount = 1 + Math.floor(sortedObjDiff.length / 20)
    const topAverage = sortedObjDiff.slice(0, topCount).reduce((s, v) => s + v, 0) / topCount
    const totalObjDiff = perObjectCombined.reduce((s, v) => s + v, 0)
    const consistencyFactor = topAverage > 0 ? totalObjDiff / (topAverage * perObjectCombined.length) : 0

    // MonoStaminaFactor (§5.2.3 step 9)
    const staminaOverall = staminaSkill.difficultyValue()
    const monoStaminaOverall = monoStaminaSkill.difficultyValue()
    // Verified against real `CreateDifficultyAttributes`:
    // `monoStaminaFactor = staminaSkill == 0 ? 1 : DiffUtils.Pow(monoStaminaSkill / staminaSkill, 5)`
    // — the zero-stamina fallback is 1, not 0 (this feeds an exponent/shift in the pp curve where
    // 0 vs 1 are qualitatively different, not just "small vs zero").
    const monoStaminaFactor = staminaOverall > 0 ? Math.pow(monoStaminaOverall / staminaOverall, 5) : 1

    // monoStaminaRating: not a literal exposed SR-scale field in the doc (only the *Factor* used
    // for pp is named there) — derived here as staminaRating scaled by the same skill-value ratio
    // that defines monoStaminaFactor, so it stays on the same star-rating scale as the other four.
    const monoStaminaRating = staminaRating * Math.pow(monoStaminaFactor, 0.2)

    return {
      starRating,
      maxCombo: circleCount,
      mode: 'taiko',
      version: 'current',
      rhythmRating,
      colourRating,
      staminaRating,
      readingRating,
      monoStaminaRating,
      greatHitWindow,
      consistencyFactor,
      monoStaminaFactor,
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Performance calculator (docs/ALGORITHMS.md §5.2.4)
// ---------------------------------------------------------------------------------------------

const Z_99 = 2.32634787404 // 99%-confidence ONE-tailed normal quantile — verified exact against real `computeDeviationUpperBound` (previously the two-tailed value 2.576 was used, a wrong-but-plausible-looking constant that widened the confidence interval more than real).

function wilsonLowerBound(successes: number, total: number, z = Z_99): number {
  if (total <= 0) return 0
  const p = clamp(successes / total, 0, 1)
  const z2 = z * z
  const denom = 1 + z2 / total
  const centre = p + z2 / (2 * total)
  const adjustment = z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total))
  return Math.max(0, (centre - adjustment) / denom)
}

/** Upper-bound estimate of the player's hit-timing standard deviation (ms), from great-hit rate. */
function computeDeviationUpperBound(greatHitWindow: number, countGreat: number, totalHits: number): number {
  if (totalHits <= 0 || countGreat <= 0) return Infinity
  const pLowerBound = wilsonLowerBound(countGreat, totalHits)
  if (pLowerBound <= 0) return Infinity
  const denom = Math.SQRT2 * erfInv(pLowerBound)
  if (!Number.isFinite(denom) || denom <= 0) return 0
  return greatHitWindow / denom
}

export class TaikoPerformanceCalculatorCurrent implements PerformanceCalculator {
  readonly version: DifficultyCalculatorVersion = 'current'
  readonly mode = 'taiko' as const

  calculate(attributes: DifficultyAttributes, score: ScoreInput): number {
    if (attributes.mode !== 'taiko') return 0

    const attrs: TaikoDifficultyAttributesCurrent = isCurrentTaikoAttributes(attributes)
      ? attributes
      : {
          ...(attributes as TaikoDifficultyAttributes),
          version: 'current',
          greatHitWindow: FALLBACK_GREAT_HIT_WINDOW,
          consistencyFactor: 1,
          monoStaminaFactor: 0,
        }

    const totalHits = score.countGreat + score.countOk + score.countMeh + score.countMiss
    if (totalHits <= 0) return 0

    const mods = new Set((score.mods ?? []).map((m) => m.toUpperCase()))
    const hidden = mods.has('HD')
    const flashlight = mods.has('FL')

    const ur = computeDeviationUpperBound(attrs.greatHitWindow, score.countGreat, totalHits) * 10
    const totalDifficultHits = totalHits * attrs.consistencyFactor

    const difficultyValue = computeDifficultyValue(
      attrs,
      ur,
      totalHits,
      totalDifficultHits,
      score.countMiss,
      hidden,
      flashlight,
    )
    const accuracyValue = computeAccuracyValue(attrs, ur, totalDifficultHits, totalHits, hidden, flashlight)

    return difficultyValue + accuracyValue
  }
}

/**
 * Rewritten to the exact real `TaikoPerformanceCalculator.computeDifficultyValue`'s rhythm-penalty
 * block, verified against source. The previous implementation invented an entirely different
 * normalized-`t` + ad-hoc-logistic-blend shape (the doc's prose only described the *inputs*, not
 * the real formula, which is a single `Logistic` gated directly on `estimatedUnstableRate` with
 * `maxValue = 0.25 * rhythmFactor^3`).
 */
function computeRhythmPenalty(attrs: TaikoDifficultyAttributesCurrent, ur: number, totalHits: number): number {
  const rhythmFactor = reverseLerp(attrs.starRating > 0 ? attrs.rhythmRating / attrs.starRating : 0, 0.15, 0.4)

  const urPerfect = computeDeviationUpperBound(attrs.greatHitWindow, totalHits, totalHits) * 10
  const great90 = Math.round(totalHits * 0.8)
  const ur90 = computeDeviationUpperBound(attrs.greatHitWindow, great90, totalHits) * 10

  const midpointOffset = (urPerfect + ur90) / 2
  const multiplier = 10 / Math.max(ur90 - urPerfect, 1e-6)
  const maxValue = 0.25 * Math.pow(rhythmFactor, 3)

  return 1 - logistic(ur, midpointOffset, multiplier, maxValue)
}

function computeDifficultyValue(
  attrs: TaikoDifficultyAttributesCurrent,
  ur: number,
  totalHits: number,
  totalDifficultHits: number,
  countMiss: number,
  hidden: boolean,
  flashlight: boolean,
): number {
  // Verified against real `computeDifficultyValue`:
  //   if (estimatedUnstableRate == null || totalDifficultHits == 0) return 0;
  if (!Number.isFinite(ur) || totalDifficultHits === 0) return 0

  // `computeDeviationUpperBound`'s sample size `n` is always the class field `totalHits` (the raw
  // great+ok+meh+miss count), for BOTH the rhythmExpectedUnstableRate(1.0) and
  // rhythmMaximumUnstableRate(0.8) calls — never the ConsistencyFactor-scaled `totalDifficultHits`.
  // Previously this function was passed `totalDifficultHits` (a decimal, scaled-down value) under
  // the parameter name `totalHits`, systematically narrowing the Wilson confidence interval used
  // to derive the rhythm penalty's logistic midpoint/slope.
  const rhythmPenalty = computeRhythmPenalty(attrs, ur, totalHits)

  const baseDifficulty = 5 * Math.max(1, (attrs.starRating * rhythmPenalty) / 0.11) - 4
  let difficultyValue = Math.min(
    Math.pow(baseDifficulty, 3) / 69052.51,
    Math.pow(baseDifficulty, 2.25) / 1250,
  )
  difficultyValue *= 1 + 0.1 * Math.max(0, attrs.starRating - 10)

  const lengthBonus = 1 + (0.25 * totalDifficultHits) / (totalDifficultHits + 4000)
  difficultyValue *= lengthBonus

  const missPenaltyBase = 0.97 + (0.03 * totalDifficultHits) / (totalDifficultHits + 1500)
  difficultyValue *= Math.pow(missPenaltyBase, countMiss)

  // Mod bonuses, verified against real `computeDifficultyValue`. isConvert is always false in this
  // project (no cross-mode conversion pipeline); the "Classic" mod isn't modelled either, so
  // `isClassic` is always false too. Real source:
  //   if (HD) { hiddenBonus = isConvert ? 0.025 : 0.1;
  //             if (!FL) { if (!isClassic) hiddenBonus *= 0.2; if (EZ && isClassic) hiddenBonus *= 0.5; }
  //             difficultyValue *= 1 + hiddenBonus; }
  // The `!isClassic` ×0.2 reduction is nested INSIDE a `!FL` check — when Hidden+Flashlight are
  // both active, hiddenBonus stays at the full 0.1 (`×1.10`). Previously this project applied the
  // ×0.2 reduction unconditionally regardless of Flashlight, giving only `×1.02` for HD+FL instead
  // of the real `×1.10` (Flashlight's own separate multiplier, applied further below, is unaffected
  // by this).
  if (hidden) {
    let hiddenBonus = 0.1
    if (!flashlight) hiddenBonus *= 0.2
    difficultyValue *= 1 + hiddenBonus
  }
  if (flashlight) {
    // Verified exact: real `difficultyValue *= max(1, 1.050 - min(MonoStaminaFactor/50, 1) *
    // lengthBonus)` — previously an unrelated invented formula (`1 + 0.4*(1-MSF)*lengthBonus*0.25`)
    // that could give ~2-4x the real FL bonus for typical (low-MonoStaminaFactor) maps.
    difficultyValue *= Math.max(1, 1.05 - Math.min(attrs.monoStaminaFactor / 50, 1) * lengthBonus)
  }

  const monoAccScalingShift = 500 - 300 * attrs.monoStaminaFactor
  const gate = Math.pow(erf(monoAccScalingShift / (Math.SQRT2 * Math.max(ur, 1e-6))), 2 + attrs.monoStaminaFactor)
  difficultyValue *= gate

  return difficultyValue * 1.08
}

function computeAccuracyValue(
  attrs: TaikoDifficultyAttributesCurrent,
  ur: number,
  totalDifficultHits: number,
  totalHits: number,
  hidden: boolean,
  flashlight: boolean,
): number {
  if (!Number.isFinite(ur)) return 0

  let accuracyValue = 470 * Math.pow(0.9885, ur)
  accuracyValue *= 1 + (Math.pow(50 / Math.max(ur, 1e-6), 2) * Math.pow(attrs.starRating, 2.8)) / 600

  if (hidden) accuracyValue *= 1.075

  accuracyValue *= 1 + (0.3 * totalDifficultHits) / (totalDifficultHits + 4000)

  if (hidden && flashlight) {
    accuracyValue *= Math.max(1, 1.05 * Math.min(1.15, Math.pow(totalHits / 1500, 0.3)))
  }

  return accuracyValue * 1.1
}
