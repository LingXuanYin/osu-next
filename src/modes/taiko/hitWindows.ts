// docs/ALGORITHMS.md Part 1.1 + 1.3 — taiko has only Great/Ok/Miss (no Meh), and "Miss" is itself
// a hittable result tier: a hit landing outside Ok but inside the Miss window still consumes the
// input as a miss judgement rather than being silently ignored.

import { difficultyRange } from '../../beatmap/difficultyRanges'
import type { TaikoNoteJudgement } from './types'

export interface TaikoHitWindows {
  /** Each value is a ± half-window in ms (WindowFor semantics per ALGORITHMS.md Part 1.1). */
  great: number
  ok: number
  miss: number
}

/** Part 1.1: DifficultyRange(...) run per tier, then floor(...) - 0.5 so windows always end in .5. */
export function computeTaikoHitWindows(overallDifficulty: number): TaikoHitWindows {
  return {
    great: Math.floor(difficultyRange(overallDifficulty, 50, 35, 20)) - 0.5,
    ok: Math.floor(difficultyRange(overallDifficulty, 120, 80, 50)) - 0.5,
    miss: Math.floor(difficultyRange(overallDifficulty, 135, 95, 70)) - 0.5,
  }
}

/** ResultFor: tightest tier whose window still contains |timeOffset|; null = not hittable at all (too far). */
export function judgeTaikoTiming(deltaMs: number, windows: TaikoHitWindows): TaikoNoteJudgement | null {
  const abs = Math.abs(deltaMs)
  if (abs <= windows.great) return 'great'
  if (abs <= windows.ok) return 'ok'
  if (abs <= windows.miss) return 'miss'
  return null
}
