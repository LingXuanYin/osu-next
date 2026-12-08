// #160 Pair 2 prerequisite: positions of position-driven arcade modes (Scanline drag chains, Bounce catcher). Pure logic.
//
//   - `positionOfInput`: where one `ArcadePositionInput` puts the position at a time (it holds, or glides and stops).
//   - `PositionTrack`: the position over time as the judge sees it. `ArcadeRulesetBase` keeps one (`positions`) from the
//     position inputs its judge accepted and rebuilds it from the surviving input log on seek, so judges and renderers
//     read the same track and seek restores "where the position is" exactly like it restores held buttons.
//   - Judge primitives that do not depend on a mode: `at(t)` (is the catcher over the fruit at its time?) and
//     `extentDuring(from, to)` (did the position stay inside / pass through an interval during a window?). Mode-specific
//     rules (drag chain continuity, catcher width) belong to the modes.
//
// Delivery lag. Pointer samples can reach `applyInput` up to one sampling interval after their `timeMs` (a held-back
// turning point is sent with the next sample, see `positionSampler.ts`). A judge that reads the position at `T` passively
// should therefore judge once the track time has passed `T + POSITION_SETTLE_MS`: a live game and its replay then see
// the same samples (the replay player applies every frame before advancing past its time).

import type { ArcadePositionInput } from './types.ts'

export interface ArcadePoint {
  readonly x: number
  readonly y: number
}

/** Where the position is before the first position input (both the track and the keyboard axis start here). */
export const DEFAULT_POSITION_ORIGIN: ArcadePoint = { x: 0.5, y: 0.5 }

/** How long after `T` a passive judge should wait before reading the position at `T` (see the file header): the default
 *  sampling interval (16 ms of wall time) at up to 2x gameplay rate, plus margin. */
export const POSITION_SETTLE_MS = 40

/** Recorded coordinates have four decimals (0.1 px on a 1000 px playfield): sub-pixel jitter is not recorded as movement,
 *  and replay JSON stays short. */
export function quantizeCoordinate(value: number): number {
  return Math.round(value * 1e4) / 1e4 + 0
}

export function positionOfInput(input: ArcadePositionInput, timeMs: number): ArcadePoint {
  const glide = input.glideTo
  if (glide === undefined || timeMs <= input.timeMs) return { x: input.x, y: input.y }
  if (timeMs >= glide.timeMs) return { x: glide.x, y: glide.y }
  const f = (timeMs - input.timeMs) / (glide.timeMs - input.timeMs)
  return { x: input.x + (glide.x - input.x) * f, y: input.y + (glide.y - input.y) * f }
}

export interface PositionExtent {
  readonly minX: number
  readonly maxX: number
  readonly minY: number
  readonly maxY: number
}

/** The read side of a position track (what judges and renderers get). */
export interface ReadonlyPositionTrack {
  readonly length: number
  /** Position at `timeMs`: the latest sample at or before it (gliding if it glides); the origin before the first one. */
  at(timeMs: number): ArcadePoint
  /** The last delivered sample evaluated at `timeMs` (or at its own time if later): "where it is now" for the input layer. */
  current(timeMs: number): ArcadePoint
  /** Bounding box of the path over [fromMs, toMs]. A jump between two samples counts as passing through the points between. */
  extentDuring(fromMs: number, toMs: number): PositionExtent
  /** Samples in time order (stable for equal times). */
  samples(): readonly ArcadePositionInput[]
}

export class PositionTrack implements ReadonlyPositionTrack {
  private readonly origin: ArcadePoint
  private list: ArcadePositionInput[] = []
  private lastDelivered: ArcadePositionInput | null = null

  constructor(origin: ArcadePoint = DEFAULT_POSITION_ORIGIN) {
    this.origin = origin
  }

  get length(): number {
    return this.list.length
  }

  push(input: ArcadePositionInput): void {
    // Inputs arrive almost always in time order; a late one is inserted after every sample with time <= its time.
    const i = this.upperBound(input.timeMs)
    if (i === this.list.length) this.list.push(input)
    else this.list.splice(i, 0, input)
    this.lastDelivered = input
  }

  /** Forgets everything, then pushes `inputs` in order (seek rebuilds the track from the surviving input log). */
  reset(inputs: readonly ArcadePositionInput[] = []): void {
    this.list = []
    this.lastDelivered = null
    for (const input of inputs) this.push(input)
  }

  at(timeMs: number): ArcadePoint {
    const i = this.upperBound(timeMs) - 1
    return i < 0 ? this.origin : positionOfInput(this.list[i]!, timeMs)
  }

  current(timeMs: number): ArcadePoint {
    const last = this.lastDelivered
    return last === null ? this.origin : positionOfInput(last, Math.max(timeMs, last.timeMs))
  }

  extentDuring(fromMs: number, toMs: number): PositionExtent {
    const start = this.at(fromMs)
    let minX = start.x
    let maxX = start.x
    let minY = start.y
    let maxY = start.y
    const include = (p: ArcadePoint): void => {
      minX = Math.min(minX, p.x)
      maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
    }
    let i = this.upperBound(fromMs)
    let active = i > 0 ? this.list[i - 1]! : null
    let segmentStart = fromMs
    // Within one sample's segment the path is constant or linear up to the glide end, so its extremes are at the segment
    // ends and at the glide end.
    const closeSegment = (segmentEnd: number): void => {
      if (active === null) return
      const glide = active.glideTo
      if (glide !== undefined && glide.timeMs > segmentStart && glide.timeMs < segmentEnd) include(glide)
      include(positionOfInput(active, segmentEnd))
    }
    while (i < this.list.length && this.list[i]!.timeMs <= toMs) {
      const next = this.list[i]!
      closeSegment(next.timeMs)
      active = next
      segmentStart = next.timeMs
      include(next)
      i++
    }
    closeSegment(Math.max(toMs, segmentStart))
    return { minX, maxX, minY, maxY }
  }

  samples(): readonly ArcadePositionInput[] {
    return this.list
  }

  /** Index of the first sample with `timeMs > t`. */
  private upperBound(t: number): number {
    let lo = 0
    let hi = this.list.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.list[mid]!.timeMs <= t) lo = mid + 1
      else hi = mid
    }
    return lo
  }
}
