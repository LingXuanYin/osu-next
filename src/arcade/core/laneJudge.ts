// #160: the generic per-action queue judge of button-driven arcade modes (Trace uses one action `tap`, Dash uses `lane0` /
// `lane1`). Implements `ArcadeJudge` for `ArcadeRulesetBase`.
//
// Taps. A press looks for the earliest object of its action whose head is not judged yet:
//   - objects later than `ok` already are skipped (the automatic miss takes them);
//   - `|offset| <= great` Great, `<= ok` Ok, early inside the miss zone Miss (the press consumes the object), earlier than
//     `-miss` nothing (the press does not touch the queue and is not punished). Tapping everywhere therefore always lands
//     one press in the early zone sooner or later and is punished.
// Holds. The head is judged like a tap. Holding through the end gives `LargeTickHit`; letting go before `end - ok` gives
//   `LargeTickMiss` (combo break). A missed head misses the tail at the same moment. Several fingers on the same action
//   are reference-counted: the action is held while at least one of them is down.
// Automatic miss. `advance(t)` misses every head with `t > time + ok`.
//
// Results are only `Great / Ok / Miss / LargeTickHit / LargeTickMiss`, all existing `HitResult`s with the default health
// increases. Every state change goes through `ArcadeJudgementSink.commit` first (it throws before anything changes when the
// stack invariant would break), then mutates the object; the undo closure restores it.

import type { HitSample } from '../../beatmap/types.ts'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import type { JudgementDescriptor } from '../../scoring/judgementResult.ts'
import type { DrainPeriodObject } from '../../scoring/healthProcessor.ts'
import type { ArcadeJudge, ArcadeJudgementSink, ArcadePassiveEvent } from './ArcadeRulesetBase.ts'
import { arcadeResultFor, type ArcadeHitWindows } from './hitWindows.ts'
import type { ArcadeAction, ArcadeInput } from './types.ts'

export interface LaneTarget {
  readonly time: number
  /** Equals `time` for taps. */
  readonly endTime: number
  readonly action: ArcadeAction
  readonly hold: boolean
  readonly samples?: readonly HitSample[]
  /** 0..1 stereo position, default centre. */
  readonly pan?: number
}

export interface LaneObjectState {
  readonly target: LaneTarget
  /** Position in time order. */
  readonly index: number
  headResult: HitResult | null
  /** Canonical time of the head judgement (renderer fade-outs start here). */
  headResultMs: number | null
  /** Holds only. */
  tailResult: HitResult | null
  tailResultMs: number | null
}

/** Result kinds a lane judge can produce. */
export const LANE_RESULT_KINDS: readonly HitResult[] = [HitResult.Great, HitResult.Ok, HitResult.Miss, HitResult.LargeTickHit, HitResult.LargeTickMiss]

export class LaneJudge implements ArcadeJudge {
  readonly objects: readonly LaneObjectState[]
  readonly descriptors: readonly JudgementDescriptor[]
  readonly drainObjects: readonly DrainPeriodObject[]

  private readonly windows: ArcadeHitWindows
  private readonly sink: ArcadeJudgementSink
  private readonly queues = new Map<ArcadeAction, LaneObjectState[]>()
  private readonly queueCursor = new Map<ArcadeAction, number>()
  private headCursor = 0
  private readonly held = new Map<ArcadeAction, Set<number>>()
  private readonly activeHolds = new Set<LaneObjectState>()

  constructor(targets: readonly LaneTarget[], windows: ArcadeHitWindows, sink: ArcadeJudgementSink) {
    this.windows = windows
    this.sink = sink
    const sorted = targets.map((target, i) => ({ target, i })).sort((a, b) => a.target.time - b.target.time || a.i - b.i)
    this.objects = sorted.map(({ target }, index) => ({ target, index, headResult: null, headResultMs: null, tailResult: null, tailResultMs: null }))
    for (const o of this.objects) {
      let queue = this.queues.get(o.target.action)
      if (queue === undefined) {
        queue = []
        this.queues.set(o.target.action, queue)
        this.queueCursor.set(o.target.action, 0)
      }
      queue.push(o)
    }
    const timed: Array<{ at: number; order: number; d: JudgementDescriptor }> = []
    for (const o of this.objects) {
      timed.push({ at: o.target.time, order: o.index * 2, d: { maxResult: HitResult.Great, endTimeMs: o.target.time, hasHitWindows: true } })
      if (o.target.hold) {
        timed.push({ at: o.target.endTime, order: o.index * 2 + 1, d: { maxResult: HitResult.LargeTickHit, endTimeMs: o.target.endTime, hasHitWindows: false } })
      }
    }
    timed.sort((a, b) => a.at - b.at || a.order - b.order)
    this.descriptors = timed.map((t) => t.d)
    this.drainObjects = this.objects.map((o) => ({ startTimeMs: o.target.time, endTimeMs: o.target.endTime }))
  }

  /** Whether at least one source holds `action`. */
  isHeld(action: ArcadeAction): boolean {
    return (this.held.get(action)?.size ?? 0) > 0
  }

  applyInput(input: ArcadeInput): boolean {
    if (input.kind === 'position') return false
    let sources = this.held.get(input.action)
    if (input.kind === 'press') {
      if (sources === undefined) {
        sources = new Set()
        this.held.set(input.action, sources)
      }
      if (sources.has(input.source)) return false
      sources.add(input.source)
      this.judgePress(input.action, input.timeMs)
      return true
    }
    if (sources === undefined || !sources.has(input.source)) return false
    sources.delete(input.source)
    if (sources.size === 0) this.releaseHolds(input.action, input.timeMs)
    return true
  }

