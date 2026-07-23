// Mod application layer for a live play (PARITY.md #6 / docs/AUDIO.md 阶段 B). One verified source
// of truth for the two orthogonal things a mod changes *before* the play begins, so App.svelte and
// GameplayScreen stop each re-deriving them from their own private copy of the numbers.
//
//   1. clockRate  — DT/NC ×1.5, HT/DC ×0.75. App hands this to AudioClock.play(t, rate); judgement
//      follows automatically because AudioClock reports rate-scaled *beatmap* time and every hit
//      window stays expressed in beatmap time (决策 1 / docs/AUDIO.md §1.3–1.4). No ruleset changes.
//
//   2. difficulty — HR/EZ/DA scale/override CS/AR/OD/HP. Applied to a *clone* of the beatmap BEFORE
//      the ruleset is constructed (决策 2 — the port's equivalent of official IApplicableToDifficulty),
//      so each ruleset reads the final CS/AR/OD/HP off `beatmap.difficulty` with zero internal changes.
//
// Constants transcribed from ppy/osu master raw source (MIT), verified 2026-07-21/23 by fetching each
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
//   DA — ModDifficultyAdjust.cs (osu.Game/Rulesets/Mods/ModDifficultyAdjust.cs): overrides HP/OD
//        unconditionally on every ruleset; OsuModDifficultyAdjust/CatchModDifficultyAdjust add CS/AR,
//        TaikoModDifficultyAdjust adds Scroll Speed (not a DifficultySection field — see TaikoRuleset.ts
//        instead). Each slider's *value*, not a ratio, replaces the beatmap's own stat outright —
//        `IncompatibleMods => [ModEasy, ModHardRock]` (verified in that same file), reproduced below by
//        DA and EZ/HR being mutually exclusive at this layer too (not just modSelection's `excludes`),
//        so a defensive both-set call can never double-apply. Values come from
//        `difficulty/modSelection.svelte.ts`'s `getSetting('DA', 'cs'|'ar'|'od'|'hp')` — `undefined`
//        there means "not customised", which keeps the beatmap's own stat untouched (mirrors official's
//        `ReadCurrentFromDifficulty`: the slider starts wherever the beatmap already is).
//
//   DT/NC ×1.5, HT/DC ×0.75 — the SpeedChange BindableDouble defaults of ModDoubleTime/ModNightcore
//     and ModHalfTime/ModDaycore respectively. NC/DC drive Frequency (变速变调, official); DT/HT
//     drive Tempo (变速不变调, official) — a distinction the audio layer, not this file, honours.
//
//   MR (Mirror) — osu.Game/Rulesets/Mods/ModMirror.cs (abstract base, Acronym "MR") + per-ruleset
//     ApplyToHitObject/ApplyToBeatmap:
//       osu.Game.Rulesets.Osu/Mods/OsuModMirror.cs — reflects OsuHitObject.Position (and, for a
//         slider, every PathControlPoint) around OsuPlayfield.BASE_SIZE (512x384,
//         osu.Game.Rulesets.Osu/UI/OsuPlayfield.cs:47), per the chosen axis (osu-only `Reflection`
//         select: Horizontal/Vertical/Both).
//       osu.Game.Rulesets.Catch/Mods/CatchModMirror.cs — mirrors X only (`CatchPlayfield.WIDTH -
//         OriginalX`, 512 wide, same constant this project's `PLAYFIELD_WIDTH` already uses).
//       osu.Game.Rulesets.Mania/Mods/ManiaModMirror.cs — reverses each note's Column
//         (`availableColumns - 1 - h.Column`).
//     This port's HitObject.controlPoints are stored as ABSOLUTE playfield coordinates (parser.ts),
//     not official's slider-relative PathControlPoint offsets — reflecting every point (head +
//     controls) through the same `axisSize - coord` formula independently is mathematically identical
//     to official's "reflect the head, then negate each relative offset" for a rigid mirror, so no
//     relative/absolute distinction needs reproducing here.
//
//   RD (Random) — osu.Game/Rulesets/Mods/ModRandom.cs (abstract base, Acronym "RD"):
//       osu.Game.Rulesets.Taiko/Mods/TaikoModRandom.cs / .../Mania/Mods/ManiaModRandom.cs both reseed
//         a plain `System.Random` from a `Seed` bindable and reshuffle (don/kat per taiko Hit; a
//         column permutation per mania note) — ported faithfully below (same shuffle *shape*, this
//         project's own seeded PRNG instead of .NET's `Random`, since the two are never expected to
//         produce byte-identical sequences anyway — only *this build's* own determinism matters, see
//         mulberry32's doc).
//       osu.Game.Rulesets.Osu/Mods/OsuModRandom.cs is a much larger flow-based repositioning algorithm
//         (angle sharpness, section offsets, `RotateAwayFromEdge`, gaussian offsets, …) that this port
//         deliberately does NOT transcribe verbatim — flagged explicitly in `randomizeOsuPositions`'s
//         own doc as a documented simplification, not a citation of that file's exact formula.
//
//   Mania key mods (osu.Game.Rulesets.Mania/Mods/ManiaModKey1.cs..ManiaModKey10.cs, `ManiaKeyMod`
//     base): official only ever engages `TargetColumns` when converting a *non-mania* beatmap
//     (`ManiaKeyMod.cs`: "for now let's not allow keymods for mania-specific beatmaps" — an explicit
//     early-return for `IsForCurrentRuleset`). This port's whole catalogue is native mania beatmaps,
//     so reproducing that restriction verbatim would make every key mod a permanent no-op — the task
//     driving this round explicitly calls for remapping a real mania beatmap's column count instead,
//     which is what `remapManiaKeyCount` below does (proportional column-index remap, not official's
//     full osu!-to-mania distance-spacing reconversion pipeline). Flagged as a deliberate fidelity
//     departure, not an oversight.
//
// Deliberately NOT covered this round (reported, not silently dropped — see the task's own final
// report for the authoritative list):
//   - HD/FL (render-layer, already wired in each ruleset separately) and NF (Fail-dependent) stay out
//     of this file's scope, same as before.
//   - EZ's 3 extra lives (ModEasyWithExtraLives) still needs a Fail state that does not exist (PARITY #2).
//   - Taiko SimplifiedRhythm (SR) and mania DualStages/Invert/HoldOff (DS/IN/HO) are still
//     selectable-only — no beatmap/ruleset transform exists for them yet.

