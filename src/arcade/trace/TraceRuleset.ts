// #160 Trace: the judgement side. One action (`tap`) for the whole screen, judged by the shared lane judge: taps are
// taps, holds and spins are holds (head judged like a tap, held through the end for `LargeTickHit`). Scoring, health,
// fail mods and seek come from `ArcadeRulesetBase` unchanged.
//
// The converter guarantees that holds never overlap the next node (`TRACE_MIN_GAP_MS`), so one finger or one key can
// play every chart; several fingers are reference-counted by the lane judge.

import type { ArcadeJudge, ArcadeJudgementSink } from '../core/ArcadeRulesetBase.ts'
import { ArcadeRulesetBase } from '../core/ArcadeRulesetBase.ts'
import type { ArcadeHitWindows } from '../core/hitWindows.ts'
import { LaneJudge, type LaneObjectState, type LaneTarget } from '../core/laneJudge.ts'
import type { ArcadeChart } from '../core/types.ts'
import { TRACE_ACTION, type TraceChart, type TraceObject, type TraceTimingSection } from './convert.ts'

export class TraceRuleset extends ArcadeRulesetBase<TraceObject> {
  private laneJudge: LaneJudge | null = null

  protected createJudge(chart: ArcadeChart<TraceObject>, windows: ArcadeHitWindows, sink: ArcadeJudgementSink): ArcadeJudge {
    const targets: LaneTarget[] = chart.objects.map((o) => ({
      time: o.time,
      endTime: o.endTime,
      action: TRACE_ACTION,
      hold: o.kind !== 'tap',
      samples: o.samples,
      pan: (o.lateral + 1) / 2,
    }))
    this.laneJudge = new LaneJudge(targets, windows, sink)
    return this.laneJudge
  }

  /** Judge states in time order; `laneObjects[i]` belongs to `traceObjects[i]` (the chart is ascending and the judge sort is stable). */
  get laneObjects(): readonly LaneObjectState[] {
    return this.laneJudge?.objects ?? []
  }

  get traceObjects(): readonly TraceObject[] {
    return this.chartObjects
  }

  get timing(): readonly TraceTimingSection[] {
    return (this.chart as TraceChart | null)?.timing ?? []
  }

  /** Whether the tap action is held right now (at least one finger or key down). */
  get isHeld(): boolean {
    return this.laneJudge?.isHeld(TRACE_ACTION) ?? false
  }

  override dispose(): void {
    super.dispose()
    this.laneJudge = null
  }
}
