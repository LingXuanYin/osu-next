// Single lookup point for "give me the difficulty/performance calculator for this mode+version"
// so UI code (SongSelect star ratings, a future pp display) never has to know each mode's own
// export shape (some modes export ready-made singletons, osu!current/taiko export bare classes
// with no-arg constructors, catch/mania register the *same* instance under both versions per
// their own file-header docs — see SPEC.md §0's "两套可切换实现" decision).

import type { RulesetId } from '../beatmap/types'
import type {
  DifficultyCalculator,
  DifficultyCalculatorVersion,
  PerformanceCalculator,
} from './types'

import { osuClassicDifficultyCalculator, osuClassicPerformanceCalculator } from './osu/classic'
import { OsuCurrentDifficultyCalculator, OsuCurrentPerformanceCalculator } from './osu/current'
import { TaikoClassicDifficultyCalculator, TaikoClassicPerformanceCalculator } from './taiko/classic'
import { TaikoDifficultyCalculatorCurrent, TaikoPerformanceCalculatorCurrent } from './taiko/current'
import {
  catchDifficultyCalculatorClassic,
  catchDifficultyCalculatorCurrent,
  catchPerformanceCalculatorClassic,
  catchPerformanceCalculatorCurrent,
} from './catch/calculator'
import {
  maniaDifficultyCalculatorClassic,
  maniaDifficultyCalculatorCurrent,
  maniaPerformanceCalculatorClassic,
  maniaPerformanceCalculatorCurrent,
} from './mania/calculator'

// osu!current and taiko!classic/current only export their classes (no ready-made singleton) —
// instantiate once here since every one of these calculators is stateless per-call.
const osuCurrentDifficultyCalculator = new OsuCurrentDifficultyCalculator()
const osuCurrentPerformanceCalculator = new OsuCurrentPerformanceCalculator()
const taikoClassicDifficultyCalculator = new TaikoClassicDifficultyCalculator()
const taikoClassicPerformanceCalculator = new TaikoClassicPerformanceCalculator()
const taikoCurrentDifficultyCalculator = new TaikoDifficultyCalculatorCurrent()
const taikoCurrentPerformanceCalculator = new TaikoPerformanceCalculatorCurrent()

const DIFFICULTY_CALCULATORS: Record<RulesetId, Record<DifficultyCalculatorVersion, DifficultyCalculator>> = {
  osu: { classic: osuClassicDifficultyCalculator, current: osuCurrentDifficultyCalculator },
  taiko: { classic: taikoClassicDifficultyCalculator, current: taikoCurrentDifficultyCalculator },
  // Catch's calculator is unchanged between versions (docs/ALGORITHMS.md §5.3) — both keys
  // deliberately resolve to the same instance, per catch/calculator.ts's own header comment.
  catch: { classic: catchDifficultyCalculatorClassic, current: catchDifficultyCalculatorCurrent },
  // Same story for mania (docs/ALGORITHMS.md §5.4) — unchanged since Oct 2024.
  mania: { classic: maniaDifficultyCalculatorClassic, current: maniaDifficultyCalculatorCurrent },
}

const PERFORMANCE_CALCULATORS: Record<RulesetId, Record<DifficultyCalculatorVersion, PerformanceCalculator>> = {
  osu: { classic: osuClassicPerformanceCalculator, current: osuCurrentPerformanceCalculator },
  taiko: { classic: taikoClassicPerformanceCalculator, current: taikoCurrentPerformanceCalculator },
  catch: { classic: catchPerformanceCalculatorClassic, current: catchPerformanceCalculatorCurrent },
  mania: { classic: maniaPerformanceCalculatorClassic, current: maniaPerformanceCalculatorCurrent },
}

export function getDifficultyCalculator(mode: RulesetId, version: DifficultyCalculatorVersion): DifficultyCalculator {
  return DIFFICULTY_CALCULATORS[mode][version]
}

export function getPerformanceCalculator(mode: RulesetId, version: DifficultyCalculatorVersion): PerformanceCalculator {
  return PERFORMANCE_CALCULATORS[mode][version]
}
