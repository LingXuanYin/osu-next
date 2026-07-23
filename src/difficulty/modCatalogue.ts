// Pure mod-catalogue data + helpers, split out of modSelection.svelte.ts (2026-07-23, mod-gameplay-
// wiring stage) so it can be imported from a plain `.ts` module WITHOUT triggering Svelte 5 rune
// evaluation. This split exists for exactly one reason: modSelection.svelte.ts's bottom line —
// `export const modSelection = new ModSelectionStore()` — constructs its singleton at MODULE-LOAD
// time, and that class's fields use `$state(...)`, a Svelte-compiler-only macro. Loading that file
// through anything other than a Svelte-compiled bundle (vite-plugin-svelte) throws
// `ReferenceError: $state is not defined` the instant the module is imported — which is exactly what
// happened to tests/mod-difficulty-scaling.spec.ts (a "pure function" Playwright test that imports
// difficulty/applyMods.ts directly, executed by Playwright's own Node-side TS loader, never through
// Vite) the first time applyMods.ts tried to `import { filterModsForMode } from
// './modSelection.svelte'`. Everything below has zero rune usage — it's plain data/types/functions —
// so any module (including this project's Node-context pure-function tests) can import it freely.
// modSelection.svelte.ts re-exports all of it (`export * from './modCatalogue'`) so every existing
// consumer (SongSelect.svelte's `AVAILABLE_MODS`/`modsForMode`/`settingsForMode`/`sliderBoundsFor`/
// `ModDef`/`ModSliderSetting` imports, Results.svelte's `AVAILABLE_MODS`) keeps importing from the
// same `'../difficulty/modSelection.svelte'` path, unchanged — this split is invisible to them.

import type { RulesetId } from '../beatmap/types'

const ALL_MODES: RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

/** A single numeric slider setting (e.g. DA's CS/AR/OD/HP/Scroll Speed overrides). `min`/`max`/
 *  `step` are this setting's default bounds; `boundsByMode` overrides them for specific rulesets
 *  when the official range genuinely differs there (verified per-file below) rather than inventing
 *  one range and hoping it is close enough everywhere. `default` is only the pre-mount fallback
 *  position — for the CS/AR/OD/HP keys, SongSelect.svelte overrides the *displayed* value with the
 *  focused beatmap's own current stat (mirrors official's `ReadCurrentFromDifficulty`: the slider
 *  starts wherever the beatmap already is, not at a fixed number) and only this store's
 *  `getSetting()` returning `undefined` means "not customised, use the beatmap's own value". */
export interface ModSliderSetting {
  kind: 'slider'
  key: string
  label: string
  min: number
  max: number
  step: number
  default: number
  unit?: string
  /** Restricts which modes show this particular setting (subset of the parent ModDef's
   *  `appliesTo`) — e.g. DA's `scrollSpeed` only makes sense for taiko. Omit to show wherever the
   *  parent mod itself applies. */
  appliesTo?: RulesetId[]
  /** Per-mode min/max override — e.g. osu's AR extends down to -10, but catch's does not. */
  boundsByMode?: Partial<Record<RulesetId, { min: number; max: number }>>
}

/** A single-choice setting (currently only osu's Mirror axis picker). */
export interface ModSelectSetting {
  kind: 'select'
  key: string
  label: string
  options: { value: string; label: string }[]
  default: string
  appliesTo?: RulesetId[]
}

export type ModSettingDef = ModSliderSetting | ModSelectSetting

export interface ModDef {
  acronym: string
  name: string
  description: string
  /** Mods that must be deselected when this one is selected — mirrors resolveMods()'s actual
   *  branching (DT/NC are alternate takes on the same ×1.5 clock-rate change; HT/DC the same
   *  ×0.75; EZ/HR/DA all scale CS/AR/OD/HP and are mutually exclusive per official
   *  ModDifficultyAdjust.IncompatibleMods), not an invented rule. Deliberately mode-independent
   *  (one flat list per ModDef, not per-mode) — see this file's top-of-file comment for the one
   *  fidelity gap that causes (osu!'s Mirror-vs-Hard-Rock incompatibility, not encoded here). */
  excludes: string[]
  /** Which rulesets actually offer this mod, verified against ppy/osu raw source per-mod below.
   *  SongSelect.svelte's mod panel filters AVAILABLE_MODS through `modsForMode()` before building
   *  anything else, so an unlisted mode can never render/select this mod. */
  appliesTo: RulesetId[]
  /** User-configurable numeric/choice settings this mod exposes, if any (currently DA and osu's
   *  MR). Absent = a plain on/off toggle, same as every mod before this round. */
  settings?: ModSettingDef[]
}

