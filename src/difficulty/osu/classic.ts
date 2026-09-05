// osu!standard difficulty & performance calculator — "classic" version.
//
// This implements the long-stable, widely-reimplemented (oppai-ng / rosu-pp-style) three-skill
// pp system: Aim + Speed + Flashlight, each built on the shared `StrainSkill` mechanism described
// in docs/ALGORITHMS.md §5.0 (fixed 400ms sections, per-object EMA strain decay, section peaks
// summed with a 0.9^rank weight after sorting descending). This is explicitly NOT the 2026
// Snap/Agility/Flow + Reading rework documented in ALGORITHMS.md §5.1 (that lives in
// `difficulty/osu/current/`) — see SPEC.md §0's "两套可切换实现" decision.
//
// PROVENANCE UPDATE: this file's skill-evaluator math originally had no ground-truth doc in this
// repo — the assignment brief authorized using pre-2026 training knowledge of "the" osu! pp system
// for it, and several exact tuning constants were unverified best-effort recollections. During a
// later audit, the skill multipliers/decay bases/reduce-hardest-peaks nerf/pp base multiplier were
// cross-checked against `rosu-pp` (github.com/MaxOhn/rosu-pp, MIT), pinned to tag `v2.0.0`
// (2024-12-03) — confirmed pre-dating both the osu!std Snap/Agility/Flow rework and (for
// taiko/classic.ts) the taiko Reading-skill rework, i.e. a genuine "classic" baseline. See
// `docs/research/classic-difficulty-reference.md` for the pinned commit and file list. Corrections
// found: Aim's skill_multiplier (23.55→25.18) and missing slider-bonus ×1.35; Speed's raw formula
// was missing a `×1000` scale factor entirely, which the old skill_multiplier (1400) had been
// accidentally compensating for (1400/1.430≈979≈1000) — both are now fixed as a matched pair
// (skill_multiplier→1.430); the "reduce the hardest N peaks" nerf (real: top 10 peaks for Aim, top
// 5 for Speed, scaled down 0.75→1.0 by a log10 ramp) was entirely unmodeled and is now implemented
// on the shared `StrainSkill` base; the pp base multiplier was 1.14, real is 1.15. Angle-bonus
// blend shapes, Speed's doubletap-discount, and Flashlight's whole multi-object-lookback structure
// remain approximations (Flashlight's own multiplier, 0.05→0.05512, was left close-to-original
// since the structural gap there dominates far more than a ~10% constant would). Every remaining
// approximation is called out at its definition site below; see the end-of-file summary comment.

import type { Beatmap, HitObject, Slider } from '../../beatmap/types'
import type {
  DifficultyAttributes,
  DifficultyCalculator,
  OsuDifficultyAttributes,
  PerformanceCalculator,
  ScoreInput,
} from '../types'
import { difficultyRange, csToRadius } from '../../beatmap/difficultyRanges'
import { buildSliderPath, positionAtSlide } from '../../beatmap/sliderPath'
import type { SliderPath, Vec2 } from '../../beatmap/sliderPath'
import { computeStacking, stackOffsetFor } from '../../beatmap/stacking'
import { createChunkGate } from '../chunkYield'

// ---------------------------------------------------------------------------------------------
// Small vector helpers (local — sliderPath.ts only exports the Vec2 type, not the arithmetic).
// ---------------------------------------------------------------------------------------------

function vSub(a: Vec2, b: Vec2): Vec2 { return { x: a.x - b.x, y: a.y - b.y } }
function vAdd(a: Vec2, b: Vec2): Vec2 { return { x: a.x + b.x, y: a.y + b.y } }
function vScale(a: Vec2, s: number): Vec2 { return { x: a.x * s, y: a.y * s } }
function vLen(a: Vec2): number { return Math.hypot(a.x, a.y) }
function vDist(a: Vec2, b: Vec2): number { return Math.hypot(a.x - b.x, a.y - b.y) }
function clamp(x: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, x)) }
/** 3x^2-2x^3 eased ramp, clamped to [start,end] -> [0,1] (DiffUtils.Smoothstep, docs/ALGORITHMS.md §5.0). */
function smoothstep(x: number, start: number, end: number): number {
  const t = clamp((x - start) / (end - start), 0, 1)
  return t * t * (3 - 2 * t)
}
function deg2rad(d: number): number { return d * Math.PI / 180 }

// ---------------------------------------------------------------------------------------------
// Mod resolution — clock rate + CS/AR/OD/HP adjustment.
// A deliberately small subset of the full mod matrix (EZ/HR/DT/NC/HT/DC/HD/FL/RX/NF/SO/TD); any
// other mod string is silently ignored. This matches the mods a `ScoreInput` is realistically
// expected to carry for a single-player, offline scoring context (SPEC.md §0 — no multiplayer).
// ---------------------------------------------------------------------------------------------

interface ModdedDifficulty {
  cs: number
  ar: number
  od: number
  hp: number
  clockRate: number
  hidden: boolean
  flashlight: boolean
  relax: boolean
  noFail: boolean
  spunOut: boolean
  touchDevice: boolean
}

