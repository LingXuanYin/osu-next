// #160 Scanline: where the scanline is at any beatmap time. Pure functions of the timing points; nothing is integrated
// frame by frame, so the line has no phase drift: `sweepAt(timing, t)` depends on `t` and the beatmap only.
//
// The sweep count `s(t)` is a continuous, strictly increasing, piecewise linear function of the track time. The line
// sweeps left to right while `floor(s)` is even and right to left while it is odd; `frac(s)` is the progress of the
// current sweep, so the line touches an edge (turns) exactly when `s` is an integer.
//
// Sections. Every uninherited timing point starts a section with its own sweep duration
// `D = beatLength * beatsPerSweep`, where `beatsPerSweep` is `meter * 2^j` (an integer, j in -3..3) whose duration is
// closest (by ratio) to `TARGET_SWEEP_MS`: one sweep is a whole number of beats, usually one bar.
//
// Joining sections (the rule for timing changes). The line never jumps: `s` is continuous at every section start `t0`.
// If `s(t0)` is an integer (the line is at an edge, the usual case when the old section ended on a sweep boundary) the
// new section simply runs at `1 / D`. Otherwise a bridge takes the line from `s(t0)` to an integer `m` at the new
// section's boundary `t0 + n * D` (n in 1..2, m in floor(s)+1..floor(s)+3), choosing the pair whose speed ratio
// `(m - s(t0)) / n` is closest to 1 (ties: smaller n, then smaller m); the bridge speed is therefore within 0.75..1.25
// of the section's own. From the bridge end on, sweep boundaries fall on the new section's beats again. A timing point
// before the bridge ends simply starts the next section from wherever the line is.
//
// Before the first timing point the first section extends backwards (`s` negative); without timing points one section
// of `DEFAULT_BEAT_LENGTH_MS` starts at 0.

import type { Beatmap } from '../../beatmap/types.ts'

/** Preferred duration of one sweep (edge to edge). */
export const TARGET_SWEEP_MS = 1800
export const DEFAULT_BEAT_LENGTH_MS = 500

export interface ScanSection {
  readonly startMs: number
  readonly beatLength: number
  readonly meter: number
  readonly beatsPerSweep: number
  readonly sweepMs: number
}

/** One linear piece of `s(t)`: from `t0` on, `s = s0 + (t - t0) * slope` (until the next segment). */
export interface ScanSegment {
  readonly t0: number
  readonly s0: number
  readonly slope: number
}

export interface ScanTiming {
  readonly sections: readonly ScanSection[]
  /** Ascending by `t0`; the first one also covers every earlier time. */
  readonly segments: readonly ScanSegment[]
}

/** Beats per sweep: `meter * 2^j` (integer) whose duration is closest to the target (ratio); ties take fewer beats. */
export function beatsPerSweepFor(beatLength: number, meter: number): number {
  let best = Math.max(1, meter)
  let bestScore = Number.POSITIVE_INFINITY
  for (let j = -3; j <= 3; j++) {
    const beats = meter * 2 ** j
    if (!Number.isInteger(beats) || beats < 1) continue
    const score = Math.abs(Math.log((beats * beatLength) / TARGET_SWEEP_MS))
    if (score < bestScore - 1e-12) {
      best = beats
      bestScore = score
    }
  }
  return best
}

const ALIGNED_EPSILON = 1e-9

