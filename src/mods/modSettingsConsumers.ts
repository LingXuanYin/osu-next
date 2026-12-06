// 22i：mod 设置值 → 各消费方的输入。每个消费方读设置值只经过这里一处，`modSettingsConsumers.test.mts` 据此钉住露出表：
// 面板露出的设置项都有消费方读到，不露出的（WU / WD / AS 的 adjust_pitch）没有。
//
// 速率（DT/HT/NC/DC 的 speed_change，WU/WD/AS 的 initial_rate 在选歌页与难度计算里的那一份）在 `src/difficulty/rateMods.ts`；
// 分数倍率在 `modSettings.ts` 的 `modsWithSettings`。这两处直接读选中集合，不经过本文件。
//
// 消费方（读的人）：
//   可见性 `visibilitySettingsOf` → `src/mods/visibility.ts` 的 `VisibilitySettings`（22h 留的入口），`Gameplay.svelte` 的 `visibilityConfigFor`；
//   AC `accuracyChallengeSettingsOf` → `src/mods/accuracyChallenge.ts`；MU `mutedSettingsOf` → `src/mods/mutedVolume.ts`；
//   失败类 `failModSettingsOf` → `src/mods/failMods.ts`（`attachFailMods`、`restartOnFail`）；
//   WU / WD / AS `timeRampRatesOf`、`adaptiveSpeedInitialRateOf` → `Gameplay.svelte` 的 `determineRateMode` 与 `enableAdaptiveSpeed`；
//   DT / HT 的 adjust_pitch、NC / DC 的 speed_change（49d）`trackTempoOf`（23c）→ `Gameplay.svelte` 装配时给 `AudioClock` 换上时间伸缩过的音轨。
//   osu RX 的 perfect_timing（#158）`relaxPerfectTimingOf` → `Gameplay.svelte` 的 `setUpRelaxMod`（`src/modes/osu/osuRelax.ts` 的 `OsuRelax`）。

import type { RulesetId } from '../beatmap/types.ts'
import type { AccuracyChallengeSettings } from './accuracyChallenge.ts'
import type { MutedSettings } from './mutedVolume.ts'
import type { VisibilitySettings } from './visibility.ts'
import { boolSettingOfSelected, nullableNumberSettingOfSelected, numberSettingOfSelected, settingOfSelected, settingRulesFor, withSelectedModSetting, type SelectedModSettings } from './modSettings.ts'

/** 22f：DA 的设置值。数值项为空表示沿用谱面（官方 `DifficultyBindable`）；该模式没有的项恒为空 / false。 */
export interface DifficultyAdjustValues {
  readonly circleSize: number | null
  readonly approachRate: number | null
  readonly overallDifficulty: number | null
  readonly hpDrainRate: number | null
  /** taiko 的 Scroll Speed：对 `SliderMultiplier` 的乘子（`TaikoModDifficultyAdjust.cs:58`），不是绝对值。 */
  readonly scrollSpeed: number | null
  /** catch 的 Spicy Patterns（`CatchModDifficultyAdjust.cs:37-38`、`:85-89`）。 */
  readonly hardRockOffsets: boolean
}

/** 消费方：`applyModsToBeatmap.ts` 的 `applyModsToDifficulty`（四个模式）、`catchHardRockOffset.ts`。 */
export function difficultyAdjustSettingsOf(mode: RulesetId, selected: SelectedModSettings): DifficultyAdjustValues {
  const rules = settingRulesFor(mode, 'DA')
  const number = (key: string): number | null => (rules.some((r) => r.key === key) ? nullableNumberSettingOfSelected(mode, selected, 'DA', key) : null)
  return {
    circleSize: number('circle_size'),
    approachRate: number('approach_rate'),
    overallDifficulty: number('overall_difficulty'),
    hpDrainRate: number('drain_rate'),
    scrollSpeed: number('scroll_speed'),
    hardRockOffsets: mode === 'catch' && boolSettingOfSelected(mode, selected, 'DA', 'hard_rock_offsets'),
  }
}

/** 22f：RD 的设置值。`seed` 为空表示开局时再取一个（`Seed.Value ??= RNG.Next()`）；`angleSharpness` 只有 osu 读。 */
export interface RandomValues {
  readonly seed: number | null
  readonly angleSharpness: number
}

/** 消费方：`Gameplay.svelte` 开局解析种子（`resolveRandomSeed`），osu、taiko、mania 的 `loadBeatmap`。 */
export function randomSettingsOf(mode: RulesetId, selected: SelectedModSettings): RandomValues {
  return {
    seed: nullableNumberSettingOfSelected(mode, selected, 'RD', 'seed'),
    angleSharpness: mode === 'osu' ? numberSettingOfSelected(mode, selected, 'RD', 'angle_sharpness') : 7,
  }
}

