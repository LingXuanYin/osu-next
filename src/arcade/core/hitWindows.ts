// #160: arcade hit windows. The formula is original; only the piecewise-linear shape of the official
// `IBeatmapDifficultyInfo.DifficultyRange` is borrowed (`difficultyRange`, `src/difficulty/difficultyRanges.ts`).
//
//   od'   = clamp(EZ ? OD * 0.5 : OD, 0, 10)      (OD is the raw difficulty)
//   great = difficultyRange(od', 70, 50, 35)       one-sided half width in ms, inclusive
//   ok    = difficultyRange(od', 120, 95, 75)
//   miss  = difficultyRange(od', 165, 140, 120)    only early presses use it: the "consume" zone
//
// Every width is multiplied by the mode's `windowScale` (default 1). DT/HT do not touch the windows: they are in beatmap
// time, so on the wall clock they narrow or widen with the rate, as in the official game.

import { difficultyRange, fround32 } from '../../difficulty/difficultyRanges.ts'
import type { MeterWindow } from '../../screens/hud/hitErrorMeterModel.ts'
import { HitResult } from '../../scoring/hitResult.ts'

export interface ArcadeHitWindows {
  readonly great: number
  readonly ok: number
  readonly miss: number
}

export interface ArcadeHitWindowOptions {
  readonly easy?: boolean
  readonly windowScale?: number
}

export function arcadeHitWindows(overallDifficulty: number, options: ArcadeHitWindowOptions = {}): ArcadeHitWindows {
  const od = fround32(overallDifficulty)
  const effective = Math.min(10, Math.max(0, options.easy === true ? od * 0.5 : od))
  const scale = options.windowScale ?? 1
  return {
    great: difficultyRange(effective, 70, 50, 35) * scale,
    ok: difficultyRange(effective, 120, 95, 75) * scale,
    miss: difficultyRange(effective, 165, 140, 120) * scale,
  }
}

/**
 * Result of pressing at `offsetMs = pressTime - objectTime`:
 *   - `|offset| <= great` Great, `|offset| <= ok` Ok (boundaries included);
 *   - early in `[-miss, -ok)` Miss (the press consumes the object: tapping everywhere is punished);
 *   - earlier than `-miss` or later than `ok`: `null`, the press does not touch this object (a late object is left to the
 *     automatic miss).
 */
export function arcadeResultFor(offsetMs: number, windows: ArcadeHitWindows): HitResult | null {
  const distance = Math.abs(offsetMs)
  if (distance <= windows.great) return HitResult.Great
  if (distance <= windows.ok) return HitResult.Ok
  if (offsetMs < 0 && distance <= windows.miss) return HitResult.Miss
  return null
}

/** Hit error meter windows (lowest hit result first, as `hitWindowsForMeter`): Ok then Great, at an effective OD (EZ applied). */
export function arcadeMeterWindows(effectiveOverallDifficulty: number, windowScale = 1): MeterWindow[] {
  const w = arcadeHitWindows(effectiveOverallDifficulty, { windowScale })
  return [
    { result: HitResult.Ok, lengthMs: w.ok },
    { result: HitResult.Great, lengthMs: w.great },
  ]
}