import type { Beatmap, HitObject, RulesetId } from '../beatmap/types'
import { PLAYFIELD_HEIGHT, PLAYFIELD_WIDTH } from '../engine/PixiApp'
import { csToRadius } from '../beatmap/difficultyRanges'
import { columnCenterX, csToColumnCount, xToColumn } from '../modes/mania/columns'
// Pure catalogue import (not '../difficulty/modSelection.svelte') — see modCatalogue.ts's own header
// doc for why: that file's singleton construction uses Svelte 5 runes and must never be reachable
// from a module a plain-Node context (this file's own tests/mod-difficulty-scaling.spec.ts included)
// might import.
import { filterModsForMode } from './modCatalogue'

/**
 * Lazily wires the live mod-SETTINGS store (DA's cs/ar/od/hp/scrollSpeed, MR's osu direction picker
 * — the two mods with user-adjustable values, read through `readModSetting` below) once a real
 * Svelte-compiled context actually loads it. Deliberately NOT a static top-of-file
 * `import { modSelection } from './modSelection.svelte'`: that file's singleton construction runs
 * Svelte 5 rune syntax ($state) that only a Svelte-compiled bundle understands, and a static import
 * here would crash every plain-Node consumer of this module (including this file's own pure-function
 * test) at MODULE-LOAD time, before any test even runs (confirmed by reproducing the exact
 * `ReferenceError: $state is not defined` while wiring this file up). A dynamic import's failure
 * surfaces as a REJECTED PROMISE, not a synchronous throw, so it can be swallowed harmlessly here —
 * the only visible cost in that kind of environment is that DA/MR settings read back as "not
 * customised" (`undefined`), which is correct there anyway (there is no live UI selection to read).
 * In the real app this resolves within a microtask of this module's own first load (App.svelte,
 * GameplayScreen.svelte and Results.svelte all statically import this file well before
 * `applyModsToBeatmap` is ever actually called from a user's play-start click), so the live store is
 * already wired by the time it matters.
 */