/**
 * 种子没写入时的回退值。游玩路径在开局前就把种子写进设置（`Gameplay.svelte`，官方 `Seed.Value ??= RNG.Next()`），不会走到这里；
 * 难度星级、预览这类没有“一局”的消费方读不到种子，用同一个固定值，保证同一份谱面同一组 mod 的结果可重复
 * （官方的难度计算每次算都取一个新随机种子，显示值会随算而变，这里不照搬）。
 */
export const RANDOM_SEED_FALLBACK = 0

/** `loadBeatmap`、难度物件模型实际用的种子：设置里有就用，没有取回退值。 */
export function randomSeedOf(mode: RulesetId, selected: SelectedModSettings): number {
  return randomSettingsOf(mode, selected).seed ?? RANDOM_SEED_FALLBACK
}

/** 官方 `RNG.Next()`：[0, int.MaxValue) 的非负整数。 */
export function drawRandomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]! >>> 1
}

/**
 * 开局把 RD 的空种子写成本局的值（官方 `Seed.Value ??= RNG.Next()`，`OsuModRandom.cs:44`、`TaikoModRandom.cs:24`、`ManiaModRandom.cs:22`）。
 * 官方每个 `Player` 在克隆出来的 mod 上各取一次（`Player.cs:229`），所以选中的设置本身不被改，重开一局会得到新种子；设置里已经有种子则沿用。
 * 返回写好种子的新设置；没选 RD 或种子已有时原样返回传入的那份。回放录制读的是这一份，重放读回的就是它。
 */
export function resolveRandomSeed(mode: RulesetId, mods: readonly string[], selected: SelectedModSettings, draw: () => number = drawRandomSeed): SelectedModSettings {
  if (!mods.includes('RD') || randomSettingsOf(mode, selected).seed !== null) return selected
  return withSelectedModSetting(mode, selected, 'RD', 'seed', draw())
}

export type MirrorReflection = 'horizontal' | 'vertical' | 'both'

/** 22f：osu MR 的 `Flipped axes`（`OsuModMirror.cs:20-21`）。catch、mania 的 MR 没有设置项，恒为水平（不读）。 */
export function mirrorReflectionOf(mode: RulesetId, selected: SelectedModSettings): MirrorReflection {
  if (mode !== 'osu') return 'horizontal'
  const value = settingOfSelected(mode, selected, 'MR', 'reflection')
  if (value !== 'horizontal' && value !== 'vertical' && value !== 'both') throw new Error(`MR.reflection is not a defined member: ${String(value)}`)
  return value
}

/** HD（只 osu 有设置）、FL（四模式；follow_delay 只 osu）、CO（只 mania）。 */
export function visibilitySettingsOf(mode: RulesetId, selected: SelectedModSettings): VisibilitySettings {
  return {
    ...(mode === 'osu'
      ? {
          onlyFadeApproachCircles: boolSettingOfSelected(mode, selected, 'HD', 'only_fade_approach_circles'),
          flashlightFollowDelayMs: numberSettingOfSelected(mode, selected, 'FL', 'follow_delay'),
        }
      : {}),
    flashlightSizeMultiplier: numberSettingOfSelected(mode, selected, 'FL', 'size_multiplier'),
    flashlightComboBasedSize: boolSettingOfSelected(mode, selected, 'FL', 'combo_based_size'),
    ...(mode === 'mania'
      ? {
          coverCoverage: numberSettingOfSelected(mode, selected, 'CO', 'coverage'),
          coverDirection: settingOfSelected(mode, selected, 'CO', 'direction') === 'againstScroll' ? ('against' as const) : ('along' as const),
        }
      : {}),
  }
}

/** AC 的阈值与判定口径（`restart` 在 `failModSettingsOf`）。 */
export function accuracyChallengeSettingsOf(mode: RulesetId, selected: SelectedModSettings): AccuracyChallengeSettings {
  return {
    minimumAccuracy: numberSettingOfSelected(mode, selected, 'AC', 'minimum_accuracy'),
    mode: settingOfSelected(mode, selected, 'AC', 'accuracy_judge_mode') === 'standard' ? 'standard' : 'maximumAchievable',
  }
}

export function mutedSettingsOf(mode: RulesetId, selected: SelectedModSettings): MutedSettings {
  return {
    inverseMuting: boolSettingOfSelected(mode, selected, 'MU', 'inverse_muting'),
    enableMetronome: boolSettingOfSelected(mode, selected, 'MU', 'enable_metronome'),
    muteComboCount: numberSettingOfSelected(mode, selected, 'MU', 'mute_combo_count'),
    affectsHitSounds: boolSettingOfSelected(mode, selected, 'MU', 'affects_hit_sounds'),
  }
}

export interface FailModSettings {
  /** EZ 的额外命数；taiko 的 EZ 没有额外命（`TaikoModEasy.cs`），为 null。 */
  readonly easyExtraLives: number | null
  /** osu SD 的 `fail_on_slider_tail`；其它模式没有这一项，恒 false。 */
  readonly suddenDeathFailOnSliderTail: boolean
  /** mania PF 的 `require_perfect_hits`；其它模式没有这一项，恒 false。 */
  readonly perfectRequirePerfectHits: boolean
  /** 官方 `IApplicableFailOverride.RestartOnFail`：SD、PF、AC 的 `restart`。 */
  readonly restartOnFail: { readonly SD: boolean; readonly PF: boolean; readonly AC: boolean }
}