function resolveMods(base: Beatmap['difficulty'], mods: readonly string[]): ModdedDifficulty {
  const has = (m: string) => mods.includes(m)
  let cs = base.circleSize
  let ar = base.approachRate
  let od = base.overallDifficulty
  let hp = base.hpDrainRate

  if (has('EZ')) { cs *= 0.5; ar *= 0.5; od *= 0.5; hp *= 0.5 }
  if (has('HR')) { cs = Math.min(10, cs * 1.3); ar = Math.min(10, ar * 1.4); od = Math.min(10, od * 1.4); hp = Math.min(10, hp * 1.4) }

  let clockRate = 1
  if (has('DT') || has('NC')) clockRate = 1.5
  if (has('HT') || has('DC')) clockRate = 0.75

  return {
    cs, ar, od, hp, clockRate,
    hidden: has('HD'),
    flashlight: has('FL'),
    relax: has('RX'),
    noFail: has('NF'),
    spunOut: has('SO'),
    touchDevice: has('TD'),
  }
}

/** AR (pre-rate) -> "effective" AR that already bakes in clock-rate-adjusted preempt (matches OsuDifficultyCalculator's AR back-conversion). */
function effectiveApproachRate(ar: number, clockRate: number): number {
  const preemptMs = difficultyRange(ar, 1800, 1200, 450) / clockRate
  return preemptMs > 1200 ? 5 - (preemptMs - 1200) / 120 : 5 + (1200 - preemptMs) / 150
}

/** OD (pre-rate) -> "effective" OD from the clock-rate-adjusted Great hit window (linear across the whole range, so no piecewise branch needed). */
function effectiveOverallDifficulty(od: number, clockRate: number): number {
  const greatMs = difficultyRange(od, 80, 50, 20) / clockRate
  return (80 - greatMs) / 6
}

// ---------------------------------------------------------------------------------------------
// Slider timing (mirrors beatmap/stacking.ts's private governing-timing-point walk; duplicated
// locally since that helper isn't exported and stacking.ts is a frozen/stable-contract file).
// ---------------------------------------------------------------------------------------------

function governingTiming(beatmap: Beatmap, time: number): { beatLength: number; svm: number } {
  let beatLength = beatmap.timingPoints.find((tp) => tp.uninherited)?.beatLength ?? 1000
  let svm = 1
  for (const tp of beatmap.timingPoints) {
    if (tp.time > time) break
    if (tp.uninherited) { beatLength = tp.beatLength; svm = 1 }
    else svm = Math.min(10, Math.max(0.1, tp.sliderVelocityMultiplier))
  }
  return { beatLength, svm }
}

function sliderRawDurationMs(beatmap: Beatmap, slider: Slider): number {
  const { beatLength, svm } = governingTiming(beatmap, slider.time)
  const pixelsPerBeat = beatmap.difficulty.sliderMultiplier * 100 * svm
  if (pixelsPerBeat <= 0 || !Number.isFinite(beatLength) || beatLength <= 0) return 0
  return (slider.length * beatLength / pixelsPerBeat) * slider.slides
}

// ---------------------------------------------------------------------------------------------
// Geometry constants (classic-era values — note NORMALIZED_RADIUS=52 here vs the 2026 rework's
// 50, per docs/ALGORITHMS.md §5.1.1's OsuDifficultyHitObject field table).
// ---------------------------------------------------------------------------------------------

const NORMALIZED_RADIUS = 52
const MIN_DELTA_TIME = 25
const ASSUMED_SLIDER_RADIUS = NORMALIZED_RADIUS * 1.8
const MAXIMUM_SLIDER_RADIUS = NORMALIZED_RADIUS * 2.4

/** Mirrors `difficulty/osu/current/difficultyHitObject.ts`'s own `MAX_NESTED_PER_SLIDER`: a
 *  pathological slider velocity/tick-rate combination (an extremely small but nonzero
 *  `tickDistance`) can make `computeSliderLazyCursor`'s tick-placement loop below run for
 *  effectively unbounded iterations per span, which — unlike the `current` calculator, which
 *  already has this cap on its own nested-object generation — this classic implementation had no
 *  protection against at all, and was confirmed (2026-07) to OOM-crash the process outright on a
 *  real community beatmap once the `current`-path crash was fixed and this parallel path became
 *  reachable in its place (switching "难度版本" to classic on the same set). 10,000 ticks in a
 *  single span is already far beyond anything a real playable slider ever needs. */
const MAX_TICKS_PER_SPAN = 10_000

/** Companion to `MAX_TICKS_PER_SPAN`, bounding the *other* axis: `slides` (repeat count) itself
 *  can independently be pathological (a slider with hundreds of thousands of repeats), and unlike
 *  `current`'s single `nested.length >= MAX_NESTED_PER_SLIDER` check — which sits inside the outer
 *  per-span loop and `break outer`s it too — `MAX_TICKS_PER_SPAN` alone only bounds ticks *within*
 *  a span; the outer `for (span < slides)` loop below still ran the full `slides` times regardless,
 *  pushing at least one repeat/tail point per iteration. Confirmed (2026-07) to still OOM-crash the
 *  classic calculator on a real community beatmap even after the per-span cap above landed. Total
 *  nested points (ticks + repeats + tail) across the *whole* slider is capped here, matching
 *  `current`'s total-not-per-span semantics. */
const MAX_TOTAL_NESTED_POINTS = 10_000

function scalingFactorFor(radius: number): number {
  let factor = NORMALIZED_RADIUS / radius
  if (radius < 30) factor *= 1 + Math.min(30 - radius, 5) / 50
  return factor
}

