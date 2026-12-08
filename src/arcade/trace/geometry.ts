// #160 Trace: the pure geometry of the line (no pixi). The renderer builds its cached graphics from these functions and
// a frame only reads them to place nodes; the unit tests read them directly.
//
// Scroll. The line scrolls down towards the strike bar. Its distance coordinate `TraceScroll.pos(t)` is in "look-ahead
// units": the stretch of line between the top of the frame and the bar is exactly one unit. Inside a timing section the
// line moves at `1 / tracePreemptMs(beat)` units per ms, so a node always appears `TRACE_LOOKAHEAD_BEATS` beats before
// its time (clamped to [800, 1800] ms): the look-ahead follows the beat length. `pos` is piecewise linear, monotonic, and
// computed from the chart only, so the line can be drawn once in distance space and moved with one transform per frame.
//
// Path. `TracePath.lateralAt(t)` is the lateral position of the line at time `t`: each node's `lateral` at its time, a
// hold's `curve` (linear between samples) over its span, and a smoothstep from one node's end to the next node's head.

import type { TraceObject, TraceTimingSection } from './convert.ts'

/** How many beats ahead a node becomes visible. */
export const TRACE_LOOKAHEAD_BEATS = 3
export const TRACE_PREEMPT_MIN_MS = 800
export const TRACE_PREEMPT_MAX_MS = 1800

/** Time for a node to travel from the top of the frame to the strike bar, for a (display) beat length. */
export function tracePreemptMs(beatLength: number): number {
  return Math.min(TRACE_PREEMPT_MAX_MS, Math.max(TRACE_PREEMPT_MIN_MS, beatLength * TRACE_LOOKAHEAD_BEATS))
}

