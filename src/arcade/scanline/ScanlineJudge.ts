// #160 Scanline: the judge. Clicks, holds and drag heads are timing judgements of the shared lane judge (one action,
// `tap`, pressed anywhere); drag nodes are position judgements of this file.
//
// Why a click counts anywhere on the screen. The core gives the judge one position, the tracking finger's (a second
// finger only presses and releases, `arcadeInput.ts`), so a click tapped by a second finger during a drag could not be
// placed. A click therefore only needs timing, and tapping everywhere is still punished by the lane judge's early-miss
// zone (`laneJudge.ts`). Position is what drags are about: following the line with the finger.
//
// Drag nodes. A node at time T with playfield point P is hit when, at some moment within T +- `NODE_WINDOW_MS` during
// which the action is held (any finger or key), the tracked position is inside the tolerance ellipse around P:
// `DRAG_TOLERANCE_ALONG` box heights along the line's motion (x), `DRAG_TOLERANCE_ACROSS` across it (y). Between two
// position samples the path is taken as the straight segment joining them (a quick flick passes through the points in
// between), so a sparse sampling never costs a node.
//   - Losing the line (held, but outside the tolerance at a node) misses only that node (`LargeTickMiss`); the chain
//     goes on and the next node can be hit again.
//   - Letting go misses the nodes that pass while nothing is held; pressing again (anywhere on the line) picks the
//     chain up from the next node. Nothing ever breaks a whole chain at once: a node is lost only for a reason that is
//     visible at that node.
// Nodes are judged passively once the track time passes `T + NODE_WINDOW_MS + POSITION_SETTLE_MS` (the settle rule of
// the core: live play and its replay read the same samples).
//
// Tolerance, the reasoning. A finger following a moving line trails it by the touch latency plus reaction, 50..100 ms;
// at the usual line speed (about one box height per second) that is up to 0.1 box heights along the motion. The time
// window (+-80 ms) absorbs most of it, the along-axis half width (0.16, about 62 px on a 390 px tall phone, three node
// radii) the rest. Across the motion the finger is not chasing anything, it only has to follow the chain's shape, so
// the across half width is smaller (0.13, about 50 px: still wider than a fingertip).

import type { DrainPeriodObject } from '../../scoring/healthProcessor.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { JudgementDescriptor } from '../../scoring/judgementResult.ts'
import type { ArcadeJudge, ArcadeJudgementSink, ArcadePassiveEvent } from '../core/ArcadeRulesetBase.ts'
import type { ArcadeHitWindows } from '../core/hitWindows.ts'
import { LaneJudge, type LaneObjectState, type LaneTarget } from '../core/laneJudge.ts'
import { POSITION_SETTLE_MS, positionOfInput, type ArcadePoint, type ReadonlyPositionTrack } from '../core/position.ts'
import type { ArcadeInput } from '../core/types.ts'
import { SCANLINE_ACTION, type ScanlineObject, type ScanNode } from './convert.ts'
import { PLAYFIELD_ASPECT } from './layout.ts'

export const NODE_WINDOW_MS = 80
/** Half widths of the node tolerance ellipse, in box heights. */
export const DRAG_TOLERANCE_ALONG = 0.16
export const DRAG_TOLERANCE_ACROSS = 0.13
/** A node is judged this long after its time. */
export const NODE_JUDGE_DELAY_MS = NODE_WINDOW_MS + POSITION_SETTLE_MS

export interface NodeState {
  readonly node: ScanNode
  /** Index of the drag in the chart. */
  readonly objectIndex: number
  /** Index of the node in its drag. */
  readonly nodeIndex: number
  result: HitResult | null
}

/** Ellipse distance of a playfield point from a node: <= 1 is inside the tolerance. */
export function nodeDistance(node: ArcadePoint, p: ArcadePoint): number {
  return Math.hypot(((p.x - node.x) * PLAYFIELD_ASPECT) / DRAG_TOLERANCE_ALONG, (p.y - node.y) / DRAG_TOLERANCE_ACROSS)
}

/** Smallest ellipse distance from `node` to the segment `a`-`b` (the ellipse is axis aligned: scale, then a plain
 *  point-to-segment distance). */
