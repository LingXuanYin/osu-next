// osu!standard "current" difficulty calculator — DifficultyHitObject preprocessing.
// Ports the geometry described in docs/ALGORITHMS.md §5.1.1 (OsuDifficultyHitObject),
// reimplemented from the documented field descriptions rather than transliterated from C#.
//
// Every skill/evaluator downstream consumes only this module's output, so this is the piece
// that most needs to be right; see the final summary for the specific approximations made here
// (MinimumJumpDistance/Time, the "slider-aware angle variant", lazy-travel-time).

import type { Beatmap, DifficultySection, HitObject, Slider } from '../../../beatmap/types'
import { arToPreemptMs, csToRadius, difficultyRange, preemptToFadeInMs } from '../../../beatmap/difficultyRanges'
import { computeStacking, stackOffsetFor } from '../../../beatmap/stacking'
import { buildSliderPath, positionAtSlide } from '../../../beatmap/sliderPath'
import type { Vec2 } from '../../../beatmap/sliderPath'
import { angleBetween, vDist } from './mathUtils'

export const NORMALISED_RADIUS = 50
export const MIN_DELTA_TIME = 25

export interface AppliedOsuMods {
  clockRate: number
  cs: number
  ar: number
  od: number
  hp: number
  hidden: boolean
  flashlight: boolean
  touchDevice: boolean
  relax: boolean
  autopilot: boolean
  noFail: boolean
  spinOut: boolean
  magnetised: boolean
}

/**
 * Resolves the subset of mods that matter for osu!standard difficulty/performance calc.
 * GAP: only DT/NC, HT/DC, EZ, HR, HD, FL, TD, RX, AP, NF, SO are recognised; Blinds/
 * Traceable/Deflate/Magnetised-strength and other niche mods are not modelled (see summary).
 */
export function applyOsuMods(diff: DifficultySection, mods: readonly string[]): AppliedOsuMods {
  const set = new Set(mods.map((m) => m.toUpperCase()))
  let clockRate = 1
  if (set.has('DT') || set.has('NC')) clockRate = 1.5
  if (set.has('HT') || set.has('DC')) clockRate = 0.75

  let cs = diff.circleSize
  let ar = diff.approachRate
  let od = diff.overallDifficulty
  let hp = diff.hpDrainRate
  if (set.has('EZ')) { cs *= 0.5; ar *= 0.5; od *= 0.5; hp *= 0.5 }
  if (set.has('HR')) {
    cs = Math.min(cs * 1.3, 10)
    ar = Math.min(ar * 1.4, 10)
    od = Math.min(od * 1.4, 10)
    hp = Math.min(hp * 1.4, 10)
  }

  return {
    clockRate,
    cs,
    ar,
    od,
    hp,
    hidden: set.has('HD'),
    flashlight: set.has('FL'),
    touchDevice: set.has('TD'),
    relax: set.has('RX'),
    autopilot: set.has('AP'),
    noFail: set.has('NF'),
    spinOut: set.has('SO'),
    magnetised: set.has('MG') || set.has('MAGNETISED'),
  }
}

/** docs/ALGORITHMS.md Part 1.1/1.2: floor(...)-0.5 quirk, half-window (±) value in ms, unmodded clock rate. */
export function rawGreatHitWindowMs(od: number): number {
  return Math.floor(difficultyRange(od, 80, 50, 20)) - 0.5
}

export interface OsuDifficultyHitObject {
  index: number
  baseObject: HitObject
  lastObject: HitObject | null
  deltaTime: number
  adjustedDeltaTime: number
  startTime: number
  endTime: number
  preempt: number
  jumpDistance: number
  lazyJumpDistance: number
  minimumJumpDistance: number
  minimumJumpTime: number
  travelDistance: number
  travelTime: number
  lazyTravelDistance: number
  lazyTravelTime: number
  angle: number | null
  normalisedVectorAngle: number | null
  smallCircleBonus: number
  overallDifficulty: number
  hitWindowGreat: number
  isSlider: boolean
  isSpinner: boolean
  rawPosition: Vec2
  lazyEndPosition: Vec2
  slides: number
}