let liveModSettingsGetter: ((acronym: string, key: string) => number | string | undefined) | null = null
void import('./modSelection.svelte')
  .then((m) => { liveModSettingsGetter = (acronym, key) => m.modSelection.getSetting(acronym, key) })
  .catch(() => { /* non-Svelte context (e.g. this file's own pure-Node test) — DA/MR settings stay unset */ })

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

/** Reads DA's numeric slider setting for `key`, or `undefined` when not customised — thin wrapper
 *  around `liveModSettingsGetter` (see its own doc) so every call site below reads it the same way. */
function daSetting(key: string): number | undefined {
  const v = liveModSettingsGetter?.('DA', key)
  return typeof v === 'number' ? v : undefined
}

/**
 * Pure CS/AR/OD/HP resolution for HR/EZ/DA. DA takes priority and is applied INSTEAD of EZ/HR (not
 * on top of them) when selected — mirrors ModDifficultyAdjust.IncompatibleMods => [ModEasy,
 * ModHardRock] being enforced at this layer too, not just modSelection's UI-level `excludes`, so a
 * defensive both-set call can never double-scale. No `mode` parameter needed: mania's OD-only DA and
 * taiko's CS/AR-less DA are enforced by `settingsForMode`/`sliderBoundsFor` (modSelection.svelte.ts)
 * never *exposing* those sliders on modes that don't offer them, so `daSetting('cs'|'ar')` is simply
 * `undefined` there — nothing extra to gate on here. Returns a full DifficultySection clone
 * (sliderMultiplier/sliderTickRate copied through untouched).
 */
export function scaleDifficultyForMods(
  difficulty: Beatmap['difficulty'],
  mods: readonly string[],
): Beatmap['difficulty'] {
  let cs = difficulty.circleSize
  let ar = difficulty.approachRate
  let od = difficulty.overallDifficulty
  let hp = difficulty.hpDrainRate

  if (mods.includes('DA')) {
    cs = daSetting('cs') ?? cs
    ar = daSetting('ar') ?? ar
    od = daSetting('od') ?? od
    hp = daSetting('hp') ?? hp
  } else {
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
  }

  return { ...difficulty, circleSize: cs, approachRate: ar, overallDifficulty: od, hpDrainRate: hp }
}

// ---- geometry transforms (MR / RD) --------------------------------------------------------------
//
// Every function below is a pure `HitObject[] -> HitObject[]` transform run on a *clone* of the
// beatmap's hit objects before any ruleset ever converts them (mirrors official's
// IApplicableToHitObject/IApplicableToBeatmap running during beatmap post-processing, well before
// DrawableRuleset construction) — so osu!/catch/mania/taiko's own convert/gameplayObjects code needs
// zero mod-awareness of its own for MR/RD, exactly like HR/EZ's difficulty-section scaling above.

