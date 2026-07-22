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
  calculate(beatmap: Beatmap, mods?: string[]): DifficultyAttributes
}

export interface PerformanceCalculator {
  readonly version: DifficultyCalculatorVersion
  readonly mode: RulesetId
  calculate(attributes: DifficultyAttributes, score: ScoreInput): number
}
