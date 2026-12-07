// #160 Trace: autoplay. Every node is pressed on time; holds and spins are held to their end (`framesFromTargets`).
// The converter keeps a gap after every hold, so one source (finger) is enough for the whole chart.

import type { ModeRuleset } from '../../modes/types.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { framesFromTargets } from '../core/autoplayFrames.ts'
import type { TraceRuleset } from './TraceRuleset.ts'

export function traceAutoplay(ruleset: ModeRuleset): ReplayFrame[] {
  return framesFromTargets((ruleset as TraceRuleset).laneObjects.map((o) => o.target))
}
