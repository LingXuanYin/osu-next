// FlashlightEvaluator (docs/ALGORITHMS.md §5.1.5 "Flashlight & Reading skill detail").
// Implements the documented dominant terms; `stackNerf` has no concrete formula given in the
// doc and is left as a no-op (1.0) — see final summary.

import type { OsuDifficultyHitObject } from './difficultyHitObject'
import { preemptFadeInMs } from './difficultyHitObject'
import { vDist } from './mathUtils'

function opacityAt(obj: OsuDifficultyHitObject, atTime: number, hiddenActive: boolean): number {
  const appearTime = obj.startTime - obj.preempt
  const fadeInMs = preemptFadeInMs(obj.preempt)
  const fullyVisibleTime = appearTime + fadeInMs
  if (atTime <= appearTime) return 0
  if (atTime < fullyVisibleTime) return (atTime - appearTime) / Math.max(1, fadeInMs)
  if (!hiddenActive) return 1
  // GAP: approximate HD fade-out over the remainder of the preempt window (exact osu! HD
  // fade-out timing constants are not in the source doc excerpt available to this port).
  const fadeOutEnd = obj.startTime
  if (atTime >= fadeOutEnd) return 0
  return 1 - (atTime - fullyVisibleTime) / Math.max(1, fadeOutEnd - fullyVisibleTime)
}

export function flashlightDifficulty(
  objects: OsuDifficultyHitObject[],
  i: number,
  hidden: boolean,
  scalingFactor: number,
): number {
  const current = objects[i]
  const lookback = Math.min(10, i)

  let accumulated = 0
  let cumulativeStrainTime = 0
  for (let back = 1; back <= lookback; back++) {
    const past = objects[i - back]
    const closer = objects[i - back + 1]
    cumulativeStrainTime += closer.adjustedDeltaTime
    const jumpDist = vDist(current.rawPosition, past.lazyEndPosition) * scalingFactor
    const opacity = opacityAt(past, current.startTime, hidden)
    const opacityBonus = 1 + 0.4 * (1 - opacity)
    const stackNerf = 1 // GAP: not modelled, see module comment
    accumulated += (stackNerf * opacityBonus * jumpDist) / Math.max(1, cumulativeStrainTime)
  }

  let value = accumulated * accumulated

  if (i > 0) {
    const immediateDist = vDist(current.rawPosition, objects[i - 1].lazyEndPosition) * scalingFactor
    value *= Math.min(1, immediateDist / 75)
  }

  if (hidden) value *= 1.2

  if (current.angle !== null) {
    let repeat = 0
    for (let back = 1; back <= lookback; back++) {
      const past = objects[i - back]
      if (past.angle !== null && Math.abs(past.angle - (current.angle as number)) < 0.05) repeat++
      else break
    }
    value *= Math.max(0.2, 1 - 0.15 * repeat)
  }

  if (current.isSlider && current.travelTime > 0) {
    const pixelVelocity = current.travelDistance / current.travelTime
    value += Math.sqrt(Math.max(0, pixelVelocity - 0.5)) * current.travelDistance
  }

  return Math.max(0, value)
}
