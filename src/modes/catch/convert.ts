// Beatmap HitObject[] -> the flat, time-ordered stream of falling catch objects
// (fruit / droplet / tiny droplet) that CatchRuleset actually simulates.
//
// HitCircle -> a single Fruit.
// Slider -> a "juice stream": a Fruit at the head/each repeat/the tail, a Droplet at every
// slider tick (SliderTickRate-spaced, per span), and TinyDroplets filling the gaps between
// consecutive fruit/droplet events so the trail reads as continuous.
//
// Spinner -> per this module's assignment brief, native catch maps don't contain spinners; one
// appearing is a fallback case (not real ranked content). Converted as a full BananaShower
// (ppy/osu BananaShower.createBananas, ported verbatim below in convertSpinner) rather than the
// single static centre-playfield Fruit this module used to fall back to — that fallback silently
// dropped the entire "香蕉雨" visual on any std->catch or edited-in spinner (audit finding, P1).
//
// Tiny droplets (`tinyDropletsBetween` below) are `JuiceStream.CreateNestedHitObjects`'s
// tiny-droplet loop, ported verbatim: only generated between two consecutive real events (head/
// tick/repeat/tail, plus the invisible `LegacyLastTick` pseudo-event injected right before each
// slider's Tail — see `convertSlider`'s own doc) at least 80ms apart (int-truncated), spaced by
// that gap halved-until-<=100ms, and each nudged by `CatchBeatmapProcessor.ApplyPositionOffsets`'s
// ±20px `TinyDroplet.XOffset` (clamped so the final X stays on the playfield). The XOffset roll
// itself reuses this module's own mulberry32 stream (see that function's doc for why this isn't a
// bit-exact port of stable's `LegacyRandom` sequence, just the same "uniform -20..20 jitter" shape
// and determinism).

import type { Beatmap, Slider, Spinner } from '../../beatmap/types'
import { buildSliderPath, positionAtSlide, type Vec2 } from '../../beatmap/sliderPath'
import { PLAYFIELD_WIDTH, BASE_DASH_SPEED, catcherPlateWidth } from './geometry'

export type CatchObjectKind = 'fruit' | 'droplet' | 'tinyDroplet' | 'banana'

export interface CatchObject {
  kind: CatchObjectKind
  /** ms, the moment this object reaches the catcher's line. */
  time: number
  /** osu!pixel X in playfield space (0..512). */
  x: number
  /** Whether this object participates in combo (increments on catch, resets to 0 on miss). */
  affectsCombo: boolean
  /** Combo-colour cycling index, for fruit rendering only. */
  comboColourIndex: number
  /** CatchBeatmapProcessor.initialiseHyperDash — non-null only on a fruit/droplet that must
   *  hyperdash to reach the next one; null on every tinyDroplet/banana and on any fruit/droplet
   *  reachable at walk speed. Set by computeHyperDashTargets() below, after the full stream is
   *  built and time-sorted (matches upstream running the precompute over already-time-ordered
   *  palpable objects). */
  hyperDashTarget: { x: number; time: number } | null
}

function governingTimingAt(beatmap: Beatmap, time: number): { beatLength: number; svMultiplier: number } {
  let beatLength = beatmap.timingPoints.find((tp) => tp.uninherited)?.beatLength ?? 1000
  let svMultiplier = 1
  for (const tp of beatmap.timingPoints) {
    if (tp.time > time) break
    if (tp.uninherited) {
      beatLength = tp.beatLength
      svMultiplier = 1
    } else {
      svMultiplier = Math.min(10, Math.max(0.1, tp.sliderVelocityMultiplier))
    }
  }
  return { beatLength, svMultiplier }
}

/** FORMATS.md §1.2: pixelsPerBeat = SliderMultiplier*100*SV; velocity = pixelsPerBeat/beatLength; timePerSpan = length/velocity. */
function sliderSpanTiming(beatmap: Beatmap, slider: Slider): { beatLength: number; timePerSpan: number } {
  const { beatLength, svMultiplier } = governingTimingAt(beatmap, slider.time)
  const pixelsPerBeat = beatmap.difficulty.sliderMultiplier * 100 * svMultiplier
  if (pixelsPerBeat <= 0 || !Number.isFinite(beatLength) || beatLength <= 0) return { beatLength, timePerSpan: 0 }
  const velocity = pixelsPerBeat / beatLength
  return { beatLength, timePerSpan: velocity > 0 ? slider.length / velocity : 0 }
}