// Exactly the acronym set difficulty/osu/classic.ts's resolveMods() understands for the original
// 12 — deliberately not a superset invented here for those (adding an acronym the calculator
// doesn't branch on would make selecting it a genuinely fake no-op, which is the one thing this
// file was originally meant to avoid). The mods added in the 2026-07-23 expansion below are the one
// deliberate exception to that rule, by explicit assignment from that task: get the *definitions*
// and SongSelect UI right first; a later stage wires each one into real ruleset/gameplay behaviour
// and applyMods.ts using the exact acronyms fixed here.
export const AVAILABLE_MODS: ModDef[] = [
  { acronym: 'EZ', name: 'Easy', description: '降低 CS / AR / OD / HP', excludes: ['HR', 'DA'], appliesTo: ALL_MODES },
  { acronym: 'HR', name: 'Hard Rock', description: '提高 CS / AR / OD / HP', excludes: ['EZ', 'DA'], appliesTo: ALL_MODES },
  // Pitch honesty (docs/AUDIO.md 决策点 A): DT/HT are officially 变速不变调 (BASS Tempo), but this
  // build has no time-stretch yet, so they currently shift pitch like NC/DC — labelled as such, not
  // passed off as official. NC/DC are 变调 officially too (BASS Frequency), so those match.
  { acronym: 'HT', name: 'Half Time', description: '播放速度 ×0.75（本作暂会降调；官方为变速不变调）', excludes: ['DT', 'NC', 'DC'], appliesTo: ALL_MODES },
  { acronym: 'DC', name: 'Daycore', description: '播放速度 ×0.75（降调，与官方一致）', excludes: ['DT', 'NC', 'HT'], appliesTo: ALL_MODES },
  { acronym: 'DT', name: 'Double Time', description: '播放速度 ×1.5（本作暂会升调；官方为变速不变调）', excludes: ['HT', 'DC', 'NC'], appliesTo: ALL_MODES },
  { acronym: 'NC', name: 'Nightcore', description: '播放速度 ×1.5（升调，与官方一致）', excludes: ['HT', 'DC', 'DT'], appliesTo: ALL_MODES },
  // HD/FL/NF are ModHidden/ModFlashlight/ModNoFail base classes each ruleset subclasses — genuinely
  // available on all 4 (osu.Game/Rulesets/Mods/{ModHidden,ModFlashlight,ModNoFail}.cs +
  // per-ruleset subclasses under each osu.Game.Rulesets.*/Mods/).
  // Cover/FadeIn (mania-only, added below) are the closest thing mania has to a *second* Hidden-like
  // mod, and officially exclude mania's own Hidden — reflected on this shared HD entry too (harmless
  // everywhere else since CO/FI aren't selectable outside mania's filtered panel).
  { acronym: 'HD', name: 'Hidden', description: '物件提前淡出', excludes: ['CO', 'FI'], appliesTo: ALL_MODES },
  { acronym: 'FL', name: 'Flashlight', description: '限制可视范围，随连击缩小', excludes: [], appliesTo: ALL_MODES },
  { acronym: 'NF', name: 'No Fail', description: '血量归零也不会失败', excludes: [], appliesTo: ALL_MODES },
  // osu-only: confirmed by directly checking osu.Game.Rulesets.Osu/Mods/{OsuModSpunOut,
  // OsuModTouchDevice}.cs exist with no taiko/catch/mania equivalent anywhere under those rulesets'
  // Mods/ directories.
  { acronym: 'SO', name: 'Spun Out', description: '转盘自动完成', excludes: [], appliesTo: ['osu'] },
  { acronym: 'TD', name: 'Touch Device', description: '按触屏设备规则计分', excludes: [], appliesTo: ['osu'] },
  // RX: osu.Game.Rulesets.{Osu,Taiko,Catch}/Mods/*ModRelax.cs all exist; mania has no
  // ManiaModRelax.cs anywhere under osu.Game.Rulesets.Mania/Mods/ — confirmed absent, not merely
  // unchecked.
  { acronym: 'RX', name: 'Relax', description: '按键判定自动处理', excludes: [], appliesTo: ['osu', 'taiko', 'catch'] },

  // --- Difficulty Adjust (osu.Game/Rulesets/Mods/ModDifficultyAdjust.cs, acronym "DA") -----------
  // Base class overrides HP (DrainRate) + OD (OverallDifficulty) on all 4 rulesets; each ruleset
  // subclass adds its own extra sliders:
  //   OsuModDifficultyAdjust.cs   → + CS (CircleSize), AR (ApproachRate, extends to -10)
  //   TaikoModDifficultyAdjust.cs → + Scroll Speed (ReadCurrentFromDifficulty => 1, i.e. no
  //                                  beatmap-derived default — this is the one DA setting that is
  //                                  NOT "the beatmap's own value")
  //   CatchModDifficultyAdjust.cs → + CS, AR (no extended-negative AR, unlike osu's)
  //   ManiaModDifficultyAdjust.cs → only widens OD's own range to -15..15 (no CS/AR/ScrollSpeed)
  // IncompatibleMods on the base class is exactly [ModEasy, ModHardRock] — reflected as EZ/HR's
  // `excludes` above gaining 'DA', and DA excluding both here.
  {
    acronym: 'DA',
    name: 'Difficulty Adjust',
    description: '手动覆盖 CS / AR / OD / HP（按模式显示可调项）',
    excludes: ['EZ', 'HR'],
    appliesTo: ALL_MODES,
    settings: [
      { kind: 'slider', key: 'cs', label: 'CS', min: 0, max: 11, step: 0.1, default: 5, appliesTo: ['osu', 'catch'] },
      {
        kind: 'slider', key: 'ar', label: 'AR', min: 0, max: 11, step: 0.1, default: 8, appliesTo: ['osu', 'catch'],
        boundsByMode: { osu: { min: -10, max: 11 } }, // OsuModDifficultyAdjust's ApproachRate.ExtendedMinValue
      },
      {
        kind: 'slider', key: 'od', label: 'OD', min: 0, max: 11, step: 0.1, default: 5, appliesTo: ALL_MODES,
        boundsByMode: { mania: { min: -15, max: 15 } }, // ManiaModDifficultyAdjust's widened OD range
      },
      { kind: 'slider', key: 'hp', label: 'HP', min: 0, max: 11, step: 0.1, default: 5, appliesTo: ALL_MODES },
      // Not beatmap-derived (see block comment above) — 1.0 both matches official's displayed
      // default and this port's "unset = ×1" semantics.
      { kind: 'slider', key: 'scrollSpeed', label: 'Scroll Speed', min: 0.25, max: 4, step: 0.05, default: 1, unit: '×', appliesTo: ['taiko'] },
    ],
  },

  // --- Mirror (osu.Game/Rulesets/Mods/ModMirror.cs, acronym "MR") ---------------------------------
  // OsuModMirror.cs: Reflection setting (enum Horizontal/Vertical/Both) — kept as a real
  // 'direction' select here rather than a bare toggle (per this task's explicit instruction not to
  // collapse osu's 3-way axis picker into a plain on/off).
  // CatchModMirror.cs / ManiaModMirror.cs: no configuration, always flips the one axis that makes
  // sense for that ruleset (fruits horizontally; mania columns) — so `settings` below is scoped to
  // osu only via its own `appliesTo`.
  // Known gap: OsuModMirror.IncompatibleMods is [ModHardRock] (osu only — catch/mania's Mirror has
  // no such restriction). `excludes` here is one flat mode-independent list, so encoding "HR" would
  // incorrectly also block the legitimate catch/mania MR+HR combo; left unset rather than
  // over-applied. A future per-mode-excludes mechanism (mirroring `boundsByMode` above) would be the
  // correct fix, deferred as out of this round's scope.
  {
    acronym: 'MR',
    name: 'Mirror',
    description: '翻转物件位置（osu 模式可选方向；catch/mania 固定水平翻转）',
    excludes: [],
    appliesTo: ['osu', 'catch', 'mania'], // taiko has no ModMirror subclass
    settings: [
      {
        kind: 'select',
        key: 'direction',
        label: '翻转方向',
        options: [
          { value: 'horizontal', label: '水平' },
          { value: 'vertical', label: '垂直' },
          { value: 'both', label: '水平 + 垂直' },
        ],
        default: 'horizontal',
        appliesTo: ['osu'],
      },
    ],
  },

  // --- Random (osu.Game/Rulesets/Mods/ModRandom.cs, acronym "RD") ---------------------------------
  // OsuModRandom.cs / TaikoModRandom.cs / ManiaModRandom.cs all exist; catch has no ModRandom
  // subclass anywhere under osu.Game.Rulesets.Catch/Mods/ — confirmed absent.
  // TaikoModRandom.IncompatibleMods explicitly adds TaikoModSwap (SW, below) — real, reciprocated
  // on SW's own `excludes`. Base ModRandom's Seed setting is a free-form optional integer (not a
  // bounded slider/picker), so it is intentionally not modelled as a `settings` entry this round.
  { acronym: 'RD', name: 'Random', description: '随机重排物件/音符', excludes: ['SW'], appliesTo: ['osu', 'taiko', 'mania'] },

  // --- Taiko-only (osu.Game.Rulesets.Taiko/Mods/) -------------------------------------------------
  // Acronyms read directly from each file's `Acronym =>` (not guessed): TaikoModConstantSpeed.cs
  // ("CS" — a *mod* acronym, unrelated to the CS/circle-size difficulty stat DA above also calls
  // "CS"; the two never collide in the UI because DA's is a settings `key`, not a top-level
  // AVAILABLE_MODS acronym), TaikoModSimplifiedRhythm.cs ("SR"), TaikoModSwap.cs ("SW").
  { acronym: 'CS', name: 'Constant Speed', description: '音符移动速度保持恒定，不再随谱面速度变化', excludes: [], appliesTo: ['taiko'] },
  { acronym: 'SR', name: 'Simplified Rhythm', description: '简化复杂节奏型', excludes: [], appliesTo: ['taiko'] },
  { acronym: 'SW', name: 'Swap', description: '咚咔互换', excludes: ['RD'], appliesTo: ['taiko'] },

  // --- Mania-only (osu.Game.Rulesets.Mania/Mods/) -------------------------------------------------
  // Key mods (ManiaModKey1.cs..ManiaModKey10.cs): acronym IS the mod's `Name` ("One Key".."Ten Keys" is the Name;
  // Acronym => Name is overridden per-file to literally "1K".."10K", read directly from source, not
  // guessed). ManiaKeyMod's shared base declares all ten mutually exclusive with each other —
  // reproduced below by excluding every other key acronym from each entry.
  ...maniaKeyMods(),
  // ManiaModDualStages.cs ("DS"): no explicit IncompatibleMods declared anywhere in its source —
  // official enforces its "one stage per ruleset instance" conflicts through IPlayfieldTypeMod at
  // runtime, not a static IncompatibleMods list. Not guessing an exclusion list that isn't in the
  // source; left with none.
  { acronym: 'DS', name: 'Dual Stages', description: '双打（两组独立键位）', excludes: [], appliesTo: ['mania'] },
  // ManiaModInvert.cs ("IN") / ManiaModHoldOff.cs ("HO"): each explicitly lists the other (plus
  // ManiaModNoRelease, not added this round) in IncompatibleMods — reciprocated below.
  { acronym: 'IN', name: 'Invert', description: '长条与普通音符互换（按住 = 打点节奏）', excludes: ['HO'], appliesTo: ['mania'] },
  { acronym: 'HO', name: 'Hold Off', description: '所有长条替换为普通音符', excludes: ['IN'], appliesTo: ['mania'] },
  // ManiaModCover.cs ("CO") / ManiaModFadeIn.cs ("FI"): each explicitly lists ManiaModHidden + the
  // other in IncompatibleMods — reciprocated below (and on the shared HD entry above).
  { acronym: 'CO', name: 'Cover', description: '缩小可见判定区域', excludes: ['HD', 'FI'], appliesTo: ['mania'] },
  { acronym: 'FI', name: 'Fade In', description: '音符逐渐显现', excludes: ['HD', 'CO'], appliesTo: ['mania'] },

  // Deliberately NOT added: mania's own ManiaModConstantSpeed.cs, whose Acronym is ALSO "CS" — same
  // string as taiko's TaikoModConstantSpeed above. See git history / PARITY docs for the full
  // reasoning (acronym collision with this array's global-uniqueness assumption).
]

