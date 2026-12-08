// #160 Dash: the deterministic converter from any `.osu` beatmap (osu!, taiko, catch, mania sources) to a two-lane chart of
// taps, holds, two-lane chords and obstacles. A pure function of the beatmap content: no clock, no settings, no
// `Math.random`; the only random choice draws from `mulberry32(arcadeSeedOf(beatmap))`.
//
// Lane rules (one rhythm event at a time, `extractRhythm` order):
//   - osu! / catch: the side of the playfield (`x < 216` lane 0, `x > 296` lane 1, the centre band a seeded coin). Inside a
//     stream (gap to the previous event at most 0.3 beat) the lanes alternate instead, the natural two-hand pattern. A
//     `finish` hitsound outside a stream becomes a two-lane chord.
//   - taiko: centre (don) lane 0, rim (kat: whistle or clap) lane 1; strong notes (finish) are two-lane chords; drum rolls
//     are holds in lane 0.
//   - mania: the left half of the columns lane 0, the right half lane 1; the middle column of an odd key count takes the
//     lane opposite to the previous object. Notes of both halves at the same time are a chord; long notes are holds.
//   - Spans (slider, long note, drum roll, juice stream) of at least `HOLD_MIN_MS` become holds, shorter ones taps.
//     Spins (spinner, swell, banana shower) become a two-lane chord, held when long enough.
//   - Events at the same time are merged per lane (a lane holds as long as its longest span).
// Spacing (applied in time order; what does not fit is moved to the other lane, then dropped):
//   - same lane: an object starts at least `MIN_SAME_LANE_GAP_MS` after the previous one in that lane ends;
//   - different lanes: either the same time (a chord) or at least `MIN_CROSS_LANE_GAP_MS` apart;
//   - a chord whose one lane is busy becomes a single in the free lane.
// Obstacles. The runner stands in the lane of the latest press. An obstacle goes into lane X at time t only when the
// perfect path is in the other lane R there, and no single mistimed press (late by the widest ok window, early by the
// widest consume window) can put the runner back into X: see `obstacleLaneAt` for the exact guards. The converted
// note presses therefore always avoid the obstacles (autoplay needs no extra press). Candidates are the half-beat grid of
// the timing points (none in breaks); a seeded draw keeps some of them, at least `max(beat, OBSTACLE_MIN_SPACING_MS)`
// apart.

import type { Beatmap, BreakPeriod, HitSample } from '../../beatmap/types.ts'
import { extractRhythm, type RhythmAccent, type RhythmEvent } from '../core/rhythm.ts'
import { arcadeSeedOf, mulberry32 } from '../core/seed.ts'
import type { ArcadeChart, ArcadeConvertInput } from '../core/types.ts'

export const DASH_CONVERTER_VERSION = 1

export type DashLane = 0 | 1
export type DashObjectKind = 'tap' | 'hold' | 'obstacle'

export interface DashObject {
  readonly kind: DashObjectKind
  readonly time: number
  /** Equals `time` for taps and obstacles. */
  readonly endTime: number
  readonly lane: DashLane
  /** One half of a two-lane chord (the other half has the same time, kind `tap` / `hold`, the other lane). */
  readonly dual: boolean
  /** Hitsound accent of the source (drawing only: `finish` notes are drawn larger). */
  readonly accent: RhythmAccent
  /** Played on a hit (empty for obstacles). */
  readonly samples: readonly HitSample[]
}

/** Shorter spans become taps. */
export const HOLD_MIN_MS = 180
/** Gap between the end of an object and the start of the next one in the same lane. */
export const MIN_SAME_LANE_GAP_MS = 90
/** Objects in different lanes are a chord (same time) or at least this far apart. */
export const MIN_CROSS_LANE_GAP_MS = 30
/** Late-press tolerance before an obstacle: the widest `ok` window (OD 0) plus a margin. */
export const OBSTACLE_PRE_GAP_MS = 150
/** Early-press tolerance after an obstacle: beyond the widest early consume window (OD 0, 165 ms). */
export const OBSTACLE_POST_GAP_MS = 200
/** The press that moves the runner away from the obstacle's lane comes this long after the latest press of that lane:
 *  beyond both the widest late window (120 ms) and the widest early consume window (165 ms), so one mistimed press cannot
 *  swap their order. */
export const OBSTACLE_SWITCH_GUARD_MS = 180
export const OBSTACLE_MIN_SPACING_MS = 400
/** Share of the valid half-beat candidates that get an obstacle (before the spacing rule). */
export const OBSTACLE_CHANCE = 0.35

/** osu! pixels: half width of the centre band of osu! / catch sources. */
const CENTRE_BAND = 40
const PLAYFIELD_CENTRE_X = 256
/** A gap of at most this many beats is a stream (lanes alternate). */
const STREAM_BEATS = 0.3
/** Smallest grid step for obstacle candidates (very fast timing points are coarsened). */
const MIN_GRID_STEP_MS = 100
const MAX_GRID_CANDIDATES = 50_000

