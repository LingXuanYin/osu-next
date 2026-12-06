// #160 Dash autoplay. Taps, holds and chords use the shared `framesFromTargets` (press at the object, release at its end).
// Obstacles: the runner is in the lane of the latest press, so before each obstacle the frames are checked; if the runner
// would be in the obstacle's lane, a lone press of the other lane (a "dodge") is inserted shortly before the obstacle, at
// a time where that press cannot touch any object of that lane (outside its early consume window and after its late
// window). The converter only places obstacles that the note presses already avoid, so on converted charts no dodge is
// needed; the pass keeps autoplay correct on any chart.

import { framesFromTargets } from '../core/autoplayFrames.ts'
import type { ArcadeHitWindows } from '../core/hitWindows.ts'
import type { ArcadeButtonInput } from '../core/types.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import type { DashLane } from './convert.ts'
import { actionOfLane, INITIAL_RUNNER_LANE, laneOfAction, type DashRuleset } from './DashRuleset.ts'

/** Preferred lead of a dodge press before its obstacle. */
export const DODGE_LEAD_MS = 60
/** Dodge presses use their own source so they never release a note's hold. */
export const DODGE_SOURCE = 16
const DODGE_RELEASE_AFTER_MS = 20

interface Press {
  readonly timeMs: number
  readonly lane: DashLane
}

function laneAt(presses: readonly Press[], atMs: number): { lane: DashLane; sinceMs: number } {
  let found: Press | null = null
  for (const p of presses) {
    if (p.timeMs > atMs) break
    found = p
  }
  return found === null ? { lane: INITIAL_RUNNER_LANE, sinceMs: Number.NEGATIVE_INFINITY } : { lane: found.lane, sinceMs: found.timeMs }
}

/** A press of `lane` at `t` hits nothing: no target of that lane has `t` inside `[time - miss, time + ok]`. */
function isSafePress(targets: readonly { time: number; lane: DashLane }[], lane: DashLane, t: number, windows: ArcadeHitWindows): boolean {
  return targets.every((o) => o.lane !== lane || t < o.time - windows.miss - 1 || t > o.time + windows.ok + 1)
}

function sortFrames(frames: ReplayFrame[]): ReplayFrame[] {
  const rank = (f: ReplayFrame): number => ((f.action as ArcadeButtonInput).kind === 'release' ? 0 : 1)
  return frames
    .map((f, i) => ({ f, i }))
    .sort((a, b) => a.f.timeMs - b.f.timeMs || rank(a.f) - rank(b.f) || a.i - b.i)
    .map((x) => x.f)
}

export function dashAutoplay(ruleset: DashRuleset): ReplayFrame[] {
  const laneTargets = ruleset.laneObjects.map((o) => o.target)
  const frames = framesFromTargets(laneTargets)
  const obstacles = ruleset.obstacleStates
  if (obstacles.length === 0) return frames

  const targets = laneTargets.map((t) => ({ time: t.time, lane: laneOfAction(t.action) ?? INITIAL_RUNNER_LANE }))
  const presses: Press[] = []
  for (const f of frames) {
    const input = f.action as ArcadeButtonInput
    const lane = laneOfAction(input.action)
    if (input.kind === 'press' && lane !== null) presses.push({ timeMs: input.timeMs, lane })
  }
  const windows = ruleset.hitWindowsMs
  const dodges: ReplayFrame[] = []
  for (const o of obstacles) {
    const at = o.object.time
    const runner = laneAt(presses, at)
    if (runner.lane !== o.object.lane) continue
    const dodgeLane: DashLane = o.object.lane === 0 ? 1 : 0
    const earliest = Math.max(runner.sinceMs + 1, at - 4 * DODGE_LEAD_MS)
    let chosen: number | null = null
    for (let t = at - DODGE_LEAD_MS; t >= earliest && chosen === null; t -= 5) {
      if (isSafePress(targets, dodgeLane, t, windows)) chosen = t
    }
    for (let t = at - DODGE_LEAD_MS + 5; t <= at && chosen === null; t += 5) {
      if (t > runner.sinceMs && isSafePress(targets, dodgeLane, t, windows)) chosen = t
    }
    if (chosen === null) continue
    const pressAt = chosen
    const action = actionOfLane(dodgeLane)
    dodges.push({ timeMs: pressAt, action: { kind: 'press', action, timeMs: pressAt, source: DODGE_SOURCE } satisfies ArcadeButtonInput })
    const releaseAt = pressAt + DODGE_RELEASE_AFTER_MS
    dodges.push({ timeMs: releaseAt, action: { kind: 'release', action, timeMs: releaseAt, source: DODGE_SOURCE } satisfies ArcadeButtonInput })
    const insertAt = presses.findIndex((p) => p.timeMs > pressAt)
    presses.splice(insertAt < 0 ? presses.length : insertAt, 0, { timeMs: pressAt, lane: dodgeLane })
  }
  return dodges.length === 0 ? frames : sortFrames([...frames, ...dodges])
}
