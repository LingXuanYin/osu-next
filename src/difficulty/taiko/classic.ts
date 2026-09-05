// osu!taiko difficulty & performance calculator — "classic" version.
//
// This targets the long-stable PRE-2026 3-skill taiko star-rating system: Rhythm, Colour,
// Stamina. docs/ALGORITHMS.md §5.2 only documents the *current*, reworked calculator in
// formula-level detail (5 skills: Rhythm/Reading/Colour/Stamina/mono-Stamina, deviation-based
// pp) and explicitly flags that as a mid-2026 departure from "older documentation [that]
// describes taiko as Rhythm/Colour/Stamina (3 skills)" (§5.2.1).
//
// PROVENANCE UPDATE: originally reconstructed purely from the author's prior training-era
// recollection with no source in this repo. Later audited against `rosu-pp`
// (github.com/MaxOhn/rosu-pp, MIT), pinned to tag `v2.0.0` (2024-12-03) — confirmed via its
// file listing to predate the taiko Reading-skill rework (which the real upstream picked up by
// March 2025), i.e. a genuine classic 3-skill baseline. See
// `docs/research/classic-difficulty-reference.md` for the pinned commit/file list.
//
// Confirmed during that audit: classic taiko pp is **already deviation/unstable-rate based** —
// this was NOT a 2026-only change as this file previously assumed ("classic taiko pp was an
// ad-hoc strain+accuracy power-mean... current taiko pp is deviation/UR based"). That assumption
// was wrong; the deviation-based approach and even `MonoStaminaFactor` already existed at
// v2.0.0. The performance calculator below has been rewritten to match the real (much simpler,
// no rhythm-penalty gate, no ConsistencyFactor) v2.0.0 formula. Other confirmed fixes: the real
// `DIFFICULTY_MULTIPLIER` is `0.084375` (this file previously used `1.35`, ~16x too large); the
// three skills combine via a *nested* p-norm (`Norm(1.5,[colour,stamina])` then
// `Norm(2,[that,rhythm])`), not a flat 3-value Euclidean norm; the `staminaColourPenalty`
// atan-based nerf previously here was entirely fabricated — no such mechanism exists in real
// source, which instead computes a real `MonoStaminaFactor` from a genuine mono-only Stamina
// skill variant, used only in the pp accuracy-scaling gate; and Stamina's raw per-object formula
// used `20/interval` behind a simplified fixed-ratio "available fingers" approximation, whereas
// real classic Stamina uses `30/interval`, no separate "any-previous-object" term at all (that
// only exists in the *current* rework), and grants 2 or 4 (not the ad-hoc scale this file had)
// available fingers via a genuine N-th-previous-same-colour lookback.
//
// Remaining approximations (unchanged from before, still not source-verified): Rhythm's raw
// per-object ratio-difficulty curve is an original closeness-to-nearest-simple-fraction design,
// not a transcription of the real (considerably more involved, history/pattern-repetition-based)
// RhythmEvaluator — and real Rhythm's strain persists via a fixed *per-note* 0.96 decay, not the
// per-millisecond time decay this file (like Colour/Stamina) uses; Colour's per-object formula
// is likewise an original streak-length-change design, not the real nested
// MonoStreak/AlternatingMonoPattern/RepeatingHitPattern structure.
//
// Produces TaikoDifficultyAttributes with readingRating = 0 — that skill does not exist in this
// 3-skill baseline. monoStaminaRating is now populated from a real mono-only Stamina variant
// (previously always 0).

import type { Beatmap, HitObject } from '../../beatmap/types'
import { difficultyRange } from '../../beatmap/difficultyRanges'
import type {
  DifficultyAttributes,
  DifficultyCalculator,
  PerformanceCalculator,
  ScoreInput,
  TaikoDifficultyAttributes,
} from '../types'
import { createChunkGate } from '../chunkYield'

