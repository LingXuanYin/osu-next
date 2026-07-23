// Aim evaluators: Snap / Agility / Flow, and their probabilistic blend (docs/ALGORITHMS.md
// §5.1.5 "Aim skill detail"). Verified directly against the real ppy/osu source (SnapAimEvaluator.cs
// / AgilityEvaluator.cs / FlowAimEvaluator.cs / Aim.cs at the commit pinned in ALGORITHMS.md) during
// the aim-magnitude-calibration fix — the doc's prose was insufficiently precise on several points
// that actually mattered for scale (Flow's angular-velocity term direction/combination, the
// Snap/Flow blend probability sign, Agility's distance normalisation). Several genuinely minor
// bonus/nerf terms are still deliberately omitted (see final summary): the wiggle bonus, the
// velocity-change-overlap bonus, the vectorAngleRepetition nerf, the collinearity ("back and
// forth") nerf on the wide-angle bonus, and Flow's overlappedNotesWeight dampener — all of these
// are small additive/multiplicative refinements that shift results slightly but were not the
// source of the order-of-magnitude miscalibration.

import type { OsuDifficultyHitObject } from './difficultyHitObject'
import { NORMALISED_RADIUS, highBpmBonus } from './difficultyHitObject'
import { logisticFromExponent, norm, smoothstep, smootherstep } from './mathUtils'
import type { AppliedOsuMods } from './difficultyHitObject'

const NORMALISED_DIAMETER = 100 // 2 * NORMALISED_RADIUS

function toDeg(rad: number): number { return (rad * 180) / Math.PI }

/** Snap's own high-BPM bonus: `1/(1 - 0.03^((t/1000)^0.65))` — note the extra ^0.65, distinct from Agility/Flashlight's plain `1/(1-base^(t/1000))`. */
function snapHighBpmBonus(ms: number): number {
  const decay = Math.pow(0.03, Math.pow(ms / 1000, 0.65))
  return 1 / Math.max(1e-6, 1 - decay)
}

/** SnapAimEvaluator (§5.1.5): discrete/"jump" aiming. */
export function snapAimDifficulty(objects: OsuDifficultyHitObject[], i: number, includeSliders: boolean): number {
  if (i < 2) return 0
  const current = objects[i]
  const previous = objects[i - 1]

  const currDistance = includeSliders ? current.lazyJumpDistance : current.jumpDistance
  let currVelocity = currDistance / current.adjustedDeltaTime
  if (includeSliders && previous.isSlider && previous.travelTime > 0) {
    const sliderDistance = previous.lazyTravelDistance + current.lazyJumpDistance
    currVelocity = Math.max(currVelocity, sliderDistance / current.adjustedDeltaTime)
  }

  const prevDistance = includeSliders ? previous.lazyJumpDistance : previous.jumpDistance
  const prevVelocity = prevDistance / previous.adjustedDeltaTime

  let value = currVelocity

  if (current.angle !== null && previous.angle !== null) {
    const currAngleDeg = toDeg(current.angle)
    const prevAngleDeg = toDeg(previous.angle)
    const velocityInfluence = Math.min(currVelocity, prevVelocity)

    let acuteBonus = 0
    if (Math.max(current.adjustedDeltaTime, previous.adjustedDeltaTime) < 1.25 * Math.min(current.adjustedDeltaTime, previous.adjustedDeltaTime)) {
      acuteBonus = smoothstep(currAngleDeg, 140, 40)
      const prevAcuteness = smoothstep(prevAngleDeg, 140, 40)
      acuteBonus *= 0.08 + 0.92 * (1 - Math.min(acuteBonus, Math.pow(prevAcuteness, 3)))
      const bpmOfHalfNote = 60000 / (2 * current.adjustedDeltaTime)
      acuteBonus *= velocityInfluence * smootherstep(bpmOfHalfNote, 300, 400) * smootherstep(currDistance, 0, NORMALISED_DIAMETER * 2)
    }

    let wideBonus = smoothstep(currAngleDeg, 40, 140)
    const prevWideness = smoothstep(prevAngleDeg, 40, 140)
    wideBonus *= 0.25 + 0.75 * (1 - Math.min(wideBonus, Math.pow(prevWideness, 3)))

    // Wide-angle bonus is rescaled by velocity computed with a time^1.45 exponent instead of
    // linear time, so it decays much faster than the base term as objects slow down.
    let wideCurrVelocity = currDistance / Math.pow(current.adjustedDeltaTime, 1.45)
    if (includeSliders && previous.isSlider && previous.travelTime > 0) {
      const sliderDistance = previous.lazyTravelDistance + current.lazyJumpDistance
      wideCurrVelocity = Math.max(wideCurrVelocity, sliderDistance / Math.pow(current.adjustedDeltaTime, 1.45))
    }
    const widePrevVelocity = prevDistance / Math.pow(previous.adjustedDeltaTime, 1.45)
    wideBonus *= Math.min(wideCurrVelocity, widePrevVelocity)

    value += Math.max(acuteBonus * 2.41, wideBonus * 9.67)
  }

  if (includeSliders && current.isSlider && current.travelTime > 0) {
    const sliderBonus = current.travelDistance / current.travelTime
    value += (sliderBonus < 1 ? sliderBonus : Math.pow(sliderBonus, 0.75)) * 1.5
  }

  value *= current.smallCircleBonus
  value *= snapHighBpmBonus(current.adjustedDeltaTime)
  return Math.max(0, value)
}

