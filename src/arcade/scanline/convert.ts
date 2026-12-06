// #160 Scanline (扫描节拍): the deterministic converter. Any `.osu` beatmap (osu!, taiko, catch, mania source) becomes a
// chart of Click, Hold and Drag objects placed on the path of the scanline.
//
// Placement. An object's x is where the line is at the object's time (`timing.ts`), so the line reaches it exactly when
// it is due; its y comes from the source:
//   - osu!: the object's y (sliders: the path's y);
//   - catch: the fruit's x (the catcher axis turned upright; juice streams: the path's x);
//   - mania: the column (column 0 at the top);
//   - taiko: rim notes in the upper band, centre notes in the lower band, with a seeded scatter.
// y is mapped into the object band (`layout.ts`). A new object that would sit too close to one still on screen is moved
// up or down by whole `MIN_SEPARATION` steps (the first free one of 0, +1, -1, +2, -2, +3, -3).
//
// Kinds.
//   - Click: circles, taiko hits, fruits, mania notes.
//   - Hold: spinners, swells, banana showers, mania holds, drum rolls, and osu! / catch sliders whose path barely moves
//     vertically (`DRAG_MIN_TRAVEL`). A hold never crosses a turn of the line (cut at the next turn), so it is a straight
//     ribbon the line runs along.
//   - Drag: other osu! / catch sliders (nodes every half beat along the path, the last one at the end) and, for taiko
//     and mania sources (no paths), evenly spaced runs of 4..8 notes no further apart than half a beat (the notes become
//     the nodes, walking up or down by a seeded step).
// Spacing. Events closer than `MIN_GAP_MS` to the previous kept one are dropped (simultaneous ones merge into one strong
// object, a span wins over a tap). Holds and drags end at least `RELEASE_GAP_MS` before the next object, so one finger
// (or one key) can play every chart. A hold or drag cut shorter than `MIN_SPAN_MS` becomes a click.
//
// Determinism: a pure function of the beatmap (timing points, objects, raw difficulty). The only randomness is
// `mulberry32(arcadeSeedOf(beatmap))`, drawn in object order.

import type { HitSample } from '../../beatmap/types.ts'
import { extractRhythm, type RhythmEvent, type RhythmPoint } from '../core/rhythm.ts'
import { arcadeSeedOf, mulberry32 } from '../core/seed.ts'
import type { ArcadeChart, ArcadeConvertInput } from '../core/types.ts'
import { bandY, BAND_MAX_Y, BAND_MIN_Y, lineXOf, playfieldDistance } from './layout.ts'
import { buildScanTiming, directionAt, lineProgressAt, nextTurnAfter, sectionAt, type ScanTiming } from './timing.ts'

export const SCANLINE_CONVERTER_VERSION = 1
/** The single button action: a press anywhere on the screen (or a bound key). */
export const SCANLINE_ACTION = 'tap'

export const MIN_GAP_MS = 70
export const RELEASE_GAP_MS = 90
export const MIN_SPAN_MS = 180
/** Pre-display: one beat, kept within these bounds. */
export const PREEMPT_MIN_MS = 380
export const PREEMPT_MAX_MS = 1000
/** Drag nodes from slider paths: half a beat apart, doubled until at least this far apart. */
export const NODE_MIN_SPACING_MS = 110
/** Taiko / mania runs that become drags. */
export const RUN_MIN_COUNT = 4
export const RUN_MAX_COUNT = 8
export const RUN_MIN_SPACING_MS = 90
/** A slider path must move at least this much (band fraction) vertically to become a drag. */
export const DRAG_MIN_TRAVEL = 0.08
/** Objects on screen together keep at least this distance (box heights). */
export const MIN_SEPARATION = 0.13
/** An object stays on screen this long after its end (feedback), for the separation check. */
export const SEPARATION_TAIL_MS = 320

export type ScanObjectKind = 'click' | 'hold' | 'drag'

export interface ScanNode {
  readonly time: number
  /** Playfield coordinates (`layout.ts`). */
  readonly x: number
  readonly y: number
}

export interface ScanlineObject {
  readonly kind: ScanObjectKind
  readonly time: number
  /** Equals `time` for clicks; the hold end / the last node of a drag. */
  readonly endTime: number
  /** Head position, playfield coordinates. */
  readonly x: number
  readonly y: number
  /** Drag nodes after the head, ascending (empty for clicks and holds). The last one is at `endTime`. */
  readonly nodes: readonly ScanNode[]
  /** Hold end x (where the line is at `endTime`); equals `x` for clicks. */
  readonly endX: number
  /** How long before `time` the object starts to fade in (one beat, bounded). */
  readonly preemptMs: number
  /** Line direction at `time` (+1 rightwards, -1 leftwards). */
  readonly direction: 1 | -1
  /** Finish accent or merged simultaneous notes. */
  readonly strong: boolean
  readonly samples: readonly HitSample[]
}

