// #160 Trace: the deterministic converter. Any `.osu` beatmap (osu!, taiko, catch, mania source) becomes a chart of beat
// nodes on one luminous line that bends with the source:
//
//   1. Rhythm. `extractRhythm` (shared) gives every source object as a tap / span / spin event. Events at the same
//      moment (mania chords) merge into one node (`strong`); a node closer than `TRACE_MIN_GAP_MS` to the previous one is
//      dropped, so a dense stream becomes its every-other-note skeleton and the whole chart is playable with one thumb.
//   2. Holds. A span (slider, hold note, drum roll, juice stream) long enough (`traceHoldMinMs`) becomes a hold.
//      A spin (spinner, swell, banana shower) becomes a hold as well: Trace has a single full-screen action and no
//      rotation gesture, so a sustained press is the one gesture that keeps the musical meaning of a spinner (a held,
//      building note). Turning it into a run of taps would invent a rhythm the source does not have, and dropping it
//      would leave a silent hole. A hold is cut short `TRACE_MIN_GAP_MS` before the next node, so a single finger always
//      has time to lift and tap again; a hold cut below the minimum length becomes a tap.
//   3. Shape. Every node gets a lateral position on the line (`lateral`, -1..1 across the frame): the source x for osu!,
//      catch and mania (column centre), a seeded random walk for taiko (its objects have no position). The step from
//      one node to the next is limited by the time between them, so fast passages wiggle and slow ones swing wide.
//      A slider hold follows its path (`curve`: the path's x along the slide, repeats included); a spin hold coils
//      around its head once per beat.
//   4. Colour. A palette slot (0..2) advances on new combo (every 8 nodes for mania, which has no combos).
//
// Determinism: a pure function of the beatmap content. No clock, no settings, no `Math.random`; the only randomness is
// `mulberry32(arcadeSeedOf(beatmap, difficulty))`. Ties keep the source order (`extractRhythm` is stable).

import type { Beatmap, HitSample } from '../../beatmap/types.ts'
import { extractRhythm, type RhythmEvent, type RhythmPoint } from '../core/rhythm.ts'
import { arcadeSeedOf, mulberry32 } from '../core/seed.ts'
import type { ArcadeChart, ArcadeConvertInput } from '../core/types.ts'

/** Bumped whenever the converter output changes, so replays recorded with an older chart are refused, not misplayed. */
export const TRACE_CONVERTER_VERSION = 1
/** The single logical action of Trace: a press anywhere. */
export const TRACE_ACTION = 'tap'

/** Minimum time from one node to the next (and from a hold's end to the next node). */
export const TRACE_MIN_GAP_MS = 110
/** Holds shorter than `max(TRACE_MIN_HOLD_MS, beat / 2)` are taps. */
export const TRACE_MIN_HOLD_MS = 250
/** Number of palette slots (`TraceObject.colour`). */
export const TRACE_COLOUR_SLOTS = 3

/** osu! x 0..512 maps to this much of the lateral range -1..1 (keeps nodes off the frame edge). */
const LATERAL_SPAN = 0.9
/** Bend gain of a slider path: lateral units per osu!-pixel of path x, relative to `LATERAL_SPAN / 256`. */
const SLIDER_BEND_GAIN = 1.2
/** Coil amplitude of a spin hold, in lateral units. */
const SPIN_COIL = 0.2
/** Limit of the taiko random walk. */
const WALK_LIMIT = 0.85
/** Curve sample spacing in ms (slider holds, spin holds). */
const CURVE_STEP_MS = 40
const CURVE_MAX_POINTS = 96
/** Mania has no combos: the palette slot advances every this many nodes. */
const MANIA_COLOUR_RUN = 8
/** Display beats are folded into this range (a 400 BPM timing point pulses every other beat). */
const DISPLAY_BEAT_MIN_MS = 240
const DISPLAY_BEAT_MAX_MS = 1200
const FALLBACK_BEAT_MS = 500

export type TraceObjectKind = 'tap' | 'hold' | 'spin'