  passiveUntil(trackTimeMs: number): readonly ArcadePassiveEvent[] {
    const events: Array<ArcadePassiveEvent & { readonly order: number }> = []
    while (this.headCursor < this.objects.length && this.objects[this.headCursor]!.headResult !== null) this.headCursor++
    for (let i = this.headCursor; i < this.objects.length; i++) {
      const o = this.objects[i]!
      const deadline = o.target.time + this.windows.ok
      if (deadline >= trackTimeMs) break
      if (o.headResult !== null) continue
      events.push({
        atMs: deadline,
        order: o.index * 2,
        run: () => {
          if (o.headResult === null) this.judgeHead(o, HitResult.Miss, this.windows.ok, trackTimeMs, true)
        },
      })
    }
    for (const o of this.activeHolds) {
      if (o.target.endTime > trackTimeMs || !this.isHeld(o.target.action)) continue
      events.push({
        atMs: o.target.endTime,
        order: o.index * 2 + 1,
        run: () => {
          if (this.activeHolds.has(o)) this.judgeTail(o, HitResult.LargeTickHit, o.target.endTime, trackTimeMs, true)
        },
      })
    }
    events.sort((a, b) => a.atMs - b.atMs || a.order - b.order)
    return events
  }

  resync(inputs: readonly ArcadeInput[]): void {
    this.held.clear()
    for (const input of inputs) {
      if (input.kind === 'position') continue
      let sources = this.held.get(input.action)
      if (sources === undefined) {
        sources = new Set()
        this.held.set(input.action, sources)
      }
      if (input.kind === 'press') sources.add(input.source)
      else sources.delete(input.source)
    }
    this.headCursor = 0
    for (const [action, queue] of this.queues) {
      let cursor = 0
      while (cursor < queue.length && queue[cursor]!.headResult !== null) cursor++
      this.queueCursor.set(action, cursor)
    }
    this.activeHolds.clear()
    for (const o of this.objects) {
      if (o.target.hold && o.headResult !== null && isHit(o.headResult) && o.tailResult === null) this.activeHolds.add(o)
    }
  }

  private judgePress(action: ArcadeAction, timeMs: number): void {
    const queue = this.queues.get(action)
    if (queue === undefined) return
    let cursor = this.queueCursor.get(action) ?? 0
    while (cursor < queue.length && queue[cursor]!.headResult !== null) cursor++
    this.queueCursor.set(action, cursor)
    for (let i = cursor; i < queue.length; i++) {
      const o = queue[i]!
      if (o.headResult !== null) continue
      const offset = timeMs - o.target.time
      if (offset > this.windows.ok) continue
      const result = arcadeResultFor(offset, this.windows)
      if (result === null) return
      this.judgeHead(o, result, offset, timeMs, false)
      return
    }
  }

  private releaseHolds(action: ArcadeAction, timeMs: number): void {
    const releasing = [...this.activeHolds].filter((o) => o.target.action === action).sort((a, b) => a.index - b.index)
    for (const o of releasing) {
      const result = timeMs < o.target.endTime - this.windows.ok ? HitResult.LargeTickMiss : HitResult.LargeTickHit
      this.judgeTail(o, result, Math.min(timeMs, o.target.endTime), timeMs, false)
    }
  }

  private judgeHead(o: LaneObjectState, result: HitResult, offsetMs: number, detectedAtMs: number, passive: boolean): void {
    const resultMs = o.target.time + Math.min(offsetMs, this.windows.ok)
    this.sink.commit(
      {
        type: result,
        maxResult: HitResult.Great,
        objectTimeMs: o.target.time,
        timeOffsetMs: offsetMs,
        maxJudgementOffsetMs: this.windows.ok,
        passiveThresholdMs: passive ? this.windows.ok : undefined,
        hasHitWindows: true,
        detectedAtMs,
        hitObject: o,
        samples: o.target.samples ?? [],
        pan: o.target.pan ?? 0.5,
      },
      () => {
        o.headResult = null
        o.headResultMs = null
        this.activeHolds.delete(o)
      },
    )
    o.headResult = result
    o.headResultMs = resultMs
    if (!o.target.hold) return
    if (isHit(result)) this.activeHolds.add(o)
    else this.judgeTail(o, HitResult.LargeTickMiss, Math.min(resultMs, o.target.endTime), detectedAtMs, false)
  }

  private judgeTail(o: LaneObjectState, result: HitResult, momentMs: number, detectedAtMs: number, passive: boolean): void {
    const wasActive = this.activeHolds.has(o)
    this.sink.commit(
      {
        type: result,
        maxResult: HitResult.LargeTickHit,
        objectTimeMs: o.target.endTime,
        timeOffsetMs: momentMs - o.target.endTime,
        maxJudgementOffsetMs: 0,
        passiveThresholdMs: passive ? 0 : undefined,
        hasHitWindows: false,
        detectedAtMs,
        hitObject: o,
        samples: [],
        pan: o.target.pan ?? 0.5,
      },
      () => {
        o.tailResult = null
        o.tailResultMs = null
        if (wasActive) this.activeHolds.add(o)
      },
    )
    o.tailResult = result
    o.tailResultMs = momentMs
    this.activeHolds.delete(o)
  }
}
