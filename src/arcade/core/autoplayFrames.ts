// #160: the generic autoplay helper of button-driven arcade modes. Each target is pressed at `time` and released at
// `max(time + 40, endTime)`. Overlapping targets of the same action use separate sources (fingers): the lane judge counts
// held sources per action, so an overlapping press never cuts a hold short. Frames are the `applyInput` arguments
// (`ArcadeButtonInput`), ascending by time; at equal times releases come before presses.

import type { ReplayFrame } from '../../replay/types.ts'
import { DEFAULT_POSITION_ORIGIN, quantizeCoordinate, type ArcadePoint } from './position.ts'
import type { ArcadeAction, ArcadeButtonInput, ArcadeInput, ArcadePositionInput } from './types.ts'

/** Minimum time a key stays down for a tap. */
export const AUTOPLAY_TAP_HOLD_MS = 40

export interface AutoplayTarget {
  readonly time: number
  readonly endTime: number
  readonly action: ArcadeAction
}

export function framesFromTargets(targets: readonly AutoplayTarget[]): ReplayFrame[] {
  const ordered = targets.map((t, i) => ({ t, i })).sort((a, b) => a.t.time - b.t.time || a.i - b.i)
  const events: Array<{ input: ArcadeButtonInput; order: number }> = []
  /** Per action: release time of each source still in use. */
  const busy = new Map<ArcadeAction, number[]>()
  let order = 0
  for (const { t } of ordered) {
    let sources = busy.get(t.action)
    if (sources === undefined) {
      sources = []
      busy.set(t.action, sources)
    }
    let source = sources.findIndex((releaseAt) => releaseAt <= t.time)
    if (source < 0) {
      source = sources.length
      sources.push(0)
    }
    const releaseAt = Math.max(t.time + AUTOPLAY_TAP_HOLD_MS, t.endTime)
    sources[source] = releaseAt
    events.push({ input: { kind: 'press', action: t.action, timeMs: t.time, source }, order: order++ })
    events.push({ input: { kind: 'release', action: t.action, timeMs: releaseAt, source }, order: order++ })
  }
  events.sort((a, b) => a.input.timeMs - b.input.timeMs || rank(a.input) - rank(b.input) || a.order - b.order)
  return events.map((e) => ({ timeMs: e.input.timeMs, action: e.input }))
}

function rank(input: ArcadeButtonInput): number {
  return input.kind === 'release' ? 0 : 1
}

// ---- position autoplay (#160 Pair 2 prerequisite) --------------------------------------------------------------------
//
// `framesFromPositionTargets`: position frames that reach each target exactly at its time. Between two targets the
// position eases with smoothstep (zero speed at both ends, peak 1.5x the average speed, never overshoots), one frame per
// `1000 / fps` ms; standing still sends nothing (the position holds between frames). `maxMoveMs` makes long gaps wait in
// place and move only during their last part. Frames are `ArcadePositionInput`s (what the live input layer sends), with
// four-decimal intermediate coordinates; target frames keep the exact target coordinates.
//
// `mergeArcadeFrames`: one ascending frame list from button frames and position frames. At equal times positions come
// first (a press or release sees where it happened), then releases, then presses.

/** Lead-in before the first target when `startMs` is not given: the origin frame is placed this long before it. */
export const POSITION_AUTOPLAY_LEAD_IN_MS = 1000

export interface PositionTarget {
  readonly timeMs: number
  readonly x: number
  readonly y: number
}

export interface PositionFramesOptions {
  /** Frames per second while moving. Default 60. */
  readonly fps?: number
  /** Position before the first target. Default `DEFAULT_POSITION_ORIGIN`; set it to the mode's `positionOrigin`. */
  readonly origin?: ArcadePoint
  /** Time of the origin frame. Default `POSITION_AUTOPLAY_LEAD_IN_MS` (capped by `maxMoveMs`) before the first target;
   *  no origin frame when it is not before the first target. */
  readonly startMs?: number
  /** Movement towards a target starts at most this long before it. Default: the whole gap. */
  readonly maxMoveMs?: number
}

export function framesFromPositionTargets(targets: readonly PositionTarget[], options: PositionFramesOptions = {}): ReplayFrame[] {
  if (targets.length === 0) return []
  const step = 1000 / (options.fps ?? 60)
  const maxMoveMs = options.maxMoveMs ?? Number.POSITIVE_INFINITY
  // Stable by time; of several targets at the same time the last one wins.
  const ordered = targets.map((t, i) => ({ t, i })).sort((a, b) => a.t.timeMs - b.t.timeMs || a.i - b.i).map((e) => e.t)
  const distinct: PositionTarget[] = []
  for (const t of ordered) {
    if (distinct.length > 0 && distinct[distinct.length - 1]!.timeMs === t.timeMs) distinct[distinct.length - 1] = t
    else distinct.push(t)
  }
  const first = distinct[0]!
  const origin = options.origin ?? DEFAULT_POSITION_ORIGIN
  const startMs = options.startMs ?? first.timeMs - Math.min(POSITION_AUTOPLAY_LEAD_IN_MS, maxMoveMs)
  const frames: ArcadePositionInput[] = []
  let prev: PositionTarget = { timeMs: Math.min(startMs, first.timeMs), x: origin.x, y: origin.y }
  if (startMs < first.timeMs) frames.push({ kind: 'position', x: origin.x, y: origin.y, timeMs: startMs })
  for (const target of distinct) {
    if (target.x !== prev.x || target.y !== prev.y) {
      const moveStart = Math.max(prev.timeMs, target.timeMs - maxMoveMs)
      const duration = target.timeMs - moveStart
      let lastX = prev.x
      let lastY = prev.y
      for (let k = 1; moveStart + k * step < target.timeMs; k++) {
        const timeMs = moveStart + k * step
        const f = (timeMs - moveStart) / duration
        const s = f * f * (3 - 2 * f)
        const x = quantizeCoordinate(prev.x + (target.x - prev.x) * s)
        const y = quantizeCoordinate(prev.y + (target.y - prev.y) * s)
        if (x === lastX && y === lastY) continue
        frames.push({ kind: 'position', x, y, timeMs })
        lastX = x
        lastY = y
      }
      frames.push({ kind: 'position', x: target.x, y: target.y, timeMs: target.timeMs })
    }
    prev = target
  }
  return frames.map((input) => ({ timeMs: input.timeMs, action: input }))
}

export function mergeArcadeFrames(...lists: ReadonlyArray<readonly ReplayFrame[]>): ReplayFrame[] {
  const all: Array<{ frame: ReplayFrame; order: number }> = []
  let order = 0
  for (const list of lists) for (const frame of list) all.push({ frame, order: order++ })
  all.sort((a, b) => a.frame.timeMs - b.frame.timeMs || kindRank(a.frame) - kindRank(b.frame) || a.order - b.order)
  return all.map((e) => e.frame)
}

function kindRank(frame: ReplayFrame): number {
  const kind = (frame.action as ArcadeInput).kind
  return kind === 'position' ? 0 : kind === 'release' ? 1 : 2
}