export interface TraceObject {
  readonly time: number
  /** Equals `time` for taps; greater than `time` for holds and spins. */
  readonly endTime: number
  readonly kind: TraceObjectKind
  /** Head position across the frame, -1 (left) .. 1 (right). */
  readonly lateral: number
  /** Holds only: lateral samples spaced evenly over `[time, endTime]`, the first equal to `lateral`. `null` for taps and straight holds. */
  readonly curve: readonly number[] | null
  /** Accented node: a finish sample, or several source objects merged into one (chord). Drawn bigger. */
  readonly strong: boolean
  /** Palette slot, 0 .. `TRACE_COLOUR_SLOTS - 1`. */
  readonly colour: number
  readonly samples: readonly HitSample[]
}

/** One timing section: drives the scroll speed (look-ahead in beats) and the beat pulse. */
export interface TraceTimingSection {
  readonly time: number
  /** The source beat length folded into `[240, 1200]` ms by doubling / halving. */
  readonly beatLength: number
  readonly meter: number
}

export interface TraceChart extends ArcadeChart<TraceObject> {
  /** Ascending by time; never empty. */
  readonly timing: readonly TraceTimingSection[]
}

/** Folds a beat length into the display range; non-finite or non-positive lengths give 500 ms. */
export function displayBeatLength(beatLength: number): number {
  if (!Number.isFinite(beatLength) || beatLength <= 0) return FALLBACK_BEAT_MS
  let b = beatLength
  while (b < DISPLAY_BEAT_MIN_MS) b *= 2
  while (b > DISPLAY_BEAT_MAX_MS) b /= 2
  return b
}

/** Shortest span that stays a hold at this beat length. */
export function traceHoldMinMs(beatLength: number): number {
  return Math.max(TRACE_MIN_HOLD_MS, displayBeatLength(beatLength) / 2)
}

interface Draft {
  readonly event: RhythmEvent
  readonly time: number
  endTime: number
  hold: boolean
  readonly strong: boolean
  readonly newCombo: boolean
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function mapX(x: number): number {
  return clamp((x - 256) / 256, -1, 1) * LATERAL_SPAN
}

/** Steps 1 and 2: merge chords, thin dense runs, decide holds and cut them before the next node. */
function structure(events: readonly RhythmEvent[]): Draft[] {
  const kept: Draft[] = []
  let carriedCombo = false
  for (let i = 0; i < events.length; ) {
    // A group of events at exactly the same moment: the longest one represents it.
    let j = i + 1
    let rep = events[i]!
    let newCombo = rep.newCombo
    while (j < events.length && events[j]!.time === rep.time) {
      if (events[j]!.endTime > rep.endTime) rep = events[j]!
      newCombo = newCombo || events[j]!.newCombo
      j++
    }
    const chord = j - i >= 2
    i = j

    const last = kept[kept.length - 1]
    if (last !== undefined) {
      if (rep.time - last.time < TRACE_MIN_GAP_MS) {
        carriedCombo = carriedCombo || newCombo
        continue
      }
      if (last.hold && rep.time < last.endTime + TRACE_MIN_GAP_MS) {
        last.endTime = rep.time - TRACE_MIN_GAP_MS
        if (last.endTime - last.time < traceHoldMinMs(last.event.beatLength)) {
          last.hold = false
          last.endTime = last.time
        }
      }
    }
    const hold = rep.kind !== 'tap' && rep.endTime - rep.time >= traceHoldMinMs(rep.beatLength)
    kept.push({
      event: rep,
      time: rep.time,
      endTime: hold ? rep.endTime : rep.time,
      hold,
      strong: chord || rep.accent === 'finish',
      newCombo: newCombo || carriedCombo,
    })
    carriedCombo = false
  }
  return kept
}

function pathPointAt(path: readonly RhythmPoint[], f: number): RhythmPoint {
  const pos = clamp(f, 0, 1) * (path.length - 1)
  const k = Math.min(path.length - 2, Math.floor(pos))
  const a = path[k]!
  const b = path[k + 1]!
  const u = pos - k
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }
}

/** Lateral samples of a slider hold over `[time, endTime]` (the slide may have been cut short: `progress` stays in source time). */
function sliderCurve(d: Draft, headLateral: number): number[] | null {
  const path = d.event.path
  if (path === null || path.length < 2) return null
  const sourceDuration = d.event.endTime - d.time
  if (!(sourceDuration > 0)) return null
  const n = clamp(Math.round((d.endTime - d.time) / CURVE_STEP_MS) + 1, 2, CURVE_MAX_POINTS)
  const spans = Math.max(1, d.event.spanCount)
  const x0 = mapX(path[0]!.x)
  const curve: number[] = []
  let spread = 0
  for (let i = 0; i < n; i++) {
    const t = d.time + ((d.endTime - d.time) * i) / (n - 1)
    const v = ((t - d.time) / sourceDuration) * spans
    const span = Math.min(spans - 1, Math.floor(v))
    let f = v - span
    if (span % 2 === 1) f = 1 - f
    const lateral = clamp(headLateral + (mapX(pathPointAt(path, f).x) - x0) * SLIDER_BEND_GAIN, -1, 1)
    spread = Math.max(spread, Math.abs(lateral - headLateral))
    curve.push(i === 0 ? headLateral : lateral)
  }
  return spread < 0.01 ? null : curve
}

