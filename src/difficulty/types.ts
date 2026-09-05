import type { Beatmap, RulesetId } from '../beatmap/types'

export type DifficultyCalculatorVersion = 'classic' | 'current'

export interface DifficultyAttributes {
  starRating: number
  maxCombo: number
  mode: RulesetId
  version: DifficultyCalculatorVersion
}

export interface OsuDifficultyAttributes extends DifficultyAttributes {
  mode: 'osu'
  aimRating: number
  speedRating: number
  flashlightRating: number
  /** 'current' version only; absent (0) for 'classic'. */
  readingRating: number
  sliderFactor: number
}

export interface TaikoDifficultyAttributes extends DifficultyAttributes {
  mode: 'taiko'
  rhythmRating: number
  colourRating: number
  staminaRating: number
  /** 'current' version only; absent (0) for 'classic'. */
  readingRating: number
  monoStaminaRating: number
}

export interface CatchDifficultyAttributes extends DifficultyAttributes {
  mode: 'catch'
  approachRate: number
}

export interface ManiaDifficultyAttributes extends DifficultyAttributes {
  mode: 'mania'
}

export interface ScoreInput {
  accuracy: number // 0..1
  maxCombo: number
  countGreat: number
  countOk: number
  countMeh: number
  countMiss: number
  mods: string[]
}

export interface DifficultyCalculator {
  readonly version: DifficultyCalculatorVersion
  readonly mode: RulesetId
  // Async (2026-07 main-thread-freeze fix): computing this synchronously used to be able to block
  // the main thread for anywhere from tens of ms to multiple seconds on a dense real beatmap (see
  // `difficulty/chunkYield.ts`'s doc). Every implementation now yields to the event loop from
  // inside its own outer per-object loops via that shared gate — same single code path, same
  // numeric result, just spread over more than one task/microtask turn for large beatmaps.
  calculate(beatmap: Beatmap, mods?: string[]): Promise<DifficultyAttributes>
}

export interface PerformanceCalculator {
  readonly version: DifficultyCalculatorVersion
  readonly mode: RulesetId
  calculate(attributes: DifficultyAttributes, score: ScoreInput): number
}