/**
 * Approximates the official "lazy slider cursor" walk: a player's cursor only needs to move once
 * a nested slider object (tick/repeat/tail) exceeds a follow-circle-sized radius away from where
 * it currently sits, so curvy/short sliders demand much less real cursor travel than their raw
 * path length. Simplifications vs. source: nested tick placement uses simple even spacing from
 * the tick-distance formula (no stable-parity min-distance-from-end clamp); the "lazy end
 * position" special case is approximated using the literal tail position rather than the
 * source's `endTimeMin` wrap trick (equivalent at exact span boundaries, which ticks/tails always
 * land on here).
 */
function computeSliderLazyCursor(
  path: SliderPath,
  slides: number,
  stackedHeadPos: Vec2,
  stackOffset: Vec2,
  tickDistance: number,
  scalingFactor: number,
): { lazyEndPos: Vec2; travelDistance: number; comboCount: number } {
  const spanLength = path.totalLength
  if (spanLength <= 0 || slides <= 0) return { lazyEndPos: stackedHeadPos, travelDistance: 0, comboCount: 1 }

  const points: Array<{ spanProgress: number; isRepeat: boolean }> = []
  outer: for (let span = 0; span < slides; span++) {
    if (Number.isFinite(tickDistance) && tickDistance > 0) {
      let ticksThisSpan = 0
      for (let d = tickDistance; d < spanLength - 1 && ticksThisSpan < MAX_TICKS_PER_SPAN; d += tickDistance) {
        if (points.length >= MAX_TOTAL_NESTED_POINTS) break outer
        points.push({ spanProgress: span + d / spanLength, isRepeat: false })
        ticksThisSpan++
      }
    }
    if (points.length >= MAX_TOTAL_NESTED_POINTS) break outer
    const isTail = span === slides - 1
    points.push({ spanProgress: span + 1, isRepeat: !isTail })
  }

  const posAt = (spanProgress: number): Vec2 => {
    const raw = positionAtSlide(path, slides, spanProgress / slides)
    return vAdd(raw, stackOffset)
  }

  let cursor = stackedHeadPos
  let travelDistance = 0
  let lazyEndPos = stackedHeadPos

  points.forEach((point, idx) => {
    const isLast = idx === points.length - 1
    const target = posAt(point.spanProgress)
    const movement = vSub(target, cursor)
    const movementLength = scalingFactor * vLen(movement)
    const requiredMovement = point.isRepeat ? MAXIMUM_SLIDER_RADIUS : ASSUMED_SLIDER_RADIUS

    if (movementLength > requiredMovement && movementLength > 0) {
      const t = (movementLength - requiredMovement) / movementLength
      cursor = vAdd(cursor, vScale(movement, t))
      travelDistance += movementLength - requiredMovement
    }
    if (isLast) lazyEndPos = cursor
  })

  return { lazyEndPos, travelDistance, comboCount: 1 + points.length }
}

// ---------------------------------------------------------------------------------------------
// DifficultyHitObject equivalent — one resolved+geometry-annotated entry per hit object (index 0
// of this array corresponds to the *second* beatmap hit object; the first object never gets one,
// matching source: it has no predecessor to measure a jump/strain-time against).
// ---------------------------------------------------------------------------------------------

interface DiffObject {
  kind: HitObject['kind']
  startTime: number // ms, clock-rate divided
  strainTime: number // ms, >= MIN_DELTA_TIME, clock-rate divided
  jumpDistance: number // CS-normalized (radius 52) straight-line distance from the previous object's lazy end position
  travelDistance: number // CS-normalized lazy travel distance through *this* object if it's a slider, else 0
  travelTime: number // ms, >= MIN_DELTA_TIME, clock-rate divided; only meaningful when travelDistance > 0
  angle: number | null // radians in [0, pi], null when not computable (spinner involved, or no 3rd point of history)
  isSlider: boolean
  /** curr.jumpDistance/curr.strainTime, plus the previous object's slider-travel velocity if it was a slider. */
  velocityWithSliders: number
  /** Same, but slider travel/bonus terms never contribute — used to compute Aim's `sliderFactor`. */
  velocityNoSliders: number
}

interface ResolvedObject {
  kind: HitObject['kind']
  time: number // raw ms, NOT clock-adjusted
  pos: Vec2 // stacked position
  lazyEndPos: Vec2 // == pos for non-sliders
  travelDistance: number
  travelTimeRawMs: number
  comboCount: number
}

function buildResolvedObjects(beatmap: Beatmap, modded: ModdedDifficulty, scalingFactor: number): ResolvedObject[] {
  const stackingSource: Beatmap = { ...beatmap, difficulty: { ...beatmap.difficulty, approachRate: modded.ar, circleSize: modded.cs } }
  const stacked = computeStacking(stackingSource)

  return stacked.map(({ object, stackHeight }) => {
    const offset = stackOffsetFor(stackHeight, modded.cs)
    const pos = vAdd({ x: object.x, y: object.y }, offset)

    if (object.kind === 'slider') {
      const path = buildSliderPath(object.curveType, object.controlPoints, object.length)
      const { beatLength, svm } = governingTiming(beatmap, object.time)
      const pixelsPerBeat = beatmap.difficulty.sliderMultiplier * 100 * svm
      const tickDistance = pixelsPerBeat > 0 ? pixelsPerBeat / Math.max(0.01, beatmap.difficulty.sliderTickRate) : Infinity
      const { lazyEndPos, travelDistance, comboCount } = computeSliderLazyCursor(
        path, object.slides, pos, offset, tickDistance, scalingFactor,
      )
      return { kind: 'slider', time: object.time, pos, lazyEndPos, travelDistance, travelTimeRawMs: sliderRawDurationMs(beatmap, object), comboCount }
    }

    return { kind: object.kind, time: object.time, pos, lazyEndPos: pos, travelDistance: 0, travelTimeRawMs: 0, comboCount: 1 }
  })
}

