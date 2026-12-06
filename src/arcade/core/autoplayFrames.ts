// #160: the generic autoplay helper of button-driven arcade modes. Each target is pressed at `time` and released at
// `max(time + 40, endTime)`. Overlapping targets of the same action use separate sources (fingers): the lane judge counts
// held sources per action, so an overlapping press never cuts a hold short. Frames are the `applyInput` arguments
// (`ArcadeButtonInput`), ascending by time; at equal times releases come before presses.

import type { ReplayFrame } from '../../replay/types.ts'
import type { ArcadeAction, ArcadeButtonInput } from './types.ts'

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