interface LaneIntent {
  endTime: number
  samples: readonly HitSample[]
  accent: RhythmAccent
}

function otherLane(lane: DashLane): DashLane {
  return lane === 0 ? 1 : 0
}

function hasSample(e: RhythmEvent, name: string): boolean {
  return e.samples.some((s) => s.name === name)
}

/** End time an event holds for, or its start time when it is a tap. */
function holdEndOf(e: RhythmEvent): number {
  return e.kind !== 'tap' && e.endTime - e.time >= HOLD_MIN_MS ? e.endTime : e.time
}

/** Lanes an event asks for, before spacing. */
function lanesOf(e: RhythmEvent, prev: { time: number; lane: DashLane } | null, coin: () => number): DashLane[] {
  if (e.kind === 'spin') return [0, 1]
  const prevLane = prev?.lane ?? 1
  switch (e.source) {
    case 'taiko': {
      if (hasSample(e, 'hitfinish') && e.kind === 'tap') return [0, 1]
      if (e.kind === 'span') return [0]
      return hasSample(e, 'hitwhistle') || hasSample(e, 'hitclap') ? [1] : [0]
    }
    case 'mania': {
      if (e.x < PLAYFIELD_CENTRE_X) return [0]
      if (e.x > PLAYFIELD_CENTRE_X) return [1]
      return [otherLane(prevLane)]
    }
    default: {
      const stream = prev !== null && e.time - prev.time <= e.beatLength * STREAM_BEATS + 1
      if (stream) return [otherLane(prevLane)]
      if (e.accent === 'finish') return [0, 1]
      if (e.x < PLAYFIELD_CENTRE_X - CENTRE_BAND) return [0]
      if (e.x > PLAYFIELD_CENTRE_X + CENTRE_BAND) return [1]
      return [coin() < 0.5 ? 0 : 1]
    }
  }
}

interface Placed {
  readonly kind: 'tap' | 'hold'
  readonly time: number
  readonly endTime: number
  readonly lane: DashLane
  dual: boolean
  readonly accent: RhythmAccent
  readonly samples: readonly HitSample[]
}