/** Builds mania's ten key-count mods (ManiaModKey1.cs..ManiaModKey10.cs) — mechanical enough
 *  (same shape ten times, only the count/acronym/name/mutual-exclusion-list differ) that a small
 *  loop is more trustworthy than transcribing it by hand ten times. */
function maniaKeyMods(): ModDef[] {
  const names = [
    'One Key', 'Two Keys', 'Three Keys', 'Four Keys', 'Five Keys',
    'Six Keys', 'Seven Keys', 'Eight Keys', 'Nine Keys', 'Ten Keys',
  ]
  const acronyms = names.map((_, i) => `${i + 1}K`)
  return acronyms.map((acronym, i) => ({
    acronym,
    name: names[i],
    description: `强制以 ${i + 1} 键位游玩`,
    excludes: acronyms.filter((a) => a !== acronym),
    appliesTo: ['mania'] as RulesetId[],
  }))
}

/** Mods offered for a given ruleset — every mod-panel/grouping consumer should filter through this
 *  (not read AVAILABLE_MODS directly) so an acronym not meant for the focused beatmap's mode can
 *  never render/select. */
export function modsForMode(mode: RulesetId): ModDef[] {
  return AVAILABLE_MODS.filter((m) => m.appliesTo.includes(mode))
}

/** `mods`, filtered down to acronyms `modsForMode(mode)` actually offers — the free function
 *  equivalent of `ModSelectionStore.selectedForMode` (that method delegates here), for the two
 *  non-store call sites that need the same defensive filter: modes/registry.ts's `createRuleset`
 *  (so a ruleset never sees a foreign-mode acronym leak into its own `this.mods.includes(...)`
 *  checks) and difficulty/applyMods.ts's `applyModsToBeatmap` (so a stray cross-mode acronym in the
 *  `mods` array — e.g. left selected while browsing a different mode's beatmap earlier, see
 *  App.svelte's `startGameplay`'s own "known gap" note — can't apply a transform that mode never
 *  offered in the first place). Both call sites receive `App.svelte`'s raw, unfiltered
 *  `modSelection.selected` snapshot and cannot filter it themselves (App.svelte is out of this
 *  round's file scope) — filtering one layer down, here, is what actually closes that gap for the
 *  *behavioural* half (a foreign acronym can select in the UI leftover from an earlier mode, but it
 *  can no longer influence a played beatmap it was never meant for). */
export function filterModsForMode(mode: RulesetId, mods: readonly string[]): string[] {
  const valid = new Set(modsForMode(mode).map((m) => m.acronym))
  return mods.filter((m) => valid.has(m))
}

/** A mod's settings that are relevant for a given mode (a setting with no `appliesTo` is assumed
 *  relevant wherever the parent mod itself applies). */
export function settingsForMode(mod: ModDef, mode: RulesetId): ModSettingDef[] {
  return (mod.settings ?? []).filter((s) => !s.appliesTo || s.appliesTo.includes(mode))
}

/** Effective slider bounds for a given mode — `boundsByMode`'s override if present, else the
 *  setting's own default `min`/`max`. */
export function sliderBoundsFor(setting: ModSliderSetting, mode: RulesetId): { min: number; max: number } {
  return setting.boundsByMode?.[mode] ?? { min: setting.min, max: setting.max }
}