// ---------------------------------------------------------------------------------------
// Private attribute extension
//
// The shared TaikoDifficultyAttributes contract (src/difficulty/types.ts, a frozen contract
// this file must not edit) has no field for hit windows. The real ppy/osu attributes class
// does carry GreatHitWindow (it's needed by the accuracy-pp term below), so we keep it as a
// calculator-private extension: DifficultyCalculator.calculate() is typed to return the base
// DifficultyAttributes, but the concrete object returned here also satisfies this richer
// shape, and TaikoClassicPerformanceCalculator (which only ever receives attributes produced
// by TaikoClassicDifficultyCalculator) casts back to it. Nothing outside this file needs to
// know this field exists.
// ---------------------------------------------------------------------------------------
interface TaikoClassicDifficultyAttributes extends TaikoDifficultyAttributes {
  version: 'classic'
  /** ± half-window (ms) for a Great judgement, already divided by clock-rate mods. */
  greatHitWindow: number
  /** ± half-window (ms) for an Ok judgement, already divided by clock-rate mods — needed by the
   *  real (verified) deviation-based pp formula's "good window" Wilson-bound branch. */
  okHitWindow: number
  /** `(monoStaminaRating/staminaRating)^5` — how much of Stamina difficulty comes from long
   *  single-colour spam; feeds the pp accuracy-scaling gate. Verified real field (was previously
   *  absent from this "classic" file, whose fabricated `staminaColourPenalty` served no
   *  equivalent purpose). */
  monoStaminaFactor: number
}

// ---------------------------------------------------------------------------------------
// Small numeric helpers (kept local/private to this calculator, not promoted to a shared
// module — this task's scope is a single file).
// ---------------------------------------------------------------------------------------
function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