/** Index of the last element whose `time` is <= `t` (0 when `t` precedes all of them). `times` is ascending, non-empty. */
function sectionIndex(times: readonly number[], t: number): number {
  let lo = 0
  let hi = times.length - 1
  if (t <= times[0]!) return 0
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (times[mid]! <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

export class TraceScroll {
  private readonly times: number[] = []
  private readonly starts: number[] = []
  private readonly speeds: number[] = []

  constructor(timing: readonly TraceTimingSection[]) {
    let pos = 0
    for (let i = 0; i < timing.length; i++) {
      const s = timing[i]!
      if (i > 0) pos += (s.time - timing[i - 1]!.time) * this.speeds[i - 1]!
      this.times.push(s.time)
      this.starts.push(pos)
      this.speeds.push(1 / tracePreemptMs(s.beatLength))
    }
    if (this.times.length === 0) {
      this.times.push(0)
      this.starts.push(0)
      this.speeds.push(1 / tracePreemptMs(500))
    }
  }

  /** Distance coordinate of time `t`, in look-ahead units (increasing with time). */
  pos(t: number): number {
    const i = sectionIndex(this.times, t)
    return this.starts[i]! + (t - this.times[i]!) * this.speeds[i]!
  }

  /** Look-ahead time at `t` (ms from the top of the frame to the bar). */
  preemptAt(t: number): number {
    return 1 / this.speeds[sectionIndex(this.times, t)]!
  }
}

/** Beat phase at `t`: `phase` in [0, 1) since the last beat, `downbeat` when that beat starts a measure. */
export interface TraceBeat {
  readonly phase: number
  readonly downbeat: boolean
  readonly beatLength: number
  readonly index: number
}

export class TraceBeatClock {
  private readonly timing: readonly TraceTimingSection[]
  private readonly times: number[]

  constructor(timing: readonly TraceTimingSection[]) {
    this.timing = timing.length > 0 ? timing : [{ time: 0, beatLength: 500, meter: 4 }]
    this.times = this.timing.map((s) => s.time)
  }

  beatAt(t: number): TraceBeat {
    const s = this.timing[sectionIndex(this.times, t)]!
    const beats = (t - s.time) / s.beatLength
    const index = Math.floor(beats)
    const meter = Math.max(1, Math.round(s.meter))
    return { phase: beats - index, downbeat: ((index % meter) + meter) % meter === 0, beatLength: s.beatLength, index }
  }
}

/** Times of every beat in `[fromMs, toMs]`, with whether it starts a measure. */
export function traceBeatsBetween(timing: readonly TraceTimingSection[], fromMs: number, toMs: number): Array<{ time: number; downbeat: boolean }> {
  const out: Array<{ time: number; downbeat: boolean }> = []
  for (let i = 0; i < timing.length; i++) {
    const s = timing[i]!
    const sectionStart = i === 0 ? Math.min(s.time, fromMs) : s.time
    const sectionEnd = i + 1 < timing.length ? timing[i + 1]!.time : toMs
    const meter = Math.max(1, Math.round(s.meter))
    const first = Math.ceil((Math.max(fromMs, sectionStart) - s.time) / s.beatLength - 1e-9)
    for (let k = first; ; k++) {
      const time = s.time + k * s.beatLength
      if (time >= sectionEnd || time > toMs) break
      out.push({ time, downbeat: ((k % meter) + meter) % meter === 0 })
    }
  }
  return out
}

function smoothstep(u: number): number {
  return u * u * (3 - 2 * u)
}

export class TracePath {
  /** Knot times (ascending) and laterals; `eased[i]` says whether the segment from knot i to knot i + 1 is a smoothstep. */
  private readonly times: number[] = []
  private readonly laterals: number[] = []
  private readonly eased: boolean[] = []

  constructor(objects: readonly TraceObject[]) {
    for (const o of objects) {
      this.push(o.time, o.lateral, true)
      if (o.curve !== null && o.endTime > o.time) {
        const n = o.curve.length
        for (let i = 1; i < n; i++) this.push(o.time + ((o.endTime - o.time) * i) / (n - 1), o.curve[i]!, false)
      } else if (o.endTime > o.time) {
        this.push(o.endTime, o.lateral, false)
      }
    }
  }

  private push(time: number, lateral: number, easedIntoThis: boolean): void {
    const last = this.times.length - 1
    if (last >= 0 && time <= this.times[last]!) {
      this.laterals[last] = lateral
      return
    }
    if (last >= 0) this.eased[last] = easedIntoThis
    this.times.push(time)
    this.laterals.push(lateral)
    this.eased.push(false)
  }

  get knotCount(): number {
    return this.times.length
  }

  get firstTime(): number {
    return this.times[0] ?? 0
  }

  get lastTime(): number {
    return this.times[this.times.length - 1] ?? 0
  }

  knotTime(i: number): number {
    return this.times[i]!
  }

  lateralAt(t: number): number {
    const n = this.times.length
    if (n === 0) return 0
    if (t <= this.times[0]!) return this.laterals[0]!
    if (t >= this.times[n - 1]!) return this.laterals[n - 1]!
    const i = sectionIndex(this.times, t)
    const t0 = this.times[i]!
    const t1 = this.times[i + 1]!
    const u = (t - t0) / (t1 - t0)
    const a = this.laterals[i]!
    const b = this.laterals[i + 1]!
    if (this.eased[i]!) return a + (b - a) * smoothstep(u)
    // Inside a curve: Catmull-Rom through the curve's knots (they are evenly spaced in time), so a coil or a bend has no
    // corners at its samples. A curve's first and last segments reuse their own end as the missing neighbour.
    const before = i > 0 && !this.eased[i - 1]! ? this.laterals[i - 1]! : a
    const after = i + 2 < n && !this.eased[i + 1]! ? this.laterals[i + 2]! : b
    const u2 = u * u
    const u3 = u2 * u
    const v = 0.5 * (2 * a + (b - before) * u + (2 * before - 5 * a + 4 * b - after) * u2 + (3 * a - before - 3 * b + after) * u3)
    return Math.max(-1, Math.min(1, v))
  }

  /**
   * Sample times along `[fromMs, toMs]` dense enough for a smooth line: every knot inside, plus intermediate points so no
   * step is longer than `maxStepMs`.
   */
  sampleTimes(fromMs: number, toMs: number, maxStepMs: number): number[] {
    const out: number[] = [fromMs]
    let prev = fromMs
    const addUpTo = (t: number): void => {
      const steps = Math.max(1, Math.ceil((t - prev) / maxStepMs))
      for (let k = 1; k <= steps; k++) out.push(prev + ((t - prev) * k) / steps)
      prev = t
    }
    for (let i = 0; i < this.times.length; i++) {
      const t = this.times[i]!
      if (t <= fromMs) continue
      if (t >= toMs) break
      addUpTo(t)
    }
    if (toMs > prev) addUpTo(toMs)
    return out
  }
}