/** A spin hold coils around its head once per (display) beat and returns to it at the end. */
function spinCurve(d: Draft, headLateral: number): number[] {
  const duration = d.endTime - d.time
  const n = clamp(Math.round(duration / CURVE_STEP_MS) + 1, 2, CURVE_MAX_POINTS)
  const cycles = Math.max(1, Math.round(duration / displayBeatLength(d.event.beatLength)))
  const amplitude = Math.min(SPIN_COIL, 1 - Math.abs(headLateral))
  const curve: number[] = []
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1)
    curve.push(i === 0 || i === n - 1 ? headLateral : headLateral + amplitude * Math.sin(2 * Math.PI * cycles * u))
  }
  return curve
}

function timingOf(beatmap: Beatmap): TraceTimingSection[] {
  const sections: TraceTimingSection[] = []
  for (const p of beatmap.controlPoints.timingPoints) {
    const section = { time: p.time, beatLength: displayBeatLength(p.beatLength), meter: p.timeSignature > 0 ? p.timeSignature : 4 }
    const prev = sections[sections.length - 1]
    if (prev !== undefined && prev.time === section.time) sections[sections.length - 1] = section
    else sections.push(section)
  }
  if (sections.length === 0) sections.push({ time: 0, beatLength: FALLBACK_BEAT_MS, meter: 4 })
  return sections
}

export function convertTrace(input: ArcadeConvertInput): TraceChart {
  const { beatmap, difficulty } = input
  const source = beatmap.general.mode
  const drafts = structure(extractRhythm(beatmap, { samplePaths: source === 'osu' || source === 'catch' }))
  const random = mulberry32(arcadeSeedOf(beatmap, difficulty))

  const objects: TraceObject[] = []
  let prevLateral = 0
  let prevEndTime = Number.NEGATIVE_INFINITY
  let colour = 0
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i]!
    if (i > 0 && (source === 'mania' ? i % MANIA_COLOUR_RUN === 0 : d.newCombo)) colour = (colour + 1) % TRACE_COLOUR_SLOTS

    let target: number
    if (source === 'taiko') {
      const swing = d.newCombo || d.strong ? 0.8 : 0.5
      target = prevLateral + (random() * 2 - 1) * swing
      if (target > WALK_LIMIT) target = 2 * WALK_LIMIT - target
      if (target < -WALK_LIMIT) target = -2 * WALK_LIMIT - target
    } else {
      target = mapX(d.event.x)
    }
    let lateral: number
    if (i === 0) {
      lateral = target
    } else {
      const beat = displayBeatLength(d.event.beatLength)
      const maxStep = 0.3 + 0.7 * Math.min(1, (d.time - prevEndTime) / beat)
      lateral = prevLateral + clamp(target - prevLateral, -maxStep, maxStep)
    }
    lateral = clamp(lateral, -1, 1)

    let kind: TraceObjectKind = 'tap'
    let curve: number[] | null = null
    if (d.hold) {
      if (d.event.kind === 'spin') {
        kind = 'spin'
        curve = spinCurve(d, lateral)
      } else {
        kind = 'hold'
        if (source !== 'taiko') curve = sliderCurve(d, lateral)
      }
    }
    objects.push({ time: d.time, endTime: d.endTime, kind, lateral, curve, strong: d.strong, colour, samples: d.event.samples })
    prevLateral = curve === null ? lateral : curve[curve.length - 1]!
    prevEndTime = d.endTime
  }

  return {
    mode: 'trace',
    converterVersion: TRACE_CONVERTER_VERSION,
    objects,
    breaks: beatmap.breaks.map((b) => ({ startTime: b.startTime, endTime: b.endTime })),
    timing: timingOf(beatmap),
  }
}