/** Small deterministic PRNG (mulberry32) — same shape as modes/catch/convert.ts's own copy (see that
 *  file's doc for why this isn't a bit-exact port of .NET's `System.Random`, only *this build's own*
 *  determinism): seeded from `hashBeatmapContent`, so RD always reshuffles a given beatmap's own
 *  content identically on every retry/replay-watch, with no external seed state to persist. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** FNV-1a 32-bit hash over every hit object's own (x, y, time) — a beatmap-CONTENT seed (not a play
 *  session / wall-clock one), so the exact same beatmap always reshuffles the exact same way: no
 *  desync between a play and its own replay watch, and no "why did retry give me a different RD
 *  layout" surprise (official's own Seed bindable is randomised once per mod-select instead; this
 *  project has no such per-selection persistence layer yet, so a content hash is the honest
 *  determinism this round can actually provide — see RD's own top-of-file doc). */
function hashBeatmapContent(beatmap: Beatmap): number {
  let h = 0x811c9dc5
  for (const ho of beatmap.hitObjects) {
    for (const raw of [ho.x, ho.y, ho.time]) {
      let v = Math.trunc(raw) | 0
      for (let i = 0; i < 4; i++) {
        h ^= v & 0xff
        h = Math.imul(h, 0x01000193)
        v >>>= 8
      }
    }
  }
  return h >>> 0
}

/** OsuModMirror/CatchModMirror geometry (see this file's top MR doc): reflects every hit object's
 *  (and, for a slider, every control point's) position around the 512x384 playfield on the requested
 *  axes. A no-op axis is skipped entirely (both `false` returns the input array unchanged). */
function mirrorPlayfieldObjects(hitObjects: readonly HitObject[], horizontal: boolean, vertical: boolean): HitObject[] {
  if (!horizontal && !vertical) return hitObjects as HitObject[]
  const reflect = (x: number, y: number): { x: number; y: number } => ({
    x: horizontal ? PLAYFIELD_WIDTH - x : x,
    y: vertical ? PLAYFIELD_HEIGHT - y : y,
  })
  return hitObjects.map((ho) => {
    const p = reflect(ho.x, ho.y)
    if (ho.kind === 'slider') {
      return { ...ho, x: p.x, y: p.y, controlPoints: ho.controlPoints.map((cp) => reflect(cp.x, cp.y)) }
    }
    return { ...ho, x: p.x, y: p.y }
  })
}

/** ManiaModMirror (see this file's top MR doc): `column -> columnCount - 1 - column`, re-expressed
 *  back into the note's own `x` (this port's column encoding, columns.ts's `xToColumn`/
 *  `columnCenterX` — never a separate stored `column` field). */
function mirrorManiaColumns(hitObjects: readonly HitObject[], columnCount: number): HitObject[] {
  if (columnCount <= 1) return hitObjects as HitObject[]
  return hitObjects.map((ho) => {
    const column = xToColumn(ho.x, columnCount)
    return { ...ho, x: columnCenterX(columnCount - 1 - column, columnCount) }
  })
}

/** ManiaModRandom (see this file's top RD doc): a seeded Fisher-Yates permutation of the available
 *  columns, applied to every note's own column. */
function randomizeManiaColumns(beatmap: Beatmap, columnCount: number): HitObject[] {
  if (columnCount <= 1) return beatmap.hitObjects
  const rng = mulberry32(hashBeatmapContent(beatmap))
  const shuffled = Array.from({ length: columnCount }, (_, i) => i)
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = shuffled[i]
    shuffled[i] = shuffled[j]
    shuffled[j] = tmp
  }
  return beatmap.hitObjects.map((ho) => {
    const column = xToColumn(ho.x, columnCount)
    return { ...ho, x: columnCenterX(shuffled[column], columnCount) }
  })
}

/** TaikoModRandom (see this file's top RD doc): a fresh, independent coin-flip don/kat reclassification
 *  per `Hit` object (drumrolls/spinners are untouched, exactly like official's `if (obj is Hit hit)`
 *  guard). This port has no separate `hitType` field on the raw beatmap `HitObject` — taiko's
 *  don/kat classification is derived from `hitSound.whistle || hitSound.clap` at convert-time
 *  (modes/taiko/convert.ts's `classifyHitType`) — so the reclassification is expressed the same way:
 *  `whistle` set/cleared to the new classification, `clap` always cleared (either bit alone already
 *  selects 'kat' in `classifyHitType`, so clearing `clap` avoids stacking a redundant true alongside
 *  a false `whistle` for a 'don' result). `finish` (the "big"/finisher flag) is untouched — TaikoMod-
 *  Random never reclassifies that. */