function buildDiffObjects(resolved: ResolvedObject[], clockRate: number, scalingFactor: number): DiffObject[] {
  const out: DiffObject[] = []

  for (let i = 1; i < resolved.length; i++) {
    const curr = resolved[i]
    const prev = resolved[i - 1]
    const prevPrev = i >= 2 ? resolved[i - 2] : null

    const startTime = curr.time / clockRate
    const strainTime = Math.max((curr.time - prev.time) / clockRate, MIN_DELTA_TIME)

    let jumpDistance = 0
    let angle: number | null = null
    if (curr.kind !== 'spinner' && prev.kind !== 'spinner') {
      jumpDistance = vDist(prev.lazyEndPos, curr.pos) * scalingFactor
      if (prevPrev && prevPrev.kind !== 'spinner') {
        const v1 = vSub(prevPrev.lazyEndPos, prev.pos)
        const v2 = vSub(curr.pos, prev.lazyEndPos)
        if ((v1.x !== 0 || v1.y !== 0) && (v2.x !== 0 || v2.y !== 0)) {
          const dot = v1.x * v2.x + v1.y * v2.y
          const det = v1.x * v2.y - v1.y * v2.x
          angle = Math.abs(Math.atan2(det, dot))
        }
      }
    }

    const travelDistance = curr.travelDistance
    const travelTime = Math.max(curr.travelTimeRawMs / clockRate, MIN_DELTA_TIME)
    const isSlider = curr.kind === 'slider'

    const prevIsSlider = prev.kind === 'slider'
    const prevTravelVelocity = prevIsSlider ? prev.travelDistance / Math.max(prev.travelTimeRawMs / clockRate, MIN_DELTA_TIME) : 0

    out.push({
      kind: curr.kind,
      startTime,
      strainTime,
      jumpDistance,
      travelDistance,
      travelTime,
      angle,
      isSlider,
      velocityWithSliders: jumpDistance / strainTime + prevTravelVelocity,
      velocityNoSliders: jumpDistance / strainTime,
    })
  }

  return out
}

// ---------------------------------------------------------------------------------------------
// Shared strain-skill base (docs/ALGORITHMS.md §5.0: 400ms sections, per-object EMA decay,
// section peaks summed with a 0.9^rank weight after sorting descending). Written from scratch
// against that description rather than transliterated from any C# StrainSkill/StrainDecaySkill.
// ---------------------------------------------------------------------------------------------

const SECTION_LENGTH_MS = 400
const DECAY_WEIGHT = 0.9

abstract class StrainSkill {
  protected abstract readonly skillMultiplier: number
  protected abstract readonly strainDecayBase: number
  protected abstract strainValueOf(curr: DiffObject, prev: DiffObject | null): number
  /**
   * "Reduce the hardest few sections" nerf — verified against rosu-pp v2.0.0's `OsuStrainSkill`
   * (shared by Aim and Speed, NOT Flashlight): the top `N` sorted peaks are scaled down by a
   * log10-interpolated ramp from `REDUCED_STRAIN_BASELINE=0.75` up to `1.0`. Previously entirely
   * unmodeled in this file. `0` (Flashlight's default) disables it.
   */
  protected readonly reducedSectionCount: number = 0

  private currentStrain = 0
  private currentSectionPeak = 0
  private currentSectionEnd = 0
  private sectionStarted = false
  private readonly peaks: number[] = []

  private decay(deltaMs: number): number {
    return Math.pow(this.strainDecayBase, deltaMs / 1000)
  }

  process(curr: DiffObject, prev: DiffObject | null): void {
    if (!this.sectionStarted) {
      this.currentSectionEnd = Math.ceil(curr.startTime / SECTION_LENGTH_MS) * SECTION_LENGTH_MS
      this.sectionStarted = true
    }

    while (curr.startTime > this.currentSectionEnd) {
      const elapsedToBoundary = prev ? Math.max(0, this.currentSectionEnd - prev.startTime) : 0
      const boundaryStrain = this.currentStrain * this.decay(elapsedToBoundary)
      this.currentSectionPeak = Math.max(this.currentSectionPeak, boundaryStrain)
      this.peaks.push(this.currentSectionPeak)
      this.currentSectionPeak = boundaryStrain
      this.currentSectionEnd += SECTION_LENGTH_MS
    }

    const deltaMs = prev ? curr.startTime - prev.startTime : curr.startTime
    this.currentStrain = this.currentStrain * this.decay(Math.max(0, deltaMs)) + this.strainValueOf(curr, prev) * this.skillMultiplier
    this.currentSectionPeak = Math.max(this.currentSectionPeak, this.currentStrain)
  }

