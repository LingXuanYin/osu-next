// #160 Dash: the judgement core. One ruleset for both presentations (the depth runway and the side scroller only read its
// snapshot): it knows the two logical actions `lane0` / `lane1` and the runner's lane, nothing about the screen.
//
// Taps, holds and chords go through the shared `LaneJudge` (one queue per lane). Obstacles are judged here:
//   - the runner's lane is the lane of the latest accepted press (any press, also one that hits nothing; releases do not
//     move it). Before the first press the runner is in lane 0;
//   - when the track time passes an obstacle, the runner's lane at the obstacle's time (the latest press with
//     `timeMs <= obstacle.time`) decides: another lane is a dodge (`LargeTickHit`), the same lane a crash
//     (`LargeTickMiss`, combo break). Obstacles have no hit windows.
// The runner's lane is replayed from the input log after a seek, like the lane judge's held state.

import type { Beatmap } from '../../beatmap/types.ts'
import type { LoadBeatmapOptions } from '../../modes/types.ts'
import type { DrainPeriodObject } from '../../scoring/healthProcessor.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { JudgementDescriptor } from '../../scoring/judgementResult.ts'
import { ArcadeRulesetBase, type ArcadeJudge, type ArcadeJudgementSink, type ArcadePassiveEvent, type ArcadeRulesetDef } from '../core/ArcadeRulesetBase.ts'
import type { ArcadeHitWindows } from '../core/hitWindows.ts'
import { LaneJudge, type LaneObjectState, type LaneTarget } from '../core/laneJudge.ts'
import type { ArcadeAction, ArcadeChart, ArcadeInput } from '../core/types.ts'
import type { DashLane, DashObject } from './convert.ts'

export const DASH_ACTIONS = ['lane0', 'lane1'] as const
export type DashAction = (typeof DASH_ACTIONS)[number]

/** The runner's lane before the first press. */
export const INITIAL_RUNNER_LANE: DashLane = 0

export function actionOfLane(lane: DashLane): DashAction {
  return lane === 0 ? 'lane0' : 'lane1'
}

export function laneOfAction(action: ArcadeAction): DashLane | null {
  if (action === 'lane0') return 0
  if (action === 'lane1') return 1
  return null
}

/** A lane judge target that keeps the Dash object it came from (the renderer reads `object`). */
export interface DashLaneTarget extends LaneTarget {
  readonly object: DashObject
}

export interface ObstacleState {
  readonly object: DashObject
  readonly index: number
  /** `LargeTickHit` (dodged) or `LargeTickMiss` (crashed); `null` until the obstacle is passed. */
  result: HitResult | null
  resultMs: number | null
}

export interface RunnerState {
  readonly lane: DashLane
  /** Lane before the latest lane change (equals `lane` before any change). */
  readonly fromLane: DashLane
  /** Input time of the latest lane change, `null` before any change. */
  readonly changedAtMs: number | null
}

/** One beat of the timing points, for the scrolling ground (drawing only). */
export interface DashBeat {
  readonly time: number
  readonly downbeat: boolean
}

const START_RUNNER: RunnerState = { lane: INITIAL_RUNNER_LANE, fromLane: INITIAL_RUNNER_LANE, changedAtMs: null }
const LANE_PAN: Record<DashLane, number> = { 0: 0.35, 1: 0.65 }
const MAX_BEATS = 20_000
const MIN_BEAT_LENGTH_MS = 120

export class DashJudge implements ArcadeJudge {
  readonly lanes: LaneJudge
  readonly obstacles: readonly ObstacleState[]
  readonly descriptors: readonly JudgementDescriptor[]
  readonly drainObjects: readonly DrainPeriodObject[]

  private readonly sink: ArcadeJudgementSink
  /** Accepted presses in delivery order. */
  private presses: Array<{ readonly timeMs: number; readonly lane: DashLane }> = []
  private obstacleCursor = 0
  private runnerState: RunnerState = START_RUNNER