export function buildScanTiming(beatmap: Pick<Beatmap, 'timingPoints'>): ScanTiming {
  const sections: ScanSection[] = []
  for (const p of beatmap.timingPoints) {
    if (!(p.beatLength > 0) || !Number.isFinite(p.beatLength) || !Number.isFinite(p.time)) continue
    const meter = Number.isInteger(p.timeSignature) && p.timeSignature > 0 ? p.timeSignature : 4
    const beatsPerSweep = beatsPerSweepFor(p.beatLength, meter)
    const section: ScanSection = { startMs: p.time, beatLength: p.beatLength, meter, beatsPerSweep, sweepMs: p.beatLength * beatsPerSweep }
    // Two timing points at the same time: the later one wins (the parser keeps them in file order).
    if (sections.length > 0 && sections[sections.length - 1]!.startMs === p.time) sections[sections.length - 1] = section
    else sections.push(section)
  }
  if (sections.length === 0) {
    const beatsPerSweep = beatsPerSweepFor(DEFAULT_BEAT_LENGTH_MS, 4)
    sections.push({ startMs: 0, beatLength: DEFAULT_BEAT_LENGTH_MS, meter: 4, beatsPerSweep, sweepMs: DEFAULT_BEAT_LENGTH_MS * beatsPerSweep })
  }

  const segments: ScanSegment[] = [{ t0: sections[0]!.startMs, s0: 0, slope: 1 / sections[0]!.sweepMs }]
  for (let k = 1; k < sections.length; k++) {
    const section = sections[k]!
    const t0 = section.startMs
    const s = sweepOnSegments(segments, t0)
    const slope = 1 / section.sweepMs
    const whole = Math.floor(s)
    const f = s - whole
    if (f < ALIGNED_EPSILON || f > 1 - ALIGNED_EPSILON) {
      segments.push({ t0, s0: Math.round(s), slope })
      continue
    }
    let bestN = 1
    let bestM = whole + 1
    let bestScore = Number.POSITIVE_INFINITY
    for (let n = 1; n <= 2; n++) {
      for (let m = whole + 1; m <= whole + 3; m++) {
        const score = Math.abs((m - s) / n - 1)
        if (score < bestScore - 1e-12) {
          bestScore = score
          bestN = n
          bestM = m
        }
      }
    }
    const bridgeEnd = t0 + bestN * section.sweepMs
    segments.push({ t0, s0: s, slope: (bestM - s) / (bridgeEnd - t0) })
    const next = sections[k + 1]
    if (next === undefined || next.startMs > bridgeEnd) segments.push({ t0: bridgeEnd, s0: bestM, slope })
  }
  return { sections, segments }
}

function segmentIndexAt(segments: readonly ScanSegment[], t: number): number {
  let lo = 0
  let hi = segments.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1
    if (segments[mid]!.t0 <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

function sweepOnSegments(segments: readonly ScanSegment[], t: number): number {
  const seg = segments[segmentIndexAt(segments, t)]!
  return seg.s0 + (t - seg.t0) * seg.slope
}

/** The sweep count at `t` (see the file header). */
export function sweepAt(timing: ScanTiming, t: number): number {
  return sweepOnSegments(timing.segments, t)
}

/** Sweep direction at `t`: +1 left to right, -1 right to left. At an exact turn it is the direction of the sweep that starts there. */
export function directionAt(timing: ScanTiming, t: number): 1 | -1 {
  const n = Math.floor(sweepAt(timing, t))
  return ((n % 2) + 2) % 2 === 0 ? 1 : -1
}

/** Line position at `t`, 0 (left edge) .. 1 (right edge). */
export function lineProgressAt(timing: ScanTiming, t: number): number {
  const s = sweepAt(timing, t)
  const n = Math.floor(s)
  const f = s - n
  return ((n % 2) + 2) % 2 === 0 ? f : 1 - f
}

/** The time at which the sweep count reaches `s` (the inverse of `sweepAt`; `s(t)` is strictly increasing). */
export function timeOfSweep(timing: ScanTiming, s: number): number {
  const segments = timing.segments
  let lo = 0
  let hi = segments.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1
    if (segments[mid]!.s0 <= s) lo = mid
    else hi = mid - 1
  }
  const seg = segments[lo]!
  return seg.t0 + (s - seg.s0) / seg.slope
}

/** The next turn strictly after `t` (the line reaches an edge). */
export function nextTurnAfter(timing: ScanTiming, t: number): number {
  return timeOfSweep(timing, Math.floor(sweepAt(timing, t) + ALIGNED_EPSILON) + 1)
}

export function sectionAt(timing: ScanTiming, t: number): ScanSection {
  const sections = timing.sections
  let lo = 0
  let hi = sections.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1
    if (sections[mid]!.startMs <= t) lo = mid
    else hi = mid - 1
  }
  return sections[lo]!
}

/** Beat position at `t` in its section: `index` counts beats from the section start (negative before it), `frac` 0..1. */
export function beatAt(timing: ScanTiming, t: number): { readonly index: number; readonly frac: number; readonly downbeat: boolean; readonly beatLength: number } {
  const section = sectionAt(timing, t)
  const beats = (t - section.startMs) / section.beatLength
  const index = Math.floor(beats)
  return { index, frac: beats - index, downbeat: ((index % section.meter) + section.meter) % section.meter === 0, beatLength: section.beatLength }
}
