// Internal gameplay object model for osu!taiko. Not exported outside modes/taiko —
// TaikoRuleset.ts is the only public surface (via modes/shared/Ruleset.ts's ModeRuleset).

/** 'don' = centre/red hit (plain Normal hitsound), 'kat' = rim/blue hit (Whistle or Clap set). */
export type TaikoHitType = 'don' | 'kat'

export interface TaikoObjectBase {
  time: number
  /** Precomputed scroll speed (playfield px / ms) in effect at this object's time — see convert.ts. */
  pxPerMs: number
}

export type TaikoNoteJudgement = 'great' | 'ok' | 'miss'

export interface TaikoHit extends TaikoObjectBase {
  kind: 'hit'
  hitType: TaikoHitType
  /** Finisher/"big" note (LegacyHitSoundType Finish bit) — needs both same-type keys for the strong bonus. */
  big: boolean
  judged: boolean
  result: TaikoNoteJudgement | null
  /** True once a big note's judgement was upgraded to a strong (double-key) hit. */
  strong: boolean
}

export interface TaikoDrumroll extends TaikoObjectBase {
  kind: 'drumroll'
  endTime: number
  big: boolean
  /** Number of discrete tap opportunities across the roll's duration (tick-rate derived). */
  totalTicks: number
  ticksHit: number
  finalized: boolean
}

export interface TaikoSpinner extends TaikoObjectBase {
  kind: 'spinner'
  endTime: number
  requiredHits: number
  hitsSoFar: number
  lastHitType: TaikoHitType | null
  finalized: boolean
}

export type TaikoObject = TaikoHit | TaikoDrumroll | TaikoSpinner

/** Bar line time marker -- pure visual scroll reference (osu!taiko's per-measure tick lines), never
 *  involved in judgement/scoring/health (taiko has no "read the bar lines" scoring). See
 *  convert.ts's generateBarLines() for how these are derived from timingPoints, and
 *  TaikoRuleset.ts's bar-line layer for how they spawn/scroll/cull alongside (but independently of)
 *  the judged TaikoObject pool above. */
export interface TaikoBarLine {
  time: number
  /** Mirrors ppy/osu BarLineGenerator's `Major` flag -- rendered brighter/thicker with small
   *  triangle ticks (see TaikoRuleset.ts's drawBarLineGraphics), same as official's DefaultBarLine. */
  major: boolean
  /** Precomputed scroll speed (playfield px / ms) in effect at this bar line's time -- the same
   *  scrollPxPerMsAt() primitive every TaikoObjectBase.pxPerMs above already uses (convert.ts). */
  pxPerMs: number
}