export function failModSettingsOf(mode: RulesetId, selected: SelectedModSettings): FailModSettings {
  return {
    easyExtraLives: mode === 'taiko' ? null : numberSettingOfSelected(mode, selected, 'EZ', 'retries'),
    suddenDeathFailOnSliderTail: mode === 'osu' && boolSettingOfSelected(mode, selected, 'SD', 'fail_on_slider_tail'),
    perfectRequirePerfectHits: mode === 'mania' && boolSettingOfSelected(mode, selected, 'PF', 'require_perfect_hits'),
    restartOnFail: {
      SD: boolSettingOfSelected(mode, selected, 'SD', 'restart'),
      PF: boolSettingOfSelected(mode, selected, 'PF', 'restart'),
      AC: boolSettingOfSelected(mode, selected, 'AC', 'restart'),
    },
  }
}

/** #158：osu RX 的 Perfect Timing（`OsuModRelax.cs:25-26`，tag 2026.1204.0-tachyon）。taiko、catch 的 RX 没有这一项，恒 false。 */
export function relaxPerfectTimingOf(mode: RulesetId, selected: SelectedModSettings): boolean {
  return mode === 'osu' && boolSettingOfSelected(mode, selected, 'RX', 'perfect_timing')
}

/** WU / WD 的起止速率（`ModTimeRamp` 的 InitialRate / FinalRate）。 */
export function timeRampRatesOf(mode: RulesetId, selected: SelectedModSettings, acronym: 'WU' | 'WD'): { initialRate: number; finalRate: number } {
  return {
    initialRate: numberSettingOfSelected(mode, selected, acronym, 'initial_rate'),
    finalRate: numberSettingOfSelected(mode, selected, acronym, 'final_rate'),
  }
}

/** AS 的起始速率（`ModAdaptiveSpeed.InitialRate`）。catch 没有 AS，调用方不在 catch 调。 */
export function adaptiveSpeedInitialRateOf(mode: RulesetId, selected: SelectedModSettings): number {
  return numberSettingOfSelected(mode, selected, 'AS', 'initial_rate')
}

/**
 * 23c：这一局音轨的时间伸缩倍数（官方 `AdjustableProperty.Tempo` 的那一份；1 = 不伸缩）。
 *
 * 官方 `RateAdjustModHelper.cs:45-46`：`AdjustPitch` 为真时速率加在 Frequency 上（音高随速度变），为假时加在 Tempo 上（时间伸缩，音高不变）。
 * DT / HT 带这个开关、默认为假（`ModDoubleTime.cs:32-33`、`ModHalfTime.cs:32-33`），所以默认伸缩 `speed_change` 倍；
 * 49d：NC / DC 没有这个开关，Frequency 钉在默认速率（1.5 / 0.75）、Tempo = 速度 ÷ 默认速率（`ModNightcore.cs:41-58`、`ModDaycore.cs:31-48`：
 * `freqAdjust = SpeedChange.Default`、`tempoAdjust = val.NewValue / SpeedChange.Default`），所以速度等于默认值时不伸缩，不等于时伸缩差额，音高恒为默认速率的音高，游戏时钟的总速率仍 = 速度（Frequency × Tempo）；
 * WU / WD / AS 的开关本仓不露出、按默认（真）走 Frequency（见 `src/mods/pitchPreservation.ts`）。速率类 mod 互斥，至多一个生效。
 */
export function trackTempoOf(mode: RulesetId, mods: readonly string[], selected: SelectedModSettings): number {
  for (const acronym of ['DT', 'HT']) {
    if (!mods.includes(acronym)) continue
    if (boolSettingOfSelected(mode, selected, acronym, 'adjust_pitch')) return 1
    return numberSettingOfSelected(mode, selected, acronym, 'speed_change')
  }
  for (const acronym of ['NC', 'DC']) {
    if (!mods.includes(acronym)) continue
    return numberSettingOfSelected(mode, selected, acronym, 'speed_change') / defaultSpeedChangeOf(mode, acronym)
  }
  return 1
}

/** 官方 `SpeedChange.Default`：NC 1.5、DC 0.75（`ModNightcore.cs:33-39`、`ModDaycore.cs:23-29`），取自设置规则表里的默认值，不另抄一份常量。 */
function defaultSpeedChangeOf(mode: RulesetId, acronym: string): number {
  const rule = settingRulesFor(mode, acronym).find((r) => r.key === 'speed_change')
  if (rule === undefined || typeof rule.default !== 'number') throw new Error(`${acronym} has no speed_change rule in ${mode}`)
  return rule.default
}