export interface ScanlineChart extends ArcadeChart<ScanlineObject> {
  readonly timing: ScanTiming
}

interface Proto {
  readonly event: RhythmEvent
  /** Run drags: the run's events (head first). */
  readonly run: readonly RhythmEvent[] | null
  strong: boolean
}

function isTaikoKat(e: RhythmEvent): boolean {
  return e.accent === 'clap' || e.accent === 'whistle'
}

/** 0..1 band position of a source point (osu! pixels). */
function sourceBand(e: RhythmEvent, p: RhythmPoint): number {
  if (e.source === 'osu') return p.y / 384
  return p.x / 512 // catch: the catcher axis; mania: the column centre
}

/** Point on a slider path at travel progress `u` in 0..spanCount (repeats go back and forth). */
function pathPointAt(path: readonly RhythmPoint[], spanCount: number, u: number): RhythmPoint {
  const span = Math.min(spanCount, Math.max(0, u))
  let k = Math.floor(span)
  let f = span - k
  if (k >= spanCount) {
    k = spanCount - 1
    f = 1
  }
  const along = k % 2 === 0 ? f : 1 - f
  const position = along * (path.length - 1)
  const i = Math.min(path.length - 2, Math.floor(position))
  const g = position - i
  const a = path[i]!
  const b = path[i + 1]!
  return { x: a.x + (b.x - a.x) * g, y: a.y + (b.y - a.y) * g }
}

function lineX(timing: ScanTiming, t: number): number {
  return lineXOf(lineProgressAt(timing, t))
}

function clampBand(y: number): number {
  return Math.min(BAND_MAX_Y, Math.max(BAND_MIN_Y, y))
}

/** Merges simultaneous events and drops events too close to the previous one. */
function keepEvents(events: readonly RhythmEvent[]): Proto[] {
  const kept: Proto[] = []
  for (const e of events) {
    const last = kept[kept.length - 1]
    if (last !== undefined && e.time - last.event.time < MIN_GAP_MS) {
      if (e.time - last.event.time <= 2) {
        last.strong = true
        if (last.event.kind === 'tap' && e.kind !== 'tap') kept[kept.length - 1] = { event: e, run: null, strong: true }
      }
      continue
    }
    kept.push({ event: e, run: null, strong: e.accent === 'finish' })
  }
  return kept
}

/** Taiko / mania: evenly spaced runs of taps become run drags (`RUN_MIN_COUNT`..`RUN_MAX_COUNT` notes each). */
function groupRuns(protos: readonly Proto[]): Proto[] {
  const out: Proto[] = []
  let i = 0
  while (i < protos.length) {
    const head = protos[i]!
    const e = head.event
    if ((e.source !== 'taiko' && e.source !== 'mania') || e.kind !== 'tap') {
      out.push(head)
      i++
      continue
    }
    let j = i + 1
    const spacing = j < protos.length ? protos[j]!.event.time - e.time : 0
    const evenRun = spacing >= RUN_MIN_SPACING_MS && spacing <= e.beatLength / 2 + 2
    while (evenRun && j < protos.length && j - i < RUN_MAX_COUNT) {
      const next = protos[j]!.event
      if (next.kind !== 'tap' || Math.abs(next.time - protos[j - 1]!.event.time - spacing) > 2) break
      j++
    }
    if (evenRun && j - i >= RUN_MIN_COUNT) {
      const run = protos.slice(i, j).map((p) => p.event)
      out.push({ event: e, run, strong: head.strong })
      i = j
    } else {
      out.push(head)
      i++
    }
  }
  return out
}

interface Draft {
  kind: ScanObjectKind
  time: number
  endTime: number
  y: number
  nodes: Array<{ time: number; y: number }>
  strong: boolean
  samples: readonly HitSample[]
}

function nodeSpacing(beatLength: number): number {
  let step = beatLength / 2
  while (step < NODE_MIN_SPACING_MS) step *= 2
  return step
}