function smoothstep(x: number, edge0: number, edge1: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function normalizeMods(mods: readonly string[]): Set<string> {
  return new Set(mods.map((m) => m.toUpperCase()))
}

function clockRateFromMods(mods: Set<string>): number {
  if (mods.has('DT') || mods.has('NC')) return 1.5
  if (mods.has('HT') || mods.has('DC')) return 0.75
  return 1
}

// ---------------------------------------------------------------------------------------
// Beatmap -> taiko hit sequence
//
// A taiko-native .osu file's HitCircles are the "Hit" (don/kat) objects that difficulty
// strain is built from; Sliders convert to drumrolls and Spinners to swells in-game, but
// neither contributes strain-relevant difficulty objects here — the real calculator only
// builds DifficultyHitObjects from Hit-type circles, so drumrolls/swells are skipped
// entirely (their duration still naturally lowers surrounding strain by widening the gap
// between the Hit objects on either side of them).
//
// don/kat classification: a hit is "rim" (kat, blue) if its hit-sound has Whistle or Clap
// set; otherwise it's "centre" (don, red) — the same well-known rule stable/lazer both use.
// ---------------------------------------------------------------------------------------
interface TaikoHit {
  time: number // ms, clock-rate adjusted
  hitType: 'centre' | 'rim'
}

function extractHits(hitObjects: readonly HitObject[], clockRate: number): TaikoHit[] {
  const hits: TaikoHit[] = []
  for (const obj of hitObjects) {
    if (obj.kind !== 'circle') continue
    const isRim = obj.hitSound.whistle || obj.hitSound.clap
    hits.push({ time: obj.time / clockRate, hitType: isRim ? 'rim' : 'centre' })
  }
  hits.sort((a, b) => a.time - b.time)
  return hits
}

// ---------------------------------------------------------------------------------------
// Rhythm evaluator
//
// Difficulty per object is driven by how far the ratio between the current and previous
// note-to-note interval sits from a "simple" musical subdivision (1/1, 1/2, 1/3, 2/3, ...) —
// mappers reusing a plain, expected subdivision is easy to read; an unusual ratio is hard.
// This is an original closeness-to-nearest-simple-fraction measure (own design, not a
// transcription of RhythmEvaluator.cs — see file header), gated so that intervals shorter
// than roughly one hit window don't score rhythm difficulty (that's Stamina's domain: a
// player perceiving/hitting sub-hit-window taps is a speed problem, not a rhythm-reading
// one), matching the general shape described for the reworked evaluator in
// docs/ALGORITHMS.md §5.2.2 point (b).
// ---------------------------------------------------------------------------------------
function ratioDifficulty(ratio: number): number {
  let bestCloseness = 0
  for (let denominator = 1; denominator <= 6; denominator++) {
    for (let numerator = 1; numerator <= 4 * denominator; numerator++) {
      const target = numerator / denominator
      const logDistance = Math.log2(ratio / target)
      // Simpler fractions (small denominator) are weighted as "more expected"/easier.
      const closeness = Math.exp(-8 * logDistance * logDistance) / denominator
      if (closeness > bestCloseness) bestCloseness = closeness
    }
  }
  return clamp01(1 - bestCloseness)
}

async function computeRhythmDifficulties(hits: readonly TaikoHit[], greatHitWindow: number): Promise<number[]> {
  const diffs = new Array<number>(hits.length).fill(0)
  const gate = createChunkGate()
  for (let i = 2; i < hits.length; i++) {
    const dt = hits[i].time - hits[i - 1].time
    const prevDt = hits[i - 1].time - hits[i - 2].time
    if (dt > 0 && prevDt > 0) {
      const base = ratioDifficulty(dt / prevDt)
      const readableGate = smoothstep(dt, greatHitWindow, greatHitWindow * 2)
      diffs[i] = base * readableGate
    }
    await gate.tick()
  }
  return diffs
}

// ---------------------------------------------------------------------------------------
// Colour evaluator
//
// Only the first object of a "mono streak" (a run of consecutive same-colour hits) scores
// anything — matches the nested-grouping shape docs/ALGORITHMS.md §5.2.2 describes for the
// reworked ColourEvaluator, which the doc implies is largely inherited from the classic
// evaluator this file targets. Difficulty rewards a streak length that differs from the
// immediately preceding streak's length (surprising the player) and dampens streaks whose
// length repeats a pattern seen two cycles ago (e.g. a d-d-k-k-d-d-k-k alternation settles
// into "streak length 2" and quickly becomes predictable/easy).
// ---------------------------------------------------------------------------------------
interface MonoStreak {
  startIndex: number
  length: number
}

function buildMonoStreaks(hits: readonly TaikoHit[]): MonoStreak[] {
  const streaks: MonoStreak[] = []
  let i = 0
  while (i < hits.length) {
    let j = i + 1
    while (j < hits.length && hits[j].hitType === hits[i].hitType) j++
    streaks.push({ startIndex: i, length: j - i })
    i = j
  }
  return streaks
}

async function computeColourDifficulties(hits: readonly TaikoHit[], streaks: readonly MonoStreak[]): Promise<number[]> {
  const diffs = new Array<number>(hits.length).fill(0)
  const gate = createChunkGate()
  for (let k = 0; k < streaks.length; k++) {
    const streak = streaks[k]
    if (k === 0) {
      diffs[streak.startIndex] = 0.5 // no history yet: neutral baseline
      await gate.tick()
      continue
    }
    const prevLength = streaks[k - 1].length
    const ratio = streak.length / prevLength
    let difficulty = 1 - Math.exp(-4 * (ratio - 1) * (ratio - 1))
    if (k >= 2 && streaks[k - 2].length === streak.length) {
      difficulty *= 0.5 // same streak length as two cycles ago -> predictable alternation
    }
    diffs[streak.startIndex] = difficulty
    await gate.tick()
  }
  return diffs
}

// ---------------------------------------------------------------------------------------
// Stamina evaluator
//
// Verified against rosu-pp v2.0.0's real StaminaEvaluator: models finger/wrist stamina purely
// from the interval since the same colour was last struck by an available finger, converting
// that interval -> `30/interval` speed bonus (NOT `20/interval` — that constant belongs to the
// *current* 2026 rework only), with a constant base strain of 0.5 always added. There is NO
// separate "half bonus against the immediately-previous note regardless of colour" term in
// classic — that term was also only added in the current rework; this file previously modelled
// it (as `0.5 * speedPrev`) because the doc's §5.2.2 prose (written from the current source)
// implied it applied to classic too.
//
// `availableFingersFor` grants 2 fingers (harder) within 300ms of a colour change, else 4 (easier)
// — genuinely fewer than current's 2-vs-8 — and "the previous hit by an available finger" means
// looking back `fingers-1` notes of the *same* colour (not simply the immediately-previous
// same-colour note), which the `sameColourHistory` stack below implements directly rather than
// the previous `dtSame * (fingers/2)` linear-scaling approximation.
//
// `singleColour=true` computes the isolated mono-only Stamina variant (real: a second Stamina
// skill instance evaluating the exact same per-object formula, but with its accumulated strain
// damped by `currentStrain / (1 + exp(-(index-10)/2))` where `index` is this note's 0-based
// position within its own mono streak — heavily suppressed early in a streak, ~full value once
// index > 10). Real applies this to the *accumulated EMA strain*, not the raw per-object value;
// this file approximates it as a per-object multiplicative attenuation instead (consistent with
// how this codebase treats the analogous "current"-calculator Reading-skill case).
// ---------------------------------------------------------------------------------------
async function computeStaminaDifficulties(hits: readonly TaikoHit[], streaks: readonly MonoStreak[], singleColour: boolean): Promise<number[]> {
  const diffs = new Array<number>(hits.length).fill(0)
  const streakOfHit = new Array<number>(hits.length)
  for (let k = 0; k < streaks.length; k++) {
    for (let i = streaks[k].startIndex; i < streaks[k].startIndex + streaks[k].length; i++) streakOfHit[i] = k
  }

  const sameColourHistory: Record<'centre' | 'rim', number[]> = { centre: [], rim: [] }

  const gate = createChunkGate()
  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i]
    const streakIdx = streakOfHit[i]
    const ownStreakStartTime = hits[streaks[streakIdx].startIndex].time
    const nextStreakStartTime = streakIdx + 1 < streaks.length ? hits[streaks[streakIdx + 1].startIndex].time : null

    let fingers = 4
    if (hit.time - ownStreakStartTime < 300) fingers = 2
    else if (nextStreakStartTime !== null && nextStreakStartTime - hit.time < 300) fingers = 2

    const history = sameColourHistory[hit.hitType]
    const n = fingers - 1
    const keyPrevIndex = history.length > n ? history[history.length - 1 - n] : undefined

    let value = keyPrevIndex !== undefined ? 0.5 + 30 / Math.max(hit.time - hits[keyPrevIndex].time, 1) : 0

    if (singleColour) {
      const localIndex = i - streaks[streakIdx].startIndex
      value /= 1 + Math.exp(-(localIndex - 10) / 2)
    }

    diffs[i] = value
    history.push(i)
    await gate.tick()
  }
  return diffs
}