interface ResolvedObject {
  object: HitObject
  startTime: number
  endTime: number
  rawPosition: Vec2
  lazyEndPosition: Vec2
  travelDistance: number
  travelTime: number
  lazyTravelDistance: number
  lazyTravelTime: number
  isSlider: boolean
  isSpinner: boolean
  slides: number
}

function governingTiming(beatmap: Beatmap, time: number): { beatLength: number; sliderVelocityMultiplier: number } {
  let beatLength = beatmap.timingPoints.find((tp) => tp.uninherited)?.beatLength ?? 1000
  let sliderVelocityMultiplier = 1
  for (const tp of beatmap.timingPoints) {
    if (tp.time > time) break
    if (tp.uninherited) {
      beatLength = tp.beatLength
      sliderVelocityMultiplier = 1
    } else {
      sliderVelocityMultiplier = Math.min(10, Math.max(0.1, tp.sliderVelocityMultiplier))
    }
  }
  return { beatLength, sliderVelocityMultiplier: Math.max(0.01, sliderVelocityMultiplier) }
}

/**
 * Walks a slider's nested objects (ticks/repeats/tail) and only advances an assumed cursor
 * position when a nested object lands outside an assumed follow-circle radius (1.8x object
 * radius; 2.4x for the tail) — docs/ALGORITHMS.md §5.1.1 `computeSliderCursorPosition`.
 * GAP: exact lazy-travel *time* isn't documented in detail; we approximate it as the full
 * slider duration (a reasonable stand-in given it's mostly used as a velocity divisor).
 */
function resolveSlider(beatmap: Beatmap, slider: Slider, radius: number, stackOffset: Vec2): {
  path: ReturnType<typeof buildSliderPath>
  totalDurationMs: number
  lazyEndPosition: Vec2
  lazyTravelDistance: number
  lazyTravelTime: number
} {
  const { beatLength, sliderVelocityMultiplier } = governingTiming(beatmap, slider.time)
  const pixelsPerBeat = beatmap.difficulty.sliderMultiplier * 100 * sliderVelocityMultiplier
  const velocityPxPerMs = beatLength > 0 ? pixelsPerBeat / beatLength : 0
  const path = buildSliderPath(slider.curveType, slider.controlPoints, slider.length)
  const singleSlideDurationMs = velocityPxPerMs > 0 ? path.totalLength / velocityPxPerMs : 0
  const totalDurationMs = singleSlideDurationMs * Math.max(1, slider.slides)

  const tickDistance = beatmap.difficulty.sliderTickRate > 0
    ? pixelsPerBeat / beatmap.difficulty.sliderTickRate
    : pixelsPerBeat

  interface Nested { fraction: number; isTail: boolean }
  const nested: Nested[] = []
  if (path.totalLength > 0 && tickDistance > 1e-3) {
    for (let s = 0; s < slider.slides; s++) {
      for (let d = tickDistance; d < path.totalLength - 1e-3; d += tickDistance) {
        nested.push({ fraction: (s + d / path.totalLength) / slider.slides, isTail: false })
      }
      if (s < slider.slides - 1) nested.push({ fraction: (s + 1) / slider.slides, isTail: false })
    }
  }
  nested.push({ fraction: 1, isTail: true })

  const headRaw: Vec2 = { x: slider.x + stackOffset.x, y: slider.y + stackOffset.y }
  const followRadius = 1.8 * radius
  const followRadiusTail = 2.4 * radius

  let cursor = headRaw
  let lazyTravelDistance = 0
  for (const n of nested) {
    const p = positionAtSlide(path, slider.slides, n.fraction)
    const target: Vec2 = { x: p.x + stackOffset.x, y: p.y + stackOffset.y }
    const fr = n.isTail ? followRadiusTail : followRadius
    const dx = target.x - cursor.x
    const dy = target.y - cursor.y
    const dist = Math.hypot(dx, dy)
    if (dist > fr) {
      const move = dist - fr
      cursor = { x: cursor.x + (dx / dist) * move, y: cursor.y + (dy / dist) * move }
      lazyTravelDistance += move
    }
  }

  return {
    path,
    totalDurationMs,
    lazyEndPosition: cursor,
    lazyTravelDistance,
    lazyTravelTime: Math.max(1, totalDurationMs),
  }
}