function draftOf(timing: ScanTiming, proto: Proto, limitMs: number, rng: () => number): Draft {
  const e = proto.event
  const base = { time: e.time, strong: proto.strong, samples: e.samples }
  const click = (y: number): Draft => ({ ...base, kind: 'click', endTime: e.time, y, nodes: [] })
  const headY = e.source === 'taiko' ? bandY((isTaikoKat(e) ? 0.22 : 0.74) + (rng() - 0.5) * 0.3) : bandY(sourceBand(e, e))

  if (proto.run !== null) {
    const run = proto.run
    const nodes: Array<{ time: number; y: number }> = []
    let v = (headY - BAND_MIN_Y) / (BAND_MAX_Y - BAND_MIN_Y)
    let step = (rng() < 0.5 ? -1 : 1) * (0.07 + rng() * 0.05)
    for (let k = 1; k < run.length; k++) {
      if (run[k]!.time > limitMs) break
      if (v + step > 1 || v + step < 0) step = -step
      v += step
      nodes.push({ time: run[k]!.time, y: bandY(v) })
    }
    if (nodes.length === 0) return click(headY)
    return { ...base, kind: 'drag', endTime: nodes[nodes.length - 1]!.time, y: headY, nodes }
  }

  if (e.kind === 'tap') return click(headY)

  const end = Math.min(e.endTime, limitMs)
  const path = e.path
  const slider = (e.source === 'osu' || e.source === 'catch') && e.kind === 'span' && path !== null && path.length >= 2
  if (slider && end - e.time >= MIN_SPAN_MS) {
    const travelMs = e.endTime - e.time
    const step = nodeSpacing(e.beatLength)
    const times: number[] = []
    for (let k = 1; e.time + k * step < end - 0.4 * step; k++) times.push(e.time + k * step)
    times.push(end)
    const yAt = (t: number): number => bandY(sourceBand(e, pathPointAt(path, e.spanCount, ((t - e.time) / travelMs) * e.spanCount)))
    const nodes = times.map((t) => ({ time: t, y: yAt(t) }))
    let minY = headY
    let maxY = headY
    for (const n of nodes) {
      minY = Math.min(minY, n.y)
      maxY = Math.max(maxY, n.y)
    }
    if ((maxY - minY) / (BAND_MAX_Y - BAND_MIN_Y) >= DRAG_MIN_TRAVEL) return { ...base, kind: 'drag', endTime: end, y: headY, nodes }
  }

  // Holds: straight ribbons, so cut at the next turn of the line.
  const holdEnd = Math.min(end, nextTurnAfter(timing, e.time))
  if (holdEnd - e.time < MIN_SPAN_MS) return click(headY)
  return { ...base, kind: 'hold', endTime: holdEnd, y: headY, nodes: [] }
}

interface Placed {
  readonly endTime: number
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>
}

/** The first vertical shift (whole `MIN_SEPARATION` steps) that keeps every point of the draft clear of recent objects. */
function separationShift(points: ReadonlyArray<{ x: number; y: number }>, startMs: number, placed: readonly Placed[]): number {
  const recent: Array<{ x: number; y: number }> = []
  for (let i = placed.length - 1; i >= 0 && i >= placed.length - 12; i--) {
    const p = placed[i]!
    if (p.endTime + SEPARATION_TAIL_MS < startMs) continue
    recent.push(...p.points)
  }
  if (recent.length === 0) return 0
  for (const k of [0, 1, -1, 2, -2, 3, -3]) {
    const dy = k * MIN_SEPARATION
    const clear = points.every((p) => {
      const y = clampBand(p.y + dy)
      return recent.every((q) => playfieldDistance(p.x, y, q.x, q.y) >= MIN_SEPARATION)
    })
    if (clear) return dy
  }
  return 0
}

export function convertScanline(input: ArcadeConvertInput): ScanlineChart {
  const beatmap = input.beatmap
  const timing = buildScanTiming(beatmap)
  const rng = mulberry32(arcadeSeedOf(beatmap, input.difficulty))
  const protos = groupRuns(keepEvents(extractRhythm(beatmap, { samplePaths: true })))
  const objects: ScanlineObject[] = []
  const placed: Placed[] = []
  for (let i = 0; i < protos.length; i++) {
    const next = protos[i + 1]
    const limit = next === undefined ? Number.POSITIVE_INFINITY : next.event.time - RELEASE_GAP_MS
    const d = draftOf(timing, protos[i]!, limit, rng)
    const x = lineX(timing, d.time)
    const nodes = d.nodes.map((n) => ({ time: n.time, x: lineX(timing, n.time), y: n.y }))
    const endX = d.kind === 'hold' ? lineX(timing, d.endTime) : x
    const preemptMs = Math.min(PREEMPT_MAX_MS, Math.max(PREEMPT_MIN_MS, sectionAt(timing, d.time).beatLength))
    const points = [{ x, y: d.y }, ...nodes, ...(d.kind === 'hold' ? [{ x: endX, y: d.y }] : [])]
    const dy = separationShift(points, d.time - preemptMs, placed)
    const shifted = (y: number): number => (dy === 0 ? y : clampBand(y + dy))
    const object: ScanlineObject = {
      kind: d.kind,
      time: d.time,
      endTime: d.endTime,
      x,
      y: shifted(d.y),
      nodes: nodes.map((n) => ({ time: n.time, x: n.x, y: shifted(n.y) })),
      endX,
      preemptMs,
      direction: directionAt(timing, d.time),
      strong: d.strong,
      samples: d.samples,
    }
    objects.push(object)
    placed.push({ endTime: object.endTime, points: [{ x: object.x, y: object.y }, ...object.nodes, ...(object.kind === 'hold' ? [{ x: object.endX, y: object.y }] : [])] })
  }
  return { mode: 'scanline', converterVersion: SCANLINE_CONVERTER_VERSION, objects, breaks: beatmap.breaks, timing }
}