// ---------------------------------------------------------------------------------------
// Shared strain-peak bucketing (docs/ALGORITHMS.md §5.0: 400ms sections, exponential decay
// between objects, section peaks kept, decay weight 0.9 applied to sorted-descending peaks
// when summing to a single skill rating). All three skills below reuse this exact machinery
// over the same hit-time sequence, which is what keeps their per-section peak arrays aligned
// index-for-index in the combine step further down.
// ---------------------------------------------------------------------------------------
const SECTION_LENGTH_MS = 400
const DECAY_WEIGHT = 0.9

async function computeStrainPeaks(times: readonly number[], difficulties: readonly number[], decayBase: number): Promise<number[]> {
  if (times.length === 0) return []
  const peaks: number[] = []
  let currentStrain = 0
  let sectionPeak = 0
  let sectionEnd = Math.ceil(times[0] / SECTION_LENGTH_MS) * SECTION_LENGTH_MS
  let prevTime = times[0]

  const gate = createChunkGate()
  for (let i = 0; i < times.length; i++) {
    const time = times[i]
    while (time > sectionEnd) {
      peaks.push(sectionPeak)
      // Carry the decayed-to-boundary strain forward as the next section's running peak —
      // with no new object in between, that decayed value IS the section's peak.
      currentStrain *= Math.pow(decayBase, (sectionEnd - prevTime) / 1000)
      sectionPeak = currentStrain
      prevTime = sectionEnd
      sectionEnd += SECTION_LENGTH_MS
    }
    currentStrain = currentStrain * Math.pow(decayBase, (time - prevTime) / 1000) + difficulties[i]
    sectionPeak = Math.max(sectionPeak, currentStrain)
    prevTime = time
    await gate.tick()
  }
  peaks.push(sectionPeak)
  return peaks
}

function weightedPeakSum(peaks: readonly number[]): number {
  const sorted = peaks.filter((p) => p > 0).sort((a, b) => b - a)
  let sum = 0
  let weight = 1
  for (const peak of sorted) {
    sum += peak * weight
    weight *= DECAY_WEIGHT
  }
  return sum
}

// Per-skill strain decay base (docs/ALGORITHMS.md §5.2.1 table — confirmed unchanged for
// Rhythm/Colour; Stamina's "0.4" carried over from the same table). Rhythm's real classic decay
// mechanism is actually a fixed *per-note* 0.96 multiplier with no time-based component at all
// (verified against rosu-pp v2.0.0) — this file keeps the time-based approximation below
// (documented in the file header as a remaining gap) rather than restructuring the shared
// `computeStrainPeaks` machinery for one skill.
const RHYTHM_DECAY_BASE = 0.4
const COLOUR_DECAY_BASE = 0.8
const STAMINA_DECAY_BASE = 0.4