/** `LegacyRandom.Next(-20, 20)`'s shape (40 equally likely integers, -20..19 inclusive) reproduced
 *  with this module's own mulberry32 stream — see mulberry32's doc for why this isn't a bit-exact
 *  port of stable's RNG sequence, just the same "uniform -20..20 jitter" shape and determinism. */
function tinyDropletOffsetRoll(rng: () => number): number {
  return Math.floor(rng() * 40) - 20
}

/** `CatchBeatmapProcessor.ApplyPositionOffsets`'s TinyDroplet.XOffset clamp: keeps `baseX + offset`
 *  on the playfield by clamping the *offset* to [-baseX, PLAYFIELD_WIDTH - baseX]. */
function clampTinyDropletOffset(offset: number, baseX: number): number {
  return Math.min(PLAYFIELD_WIDTH - baseX, Math.max(-baseX, offset))
}

/** `JuiceStream.CreateNestedHitObjects`'s tiny-droplet loop, ported verbatim: only fires between
 *  two consecutive real events (`a`, `b` — head/tick/repeat/tail, already time-ordered) more than
 *  80ms apart (int-truncated, matching `(int)e.Time - (int)lastEvent.Value.Time`), spaced by that
 *  gap halved until <=100ms, placed at every multiple of that spacing strictly before `b`. Each
 *  droplet's base position is linearly interpolated between `a`/`b` (this module's own approximation
 *  of the source's along-curve `Path.PositionAt` interpolation — those coincide for straight slider
 *  segments and differ only slightly for curved ones), then nudged by the same ±20px `XOffset` roll
 *  official applies afterwards in `ApplyPositionOffsets`. */
function tinyDropletsBetween(a: CatchObject, b: CatchObject, rng: () => number): CatchObject[] {
  const sinceLastTick = Math.trunc(b.time) - Math.trunc(a.time)
  if (sinceLastTick <= 80) return []

  let timeBetweenTiny = sinceLastTick
  while (timeBetweenTiny > 100) timeBetweenTiny /= 2

  const out: CatchObject[] = []
  for (let t = timeBetweenTiny; t < sinceLastTick; t += timeBetweenTiny) {
    const frac = t / sinceLastTick
    const baseX = a.x + (b.x - a.x) * frac
    const offset = clampTinyDropletOffset(tinyDropletOffsetRoll(rng), baseX)
    out.push({
      kind: 'tinyDroplet',
      time: a.time + t,
      x: baseX + offset,
      affectsCombo: false,
      comboColourIndex: a.comboColourIndex,
      hyperDashTarget: null,
    })
  }
  return out
}

