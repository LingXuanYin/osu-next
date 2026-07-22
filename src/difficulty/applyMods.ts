// Mod application layer for a live play (PARITY.md #6 / docs/AUDIO.md 阶段 B). One verified source
// of truth for the two orthogonal things a mod changes *before* the play begins, so App.svelte and
// GameplayScreen stop each re-deriving them from their own private copy of the numbers.
//
//   1. clockRate  — DT/NC ×1.5, HT/DC ×0.75. App hands this to AudioClock.play(t, rate); judgement
//      follows automatically because AudioClock reports rate-scaled *beatmap* time and every hit
//      window stays expressed in beatmap time (决策 1 / docs/AUDIO.md §1.3–1.4). No ruleset changes.
//
//   2. difficulty — HR/EZ scale CS/AR/OD/HP. Applied to a *clone* of the beatmap BEFORE the ruleset
//      is constructed (决策 2 — the port's equivalent of official IApplicableToDifficulty), so each
//      ruleset reads the final CS/AR/OD/HP off `beatmap.difficulty` with zero internal changes.
//
// Constants transcribed from ppy/osu master raw source (MIT), verified 2026-07-21 by fetching each
// file directly (not via any summary — docs/PARITY.md's "凡要据以改动判定/音频行为的官方事实，必须
// 自己抓 raw 源码" rule):
//
//   EZ — CS/AR/OD/HP all ×0.5, no clamp. CS/AR/HP from the base ModEasy.ApplyToDifficulty; OD is
//        added by the osu!-ruleset subclass OsuModEasy.ApplyToDifficulty (the base does NOT touch OD):
//     https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Rulesets/Mods/ModEasy.cs
//       → difficulty.CircleSize/ApproachRate/DrainRate *= ADJUST_RATIO (0.5f)
//     https://raw.githubusercontent.com/ppy/osu/master/osu.Game.Rulesets.Osu/Mods/OsuModEasy.cs
//       → base.ApplyToDifficulty(...); difficulty.OverallDifficulty *= ADJUST_RATIO
//
//   HR — HP ×1.4 (min 10) from the base; OD ×1.4 (min 10), AR ×1.4 (min 10), and CS ×1.3 (min 10,
//        a deliberately *different* ratio) from the osu!-ruleset subclass OsuModHardRock:
//     https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Rulesets/Mods/ModHardRock.cs
//       → difficulty.DrainRate = Math.Min(DrainRate * ADJUST_RATIO (1.4f), 10.0f)
//     https://raw.githubusercontent.com/ppy/osu/master/osu.Game.Rulesets.Osu/Mods/OsuModHardRock.cs
//       → base.ApplyToDifficulty(...);
//         OverallDifficulty = Math.Min(OD * ADJUST_RATIO, 10f);
//         CircleSize        = Math.Min(CS * 1.3f, 10f);   // "CS uses a custom 1.3 ratio."
//         ApproachRate      = Math.Min(AR * ADJUST_RATIO, 10f);
//
//   DT/NC ×1.5, HT/DC ×0.75 — the SpeedChange BindableDouble defaults of ModDoubleTime/ModNightcore
//     and ModHalfTime/ModDaycore respectively. NC/DC drive Frequency (变速变调, official); DT/HT
//     drive Tempo (变速不变调, official) — a distinction the audio layer, not this file, honours.
//
// Deliberately NOT covered this round (reported, not silently dropped):
//   - HR's vertical playfield flip (OsuModHardRock.ApplyToHitObject → ReflectVerticallyAlongPlayfield)
//     mutates hit-object geometry, not the difficulty section — outside 决策 2's clone-difficulty scope.
//   - EZ's 3 extra lives (ModEasyWithExtraLives) need a Fail state that does not exist yet (PARITY #2).
//   - HD/FL (render-layer) and NF (Fail-dependent) are out of this round's subset by assignment.

import type { Beatmap } from '../beatmap/types'

const EZ_RATIO = 0.5
const HR_ADJUST_RATIO = 1.4 // ModHardRock.ADJUST_RATIO — applied to AR/OD/HP
const HR_CS_RATIO = 1.3 // OsuModHardRock — CS uses this custom ratio, not ADJUST_RATIO
const HR_STAT_CAP = 10 // Math.Min(stat * ratio, 10.0f) — every HR-scaled stat is capped at 10

const DT_NC_RATE = 1.5
const HT_DC_RATE = 0.75

/**
 * Clock-rate multiplier for the selected mods: DT/NC ×1.5, HT/DC ×0.75, otherwise 1. DT and NC (and
 * HT and DC) are mutually exclusive in the UI, but if both of a conflicting pair were somehow set
 * the increase branch is checked first — same precedence every ruleset's private resolveMods()
 * already uses.
 */
export function clockRateForMods(mods: readonly string[]): number {
  if (mods.includes('DT') || mods.includes('NC')) return DT_NC_RATE
  if (mods.includes('HT') || mods.includes('DC')) return HT_DC_RATE
  return 1
}

/**
 * Pure CS/AR/OD/HP scaling for HR/EZ, returning a full DifficultySection clone (sliderMultiplier /
 * sliderTickRate copied through untouched). EZ and HR are mutually exclusive (modSelection.excludes
 * + official IncompatibleMods); the defensive both-set path applies EZ then HR, matching the order
 * two IApplicableToDifficulty mods would run in — but that combination is never reachable from the UI.
 */
export function scaleDifficultyForMods(
  difficulty: Beatmap['difficulty'],
  mods: readonly string[],
): Beatmap['difficulty'] {
  let cs = difficulty.circleSize
  let ar = difficulty.approachRate
  let od = difficulty.overallDifficulty
  let hp = difficulty.hpDrainRate

  if (mods.includes('EZ')) {
    cs *= EZ_RATIO
    ar *= EZ_RATIO
    od *= EZ_RATIO
    hp *= EZ_RATIO
  }
  if (mods.includes('HR')) {
    cs = Math.min(cs * HR_CS_RATIO, HR_STAT_CAP)
    ar = Math.min(ar * HR_ADJUST_RATIO, HR_STAT_CAP)
    od = Math.min(od * HR_ADJUST_RATIO, HR_STAT_CAP)
    hp = Math.min(hp * HR_ADJUST_RATIO, HR_STAT_CAP)
  }

  return { ...difficulty, circleSize: cs, approachRate: ar, overallDifficulty: od, hpDrainRate: hp }
}

/**
 * Returns a beatmap whose difficulty section has HR/EZ applied. When neither is active the ORIGINAL
 * beatmap reference is returned unchanged (no clone) — so the nomod path is identical to before this
 * layer existed, and every existing gameplay/results code path and test sees exactly what it saw
 * before. Rate mods (DT/HT/…) are intentionally NOT reflected here: they live on the clock, not in
 * the difficulty section (see clockRateForMods + AudioClock.play).
 */
export function applyModsToBeatmap(beatmap: Beatmap, mods: readonly string[]): Beatmap {
  if (!mods.includes('HR') && !mods.includes('EZ')) return beatmap
  return { ...beatmap, difficulty: scaleDifficultyForMods(beatmap.difficulty, mods) }
}