// Skill-combination constants, verified against rosu-pp v2.0.0's real
// `taiko::difficulty::mod::DIFFICULTY_MULTIPLIER = 0.084375` and per-skill X-weights (0.2 rhythm /
// 0.375 colour / 0.375 stamina — these ratios were already correct) — the previous
// `DIFFICULTY_MULTIPLIER = 1.35` was ~16x too large. Real source additionally applies its own
// *internal* skill_multiplier inside each skill's strain EMA (colour 0.12, rhythm 10.0, stamina
// 1.1) before this external multiplier is applied on top of the resulting `DifficultyValue()`.
// Since strain accumulation is linear, applying both stages is mathematically equivalent to a
// single folded constant (internal × external) applied once — used directly below, since this
// file's raw per-object evaluators (unlike real source's) have no internal-multiplier stage of
// their own to plug the un-folded external-only constant into.
const COLOUR_SKILL_MULTIPLIER = 0.12 * 0.375 * 0.084375
const RHYTHM_SKILL_MULTIPLIER = 10.0 * 0.2 * 0.084375
const STAMINA_SKILL_MULTIPLIER = 1.1 * 0.375 * 0.084375

/** docs/ALGORITHMS.md §5.2.3 step 6 — same log-rescale constant confirmed present in both the
 *  classic and reworked calculator, so this one is source-pin-confidence, not recalled. */
function rescaleStarRating(combinedRating: number): number {
  return 10.43 * Math.log(combinedRating * 1.4 / 8 + 1)
}

function rawGreatHitWindow(overallDifficulty: number): number {
  // docs/ALGORITHMS.md §1.3 + §1.1 flooring rule ("Floor(...) - 0.5", osu!/taiko).
  return Math.floor(difficultyRange(overallDifficulty, 50, 35, 20)) - 0.5
}

function rawOkHitWindow(overallDifficulty: number): number {
  // docs/ALGORITHMS.md §1.3: Ok window (120, 80, 50), same flooring convention as Great.
  return Math.floor(difficultyRange(overallDifficulty, 120, 80, 50)) - 0.5
}

export class TaikoClassicDifficultyCalculator implements DifficultyCalculator {
  readonly version = 'classic' as const
  readonly mode = 'taiko' as const