function segmentDistance(node: ArcadePoint, a: ArcadePoint, b: ArcadePoint): number {
  const sx = PLAYFIELD_ASPECT / DRAG_TOLERANCE_ALONG
  const sy = 1 / DRAG_TOLERANCE_ACROSS
  const ax = (a.x - node.x) * sx
  const ay = (a.y - node.y) * sy
  const bx = (b.x - node.x) * sx
  const by = (b.y - node.y) * sy
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const u = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2))
  return Math.hypot(ax + dx * u, ay + dy * u)
}

/** The tracked path over [fromMs, toMs] as a polyline: the position at `fromMs`, every sample (and glide end) inside,
 *  the position at `toMs`. */
export function pathDuring(track: ReadonlyPositionTrack, fromMs: number, toMs: number): ArcadePoint[] {
  const points: ArcadePoint[] = [track.at(fromMs)]
  const samples = track.samples()
  let lo = 0
  let hi = samples.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (samples[mid]!.timeMs <= fromMs) lo = mid + 1
    else hi = mid
  }
  let previous = lo > 0 ? samples[lo - 1]! : null
  for (let i = lo; i < samples.length && samples[i]!.timeMs <= toMs; i++) {
    const s = samples[i]!
    if (previous !== null) {
      const glide = previous.glideTo
      if (glide !== undefined && glide.timeMs > Math.max(fromMs, previous.timeMs) && glide.timeMs < s.timeMs) points.push({ x: glide.x, y: glide.y })
      points.push(positionOfInput(previous, s.timeMs))
    }
    points.push({ x: s.x, y: s.y })
    previous = s
  }
  if (previous !== null && previous.glideTo !== undefined && previous.glideTo.timeMs > previous.timeMs && previous.glideTo.timeMs < toMs) {
    points.push({ x: previous.glideTo.x, y: previous.glideTo.y })
  }
  points.push(track.at(toMs))
  return points
}

/** When the action was held: closed intervals, ascending (`to` is +Infinity while still held). */
class HeldIntervals {
  private readonly sources = new Set<number>()
  private list: Array<{ from: number; to: number }> = []

  reset(): void {
    this.sources.clear()
    this.list = []
  }

  get isHeld(): boolean {
    return this.sources.size > 0
  }

  /** Applies an input the lane judge accepted. */
  apply(input: ArcadeInput): void {
    if (input.kind === 'position') return
    if (input.kind === 'press') {
      if (this.sources.size === 0) this.list.push({ from: input.timeMs, to: Number.POSITIVE_INFINITY })
      this.sources.add(input.source)
      return
    }
    this.sources.delete(input.source)
    if (this.sources.size === 0) {
      const last = this.list[this.list.length - 1]
      if (last !== undefined) last.to = Math.max(last.from, input.timeMs)
    }
  }

  /** Parts of [fromMs, toMs] during which the action was held. */
  during(fromMs: number, toMs: number): Array<{ from: number; to: number }> {
    const out: Array<{ from: number; to: number }> = []
    for (let i = this.list.length - 1; i >= 0; i--) {
      const h = this.list[i]!
      if (h.to < fromMs) break
      if (h.from > toMs) continue
      out.push({ from: Math.max(fromMs, h.from), to: Math.min(toMs, h.to) })
    }
    return out
  }
}

export class ScanlineJudge implements ArcadeJudge {
  readonly lane: LaneJudge
  readonly nodes: readonly NodeState[]
  /** Per chart object, its node states (empty for clicks and holds). */
  readonly nodesByObject: readonly (readonly NodeState[])[]
  readonly descriptors: readonly JudgementDescriptor[]
  readonly drainObjects: readonly DrainPeriodObject[]

  private readonly track: ReadonlyPositionTrack
  private readonly sink: ArcadeJudgementSink
  private readonly held = new HeldIntervals()
  private nodeCursor = 0

