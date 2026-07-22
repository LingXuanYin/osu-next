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
// SIMPLIFICATION: the upstream tiny-droplet spacing algorithm (CatchBeatmapConverter) is not
// captured in docs/ALGORITHMS.md or docs/FORMATS.md (the docs explicitly flag catch's juice-stream
// geometry internals as unverified/out of scope). `TINY_DROPLET_TARGET_SPACING_MS` below is this
// module's own reasonable approximation, not a source-verified constant.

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

const TINY_DROPLET_TARGET_SPACING_MS = 40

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

function tinyDropletsBetween(a: CatchObject, b: CatchObject): CatchObject[] {
  const gap = b.time - a.time
  const count = Math.max(0, Math.floor(gap / TINY_DROPLET_TARGET_SPACING_MS) - 1)
  const out: CatchObject[] = []
  for (let i = 1; i <= count; i++) {
    const frac = i / (count + 1)
    out.push({
      kind: 'tinyDroplet',
      time: a.time + gap * frac,
      x: a.x + (b.x - a.x) * frac,
      affectsCombo: false,
      comboColourIndex: a.comboColourIndex,
      hyperDashTarget: null,
    })
  }
  return out
}

function convertSlider(beatmap: Beatmap, slider: Slider, sliderTickRate: number, comboColourIndex: number): CatchObject[] {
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
    // Ticks stop a small margin before the span's end node so they never land on top of it.
    const edgeMargin = Math.min(tickInterval * 0.5, 10)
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

  const withTiny: CatchObject[] = []
  for (let i = 0; i < events.length; i++) {
    withTiny.push(events[i])
    if (i < events.length - 1) withTiny.push(...tinyDropletsBetween(events[i], events[i + 1]))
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

/** `CatchBeatmapProcessor.RNG_SEED` — reused here as this module's own PRNG seed (see
 *  mulberry32's doc for why this isn't a bit-exact port of osu!stable's `LegacyRandom` sequence,
 *  just a nod to the same fixed, non-wall-clock seed). */
const BANANA_SHOWER_RNG_SEED = 1337

/**
 * `BananaShower.createBananas`, ported verbatim (including the "int truncation to match
 * osu!stable" and the halve-until-<=100ms spacing search): a real banana shower rather than the
 * single fallback Fruit this module used to substitute for every spinner (audit finding, P1).
 * `x` is `rng.NextDouble() * CatchPlayfield.WIDTH` (`CatchBeatmapProcessor.ApplyPositionOffsets`'s
 * `banana.XOffset` line) — uniformly random across the whole playfield width, not clustered near
 * the spinner's own (irrelevant, catch spinners have no X) position.
 */
function convertSpinner(spinner: Spinner, comboColourIndex: number, rng: () => number): CatchObject[] {
  const startTime = Math.trunc(spinner.time)
  const endTime = Math.trunc(spinner.endTime)
  let spacing = endTime - startTime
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
  const bananaRng = mulberry32(BANANA_SHOWER_RNG_SEED)
  let comboColourIndex = -1

  for (const ho of beatmap.hitObjects) {
    if (ho.kind === 'circle' || ho.kind === 'slider' || ho.kind === 'spinner') {
      if (ho.newCombo || comboColourIndex === -1) comboColourIndex += 1 + ho.comboColourSkip
    }

    if (ho.kind === 'circle') {
      out.push({ kind: 'fruit', time: ho.time, x: ho.x, affectsCombo: true, comboColourIndex, hyperDashTarget: null })
    } else if (ho.kind === 'slider') {
      out.push(...convertSlider(beatmap, ho, sliderTickRate, comboColourIndex))
    } else if (ho.kind === 'spinner') {
      out.push(...convertSpinner(ho, comboColourIndex, bananaRng))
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