  async calculate(beatmap: Beatmap, mods: string[] = []): Promise<TaikoClassicDifficultyAttributes> {
    const modSet = normalizeMods(mods)
    const clockRate = clockRateFromMods(modSet)
    const greatHitWindow = rawGreatHitWindow(beatmap.difficulty.overallDifficulty) / clockRate
    const okHitWindow = rawOkHitWindow(beatmap.difficulty.overallDifficulty) / clockRate
    const hits = extractHits(beatmap.hitObjects, clockRate)

    if (hits.length === 0) {
      return {
        starRating: 0,
        maxCombo: 0,
        mode: 'taiko',
        version: 'classic',
        rhythmRating: 0,
        colourRating: 0,
        staminaRating: 0,
        readingRating: 0,
        monoStaminaRating: 0,
        monoStaminaFactor: 0,
        greatHitWindow,
        okHitWindow,
      }
    }

    const times = hits.map((h) => h.time)
    const streaks = buildMonoStreaks(hits)
    // 2026-07 main-thread-freeze fix (difficulty/chunkYield.ts): each of these 8 passes now yields
    // internally; sequential `await`s here preserve the exact original ordering/dependencies.
    const rhythmDiffs = await computeRhythmDifficulties(hits, greatHitWindow)
    const colourDiffs = await computeColourDifficulties(hits, streaks)
    const staminaDiffs = await computeStaminaDifficulties(hits, streaks, false)
    const monoStaminaDiffs = await computeStaminaDifficulties(hits, streaks, true)

    const rhythmPeaks = await computeStrainPeaks(times, rhythmDiffs, RHYTHM_DECAY_BASE)
    const colourPeaks = await computeStrainPeaks(times, colourDiffs, COLOUR_DECAY_BASE)
    const staminaPeaks = await computeStrainPeaks(times, staminaDiffs, STAMINA_DECAY_BASE)
    const monoStaminaPeaks = await computeStrainPeaks(times, monoStaminaDiffs, STAMINA_DECAY_BASE)

    const rhythmRating = weightedPeakSum(rhythmPeaks) * RHYTHM_SKILL_MULTIPLIER
    const colourRating = weightedPeakSum(colourPeaks) * COLOUR_SKILL_MULTIPLIER
    const staminaRating = weightedPeakSum(staminaPeaks) * STAMINA_SKILL_MULTIPLIER
    const monoStaminaRating = weightedPeakSum(monoStaminaPeaks) * STAMINA_SKILL_MULTIPLIER
    // Verified against rosu-pp v2.0.0: `mono_stamina_factor = (monoStaminaRating/staminaRating)^5`
    // (0 if staminaRating is ~0) — this file previously had no such field (always 0) and instead
    // fabricated an unrelated atan-based `staminaColourPenalty` nerf that doesn't exist in source.
    const monoStaminaFactor = staminaRating > 1e-9 ? Math.pow(monoStaminaRating / staminaRating, 5) : 0

    // Per-400ms-section combine: verified against rosu-pp v2.0.0 to be a *nested* p-norm, not a
    // flat 3-value Euclidean norm — colour and stamina merge first via a 1.5-norm (softer than
    // Euclidean), then that combined "mechanical" peak merges with rhythm via a 2-norm.
    const merged: number[] = []
    for (let i = 0; i < colourPeaks.length; i++) {
      const c = colourPeaks[i] * COLOUR_SKILL_MULTIPLIER
      const r = rhythmPeaks[i] * RHYTHM_SKILL_MULTIPLIER
      const s = staminaPeaks[i] * STAMINA_SKILL_MULTIPLIER
      const mechanical = Math.pow(Math.pow(c, 1.5) + Math.pow(s, 1.5), 1 / 1.5)
      const peak = Math.sqrt(mechanical * mechanical + r * r)
      if (peak > 0) merged.push(peak)
    }
    const combinedRating = weightedPeakSum(merged)
    const starRating = rescaleStarRating(combinedRating)

    return {
      starRating,
      maxCombo: hits.length,
      mode: 'taiko',
      version: 'classic',
      rhythmRating,
      colourRating,
      staminaRating,
      readingRating: 0,
      monoStaminaRating,
      monoStaminaFactor,
      greatHitWindow,
      okHitWindow,
    }
  }
}

// ---------------------------------------------------------------------------------------
// Performance calculator
//
// PROVENANCE UPDATE: this was previously an ad-hoc strain/accuracy power-mean, on the (wrong)
// assumption that deviation/unstable-rate-based pp was a 2026-only rework. Verified against
// rosu-pp v2.0.0's real `TaikoPerformanceInner::calculate` — classic taiko pp is ALSO
// deviation/UR based, and considerably simpler than the "current" reworked version (no rhythm
// penalty gate, no ConsistencyFactor-derived "total difficult hits" scalar — length bonuses use
// raw `maxCombo`/`totalHits` directly). Rewritten below to match exactly. `isConvert` is always
// false in this project (no beatmap-mode-conversion pipeline), matching how the rest of this
// codebase treats that flag.
// ---------------------------------------------------------------------------------------

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911
  const t = 1 / (1 + p * ax)
  const poly = ((((a5 * t + a4) * t) + a3) * t + a2) * t + a1
  return sign * (1 - poly * t * Math.exp(-ax * ax))
}

function erfInv(x: number): number {
  const xc = Math.min(1 - 1e-15, Math.max(-1 + 1e-15, x))
  const a = 0.147
  const ln1mx2 = Math.log(1 - xc * xc)
  const part1 = 2 / (Math.PI * a) + ln1mx2 / 2
  let result = Math.sign(xc) * Math.sqrt(Math.sqrt(part1 * part1 - ln1mx2 / a) - part1)
  if (!Number.isFinite(result)) return result
  for (let i = 0; i < 2; i++) {
    const err = erf(result) - xc
    const derivative = (2 / Math.sqrt(Math.PI)) * Math.exp(-result * result)
    if (derivative <= 0 || !Number.isFinite(derivative)) break
    result -= err / derivative
  }
  return result
}

const WILSON_Z = 2.32634787404 // 99% one-tailed normal critical value

function wilsonLowerBound(successes: number, n: number): number {
  const p = clamp01(successes / n)
  const z2 = WILSON_Z * WILSON_Z
  return (n * p + z2 / 2) / (n + z2) - (WILSON_Z / (n + z2)) * Math.sqrt(n * p * (1 - p) + z2 / 4)
}