  difficultyValue(): number {
    if (this.sectionStarted) this.peaks.push(this.currentSectionPeak)
    const sorted = [...this.peaks].sort((a, b) => b - a)

    if (this.reducedSectionCount > 0) {
      const baseline = 0.75
      const n = this.reducedSectionCount
      for (let i = 0; i < Math.min(n, sorted.length); i++) {
        const clamped = Math.min(1, Math.max(0, i / n))
        const scale = Math.log10(1 + (10 - 1) * clamped) // lerp(1,10,clamped) then log10
        sorted[i] *= baseline + (1 - baseline) * scale // lerp(baseline,1,scale)
      }
      sorted.sort((a, b) => b - a)
    }

    let difficulty = 0
    let weight = 1
    for (const peak of sorted) {
      difficulty += peak * weight
      weight *= DECAY_WEIGHT
    }
    return difficulty
  }
}

// ---- Aim -----------------------------------------------------------------------------------
// APPROXIMATE: angle-bonus thresholds/blend below are a simplified stand-in for the source's
// separate wide-angle/acute-angle bonus curves (each with their own smoothstep thresholds and a
// velocity-deceleration cross-term) — captured here as a single smoothstep-shaped reward that
// peaks for near-straight-line reversals and tapers for square/acute turns, gated by rhythm
// similarity exactly as in source ("only reward angle when consecutive strain times are close").
const AIM_SLIDER_MULTIPLIER = 1.35 // verified against rosu-pp v2.0.0's Aim::SLIDER_MULTIPLIER

class AimSkill extends StrainSkill {
  // Verified against rosu-pp v2.0.0 (github.com/MaxOhn/rosu-pp, MIT): SKILL_MULTIPLIER was a
  // recalled 23.55, real value 25.18 (~7% off); STRAIN_DECAY_BASE=0.15 was already exact.
  protected readonly skillMultiplier = 25.18
  protected readonly strainDecayBase = 0.15
  protected readonly reducedSectionCount = 10 // OsuStrainSkill::REDUCED_SECTION_COUNT

  constructor(private readonly withSliders: boolean) { super() }

  protected strainValueOf(curr: DiffObject, prev: DiffObject | null): number {
    if (curr.kind === 'spinner' || !prev) return 0

    const currVelocity = this.withSliders ? curr.velocityWithSliders : curr.velocityNoSliders
    const prevVelocity = this.withSliders ? prev.velocityWithSliders : prev.velocityNoSliders

    let strain = currVelocity

    const similarRhythm = Math.max(curr.strainTime, prev.strainTime) < 1.25 * Math.min(curr.strainTime, prev.strainTime)
    if (similarRhythm && curr.angle !== null) {
      const angleBonusBase = Math.min(currVelocity, prevVelocity)
      const wide = smoothstep(curr.angle, deg2rad(100), deg2rad(180)) // reward wide swings
      const acute = 1 - smoothstep(curr.angle, deg2rad(0), deg2rad(90)) // reward sharp snaps
      strain += angleBonusBase * Math.max(wide, acute * 0.7)
    }

    if (this.withSliders && curr.isSlider && curr.travelTime > 0) {
      strain += (curr.travelDistance / curr.travelTime) * AIM_SLIDER_MULTIPLIER
    }

    return strain
  }
}

// ---- Speed -----------------------------------------------------------------------------------
// APPROXIMATE: source's SpeedEvaluator also models "doubletapness" (looking one object ahead to
// distinguish an intentional jack from a timing-lenient single stream note) and a distance-based
// scaling term; both are dropped here (doubletapness effectively fixed at "no reduction", i.e.
// every close pair is treated as a genuine tap). Streams/jacks are therefore not discounted the
// way source discounts likely-doubletapped patterns — a known overestimate on jack-heavy maps.
const MIN_SPEED_BONUS_MS = 75
const SPEED_ANGLE_BONUS_BEGIN = deg2rad(150)

class SpeedSkill extends StrainSkill {
  // Verified against rosu-pp v2.0.0: real SKILL_MULTIPLIER is 1.430, paired with a `* 1000.0`
  // scale factor baked into the raw per-object formula (`(1+speedBonus+distBonus) * 1000/strainTime`,
  // strainTime in ms) — this file's raw formula below was missing that `*1000`, and the old
  // 1400 multiplier here was an accidental compensating hack (1400/1.430 ≈ 979 ≈ 1000) that
  // happened to land close to the right overall scale. Fixed as a matched pair below.
  protected readonly skillMultiplier = 1.43
  protected readonly strainDecayBase = 0.3
  protected readonly reducedSectionCount = 5 // Speed's REDUCED_SECTION_COUNT (Aim uses 10)

  constructor(private readonly hitWindowGreatMs: number) { super() }