  constructor(objects: readonly DashObject[], windows: ArcadeHitWindows, sink: ArcadeJudgementSink) {
    this.sink = sink
    const targets: DashLaneTarget[] = []
    const obstacles: ObstacleState[] = []
    for (const object of objects) {
      if (object.kind === 'obstacle') {
        obstacles.push({ object, index: obstacles.length, result: null, resultMs: null })
        continue
      }
      targets.push({
        time: object.time,
        endTime: object.endTime,
        action: actionOfLane(object.lane),
        hold: object.kind === 'hold',
        samples: object.samples,
        pan: LANE_PAN[object.lane],
        object,
      })
    }
    this.lanes = new LaneJudge(targets, windows, sink)
    this.obstacles = obstacles

    // Lane descriptors are in judgement (end time) order; obstacles are merged in, after lane judgements at equal times.
    const merged: Array<{ at: number; order: number; d: JudgementDescriptor }> = this.lanes.descriptors.map((d, i) => ({ at: d.endTimeMs ?? 0, order: i, d }))
    for (const o of obstacles) merged.push({ at: o.object.time, order: Number.MAX_SAFE_INTEGER, d: { maxResult: HitResult.LargeTickHit, endTimeMs: o.object.time, hasHitWindows: false } })
    merged.sort((a, b) => a.at - b.at || a.order - b.order)
    this.descriptors = merged.map((m) => m.d)
    this.drainObjects = [...this.lanes.drainObjects, ...obstacles.map((o) => ({ startTimeMs: o.object.time, endTimeMs: o.object.time }))].sort(
      (a, b) => a.startTimeMs - b.startTimeMs || a.endTimeMs - b.endTimeMs,
    )
  }

  get laneObjects(): readonly LaneObjectState[] {
    return this.lanes.objects
  }

  isHeld(lane: DashLane): boolean {
    return this.lanes.isHeld(actionOfLane(lane))
  }

  /** Lane of the latest accepted press with `timeMs <= atMs` (delivery order breaks ties). */
  runnerLaneAt(atMs: number): DashLane {
    for (let i = this.presses.length - 1; i >= 0; i--) {
      const p = this.presses[i]!
      if (p.timeMs <= atMs) return p.lane
    }
    return INITIAL_RUNNER_LANE
  }

  /** The runner now: the latest accepted press, and the latest lane change. */
  runner(): RunnerState {
    return this.runnerState
  }

  applyInput(input: ArcadeInput): boolean {
    if (input.kind === 'position') return false
    const lane = laneOfAction(input.action)
    if (lane === null) return false
    if (!this.lanes.applyInput(input)) return false
    if (input.kind === 'press') this.recordPress(input.timeMs, lane)
    return true
  }

  passiveUntil(trackTimeMs: number): readonly ArcadePassiveEvent[] {
    const laneEvents = this.lanes.passiveUntil(trackTimeMs)
    while (this.obstacleCursor < this.obstacles.length && this.obstacles[this.obstacleCursor]!.result !== null) this.obstacleCursor++
    const obstacleEvents: ArcadePassiveEvent[] = []
    for (let i = this.obstacleCursor; i < this.obstacles.length; i++) {
      const o = this.obstacles[i]!
      if (o.object.time >= trackTimeMs) break
      if (o.result !== null) continue
      obstacleEvents.push({ atMs: o.object.time, run: () => this.judgeObstacle(o, trackTimeMs) })
    }
    if (obstacleEvents.length === 0) return laneEvents
    // Stable merge: lane events first at equal times (the descriptor order).
    return [...laneEvents.map((e, i) => ({ e, order: i })), ...obstacleEvents.map((e, i) => ({ e, order: laneEvents.length + i }))]
      .sort((a, b) => a.e.atMs - b.e.atMs || a.order - b.order)
      .map((x) => x.e)
  }

  resync(inputs: readonly ArcadeInput[]): void {
    this.lanes.resync(inputs)
    this.presses = []
    this.runnerState = START_RUNNER
    for (const input of inputs) {
      if (input.kind !== 'press') continue
      const lane = laneOfAction(input.action)
      if (lane !== null) this.recordPress(input.timeMs, lane)
    }
    this.obstacleCursor = 0
  }