/** Verified against rosu-pp v2.0.0's `compute_deviation_upper_bound`: min of two Wilson-bound
 *  estimates (great-window-only, and great+ok "good window"), not just one. */
function computeDeviationUpperBound(
  attrs: TaikoClassicDifficultyAttributes,
  countGreat: number,
  totalSuccessfulHits: number,
  totalHits: number,
): number | null {
  if (totalSuccessfulHits === 0 || attrs.greatHitWindow <= 0) return null

  const devGreat = countGreat === 0 ? null : (() => {
    const pLower = wilsonLowerBound(countGreat, totalHits)
    return attrs.greatHitWindow / (Math.SQRT2 * erfInv(pLower))
  })()

  const devGood = (() => {
    const pLower = wilsonLowerBound(totalSuccessfulHits, totalHits)
    return attrs.okHitWindow / (Math.SQRT2 * erfInv(pLower))
  })()

  return devGreat === null ? devGood : Math.min(devGreat, devGood)
}

function computeDifficultyValue(
  attrs: TaikoClassicDifficultyAttributes,
  effectiveMissCount: number,
  ur: number | null,
  mods: Set<string>,
): number {
  if (ur === null) return 0

  const expBase = 5 * Math.max(attrs.starRating / 0.115, 1) - 4
  let diffValue = Math.pow(expBase, 2.25) / 1150

  const lengthBonus = 1 + 0.1 * Math.min(1, attrs.maxCombo / 1500)
  diffValue *= lengthBonus
  diffValue *= Math.pow(0.986, effectiveMissCount)

  if (mods.has('EZ')) diffValue *= 0.9
  if (mods.has('HD')) diffValue *= 1.025
  if (mods.has('HR')) diffValue *= 1.10
  if (mods.has('FL')) diffValue *= Math.max(1, 1.05 - Math.min(attrs.monoStaminaFactor / 50, 1) * lengthBonus)

  const accScalingExp = 2 + attrs.monoStaminaFactor
  const accScalingShift = 300 - 100 * attrs.monoStaminaFactor
  diffValue *= Math.pow(erf(accScalingShift / (Math.SQRT2 * ur)), accScalingExp)

  return diffValue
}

function computeAccuracyValue(
  attrs: TaikoClassicDifficultyAttributes,
  ur: number | null,
  totalHits: number,
  mods: Set<string>,
): number {
  if (attrs.greatHitWindow <= 0 || ur === null) return 0

  let accValue = Math.pow(70 / ur, 1.1) * Math.pow(attrs.starRating, 0.4) * 100
  const lengthBonus = Math.min(1.15, Math.pow(totalHits / 1500, 0.3))
  if (mods.has('HD') && mods.has('FL')) accValue *= Math.max(1, 1.05 * lengthBonus)
  return accValue
}

export class TaikoClassicPerformanceCalculator implements PerformanceCalculator {
  readonly version = 'classic' as const
  readonly mode = 'taiko' as const

  calculate(attributes: DifficultyAttributes, score: ScoreInput): number {
    if (attributes.mode !== 'taiko' || attributes.version !== 'classic') {
      throw new Error('TaikoClassicPerformanceCalculator received attributes from a different mode/version')
    }
    const attrs = attributes as TaikoClassicDifficultyAttributes

    const totalHits = score.countGreat + score.countOk + score.countMeh + score.countMiss
    if (totalHits === 0) return 0

    const mods = normalizeMods(score.mods)
    const totalSuccessfulHits = score.countGreat + score.countOk

    const ur = computeDeviationUpperBound(attrs, score.countGreat, totalSuccessfulHits, totalHits)
    const estimatedUnstableRate = ur === null ? null : ur * 10

    const effectiveMissCount = totalSuccessfulHits > 0
      ? Math.max(1000 / totalSuccessfulHits, 1) * score.countMiss
      : 0

    let multiplier = 1.13
    if (mods.has('HD')) multiplier *= 1.075
    if (mods.has('EZ')) multiplier *= 0.95

    const diffValue = computeDifficultyValue(attrs, effectiveMissCount, estimatedUnstableRate, mods)
    const accValue = computeAccuracyValue(attrs, estimatedUnstableRate, totalHits, mods)

    return Math.pow(Math.pow(diffValue, 1.1) + Math.pow(accValue, 1.1), 1 / 1.1) * multiplier
  }
}