  constructor(objects: readonly ScanlineObject[], windows: ArcadeHitWindows, track: ReadonlyPositionTrack, sink: ArcadeJudgementSink) {
    this.track = track
    this.sink = sink
    const targets: LaneTarget[] = objects.map((o) => ({
      time: o.time,
      endTime: o.kind === 'hold' ? o.endTime : o.time,
      action: SCANLINE_ACTION,
      hold: o.kind === 'hold',
      samples: o.samples,
      pan: Math.min(1, Math.max(0, o.x)),
    }))
    this.lane = new LaneJudge(targets, windows, sink)
    const nodes: NodeState[] = []
    const byObject: NodeState[][] = []
    objects.forEach((o, objectIndex) => {
      const own = o.nodes.map((node, nodeIndex): NodeState => ({ node, objectIndex, nodeIndex, result: null }))
      byObject.push(own)
      nodes.push(...own)
    })
    nodes.sort((a, b) => a.node.time - b.node.time || a.objectIndex - b.objectIndex || a.nodeIndex - b.nodeIndex)
    this.nodes = nodes
    this.nodesByObject = byObject

    // In the order a perfect run judges them (standardised scoring weighs results by the combo at their turn): heads and
    // hold tails at their times, nodes when they settle; at equal times the lane first (a press lands before the
    // passive events of the next frame).
    const timed: Array<{ at: number; order: number; d: JudgementDescriptor }> = []
    this.lane.descriptors.forEach((d, i) => timed.push({ at: d.endTimeMs ?? 0, order: i, d }))
    nodes.forEach((n, i) => timed.push({ at: n.node.time + NODE_JUDGE_DELAY_MS, order: this.lane.descriptors.length + i, d: { maxResult: HitResult.LargeTickHit, endTimeMs: n.node.time, hasHitWindows: false } }))
    timed.sort((a, b) => a.at - b.at || a.order - b.order)
    this.descriptors = timed.map((t) => t.d)
    this.drainObjects = objects.map((o) => ({ startTimeMs: o.time, endTimeMs: o.endTime }))
  }

  /** Whether at least one finger or key holds the action. */
  get isHeld(): boolean {
    return this.held.isHeld
  }

  get laneObjects(): readonly LaneObjectState[] {
    return this.lane.objects
  }

  applyInput(input: ArcadeInput): boolean {
    if (input.kind === 'position') return true
    if (!this.lane.applyInput(input)) return false
    this.held.apply(input)
    return true
  }

  passiveUntil(trackTimeMs: number): readonly ArcadePassiveEvent[] {
    const events: Array<ArcadePassiveEvent & { readonly order: number }> = this.lane.passiveUntil(trackTimeMs).map((e, i) => ({ atMs: e.atMs, order: i, run: () => e.run() }))
    while (this.nodeCursor < this.nodes.length && this.nodes[this.nodeCursor]!.result !== null) this.nodeCursor++
    for (let i = this.nodeCursor; i < this.nodes.length; i++) {
      const n = this.nodes[i]!
      const at = n.node.time + NODE_JUDGE_DELAY_MS
      if (at >= trackTimeMs) break
      if (n.result !== null) continue
      events.push({ atMs: at, order: events.length, run: () => this.judgeNode(n, trackTimeMs) })
    }
    events.sort((a, b) => a.atMs - b.atMs || a.order - b.order)
    return events
  }

  resync(inputs: readonly ArcadeInput[]): void {
    this.lane.resync(inputs)
    this.held.reset()
    for (const input of inputs) this.held.apply(input)
    this.nodeCursor = 0
  }

  /** Whether the node at `n` is caught by the held, tracked path (see the file header). */
  caught(n: ScanNode): boolean {
    for (const span of this.held.during(n.time - NODE_WINDOW_MS, n.time + NODE_WINDOW_MS)) {
      const path = pathDuring(this.track, span.from, span.to)
      for (let i = 0; i < path.length; i++) {
        const d = i === 0 ? nodeDistance(n, path[0]!) : segmentDistance(n, path[i - 1]!, path[i]!)
        if (d <= 1) return true
      }
    }
    return false
  }

  private judgeNode(n: NodeState, detectedAtMs: number): void {
    if (n.result !== null) return
    const result = this.caught(n.node) ? HitResult.LargeTickHit : HitResult.LargeTickMiss
    this.sink.commit(
      {
        type: result,
        maxResult: HitResult.LargeTickHit,
        objectTimeMs: n.node.time,
        timeOffsetMs: NODE_JUDGE_DELAY_MS,
        maxJudgementOffsetMs: NODE_JUDGE_DELAY_MS,
        passiveThresholdMs: NODE_JUDGE_DELAY_MS,
        hasHitWindows: false,
        detectedAtMs,
        hitObject: n,
        samples: [],
        pan: Math.min(1, Math.max(0, n.node.x)),
      },
      () => {
        n.result = null
      },
    )
    n.result = result
  }
}
