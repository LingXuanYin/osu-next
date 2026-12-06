// #160 Pair 2 prerequisite: which pointer positions become `applyInput` calls (and therefore replay frames).
//
// The recorder stores every `applyInput` argument, and the judge must see exactly what the replay will contain, so the
// sampling happens in the input layer, before `applyInput`. Rules for pointer moves (`offer`):
//   1. Coordinates are quantised to four decimals (`quantizeCoordinate`).
//   2. A sample at the same position as the last sent one is dropped (a resting finger records nothing).
//   3. A sample less than `minIntervalMs` (track time) after the last sent one is held back; a newer sample replaces it.
//      Held-back samples are never lost where they matter:
//        - a turning point (the direction reverses on x or y at the held-back sample) is sent before the next sample;
//        - the input layer flushes a held-back sample one interval later by timer (the resting position), and before
//          any other input (key, pointer down / up), so call order stays time order.
//      A dropped intermediate lies between its neighbours on both axes, so the reconstructed path loses no extent.
// Boundaries (`force`: pointer down / up, hand-over to another finger, keyboard frames) ignore the interval.
//
// Volume. With the default 16 ms a continuously moving pointer sends at most about 60 frames per second whatever the
// device rate (60, 120, 240 Hz), plus turning points; a frame is about 100 bytes of replay JSON. Measured on a synthetic
// 3-minute drag: nonstop movement is 10.7k frames (1.1 MB) at 60, 120 and 240 Hz alike; moving 40 % of the time is
// 4.3k frames (0.44 MB). Keyboard steering sends one frame per key change (a glide), a few hundred per game.

import { quantizeCoordinate } from './position.ts'
import type { ArcadePositionInput } from './types.ts'

export interface PositionSamplingOptions {
  /** Minimum track time between two sent pointer moves. */
  readonly minIntervalMs: number
}

export const DEFAULT_POSITION_SAMPLING: PositionSamplingOptions = { minIntervalMs: 16 }

export function quantizePositionInput(input: ArcadePositionInput): ArcadePositionInput {
  const base = { kind: 'position' as const, x: quantizeCoordinate(input.x), y: quantizeCoordinate(input.y), timeMs: input.timeMs }
  const glide = input.glideTo
  return glide === undefined ? base : { ...base, glideTo: { x: quantizeCoordinate(glide.x), y: quantizeCoordinate(glide.y), timeMs: glide.timeMs } }
}

function samePoint(a: ArcadePositionInput, b: ArcadePositionInput): boolean {
  return a.x === b.x && a.y === b.y
}

/** The direction reverses at `b` (on x or on y) going `a -> b -> c`. */
function isTurn(a: ArcadePositionInput, b: ArcadePositionInput, c: ArcadePositionInput): boolean {
  return Math.sign(b.x - a.x) * Math.sign(c.x - b.x) < 0 || Math.sign(b.y - a.y) * Math.sign(c.y - b.y) < 0
}

export class PositionSampler {
  readonly minIntervalMs: number
  private last: ArcadePositionInput | null = null
  private pending: ArcadePositionInput | null = null

  constructor(options: Partial<PositionSamplingOptions> = {}) {
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_POSITION_SAMPLING.minIntervalMs
  }

  get hasPending(): boolean {
    return this.pending !== null
  }

  /** A pointer move. Returns the frames to send now (0 to 2), in order. */
  offer(sample: ArcadePositionInput): ArcadePositionInput[] {
    const s = quantizePositionInput(sample)
    const out: ArcadePositionInput[] = []
    const pending = this.pending
    if (pending !== null && this.last !== null && isTurn(this.last, pending, s)) {
      this.pending = null
      this.send(pending, out)
    }
    const last = this.last
    if (last !== null && last.glideTo === undefined && samePoint(last, s)) {
      this.pending = null
      return out
    }
    const due = last === null || s.timeMs - last.timeMs >= this.minIntervalMs
    // The pointer stopped where the held-back sample is: that sample (with its earlier time) is the one to keep.
    const next = this.pending !== null && samePoint(this.pending, s) ? this.pending : s
    if (due) {
      this.pending = null
      this.send(next, out)
      return out
    }
    this.pending = next
    return out
  }

  /** A boundary frame: flushes the held-back sample, then sends `sample` unless it repeats the last plain position. */
  force(sample: ArcadePositionInput): ArcadePositionInput[] {
    const s = quantizePositionInput(sample)
    const out = this.flush()
    const last = this.last
    if (s.glideTo === undefined && last !== null && last.glideTo === undefined && samePoint(last, s)) return out
    this.send(s, out)
    return out
  }

  /** Sends the held-back sample, if any, with its own time. */
  flush(): ArcadePositionInput[] {
    const pending = this.pending
    if (pending === null) return []
    this.pending = null
    const out: ArcadePositionInput[] = []
    this.send(pending, out)
    return out
  }

  reset(): void {
    this.last = null
    this.pending = null
  }

  private send(frame: ArcadePositionInput, out: ArcadePositionInput[]): void {
    this.last = frame
    out.push(frame)
  }
}