/** AgilityEvaluator (§5.1.5): cursor acceleration/velocity-change capacity. */
export function agilityDifficulty(objects: OsuDifficultyHitObject[], i: number): number {
  const current = objects[i]
  const previous = i > 0 ? objects[i - 1] : null
  const distanceCap = 1.2 * NORMALISED_DIAMETER
  const travelDistance = previous ? previous.lazyTravelDistance : 0
  const distance = travelDistance + current.lazyJumpDistance
  const distanceScaled = Math.min(distance, distanceCap) / distanceCap

  let value = (distanceScaled * 1000) / current.adjustedDeltaTime
  value *= Math.pow(current.smallCircleBonus, 1.5)
  value *= highBpmBonus(current.adjustedDeltaTime, 0.2)
  return Math.max(0, value)
}

/** FlowAimEvaluator (§5.1.5): continuous/"flow" aiming. */
export function flowAimDifficulty(objects: OsuDifficultyHitObject[], i: number, includeSliders: boolean): number {
  if (i < 2) return 0
  const current = objects[i]
  const previous = objects[i - 1]

  const currDistance = includeSliders ? current.lazyJumpDistance : current.jumpDistance
  const prevDistance = includeSliders ? previous.lazyJumpDistance : previous.jumpDistance

  let currVelocity = currDistance / current.adjustedDeltaTime
  if (includeSliders && previous.isSlider && previous.travelTime > 0) {
    const sliderDistance = previous.lazyTravelDistance + current.lazyJumpDistance
    currVelocity = Math.max(currVelocity, sliderDistance / current.adjustedDeltaTime)
  }
  const prevVelocity = prevDistance / previous.adjustedDeltaTime

  let value = currVelocity
  // Reduced CS scaling vs Snap's linear smallCircleBonus (evaluator was tuned with a different d/t scaling).
  value *= Math.sqrt(current.smallCircleBonus)

  const dtMax = Math.max(current.adjustedDeltaTime, previous.adjustedDeltaTime)
  const dtMin = Math.min(current.adjustedDeltaTime, previous.adjustedDeltaTime)
  value *= 1 + Math.min(0.25, Math.pow((dtMax - dtMin) / 50, 4))

  if (current.angle !== null && previous.angle !== null) {
    // Angular *velocity* is driven by the CHANGE in turning angle between consecutive objects
    // (erratic direction changes), not by the raw angle itself — a constant turn angle (e.g. a
    // regular polygon pattern) has zero angular velocity and should read as easy, consistent flow.
    const angleDifference = Math.abs(current.angle - previous.angle)
    const angleDifferenceAdjusted = Math.sin(angleDifference / 2) * 180
    const angularVelocity = angleDifferenceAdjusted / (current.adjustedDeltaTime * 0.1)
    value *= 0.8 + Math.sqrt(Math.max(0, angularVelocity) / 270)
  }

  if (current.angle !== null) {
    const acuteAcuteness = smoothstep(toDeg(current.angle), 140, 40)
    value += currVelocity * acuteAcuteness
  }

  if (includeSliders && current.isSlider && current.travelTime > 0) {
    value += current.travelDistance / current.travelTime
  }

  // Flow difficulty scales convex with both distance and speed.
  value = Math.pow(Math.max(0, value), 1.45)
  // Reduce difficulty for low spacing since spacing below radius is always trivially flowed.
  value *= smootherstep(currDistance, 0, NORMALISED_RADIUS)
  return Math.max(0, value)
}

export interface AimBlendResult {
  total: number
  combinedSnap: number
  flow: number
}

/**
 * Combines Snap/Agility/Flow into a single per-object Aim strain value (§5.1.5 top of section).
 * `pSnap = Logistic(-7.27 * ln(flow/combinedSnap))`: verified against real source — a rational
 * player uses whichever of the two techniques (snap-with-agility, or flow) is *easier* for a
 * given transition, so the object's difficulty tracks the smaller-valued interpretation, not the
 * larger. (The doc's prose describing this as "flow/combinedSnap → 0 gives pure snap" was
 * transcribed backwards; the real source — and the "player picks the easier technique" comment
 * next to it — gives the opposite: ratio → 0 (flow trivially easy vs. snap) gives pure *flow*.)
 */
export function aimBlend(objects: OsuDifficultyHitObject[], i: number, includeSliders: boolean, mods: AppliedOsuMods): AimBlendResult {
  const current = objects[i]
  const snap = snapAimDifficulty(objects, i, includeSliders) * 70.9
  const agility = agilityDifficulty(objects, i) * 2.35
  let flow = flowAimDifficulty(objects, i, includeSliders) * 242.0

  // CONFIRMED BUG FIX: real `Aim.calculateTotalValue` computes pSnap from the *pre*-TouchDevice,
  // pre-Relax combinedSnap/flow ratio; TouchDevice's `pow(snap, 0.89)` and Relax's `*0.75`/`*0.6`
  // are only applied afterwards, to the values actually blended into `total` — not to the ratio
  // that decides the blend weights.
  let combinedSnap = norm(1.2, snap, agility)

  const ratio = flow / Math.max(1e-10, combinedSnap)
  const pSnap = ratio <= 0 ? 0 : logisticFromExponent(-7.27 * Math.log(ratio))
  const pFlow = 1 - pSnap

  if (mods.touchDevice) {
    // "we don't adjust agility here since agility represents TD difficulty in a decent enough way"
    combinedSnap = norm(1.2, Math.pow(snap, 0.89), agility)
  }

  if (mods.relax) {
    combinedSnap *= 0.75
    flow *= 0.6
  }

  let total = (combinedSnap * pSnap + flow * pFlow) * 1.12
  total *= 0.985 + Math.pow(Math.max(0, current.overallDifficulty), 2) / 4000

  if (mods.magnetised) {
    // GAP: attraction strength isn't available from our string[] mods representation; omitted.
  }

  return { total: Math.max(0, total), combinedSnap, flow }
}