function randomizeTaikoHitTypes(beatmap: Beatmap): HitObject[] {
  const rng = mulberry32(hashBeatmapContent(beatmap))
  return beatmap.hitObjects.map((ho) => {
    if (ho.kind !== 'circle') return ho
    const kat = rng() < 0.5
    return { ...ho, hitSound: { ...ho.hitSound, whistle: kat, clap: false } }
  })
}

/** TaikoModSwap (see this file's top-of-file MR/RD doc block — TaikoModSwap.cs, not covered there
 *  since it's neither MR nor RD, but the same "reclassify via hitSound.whistle/clap" mechanism as
 *  `randomizeTaikoHitTypes` above): flips every `Hit`'s own don<->kat classification. */
function swapTaikoHitTypes(beatmap: Beatmap): HitObject[] {
  return beatmap.hitObjects.map((ho) => {
    if (ho.kind !== 'circle') return ho
    const wasKat = ho.hitSound.whistle || ho.hitSound.clap
    return { ...ho, hitSound: { ...ho.hitSound, whistle: !wasKat, clap: false } }
  })
}

/**
 * OsuModRandom, deliberately simplified (see this file's top RD doc — NOT a transcription of that
 * file's angle-sharpness/section-offset/gaussian-offset flow model). Walks hit objects in time
 * order; each object after the first keeps its ORIGINAL spacing distance from the previous one (so
 * overall density stays roughly comparable to the unmodded map — a stream stays a tight stream, a
 * jump stays a jump) but gets a fresh seeded-random DIRECTION instead of its original one, clamped
 * back inside the playfield (with a CS-radius margin) so nothing spawns clipped off-screen. Sliders
 * are translated rigidly by the same delta as their own head (their shape/length is never reshaped)
 * — same "relocate, don't reshape" simplification `mirrorPlayfieldObjects` above needs no such
 * caveat for (a rigid reflection never needs one), flagged here because a translation-only slider
 * move is a real, documented departure from official's per-control-point `RotateSlider`/
 * `FlipSliderInPlaceHorizontally` machinery. Same seed source as every other RD transform here
 * (`hashBeatmapContent`) — deterministic per beatmap, not per play.
 */
function randomizeOsuPositions(beatmap: Beatmap): HitObject[] {
  if (beatmap.hitObjects.length === 0) return beatmap.hitObjects
  const sorted = [...beatmap.hitObjects].sort((a, b) => a.time - b.time)
  const rng = mulberry32(hashBeatmapContent(beatmap))
  const radius = csToRadius(beatmap.difficulty.circleSize)
  const marginX = Math.min(PLAYFIELD_WIDTH / 2 - 1, radius)
  const marginY = Math.min(PLAYFIELD_HEIGHT / 2 - 1, radius)

  const newPositionByObject = new Map<HitObject, { x: number; y: number }>()
  let prevOriginal = { x: sorted[0].x, y: sorted[0].y }
  let prevNew = prevOriginal

  sorted.forEach((ho, i) => {
    if (i === 0) {
      const x = marginX + rng() * (PLAYFIELD_WIDTH - 2 * marginX)
      const y = marginY + rng() * (PLAYFIELD_HEIGHT - 2 * marginY)
      newPositionByObject.set(ho, { x, y })
      prevNew = { x, y }
      prevOriginal = { x: ho.x, y: ho.y }
      return
    }
    const dist = Math.hypot(ho.x - prevOriginal.x, ho.y - prevOriginal.y)
    const angle = rng() * Math.PI * 2
    const rawX = prevNew.x + Math.cos(angle) * dist
    const rawY = prevNew.y + Math.sin(angle) * dist
    const x = Math.min(PLAYFIELD_WIDTH - marginX, Math.max(marginX, rawX))
    const y = Math.min(PLAYFIELD_HEIGHT - marginY, Math.max(marginY, rawY))
    newPositionByObject.set(ho, { x, y })
    prevOriginal = { x: ho.x, y: ho.y }
    prevNew = { x, y }
  })

  return beatmap.hitObjects.map((ho) => {
    const pos = newPositionByObject.get(ho)
    if (!pos) return ho
    const dx = pos.x - ho.x
    const dy = pos.y - ho.y
    if (ho.kind === 'slider') {
      return { ...ho, x: pos.x, y: pos.y, controlPoints: ho.controlPoints.map((cp) => ({ x: cp.x + dx, y: cp.y + dy })) }
    }
    return { ...ho, x: pos.x, y: pos.y }
  })
}