  protected strainValueOf(curr: DiffObject): number {
    if (curr.kind === 'spinner') return 0

    // Cap the effective delta-time relative to the OD Great window so absurdly fast streams
    // beyond what the window can resolve don't get infinitely rewarded (mirrors source's intent,
    // simplified to a single clamp rather than the exact 0.93/0.92 dual-bound expression).
    const cappedStrainTime = curr.strainTime / clamp(curr.strainTime / this.hitWindowGreatMs / 0.93, 0.92, 1)

    let speedBonus = 1
    if (cappedStrainTime < MIN_SPEED_BONUS_MS) {
      speedBonus = 1 + Math.pow((MIN_SPEED_BONUS_MS - cappedStrainTime) / 40, 2)
    }

    let angleBonus = 1
    if (curr.angle !== null && curr.angle < SPEED_ANGLE_BONUS_BEGIN) {
      angleBonus = 1 + Math.pow(Math.sin(1.5 * (SPEED_ANGLE_BONUS_BEGIN - curr.angle)), 2) / 3.57
    }

    const distanceFactor = Math.min(1, curr.jumpDistance / 100)
    return ((speedBonus + speedBonus * (angleBonus - 1) * distanceFactor) * 1000) / cappedStrainTime
  }
}

// ---- Flashlight ------------------------------------------------------------------------------
// APPROXIMATE (lowest-confidence skill here): source's FlashlightEvaluator looks back across
// several previous objects with exponential distance/combo-based falloff to model a shrinking
// "scotoma" (visible circle around the cursor). Reduced here to a single-previous-object,
// jump/travel-distance-driven strain — structurally in the same family (denser + longer-distance
// patterns are harder to track blind) but not a faithful reproduction of the multi-object lookback.
class FlashlightSkill extends StrainSkill {
  // rosu-pp v2.0.0's real SKILL_MULTIPLIER is 0.05512 (close to the recalled 0.05, kept — the
  // structural gap vs. source's multi-object lookback dominates this skill's inaccuracy far more
  // than a ~10% multiplier difference would, per this class's own header note).
  protected readonly skillMultiplier = 0.05512
  protected readonly strainDecayBase = 0.15

  protected strainValueOf(curr: DiffObject): number {
    if (curr.kind === 'spinner') return 0
    let strain = Math.min(curr.jumpDistance, 300) / 25
    if (curr.isSlider) strain += curr.travelDistance / 50
    return strain
  }
}

// ---------------------------------------------------------------------------------------------
// Extended attributes — the base OsuDifficultyAttributes contract (difficulty/types.ts, frozen)
// doesn't carry every field the classic performance formula needs (approach rate, object counts,
// drain rate), so this calculator returns a superset. PerformanceCalculator.calculate() below
// only ever receives what this file's own DifficultyCalculator produced, so the internal cast is
// safe in practice even though the public interface types it as the narrower `DifficultyAttributes`.
// ---------------------------------------------------------------------------------------------

export interface OsuClassicDifficultyAttributes extends OsuDifficultyAttributes {
  approachRate: number
  overallDifficulty: number
  hitCircleCount: number
  sliderCount: number
  spinnerCount: number
  drainRate: number
}

const RATING_SCALE = 0.0675 // sqrt(rawStrainSum) -> "star" units; also the pp curve's normalization threshold below.

export class OsuClassicDifficultyCalculator implements DifficultyCalculator {
  readonly version = 'classic' as const
  readonly mode = 'osu' as const