function resolveObjects(beatmap: Beatmap, cs: number): ResolvedObject[] {
  const stacked = computeStacking(beatmap)
  const radius = csToRadius(cs)

  return beatmap.hitObjects.map((object, i) => {
    const stackOffset = stackOffsetFor(stacked[i].stackHeight, cs)
    const rawPosition: Vec2 = { x: object.x + stackOffset.x, y: object.y + stackOffset.y }

    if (object.kind === 'slider') {
      const resolved = resolveSlider(beatmap, object, radius, stackOffset)
      const repeatCount = Math.max(0, object.slides - 1)
      const travelDistance = resolved.lazyTravelDistance * Math.max(1, Math.pow(repeatCount, 0.3))
      return {
        object,
        startTime: object.time,
        endTime: object.time + resolved.totalDurationMs,
        rawPosition,
        lazyEndPosition: resolved.lazyEndPosition,
        travelDistance,
        travelTime: resolved.lazyTravelTime,
        lazyTravelDistance: resolved.lazyTravelDistance,
        lazyTravelTime: resolved.lazyTravelTime,
        isSlider: true,
        isSpinner: false,
        slides: object.slides,
      }
    }

    if (object.kind === 'spinner') {
      return {
        object,
        startTime: object.time,
        endTime: object.endTime,
        rawPosition,
        lazyEndPosition: rawPosition,
        travelDistance: 0,
        travelTime: 1,
        lazyTravelDistance: 0,
        lazyTravelTime: 1,
        isSlider: false,
        isSpinner: true,
        slides: 1,
      }
    }

    // 'circle' (and defensively, any stray 'maniaHold' — not expected for osu!-mode beatmaps).
    const endTime = object.kind === 'maniaHold' ? object.endTime : object.time
    return {
      object,
      startTime: object.time,
      endTime,
      rawPosition,
      lazyEndPosition: rawPosition,
      travelDistance: 0,
      travelTime: 1,
      lazyTravelDistance: 0,
      lazyTravelTime: 1,
      isSlider: false,
      isSpinner: false,
      slides: 1,
    }
  })
}

export interface BeatmapObjectCounts {
  circleCount: number
  sliderCount: number
  spinnerCount: number
}

export function countObjectKinds(beatmap: Beatmap): BeatmapObjectCounts {
  let circleCount = 0, sliderCount = 0, spinnerCount = 0
  for (const o of beatmap.hitObjects) {
    if (o.kind === 'circle') circleCount++
    else if (o.kind === 'slider') sliderCount++
    else if (o.kind === 'spinner') spinnerCount++
  }
  return { circleCount, sliderCount, spinnerCount }
}

/**
 * Rough max-combo estimate: circles = 1, sliders = head + ticks + repeats + tail, spinners
 * approximated as a single combo increment (GAP: real spinner bonus-tick combo depends on
 * rotation count/duration which we don't model in a difficulty-calc-only pass).
 */
export function estimateMaxCombo(beatmap: Beatmap): number {
  let combo = 0
  for (const object of beatmap.hitObjects) {
    if (object.kind === 'circle') { combo += 1; continue }
    if (object.kind === 'spinner') { combo += 1; continue }
    if (object.kind === 'maniaHold') { combo += 1; continue }
    const slider = object
    const { sliderVelocityMultiplier } = governingTiming(beatmap, slider.time)
    const pixelsPerBeat = beatmap.difficulty.sliderMultiplier * 100 * sliderVelocityMultiplier
    const tickDistance = beatmap.difficulty.sliderTickRate > 0 ? pixelsPerBeat / beatmap.difficulty.sliderTickRate : pixelsPerBeat
    const path = buildSliderPath(slider.curveType, slider.controlPoints, slider.length)
    let ticksPerSlide = 0
    if (path.totalLength > 0 && tickDistance > 1e-3) {
      for (let d = tickDistance; d < path.totalLength - 1e-3; d += tickDistance) ticksPerSlide++
    }
    combo += 1 + slider.slides * ticksPerSlide + Math.max(0, slider.slides - 1) + 1
  }
  return combo
}

