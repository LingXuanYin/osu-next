// #160 Scanline: the judgement side on the shared arcade base (scoring, health, fail mods, seek, position track).
// The judge is `ScanlineJudge`: lane-judged clicks / holds / drag heads plus position-judged drag nodes.

import { ArcadeRulesetBase, type ArcadeJudge, type ArcadeJudgementSink } from '../core/ArcadeRulesetBase.ts'
import type { ArcadeHitWindows } from '../core/hitWindows.ts'
import type { LaneObjectState } from '../core/laneJudge.ts'
import type { ArcadeChart } from '../core/types.ts'
import type { ScanlineChart, ScanlineObject } from './convert.ts'
import { ScanlineJudge, type NodeState } from './ScanlineJudge.ts'
import type { ScanTiming } from './timing.ts'

export class ScanlineRuleset extends ArcadeRulesetBase<ScanlineObject> {
  private scanJudge: ScanlineJudge | null = null

  protected createJudge(chart: ArcadeChart<ScanlineObject>, windows: ArcadeHitWindows, sink: ArcadeJudgementSink): ArcadeJudge {
    this.scanJudge = new ScanlineJudge(chart.objects, windows, this.positions, sink)
    return this.scanJudge
  }

  get scanObjects(): readonly ScanlineObject[] {
    return this.chartObjects
  }

  /** Judge states of heads and hold tails; `laneObjects[i]` belongs to `scanObjects[i]` (both ascending, stable). */
  get laneObjects(): readonly LaneObjectState[] {
    return this.scanJudge?.laneObjects ?? []
  }

  /** Per chart object, its drag node states (empty for clicks and holds). */
  get nodeStates(): readonly (readonly NodeState[])[] {
    return this.scanJudge?.nodesByObject ?? []
  }

  get timing(): ScanTiming | null {
    return (this.chart as ScanlineChart | null)?.timing ?? null
  }

  /** Whether at least one finger or key holds the action right now. */
  get isHeld(): boolean {
    return this.scanJudge?.isHeld ?? false
  }

  override dispose(): void {
    super.dispose()
    this.scanJudge = null
  }
}
