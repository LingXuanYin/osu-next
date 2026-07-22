// EditorCommand for timing-point add/edit/delete. beatmap/types.ts's TimingPoint has no stable
// id (unlike EditorHitObject — that's EditorDocument.ts's shape, not this module's to change),
// and object-reference identity doesn't survive an immutable field edit (`{...p, ...patch}`
// produces a new reference). Rather than bolt an ad-hoc identity scheme onto a type this module
// doesn't own, every timing-point mutation here is expressed as "replace the whole array" —
// the panel that constructs these commands already has the full before/after arrays in hand
// (it's rendering from `state.timingPoints` directly), so this is no extra work for callers and
// sidesteps the identity problem entirely.

import type { TimingPoint } from '../../beatmap/types'
import type { EditorCommand, EditorState } from '../EditorDocument'

export class SetTimingPointsCommand implements EditorCommand {
  readonly label: string
  constructor(private readonly before: TimingPoint[], private readonly after: TimingPoint[], label = 'Edit timing points') {
    this.label = label
  }

  apply(state: EditorState): EditorState {
    return { ...state, timingPoints: this.after }
  }

  invert(): EditorCommand {
    return new SetTimingPointsCommand(this.after, this.before, this.label)
  }
}

function sortedByTime(points: TimingPoint[]): TimingPoint[] {
  return [...points].sort((a, b) => a.time - b.time)
}

export function withTimingPointAdded(current: TimingPoint[], point: TimingPoint): TimingPoint[] {
  return sortedByTime([...current, point])
}

export function withTimingPointRemoved(current: TimingPoint[], target: TimingPoint): TimingPoint[] {
  return current.filter((p) => p !== target)
}

export function withTimingPointReplaced(current: TimingPoint[], target: TimingPoint, patch: Partial<TimingPoint>): TimingPoint[] {
  return sortedByTime(current.map((p) => (p === target ? { ...p, ...patch } : p)))
}