function convertSlider(beatmap: Beatmap, slider: Slider, sliderTickRate: number, comboColourIndex: number, rng: () => number): CatchObject[] {
  const { beatLength, timePerSpan } = sliderSpanTiming(beatmap, slider)
  if (timePerSpan <= 0 || !Number.isFinite(timePerSpan)) {
    return [{ kind: 'fruit', time: slider.time, x: slider.x, affectsCombo: true, comboColourIndex, hyperDashTarget: null }]
  }

  const path = buildSliderPath(slider.curveType, slider.controlPoints, slider.length)
  const positionAtWholeProgress = (p: number): Vec2 => positionAtSlide(path, slider.slides, p)

  const events: CatchObject[] = []
  for (let k = 0; k <= slider.slides; k++) {
    const pos = positionAtWholeProgress(k / slider.slides)
    events.push({ kind: 'fruit', time: slider.time + k * timePerSpan, x: pos.x, affectsCombo: true, comboColourIndex, hyperDashTarget: null })
  }

  const tickInterval = sliderTickRate > 0 ? beatLength / sliderTickRate : Infinity
  if (Number.isFinite(tickInterval) && tickInterval > 0) {
    // `SliderEventGenerator.generateTicks`'s `minDistanceFromEnd = velocity * 10` (a *distance*,
    // px travelled in 10ms) with `if (d >= length - minDistanceFromEnd) break`: since d = velocity
    // * timeAlongSpan for a constant-velocity slider, that distance cutoff is algebraically a flat
    // 10ms *time* margin before the span's end (`length / velocity == spanDuration`), independent
    // of tickDistance/tickInterval. This previously used `min(tickInterval * 0.5, 10)`, which
    // shrinks below the real 10ms cutoff whenever tickInterval < 20ms (fast SliderTickRate / short
    // beat length), generating a different final droplet near the span boundary than official
    // (audit finding, confirmed_bug).
    const edgeMargin = 10
    for (let span = 0; span < slider.slides; span++) {
      const spanStart = slider.time + span * timePerSpan
      for (let d = tickInterval; d <= timePerSpan - edgeMargin; d += tickInterval) {
        const wholeProgress = (span + d / timePerSpan) / slider.slides
        const pos = positionAtWholeProgress(wholeProgress)
        events.push({ kind: 'droplet', time: spanStart + d, x: pos.x, affectsCombo: true, comboColourIndex, hyperDashTarget: null })
      }
    }
  }

  events.sort((a, b) => a.time - b.time)

  // `SliderEventGenerator.Generate`'s `LegacyLastTick` pseudo-event: injected into the event
  // stream immediately before the Tail (never itself becomes a nested Fruit/Droplet —
  // `JuiceStream.CreateNestedHitObjects`'s switch has no case for `SliderEventType.LegacyLastTick`)
  // purely as an extra tiny-droplet gap anchor, so the final segment's tiny droplets are timed
  // against it instead of directly against the Tail. Time: `max(startTime + totalDuration/2,
  // finalSpanStartTime + spanDuration + TAIL_LENIENCY)` with `TAIL_LENIENCY = -36`. Previously this
  // port had no equivalent, so the tail's last 1-2 tiny droplets were timed/positioned slightly
  // differently than official (audit finding, confirmed_bug).
  const totalDuration = slider.slides * timePerSpan
  const finalSpanIndex = slider.slides - 1
  const finalSpanStartTime = slider.time + finalSpanIndex * timePerSpan
  const legacyLastTickTime = Math.max(slider.time + totalDuration / 2, finalSpanStartTime + timePerSpan - 36)
  let legacyLastTickProgress = (legacyLastTickTime - finalSpanStartTime) / timePerSpan
  if (slider.slides % 2 === 0) legacyLastTickProgress = 1 - legacyLastTickProgress
  const legacyLastTickPos = positionAtWholeProgress((finalSpanIndex + legacyLastTickProgress) / slider.slides)
  const legacyLastTick: CatchObject = {
    kind: 'fruit',
    time: legacyLastTickTime,
    x: legacyLastTickPos.x,
    affectsCombo: false,
    comboColourIndex,
    hyperDashTarget: null,
  }

  const anchors = [...events]
  let insertAt = anchors.length
  while (insertAt > 0 && anchors[insertAt - 1].time > legacyLastTick.time) insertAt--
  anchors.splice(insertAt, 0, legacyLastTick)

  const withTiny: CatchObject[] = [...events]
  for (let i = 0; i < anchors.length - 1; i++) {
    withTiny.push(...tinyDropletsBetween(anchors[i], anchors[i + 1], rng))
  }
  return withTiny
}

/** Small deterministic PRNG (mulberry32), seeded once per `convertBeatmapToCatchObjects` call so
 *  repeated conversions of the *same* beatmap (a replay watch re-running convert.ts alongside the
 *  original play, or simply reloading the same map) always lay out an identical banana shower —
 *  `Math.random()` would silently desync a replay's visual banana X positions from what was really
 *  on screen during the recorded play, even though bananas don't affect combo/health/score enough
 *  to matter for judgement itself (this is purely a "does the replay look the same" concern). Not
 *  an attempt to bit-match osu!stable's own `LegacyRandom` sequence, only its determinism. */
function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `CatchBeatmapProcessor.RNG_SEED` — reused here as this module's own PRNG seed, shared (as one
 *  stream, in beatmap order) between banana-shower X positions and tiny-droplet XOffset jitter,
 *  the same way official's `ApplyPositionOffsets` walks every hit object with one `LegacyRandom`
 *  (see mulberry32's doc for why this isn't a bit-exact port of osu!stable's `LegacyRandom`
 *  sequence, just a nod to the same fixed, non-wall-clock seed). */
const CATCH_CONVERT_RNG_SEED = 1337

/**
 * `BananaShower.createBananas`, ported verbatim (including the "int truncation to match
 * osu!stable" and the halve-until-<=100ms spacing search): a real banana shower rather than the
 * single fallback Fruit this module used to substitute for every spinner (audit finding, P1).
 * `x` is `rng.NextDouble() * CatchPlayfield.WIDTH` (`CatchBeatmapProcessor.ApplyPositionOffsets`'s
 * `banana.XOffset` line) — uniformly random across the whole playfield width, not clustered near
 * the spinner's own (irrelevant, catch spinners have no X) position.
 */
