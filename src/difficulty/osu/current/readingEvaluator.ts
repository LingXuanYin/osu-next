// ReadingEvaluator (docs/ALGORITHMS.md §5.1.5 "Flashlight & Reading skill detail").
// The doc gives only a qualitative description for Reading's three sub-terms (preemptDifficulty,
// hiddenDifficulty, noteDensityDifficulty) — no concrete per-term formula. This is an original,
// clearly-labelled approximation of the documented shape, not verified against source.

import type { OsuDifficultyHitObject } from './difficultyHitObject'
import { highBpmBonus } from './difficultyHitObject'
import { norm, reverseLerp, smoothstep } from './mathUtils'

function densityNear(objects: OsuDifficultyHitObject[], i: number, windowMs = 1500): number {
  const current = objects[i]
  let count = 0
  for (let j = Math.max(0, i - 20); j < Math.min(objects.length, i + 20); j++) {
    if (j === i) continue
    if (Math.abs(objects[j].startTime - current.startTime) <= windowMs) count++
  }
  return count
}

/** Reading's per-object difficulty, combined via Norm(1.5; preempt, hidden, density). */
export function readingDifficulty(objects: OsuDifficultyHitObject[], i: number, hidden: boolean): number {
  const current = objects[i]

  // preemptDifficulty: grows as AR preempt drops below ~500ms (AR≈9.66+).
  const preemptFactor = reverseLerp(500 - current.preempt, 0, 300)
  const velocity = current.lazyJumpDistance / current.adjustedDeltaTime
  const preemptDifficulty = preemptFactor * (1 + velocity * 0.1)

  const density = densityNear(objects, i)
  let hiddenDifficulty = 0
  if (hidden) hiddenDifficulty = (current.preempt / 1000) * (1 + density * 0.1)

  const noteDensityDifficulty = Math.pow(density, 0.45)

  let value = norm(1.5, preemptDifficulty, hiddenDifficulty, noteDensityDifficulty)

  // Constant-angle nerf: repeated/alternating angle patterns are easier to read.
  if (current.angle !== null && i > 0 && objects[i - 1].angle !== null) {
    const diff = Math.abs(current.angle - (objects[i - 1].angle as number))
    const consistency = 1 - smoothstep(diff, 0, Math.PI / 4)
    value *= 1 - 0.3 * consistency
  }

  value *= highBpmBonus(current.adjustedDeltaTime, 0.8)
  return Math.max(0, value)
}

/** Reading skill EMA (§5.1.2c/§5.1.5): slow decay (0.8), skill_multiplier=2.5, HarmonicSkill-style. */
export function computeReadingObjectDifficulties(objects: OsuDifficultyHitObject[], hidden: boolean): number[] {
  let currentStrain = 0
  const out: number[] = []
  for (let i = 0; i < objects.length; i++) {
    const decay = Math.pow(0.8, objects[i].adjustedDeltaTime / 1000)
    currentStrain = currentStrain * decay + readingDifficulty(objects, i, hidden) * (1 - decay) * 2.5
    out.push(currentStrain)
  }
  return applyOpeningMinuteDiscount(objects, out)
}

/**
 * Opening-minute memorisation discount (§5.1.2c): objects within the map's first 60 real
 * seconds are scaled by a log10-interpolated ramp from 0.0 to 1.0.
 */
function applyOpeningMinuteDiscount(objects: OsuDifficultyHitObject[], difficulties: number[]): number[] {
  if (objects.length === 0) return difficulties
  const t0 = objects[0].startTime
  return difficulties.map((d, idx) => {
    const elapsed = objects[idx].startTime - t0
    if (elapsed >= 60000) return d
    const progress = Math.max(0, elapsed) / 60000
    return d * Math.log10(1 + 9 * progress)
  })
}
