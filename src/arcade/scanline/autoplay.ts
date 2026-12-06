// #160 Scanline: autoplay. One finger: pressed on every object's head, held through holds and drags, released between
// them (the converter keeps `RELEASE_GAP_MS` after every hold and drag). The position rides on the line: it travels to
// each head (smoothstep, `framesFromPositionTargets`), and during a hold or drag it follows the line frame by frame,
// passing through every drag node exactly at its time.

import type { ReplayFrame } from '../../replay/types.ts'
import { framesFromPositionTargets, framesFromTargets, mergeArcadeFrames, type PositionTarget } from '../core/autoplayFrames.ts'
import { SCANLINE_ACTION, type ScanlineObject } from './convert.ts'
import { lineXOf } from './layout.ts'
import type { ScanlineRuleset } from './ScanlineRuleset.ts'
import { lineProgressAt, type ScanTiming } from './timing.ts'

const FRAME_MS = 1000 / 60

/** Position targets of one object: its head, then (holds, drags) one per frame along the line through every node. */
function targetsOf(o: ScanlineObject, timing: ScanTiming): PositionTarget[] {
  const out: PositionTarget[] = [{ timeMs: o.time, x: o.x, y: o.y }]
  if (o.kind === 'click') return out
  const keys = [{ time: o.time, y: o.y }, ...o.nodes.map((n) => ({ time: n.time, y: n.y }))]
  if (o.kind === 'hold') keys.push({ time: o.endTime, y: o.y })
  for (let k = 1; k < keys.length; k++) {
    const a = keys[k - 1]!
    const b = keys[k]!
    for (let t = a.time + FRAME_MS; t < b.time - 1; t += FRAME_MS) {
      const f = (t - a.time) / (b.time - a.time)
      out.push({ timeMs: t, x: lineXOf(lineProgressAt(timing, t)), y: a.y + (b.y - a.y) * f })
    }
    const node = o.kind === 'drag' ? o.nodes[k - 1]! : { x: o.endX, y: o.y }
    out.push({ timeMs: b.time, x: node.x, y: node.y })
  }
  return out
}

export function scanlineAutoplay(ruleset: ScanlineRuleset): ReplayFrame[] {
  const objects = ruleset.scanObjects
  const timing = ruleset.timing
  if (timing === null || objects.length === 0) return []
  const buttons = framesFromTargets(objects.map((o) => ({ time: o.time, endTime: o.endTime, action: SCANLINE_ACTION })))
  const positions = framesFromPositionTargets(objects.flatMap((o) => targetsOf(o, timing)))
  return mergeArcadeFrames(buttons, positions)
}
