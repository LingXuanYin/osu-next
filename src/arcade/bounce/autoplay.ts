// #160 Bounce autoplay: position frames that put the catcher centre exactly on every fruit at its time (the core's
// `framesFromPositionTargets`: smoothstep glides at 60 fps between targets, nothing sent while standing still).

import type { ReplayFrame } from '../../replay/types.ts'
import { framesFromPositionTargets } from '../core/autoplayFrames.ts'
import { BOUNCE_ORIGIN, type BounceRuleset } from './BounceRuleset.ts'

export function bounceAutoplay(ruleset: BounceRuleset): ReplayFrame[] {
  const targets = ruleset.fruits.map((s) => ({ timeMs: s.fruit.time, x: s.fruit.x, y: BOUNCE_ORIGIN.y }))
  return framesFromPositionTargets(targets, { origin: BOUNCE_ORIGIN })
}