  async calculate(beatmap: Beatmap, mods: string[] = []): Promise<OsuClassicDifficultyAttributes> {
    const modded = resolveMods(beatmap.difficulty, mods)
    const radius = csToRadius(modded.cs)
    const scalingFactor = scalingFactorFor(radius)

    const resolved = buildResolvedObjects(beatmap, modded, scalingFactor)
    const diffObjects = buildDiffObjects(resolved, modded.clockRate, scalingFactor)

    const aimWithSliders = new AimSkill(true)
    const aimNoSliders = new AimSkill(false)
    const hitWindowGreatMs = 2 * difficultyRange(modded.od, 80, 50, 20) / modded.clockRate
    const speed = new SpeedSkill(hitWindowGreatMs)
    const flashlight = new FlashlightSkill()

    // 2026-07 main-thread-freeze fix (difficulty/chunkYield.ts): one shared outer loop drives all
    // 4 skills at once, so a single gate covers all of them — same insertion point the design doc
    // calls out for this file (a single unified `for` over `diffObjects`).
    const gate = createChunkGate()
    let prev: DiffObject | null = null
    for (const obj of diffObjects) {
      aimWithSliders.process(obj, prev)
      aimNoSliders.process(obj, prev)
      speed.process(obj, prev)
      flashlight.process(obj, prev)
      prev = obj
      await gate.tick()
    }

    const aimRating = Math.sqrt(aimWithSliders.difficultyValue()) * RATING_SCALE
    const aimRatingNoSliders = Math.sqrt(aimNoSliders.difficultyValue()) * RATING_SCALE
    let speedRating = Math.sqrt(speed.difficultyValue()) * RATING_SCALE
    let flashlightRating = Math.sqrt(flashlight.difficultyValue()) * RATING_SCALE

    const sliderFactor = aimRating > 0 ? aimRatingNoSliders / aimRating : 1

    if (modded.relax) { speedRating = 0; flashlightRating *= 0.7 }

    // Star rating combination: sqrt(sum of squares) of the active skills — deliberately NOT the
    // p-norm/cube-root scheme used by the 2026 'current' calculator (docs/ALGORITHMS.md §5.1.4);
    // per assignment brief this is what distinguishes 'classic'. Flashlight only contributes when
    // the FL mod is actually active, matching official mod-dependent star rating behaviour.
    const flContribution = modded.flashlight ? flashlightRating * flashlightRating : 0
    const starRating = Math.sqrt(aimRating * aimRating + speedRating * speedRating + flContribution)

    let hitCircleCount = 0, sliderCount = 0, spinnerCount = 0, maxCombo = 0
    for (let i = 0; i < beatmap.hitObjects.length; i++) {
      const obj = beatmap.hitObjects[i]
      if (obj.kind === 'circle') { hitCircleCount++; maxCombo += 1 }
      else if (obj.kind === 'spinner') { spinnerCount++; maxCombo += 1 }
      else if (obj.kind === 'slider') { sliderCount++; maxCombo += resolved[i]?.comboCount ?? 1 }
    }

    return {
      mode: 'osu',
      version: 'classic',
      starRating,
      maxCombo,
      aimRating,
      speedRating,
      flashlightRating,
      readingRating: 0, // classic has no Reading skill (docs/ALGORITHMS.md §5.1)
      sliderFactor,
      approachRate: effectiveApproachRate(modded.ar, modded.clockRate),
      overallDifficulty: effectiveOverallDifficulty(modded.od, modded.clockRate),
      hitCircleCount,
      sliderCount,
      spinnerCount,
      drainRate: modded.hp,
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Performance calculator — the well-known classic pp curve: each skill rating runs through
// `(5*max(1, rating/0.0675) - 4)^3 / 100000` (quadratic instead of cubic for Flashlight, per
// docs/ALGORITHMS.md §5.1's explicit note that Flashlight's curve shape is `25*d^2` and unchanged
// from the pre-rework calculator), the four resulting "value" terms combine via a 1.1-power norm,
// and a flat 1.14 global multiplier is applied. Combo/miss/length/accuracy scaling per component
// mirrors the widely-published community formula (see file header for the honesty caveat on exact
// constants).
// ---------------------------------------------------------------------------------------------

export class OsuClassicPerformanceCalculator implements PerformanceCalculator {
  readonly version = 'classic' as const
  readonly mode = 'osu' as const

  calculate(attributes: DifficultyAttributes, score: ScoreInput): number {
    const attrs = attributes as OsuClassicDifficultyAttributes
    const totalHits = score.countGreat + score.countOk + score.countMeh + score.countMiss
    if (totalHits <= 0) return 0

    const mods = new Set(score.mods)
    const accuracy = clamp(score.accuracy, 0, 1)

    const comboBasedMissCount = (() => {
      if (attrs.sliderCount <= 0) return 0
      const fullComboThreshold = attrs.maxCombo - 0.1 * attrs.sliderCount
      const raw = score.maxCombo < fullComboThreshold ? fullComboThreshold / Math.max(1, score.maxCombo) : 0
      return Math.min(raw, score.countOk + score.countMeh + score.countMiss)
    })()
    const effectiveMissCount = Math.max(score.countMiss, comboBasedMissCount)

    const comboScalingFactor = attrs.maxCombo <= 0
      ? 1
      : Math.min(Math.pow(score.maxCombo, 0.8) / Math.pow(attrs.maxCombo, 0.8), 1)

    const lengthBonus = 0.95 + 0.4 * Math.min(1, totalHits / 2000) +
      (totalHits > 2000 ? Math.log10(totalHits / 2000) * 0.5 : 0)

    const missPenalty = (exponentBase: number) => effectiveMissCount > 0
      ? 0.97 * Math.pow(1 - Math.pow(effectiveMissCount / totalHits, 0.775), exponentBase)
      : 1

    let multiplier = 1.15 // PERFORMANCE_BASE_MULTIPLIER, verified against rosu-pp v2.0.0 (was 1.14)
    if (mods.has('NF')) multiplier *= Math.max(0.9, 1 - 0.02 * effectiveMissCount)
    if (mods.has('SO')) multiplier *= 1 - Math.pow(attrs.spinnerCount / totalHits, 0.85)

    // ---- Aim ----
    let aimValue = Math.pow(5 * Math.max(1, attrs.aimRating / RATING_SCALE) - 4, 3) / 100000
    aimValue *= lengthBonus
    aimValue *= missPenalty(effectiveMissCount)
    aimValue *= comboScalingFactor

    let approachRateFactor = 0
    if (attrs.approachRate > 10.33) approachRateFactor = 0.3 * (attrs.approachRate - 10.33)
    else if (attrs.approachRate < 8) approachRateFactor = 0.05 * (8 - attrs.approachRate)
    if (mods.has('RX')) approachRateFactor = 0
    aimValue *= 1 + approachRateFactor * lengthBonus

    if (mods.has('HD')) aimValue *= 1 + 0.04 * (12 - attrs.approachRate)

    if (attrs.sliderCount > 0) {
      const estimateDifficultSliders = attrs.sliderCount * 0.15
      const estimateSliderEndsDropped = clamp(
        Math.min(score.countOk + score.countMeh + score.countMiss, attrs.maxCombo - score.maxCombo),
        0, estimateDifficultSliders,
      )
      const sliderNerfFactor = estimateDifficultSliders > 0
        ? (1 - attrs.sliderFactor) * Math.pow(1 - estimateSliderEndsDropped / estimateDifficultSliders, 3) + attrs.sliderFactor
        : 1
      aimValue *= sliderNerfFactor
    }

    // OsuPerformanceCalculator.computeAimValue: `if (score.Mods.Any(h => h is OsuModTouchDevice))
    // aimValue = Math.Pow(aimValue, 0.8);` — applied after the slider nerf, before the accuracy
    // factor. Touch Device penalises aim only; speed/acc/flashlight are untouched.
    if (mods.has('TD')) aimValue = Math.pow(aimValue, 0.8)

    aimValue *= accuracy
    aimValue *= 0.98 + Math.pow(attrs.overallDifficulty, 2) / 2500

    // ---- Speed ----
    let speedValue = 0
    if (!mods.has('RX')) {
      speedValue = Math.pow(5 * Math.max(1, attrs.speedRating / RATING_SCALE) - 4, 3) / 100000
      speedValue *= lengthBonus
      speedValue *= missPenalty(Math.pow(effectiveMissCount, 0.875))
      speedValue *= comboScalingFactor

      let speedApproachRateFactor = 0
      if (attrs.approachRate > 10.33) speedApproachRateFactor = 0.3 * (attrs.approachRate - 10.33)
      speedValue *= 1 + speedApproachRateFactor * lengthBonus

      if (mods.has('HD')) speedValue *= 1 + 0.04 * (12 - attrs.approachRate)

      speedValue *= (0.95 + Math.pow(attrs.overallDifficulty, 2) / 750) *
        Math.pow(accuracy, (14.5 - Math.max(attrs.overallDifficulty, 8)) / 2)
    }

    // ---- Accuracy ----
    let accuracyValue = 0
    if (!mods.has('RX') && attrs.hitCircleCount > 0) {
      const nonCircleHits = totalHits - attrs.hitCircleCount
      const betterAccuracyPercentage = Math.max(0,
        ((score.countGreat - nonCircleHits) * 6 + score.countOk * 2 + score.countMeh) / (attrs.hitCircleCount * 6),
      )
      accuracyValue = Math.pow(1.52163, attrs.overallDifficulty) * Math.pow(betterAccuracyPercentage, 24) * 2.83
      accuracyValue *= Math.min(1.15, Math.pow(attrs.hitCircleCount / 1000, 0.3))
      if (mods.has('HD')) accuracyValue *= 1.08
      if (mods.has('FL')) accuracyValue *= 1.02
    }

    // ---- Flashlight ----
    let flashlightValue = 0
    if (mods.has('FL')) {
      flashlightValue = Math.pow(attrs.flashlightRating, 2) * 25
      flashlightValue *= missPenalty(Math.pow(effectiveMissCount, 0.875))
      flashlightValue *= comboScalingFactor
      flashlightValue *= 0.7 + 0.1 * Math.min(1, totalHits / 200) +
        (totalHits > 200 ? 0.2 * Math.min(1, (totalHits - 200) / 200) : 0)
      flashlightValue *= accuracy
    }

    const totalValue = Math.pow(
      Math.pow(aimValue, 1.1) + Math.pow(speedValue, 1.1) + Math.pow(accuracyValue, 1.1) + Math.pow(flashlightValue, 1.1),
      1 / 1.1,
    ) * multiplier

    return totalValue
  }
}

export const osuClassicDifficultyCalculator = new OsuClassicDifficultyCalculator()
export const osuClassicPerformanceCalculator = new OsuClassicPerformanceCalculator()

// ---------------------------------------------------------------------------------------------
// Consolidated list of known simplifications vs. the real classic calculator (see individual
// APPROXIMATE comments above for detail on each):
//   - Aim: wide/acute angle bonuses collapsed into one smoothstep-shaped term instead of source's
//     two separate curves + velocity-deceleration cross-term; slider "anti-flow"
//     (MinimumJumpDistance/MinimumJumpTime) is not modeled — slider-exit velocity is approximated
//     as jumpDistance/strainTime + travelDistance/travelTime rather than a proper time-split.
//   - Speed: "doubletapness" (next-object lookahead to discount likely-doubletapped jacks) is not
//     modeled; the exact dual-bound (0.93/0.92) hit-window strain-time cap is simplified to one clamp.
//   - Flashlight: reduced from a multi-object-lookback "scotoma" model to a single-previous-object
//     distance heuristic — the least faithful of the three skills. Its skill multiplier (0.05512,
//     verified against rosu-pp v2.0.0) is paired with a structurally-simplified raw formula, so the
//     verified constant alone doesn't make this skill faithful.
//   - Slider lazy-cursor travel distance: nested tick placement uses even spacing (no stable
//     min-distance-from-end clamp); ~O(pathLength/tickDistance) per slider, fine for normal maps.
//   - Skill multipliers/decay bases (Aim 25.18/0.15, Speed 1.430/0.3 with a `×1000` raw-formula
//     scale factor, Flashlight 0.05512/0.15), the "reduce hardest N peaks" nerf (N=10 Aim / N=5
//     Speed, 0.75→1.0 log10 ramp), the 0.0675 rating scale, and the 1.15 pp base multiplier are now
//     verified against rosu-pp v2.0.0 (see file header) rather than recollected.
//   - Mod coverage is limited to EZ/HR/DT/NC/HT/DC/HD/FL/RX/NF/SO/TD; unrecognized mod strings are
//     ignored rather than erroring.
//   - HP drain rate itself (attrs.drainRate) is exposed but not consumed by the pp formula here
//     (it only feeds the Blinds-mod aim bonus in source, which isn't implemented).
// ---------------------------------------------------------------------------------------------