// ---- mania key mods ------------------------------------------------------------------------------

const KEY_MOD_ACRONYM = /^(10|[1-9])K$/

/** The target key count of whichever `NK` key mod (if any) is selected — `undefined` when none is
 *  (mutual exclusion is already enforced by modSelection's own `excludes` list, so at most one can
 *  ever be selected; this just doesn't assume that and picks the first match defensively). */
function selectedKeyModCount(mods: readonly string[]): number | undefined {
  for (const acronym of mods) {
    const match = KEY_MOD_ACRONYM.exec(acronym)
    if (match) return Number(match[1])
  }
  return undefined
}

/**
 * ManiaModKey1..10 (see this file's top-of-file doc for the official-vs-this-port scope departure):
 * proportionally remaps every note's column from the beatmap's own key count to `targetColumns`,
 * clamped into range. `columnCount<=1` (a degenerate 1-key map) sends everything to column 0 either
 * way, so the proportional formula's division is guarded rather than producing NaN.
 */
function remapManiaKeyCount(beatmap: Beatmap, targetColumns: number): { hitObjects: HitObject[]; columnCount: number } {
  const originalColumns = csToColumnCount(beatmap.difficulty.circleSize)
  if (originalColumns === targetColumns) return { hitObjects: beatmap.hitObjects, columnCount: targetColumns }
  const hitObjects = beatmap.hitObjects.map((ho) => {
    const column = xToColumn(ho.x, originalColumns)
    const newColumn = originalColumns > 1
      ? Math.round((column * (targetColumns - 1)) / (originalColumns - 1))
      : Math.floor(targetColumns / 2)
    return { ...ho, x: columnCenterX(Math.min(targetColumns - 1, Math.max(0, newColumn)), targetColumns) }
  })
  return { hitObjects, columnCount: targetColumns }
}

// ---- entry point ----------------------------------------------------------------------------------

/**
 * Returns a beatmap with every beatmap-level mod (HR/EZ/DA difficulty scaling, mania key mods,
 * MR, RD) applied. When NONE of them are selected the ORIGINAL beatmap reference is returned
 * unchanged (no clone) — so the nomod path is identical to before this layer existed, and every
 * existing gameplay/results code path and test sees exactly what it saw before. Rate mods (DT/HT/…)
 * are intentionally NOT reflected here: they live on the clock, not in the beatmap (see
 * clockRateForMods + AudioClock.play). `mods` is defensively re-scoped to `beatmap`'s own mode first
 * (modSelection.svelte.ts's `filterModsForMode` doc) so a foreign-mode acronym left over from
 * App.svelte's unfiltered `modSelection.selected` snapshot can't apply a transform this beatmap's
 * mode never offered.
 */
