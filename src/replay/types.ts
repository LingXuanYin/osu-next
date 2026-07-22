import type { RulesetId } from '../beatmap/types'

export interface ReplayFrame {
  timeMs: number
  x: number
  y: number
  /** Bitflags, ruleset-specific meaning (see modes/shared/Ruleset InputEvent.action mapping). */
  keys: number
}

export interface ReplayData {
  mode: RulesetId
  beatmapMd5: string
  playerName: string
  counts: {
    count300: number
    count100: number
    count50: number
    countGeki: number
    countKatu: number
    countMiss: number
  }
  totalScore: number
  maxCombo: number
  perfect: boolean
  mods: number
  playedAt: number // ms epoch
  frames: ReplayFrame[]
  /** Present only if the terminating RNG-seed frame carried a nonzero seed (rare in practice, see docs/FORMATS.md Part 4). */
  seed?: number
}