function placeNotes(events: readonly RhythmEvent[], coin: () => number): Placed[] {
  const placed: Placed[] = []
  const busyUntil: [number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
  let lastTime = Number.NEGATIVE_INFINITY
  let prevSingle: { time: number; lane: DashLane } | null = null
  let prevEventTime: number | null = null
  let i = 0
  while (i < events.length) {
    const time = events[i]!.time
    // One group: every event at this exact time, merged per lane.
    const wanted = new Map<DashLane, LaneIntent>()
    for (; i < events.length && events[i]!.time === time; i++) {
      const e = events[i]!
      // Stream detection looks at the previous event, not the previous placed object.
      const prev = prevEventTime === null ? null : { time: prevEventTime, lane: prevSingle?.lane ?? 1 }
      for (const lane of lanesOf(e, prev, coin)) {
        const end = holdEndOf(e)
        const existing = wanted.get(lane)
        if (existing === undefined) wanted.set(lane, { endTime: end, samples: e.samples, accent: e.accent })
        else existing.endTime = Math.max(existing.endTime, end)
      }
    }
    prevEventTime = time
    if (time !== lastTime && time - lastTime < MIN_CROSS_LANE_GAP_MS) continue
    const free = (lane: DashLane): boolean => time >= busyUntil[lane] + MIN_SAME_LANE_GAP_MS
    const asked = [...wanted.entries()].sort((a, b) => a[0] - b[0])
    let placements: Array<readonly [DashLane, LaneIntent]>
    if (asked.length === 2) {
      placements = asked.filter(([lane]) => free(lane))
    } else {
      const [only, intent] = asked[0]!
      placements = free(only) ? [[only, intent]] : free(otherLane(only)) ? [[otherLane(only), intent]] : []
    }
    if (placements.length === 0) continue
    for (const [lane, intent] of placements) {
      const hold = intent.endTime > time
      placed.push({ kind: hold ? 'hold' : 'tap', time, endTime: intent.endTime, lane, dual: placements.length === 2, accent: intent.accent, samples: intent.samples })
      busyUntil[lane] = intent.endTime
    }
    lastTime = time
    if (placements.length === 1) prevSingle = { time, lane: placements[0]![0] }
  }
  return placed
}

/** Half-beat grid of the timing points over `[from, to]`. */
function halfBeatGrid(beatmap: Beatmap, from: number, to: number): number[] {
  const points = beatmap.controlPoints.timingPoints
  const out: number[] = []
  if (!(to > from)) return out
  if (points.length === 0) return out
  for (let p = 0; p < points.length; p++) {
    const tp = points[p]!
    const segmentStart = p === 0 ? Number.NEGATIVE_INFINITY : tp.time
    const segmentEnd = p + 1 < points.length ? points[p + 1]!.time : Number.POSITIVE_INFINITY
    const lo = Math.max(from, segmentStart)
    const hi = Math.min(to, segmentEnd)
    if (!(hi > lo) || !(tp.beatLength > 0) || !Number.isFinite(tp.beatLength)) continue
    let step = tp.beatLength / 2
    while (step < MIN_GRID_STEP_MS) step *= 2
    for (let n = Math.ceil((lo - tp.time) / step); ; n++) {
      const t = tp.time + n * step
      if (t >= hi || t > to) break
      if (t >= lo) out.push(Math.round(t))
      if (out.length >= MAX_GRID_CANDIDATES) return out
    }
  }
  return out
}

function inBreak(breaks: readonly BreakPeriod[], t: number): boolean {
  return breaks.some((b) => t >= b.startTime && t <= b.endTime)
}

/**
 * The lane an obstacle at `t` can go into, or `null` (see the file header). With R the lane of the latest note at or
 * before `t` (a single, not a chord) and X the other lane:
 *   - x is the latest X note or chord at or before `t`; every X note (a hold too) has ended before `t - OBSTACLE_PRE_GAP_MS`;
 *   - some R note lies in `(x + OBSTACLE_SWITCH_GUARD_MS, t - OBSTACLE_PRE_GAP_MS]`: that press moves the runner to R even
 *     when x is pressed late or it is pressed early, and its own late press still lands before `t`;
 *   - no X note or chord starts in `(t, t + OBSTACLE_POST_GAP_MS)`: an early press of it cannot move the runner back.
 * Returns X.
 */
export function obstacleLaneAt(notes: readonly { time: number; endTime: number; lane: DashLane; dual: boolean }[], t: number): DashLane | null {
  let last: (typeof notes)[number] | null = null
  for (const o of notes) {
    if (o.time > t) break
    last = o
  }
  if (last === null || last.dual) return null
  const r = last.lane
  const x = otherLane(r)
  const blocks = (o: (typeof notes)[number]): boolean => o.dual || o.lane === x
  let latestX = Number.NEGATIVE_INFINITY
  let latestXEnd = Number.NEGATIVE_INFINITY
  for (const o of notes) {
    if (o.time > t) break
    if (blocks(o)) latestX = o.time
    if (o.lane === x) latestXEnd = Math.max(latestXEnd, o.endTime)
  }
  if (latestXEnd >= t - OBSTACLE_PRE_GAP_MS) return null
  const after = latestX + OBSTACLE_SWITCH_GUARD_MS
  const switched = notes.some((o) => !blocks(o) && o.time > after && o.time <= t - OBSTACLE_PRE_GAP_MS)
  if (!switched) return null
  const comesBack = notes.some((o) => blocks(o) && o.time > t && o.time < t + OBSTACLE_POST_GAP_MS)
  return comesBack ? null : x
}

function placeObstacles(beatmap: Beatmap, notes: readonly Placed[], breaks: readonly BreakPeriod[], coin: () => number): DashObject[] {
  if (notes.length === 0) return []
  const end = notes.reduce((latest, o) => Math.max(latest, o.endTime), Number.NEGATIVE_INFINITY)
  const out: DashObject[] = []
  let lastObstacle = Number.NEGATIVE_INFINITY
  for (const t of halfBeatGrid(beatmap, notes[0]!.time + OBSTACLE_PRE_GAP_MS, end)) {
    if (inBreak(breaks, t)) continue
    const lane = obstacleLaneAt(notes, t)
    if (lane === null) continue
    const spacing = Math.max(beatmap.controlPoints.timingPointAt(t).beatLength, OBSTACLE_MIN_SPACING_MS)
    if (t - lastObstacle < spacing) continue
    if (coin() >= OBSTACLE_CHANCE) continue
    out.push({ kind: 'obstacle', time: t, endTime: t, lane, dual: false, accent: 'normal', samples: [] })
    lastObstacle = t
  }
  return out
}

const KIND_ORDER: Record<DashObjectKind, number> = { tap: 0, hold: 0, obstacle: 1 }

export function convertDash(input: ArcadeConvertInput): ArcadeChart<DashObject> {
  const { beatmap } = input
  const coin = mulberry32(arcadeSeedOf(beatmap, input.difficulty))
  const notes = placeNotes(extractRhythm(beatmap), coin)
  const obstacles = placeObstacles(beatmap, notes, beatmap.breaks, coin)
  const objects: DashObject[] = [...notes.map((n): DashObject => ({ ...n })), ...obstacles]
  objects.sort((a, b) => a.time - b.time || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.lane - b.lane)
  return { mode: 'dash', converterVersion: DASH_CONVERTER_VERSION, objects, breaks: beatmap.breaks }
}
