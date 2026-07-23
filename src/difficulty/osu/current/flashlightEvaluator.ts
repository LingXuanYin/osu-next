// FlashlightEvaluator (docs/ALGORITHMS.md §5.1.5 "Flashlight & Reading skill detail").

import type { OsuDifficultyHitObject } from './difficultyHitObject'
import { opacityAt } from './difficultyHitObject'
import { vDist } from './mathUtils'

/**
 * Flashlight's own scaling-factor radius constant. CONFIRMED BUG FIX: real
 * `FlashlightEvaluator.EvaluateDifficultyOf` uses `52.0 / radius`, a Flashlight-specific
 * constant distinct from the generic `NORMALISED_RADIUS` (50) used everywhere else.
 */
export const FLASHLIGHT_SCALING_RADIUS = 52.0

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
    // CONFIRMED BUG FIX: real source evaluates the *current* object's own opacity at each PAST
    // object's start time (`osuCurrent.OpacityAt(currentHitObject.StartTime, ...)`), not the
    // past object's opacity at the current object's time — the two are not interchangeable
    // since each object's fade curve is keyed off its own StartTime/Preempt.
    const opacity = opacityAt(current, past.startTime, hidden)
    const opacityBonus = 1 + 0.4 * (1 - opacity)
    // CONFIRMED BUG FIX: real source nerfs stacked objects using the PAST object's own
    // LazyJumpDistance (undone by Flashlight's scaling factor), not a hardcoded no-op 1.0.
    const stackNerf = Math.min(1, (past.lazyJumpDistance / scalingFactor) / 25)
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

  // CONFIRMED BUG FIX: real `Flashlight.calculateAdjustedDifficulty` applies a skill-level,
  // OD-based difficulty multiplier on top of the evaluator's output; this was entirely absent.
  value *= 0.985 + Math.pow(Math.max(0, current.overallDifficulty), 2) / 4000

  return Math.max(0, value)
}