  private recordPress(timeMs: number, lane: DashLane): void {
    this.presses.push({ timeMs, lane })
    if (lane !== this.runnerState.lane) this.runnerState = { lane, fromLane: this.runnerState.lane, changedAtMs: timeMs }
  }

  private judgeObstacle(o: ObstacleState, detectedAtMs: number): void {
    if (o.result !== null) return
    const crashed = this.runnerLaneAt(o.object.time) === o.object.lane
    const result = crashed ? HitResult.LargeTickMiss : HitResult.LargeTickHit
    this.sink.commit(
      {
        type: result,
        maxResult: HitResult.LargeTickHit,
        objectTimeMs: o.object.time,
        timeOffsetMs: 0,
        maxJudgementOffsetMs: 0,
        passiveThresholdMs: 0,
        hasHitWindows: false,
        detectedAtMs,
        hitObject: o,
        samples: [],
        pan: LANE_PAN[o.object.lane],
      },
      () => {
        o.result = null
        o.resultMs = null
      },
    )
    o.result = result
    o.resultMs = o.object.time
  }
}

export class DashRuleset extends ArcadeRulesetBase<DashObject> {
  private dashJudge: DashJudge | null = null
  private beatList: DashBeat[] = []

  constructor(def: ArcadeRulesetDef<DashObject>) {
    super(def)
  }

  protected createJudge(chart: ArcadeChart<DashObject>, windows: ArcadeHitWindows, sink: ArcadeJudgementSink): ArcadeJudge {
    this.dashJudge = new DashJudge(chart.objects, windows, sink)
    return this.dashJudge
  }

  override loadBeatmap(beatmap: Beatmap, options?: LoadBeatmapOptions): void {
    super.loadBeatmap(beatmap, options)
    this.beatList = beatsOf(beatmap, this.chartObjects)
  }

  /** Tap and hold states in time order (renderer, autoplay). */
  get laneObjects(): readonly LaneObjectState[] {
    return this.dashJudge?.laneObjects ?? []
  }

  get obstacleStates(): readonly ObstacleState[] {
    return this.dashJudge?.obstacles ?? []
  }

  /** Beats of the timing points over the chart (drawing only; never judged). */
  get beats(): readonly DashBeat[] {
    return this.beatList
  }

  runner(): RunnerState {
    return this.dashJudge?.runner() ?? START_RUNNER
  }

  isHeld(lane: DashLane): boolean {
    return this.dashJudge?.isHeld(lane) ?? false
  }

  override dispose(): void {
    super.dispose()
    this.dashJudge = null
    this.beatList = []
  }
}

/** Every beat from two bars before the first object to one bar after the last end, per timing point. */
export function beatsOf(beatmap: Beatmap, objects: readonly DashObject[]): DashBeat[] {
  const points = beatmap.controlPoints.timingPoints
  if (objects.length === 0 || points.length === 0) return []
  const first = objects[0]!.time
  const last = objects.reduce((latest, o) => Math.max(latest, o.endTime), first)
  const out: DashBeat[] = []
  for (let p = 0; p < points.length; p++) {
    const tp = points[p]!
    if (!(tp.beatLength >= MIN_BEAT_LENGTH_MS) || !Number.isFinite(tp.beatLength)) continue
    const meter = Math.max(1, tp.timeSignature)
    const from = Math.max(p === 0 ? Number.NEGATIVE_INFINITY : tp.time, first - tp.beatLength * meter * 2)
    const to = Math.min(p + 1 < points.length ? points[p + 1]!.time : Number.POSITIVE_INFINITY, last + tp.beatLength * meter)
    for (let n = Math.ceil((from - tp.time) / tp.beatLength); ; n++) {
      const time = tp.time + n * tp.beatLength
      if (time >= to) break
      out.push({ time, downbeat: ((n % meter) + meter) % meter === 0 })
      if (out.length >= MAX_BEATS) return out
    }
  }
  return out
}