export function applyModsToBeatmap(beatmap: Beatmap, rawMods: readonly string[]): Beatmap {
  // `?? 'osu'`: defends a caller (this file's own pure-function tests included — see
  // tests/mod-difficulty-scaling.spec.ts's synthetic `{ difficulty } as Beatmap` fixtures with no
  // `general` section at all) that only exercises the mode-independent EZ/HR/DA path, which never
  // needed `beatmap.general` before this round added the mode-*dependent* MR/RD/key-mod transforms.
  // Defaulting to 'osu' is safe there specifically because EZ/HR/DA/DT/HT/… are ALL_MODES anyway
  // (modSelection.svelte.ts), so `filterModsForMode` can't drop them regardless of which mode this
  // guess lands on; a beatmap that legitimately needs MR/RD/key-mod scoping always has a real
  // `general.mode` in practice (every parser/editor-produced Beatmap does).
  const mode: RulesetId = beatmap.general?.mode ?? 'osu'
  const mods = filterModsForMode(mode, rawMods)

  const keyModTarget = mode === 'mania' ? selectedKeyModCount(mods) : undefined
  const needsKeyModRemap = keyModTarget !== undefined
  const needsMirror = mods.includes('MR')
  const needsRandom = mods.includes('RD')
  const needsSwap = mode === 'taiko' && mods.includes('SW')
  const needsDifficultyScaling = mods.includes('HR') || mods.includes('EZ') || mods.includes('DA')

  if (!needsKeyModRemap && !needsMirror && !needsRandom && !needsSwap && !needsDifficultyScaling) return beatmap

  let hitObjects = beatmap.hitObjects
  let difficulty = beatmap.difficulty
  let columnCount = mode === 'mania' ? csToColumnCount(difficulty.circleSize) : 0

  if (needsKeyModRemap && keyModTarget !== undefined) {
    const remapped = remapManiaKeyCount({ ...beatmap, hitObjects }, keyModTarget)
    hitObjects = remapped.hitObjects
    columnCount = remapped.columnCount
    difficulty = { ...difficulty, circleSize: columnCount }
  }

  if (needsMirror) {
    if (mode === 'osu') {
      const direction = liveModSettingsGetter?.('MR', 'direction')
      const horizontal = direction !== 'vertical'
      const vertical = direction === 'vertical' || direction === 'both'
      hitObjects = mirrorPlayfieldObjects(hitObjects, horizontal, vertical)
    } else if (mode === 'catch') {
      hitObjects = mirrorPlayfieldObjects(hitObjects, true, false)
    } else if (mode === 'mania') {
      hitObjects = mirrorManiaColumns(hitObjects, columnCount)
    }
    // taiko has no ModMirror subclass (modSelection.svelte.ts's own MR appliesTo doc) — no branch.
  }

  if (needsRandom) {
    const beatmapForRandom = hitObjects === beatmap.hitObjects ? beatmap : { ...beatmap, hitObjects }
    if (mode === 'osu') {
      hitObjects = randomizeOsuPositions(beatmapForRandom)
    } else if (mode === 'taiko') {
      hitObjects = randomizeTaikoHitTypes(beatmapForRandom)
    } else if (mode === 'mania') {
      hitObjects = randomizeManiaColumns(beatmapForRandom, columnCount)
    }
    // catch has no ModRandom subclass (modSelection.svelte.ts's own RD appliesTo doc) — no branch.
  }

  // TaikoModSwap (SW) — its own small independent step (has its own `needsSwap` guard above, since
  // it's neither MR nor RD) so it composes with RD's own don/kat shuffle in whichever order both
  // happen to be selected (mutually exclusive via modSelection's `excludes` anyway, so in practice
  // at most one of the two ever runs).
  if (needsSwap) {
    const beatmapForSwap = hitObjects === beatmap.hitObjects ? beatmap : { ...beatmap, hitObjects }
    hitObjects = swapTaikoHitTypes(beatmapForSwap)
  }

  if (needsDifficultyScaling) {
    difficulty = scaleDifficultyForMods(difficulty, mods)
  }

  return { ...beatmap, difficulty, hitObjects }
}