export function buildDifficultyHitObjects(beatmap: Beatmap, mods: AppliedOsuMods): OsuDifficultyHitObject[] {
  const resolved = resolveObjects(beatmap, mods.cs)
  const radius = csToRadius(mods.cs)
  const scalingFactor = NORMALISED_RADIUS / radius
  const smallCircleBonus = Math.max(1, 1 + (30 - radius) / 70)
  const preemptMs = arToPreemptMs(mods.ar) / mods.clockRate
  const rawGreatWindow = rawGreatHitWindowMs(mods.od)
  const hitWindowGreat = (2 * rawGreatWindow) / mods.clockRate
  const overallDifficulty = (79.5 - hitWindowGreat / 2) / 6

  const result: OsuDifficultyHitObject[] = []

  for (let i = 1; i < resolved.length; i++) {
    const current = resolved[i]
    const previous = resolved[i - 1]
    const prevPrev = i >= 2 ? resolved[i - 2] : null

    const deltaTime = (current.startTime - previous.startTime) / mods.clockRate
    const adjustedDeltaTime = Math.max(deltaTime, MIN_DELTA_TIME)

    let jumpDistance = 0
    let lazyJumpDistance = 0
    let minimumJumpDistance = 0
    if (!current.isSpinner && !previous.isSpinner) {
      jumpDistance = vDist(previous.rawPosition, current.rawPosition) * scalingFactor
      lazyJumpDistance = vDist(previous.lazyEndPosition, current.rawPosition) * scalingFactor
      minimumJumpDistance = previous.isSlider
        ? Math.min(lazyJumpDistance, vDist(previous.rawPosition, current.rawPosition) * scalingFactor)
        : jumpDistance
    }
    const minimumJumpTime = adjustedDeltaTime

    let angle: number | null = null
    let normalisedVectorAngle: number | null = null
    if (prevPrev && !current.isSpinner && !previous.isSpinner && !prevPrev.isSpinner) {
      const vertex = previous.isSlider ? previous.lazyEndPosition : previous.rawPosition
      const prevPrevPos = prevPrev.isSlider ? prevPrev.lazyEndPosition : prevPrev.rawPosition
      angle = angleBetween(prevPrevPos, vertex, current.rawPosition)
    }
    if (!current.isSpinner && !previous.isSpinner) {
      const dx = current.rawPosition.x - previous.rawPosition.x
      const dy = current.rawPosition.y - previous.rawPosition.y
      normalisedVectorAngle = Math.atan2(Math.abs(dy), Math.abs(dx))
    }

    result.push({
      index: result.length,
      baseObject: current.object,
      lastObject: previous.object,
      deltaTime,
      adjustedDeltaTime,
      startTime: current.startTime / mods.clockRate,
      endTime: current.endTime / mods.clockRate,
      preempt: preemptMs,
      jumpDistance,
      lazyJumpDistance,
      minimumJumpDistance,
      minimumJumpTime,
      travelDistance: current.travelDistance * scalingFactor,
      travelTime: Math.max(1, current.travelTime / mods.clockRate),
      lazyTravelDistance: current.lazyTravelDistance * scalingFactor,
      lazyTravelTime: Math.max(1, current.lazyTravelTime / mods.clockRate),
      angle,
      normalisedVectorAngle,
      smallCircleBonus,
      overallDifficulty,
      hitWindowGreat,
      isSlider: current.isSlider,
      isSpinner: current.isSpinner,
      rawPosition: current.rawPosition,
      lazyEndPosition: current.lazyEndPosition,
      slides: current.slides,
    })
  }

  return result
}

/** docs/ALGORITHMS.md §5.1.1: 1/(1 - base^(t/1000)) family of high-BPM multipliers. */
export function highBpmBonus(deltaTimeMs: number, base: number): number {
  const decay = Math.pow(base, deltaTimeMs / 1000)
  return 1 / Math.max(1e-6, 1 - decay)
}

export function preemptFadeInMs(preemptMs: number): number {
  return preemptToFadeInMs(preemptMs)
}