function convertSpinner(spinner: Spinner, comboColourIndex: number, rng: () => number): CatchObject[] {
  // `BananaShower.createBananas`: `spacing` is computed from the *raw* (non-truncated)
  // `EndTime - StartTime`; only the loop bounds (`startTime`/`endTime` below) are separately
  // int-truncated — the truncation is never folded into the spacing subtraction. Previously this
  // truncated first and then subtracted, which can differ from official by up to ~2ms whenever
  // spinner.time/endTime aren't whole milliseconds (audit finding, confirmed_bug).
  const startTime = Math.trunc(spinner.time)
  const endTime = Math.trunc(spinner.endTime)
  let spacing = spinner.endTime - spinner.time
  while (spacing > 100) spacing /= 2

  if (spacing <= 0) {
    // Degenerate (zero/negative-duration) spinner: keep the old single-fruit fallback rather than
    // looping forever or silently producing zero objects.
    return [{ kind: 'fruit', time: spinner.time, x: PLAYFIELD_WIDTH / 2, affectsCombo: true, comboColourIndex, hyperDashTarget: null }]
  }

  const out: CatchObject[] = []
  for (let time = startTime; time <= endTime; time += spacing) {
    out.push({ kind: 'banana', time, x: rng() * PLAYFIELD_WIDTH, affectsCombo: false, comboColourIndex, hyperDashTarget: null })
  }
  return out
}

export function convertBeatmapToCatchObjects(beatmap: Beatmap): CatchObject[] {
  const out: CatchObject[] = []
  const sliderTickRate = beatmap.difficulty.sliderTickRate
  const rng = mulberry32(CATCH_CONVERT_RNG_SEED)
  let comboColourIndex = -1

  for (const ho of beatmap.hitObjects) {
    if (ho.kind === 'circle' || ho.kind === 'slider' || ho.kind === 'spinner') {
      if (ho.newCombo || comboColourIndex === -1) comboColourIndex += 1 + ho.comboColourSkip
    }

    if (ho.kind === 'circle') {
      out.push({ kind: 'fruit', time: ho.time, x: ho.x, affectsCombo: true, comboColourIndex, hyperDashTarget: null })
    } else if (ho.kind === 'slider') {
      out.push(...convertSlider(beatmap, ho, sliderTickRate, comboColourIndex, rng))
    } else if (ho.kind === 'spinner') {
      out.push(...convertSpinner(ho, comboColourIndex, rng))
    }
    // maniaHold is not a valid HitObject kind for mode:'catch' beatmaps; ignored defensively.
  }

  out.sort((a, b) => a.time - b.time)
  computeHyperDashTargets(out, catcherPlateWidth(beatmap.difficulty.circleSize) / 2)
  return out
}

/**
 * CatchBeatmapProcessor.initialiseHyperDash, ported verbatim. Mutates `objs` in place, setting
 * `hyperDashTarget` on every fruit/droplet (tinyDroplet/banana excluded, matching upstream's
 * Fruit-or-(Droplet-not-TinyDroplet) `palpableObjects` filter — see this repo's own docs/PARITY.md
 * #7) that must hyperdash to reach the very next such object in time order.
 *
 * `halfCatcherWidth` is the caller-supplied `catcherPlateWidth(circleSize) / 2` — algebraically the
 * same value official arrives at via `CalculateCatchWidth(difficulty) / 2 / ALLOWED_CATCH_RANGE`
 * (the /ALLOWED_CATCH_RANGE undoes the catch-width shrink, landing back on the full plate's
 * half-width) — see geometry.ts's catcherPlateWidth doc comment.
 *
 * Pure and side-effect-free beyond mutating `objs`' `hyperDashTarget` fields — no CatchRuleset
 * dependency, testable in isolation.
 */
export function computeHyperDashTargets(objs: CatchObject[], halfCatcherWidth: number): void {
  const palpable = objs.filter((o) => o.kind === 'fruit' || o.kind === 'droplet')

  let lastDirection = 0
  let lastExcess = halfCatcherWidth

  for (let i = 0; i < palpable.length - 1; i++) {
    const cur = palpable[i]
    const next = palpable[i + 1]

    const thisDirection = next.x > cur.x ? 1 : -1
    const timeToNext = Math.trunc(next.time) - Math.trunc(cur.time) - 1000 / 60 / 4
    const distanceToNext = Math.abs(next.x - cur.x) - (lastDirection === thisDirection ? lastExcess : halfCatcherWidth)
    const distanceToHyper = timeToNext * BASE_DASH_SPEED - distanceToNext

    if (distanceToHyper < 0) {
      cur.hyperDashTarget = { x: next.x, time: next.time }
      lastExcess = halfCatcherWidth
    } else {
      lastExcess = Math.min(halfCatcherWidth, Math.max(0, distanceToHyper))
    }
    lastDirection = thisDirection
  }
}
