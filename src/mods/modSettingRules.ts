// 22i 第一阶段：官方 mod 设置项的规则表（只读数据，一处写全）。
//
// 每个数字、标签、布尔值都抄自官方 osu `pinned-b11b274d`，出处写在 `cite` 里。`modSettings.ts` 只从这里取
// 默认值、域、精度、标签，不再另写一份数字。
//
// 只登记本仓 mod 目录里有的 mod（`catalogue.ts`、`challengeCatalogue.ts`），外加 SD、PF（D325：它们的目录条目在 22e 未并入的那一支，这里按缩写与模式登记，不依赖目录）。DA 等本仓没有或尚未落地的不在这里，
// 理由见 `.tmp/22i/evidence/seg1/notes-01-rules.txt` §五。
//
// `cite` 的路径前缀：OG = osu.Game/Rulesets/Mods/；OSU = osu.Game.Rulesets.Osu/Mods/；TKO = osu.Game.Rulesets.Taiko/Mods/；
// CTH = osu.Game.Rulesets.Catch/Mods/；MAN = osu.Game.Rulesets.Mania/Mods/。
//
// 数组里的声明顺序 = 官方 `GetSettingsSourceProperties()` 的顺序。官方没有 `OrderPosition`，顺序不保证；这里按
// 「派生类先于基类、同类按声明顺序」推断（notes-01-rules.txt §一），序列化与面板都照这个顺序。
//
// 精度取值（钳位、十进制舍入）与联动（WU/WD/MU）的实现在 `modSettings.ts`。

import type { RulesetId } from '../beatmap/types.ts'

/** 官方 `BindableNumber<T>` 的 T：`BindableDouble`、`BindableFloat`、`BindableInt`。 */
export type NumberKind = 'double' | 'float' | 'int'

interface SettingRuleBase {
  /** 官方 `ToSnakeCase(属性名)`：回放与序列化里的键。 */
  readonly key: string
  /** 官方 `SettingSource` 的第一个参数：面板标签。 */
  readonly label: string
  /** 面板是否露出。DT / HT 的 `adjust_pitch` 自 23c 露出（消费方 `trackTempoOf`）；WU / WD / AS 的仍为 false：变速曲线上的时间伸缩本仓没有做
   *  （`src/mods/pitchPreservation.ts`），露出就是可勾选但无效的设置。 */
  readonly panelVisible: boolean
  /** 官方出处（file:line，前缀见文件头）。 */
  readonly cite: string
}

export interface NumberSettingRule extends SettingRuleBase {
  readonly kind: NumberKind
  readonly default: number
  /** 静态下限。`mute_combo_count` 的下限随 `inverse_muting` 变化，见 `modSettings.ts` 的 `boundsOf`。 */
  readonly min: number
  readonly max: number
  readonly precision: number
}

export interface BoolSettingRule extends SettingRuleBase {
  readonly kind: 'bool'
  readonly default: boolean
}

export interface EnumSettingRule extends SettingRuleBase {
  readonly kind: 'enum'
  /** 本仓内部的成员名（与 `accuracyChallenge.ts`、`cover` 的取值同名）。默认值必须是其中之一。 */
  readonly default: string
  /** 成员按官方声明顺序；`official` 是官方枚举的底层整数，APIMod 序列化写的就是它。 */
  readonly members: readonly { readonly value: string; readonly official: number }[]
}

export type SettingRule = NumberSettingRule | BoolSettingRule | EnumSettingRule

export interface ModRuleEntry {
  /** 官方在这些模式里注册了这个 mod 类，且设置项相同。 */
  readonly rulesets: readonly RulesetId[]
  readonly acronym: string
  readonly settings: readonly SettingRule[]
}

const FOUR_MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

export const MOD_SETTING_RULES: readonly ModRuleEntry[] = [
  // ModRateAdjust 的子类：DT / HT 带 AdjustPitch；DC / NC 只有 SpeedChange。四模式的子类都不覆写设置。
  {
    rulesets: FOUR_MODES,
    acronym: 'DT',
    settings: [
      { kind: 'double', key: 'speed_change', label: 'Speed increase', default: 1.5, min: 1.01, max: 2, precision: 0.01, panelVisible: true, cite: 'OG/ModDoubleTime.cs:24-29' },
      { kind: 'bool', key: 'adjust_pitch', label: 'Adjust pitch', default: false, panelVisible: true, cite: 'OG/ModDoubleTime.cs:32-33' },
    ],
  },
  {
    rulesets: FOUR_MODES,
    acronym: 'HT',
    settings: [
      { kind: 'double', key: 'speed_change', label: 'Speed decrease', default: 0.75, min: 0.5, max: 0.99, precision: 0.01, panelVisible: true, cite: 'OG/ModHalfTime.cs:24-29' },
      { kind: 'bool', key: 'adjust_pitch', label: 'Adjust pitch', default: false, panelVisible: true, cite: 'OG/ModHalfTime.cs:32-33' },
    ],
  },
  {
    rulesets: FOUR_MODES,
    acronym: 'DC',
    settings: [
      { kind: 'double', key: 'speed_change', label: 'Speed decrease', default: 0.75, min: 0.5, max: 0.99, precision: 0.01, panelVisible: true, cite: 'OG/ModDaycore.cs:23-29' },
    ],
  },
  {
    rulesets: FOUR_MODES,
    acronym: 'NC',
    settings: [
      { kind: 'double', key: 'speed_change', label: 'Speed increase', default: 1.5, min: 1.01, max: 2, precision: 0.01, panelVisible: true, cite: 'OG/ModNightcore.cs:33-39' },
    ],
  },
  // ModTimeRamp：InitialRate / FinalRate / AdjustPitch 的标签在基类（OG/ModTimeRamp.cs:24、:27、:30）。
  {
    rulesets: FOUR_MODES,
    acronym: 'WU',
    settings: [
      { kind: 'double', key: 'initial_rate', label: 'Initial rate', default: 1, min: 0.5, max: 1.99, precision: 0.01, panelVisible: true, cite: 'OG/ModTimeRamp.cs:24 + OG/ModWindUp.cs:20-25' },
      { kind: 'double', key: 'final_rate', label: 'Final rate', default: 1.5, min: 0.51, max: 2, precision: 0.01, panelVisible: true, cite: 'OG/ModTimeRamp.cs:27 + OG/ModWindUp.cs:27-32' },
      { kind: 'bool', key: 'adjust_pitch', label: 'Adjust pitch', default: true, panelVisible: false, cite: 'OG/ModTimeRamp.cs:30 + OG/ModWindUp.cs:34' },
    ],
  },
  {
    rulesets: FOUR_MODES,
    acronym: 'WD',
    settings: [
      { kind: 'double', key: 'initial_rate', label: 'Initial rate', default: 1, min: 0.51, max: 2, precision: 0.01, panelVisible: true, cite: 'OG/ModTimeRamp.cs:24 + OG/ModWindDown.cs:20-25' },
      { kind: 'double', key: 'final_rate', label: 'Final rate', default: 0.75, min: 0.5, max: 1.99, precision: 0.01, panelVisible: true, cite: 'OG/ModTimeRamp.cs:27 + OG/ModWindDown.cs:27-32' },
      { kind: 'bool', key: 'adjust_pitch', label: 'Adjust pitch', default: true, panelVisible: false, cite: 'OG/ModTimeRamp.cs:30 + OG/ModWindDown.cs:34' },
    ],
  },
  {
    rulesets: ['osu', 'taiko', 'mania'],
    acronym: 'AS',
    settings: [
      { kind: 'double', key: 'initial_rate', label: 'Initial rate', default: 1, min: 0.5, max: 2, precision: 0.01, panelVisible: true, cite: 'OG/ModAdaptiveSpeed.cs:41-47' },
      { kind: 'bool', key: 'adjust_pitch', label: 'Adjust pitch', default: true, panelVisible: false, cite: 'OG/ModAdaptiveSpeed.cs:49-50' },
    ],
  },
  // ModEasyWithExtraLives 被 osu / catch / mania 的 EZ 继承；TaikoModEasy 直接继承 ModEasy，没有 Retries（TKO/TaikoModEasy.cs 全文无 SettingSource）。
  {
    rulesets: ['osu', 'catch', 'mania'],
    acronym: 'EZ',
    settings: [
      { kind: 'int', key: 'retries', label: 'Extra Lives', default: 2, min: 0, max: 10, precision: 1, panelVisible: true, cite: 'OG/ModEasyWithExtraLives.cs:19-24' },
    ],
  },
  // FL：ModFlashlight 的抽象属性在基类，各模式覆写默认与域。
  {
    rulesets: ['osu'],
    acronym: 'FL',
    settings: [
      { kind: 'double', key: 'follow_delay', label: 'Follow delay', default: 120, min: 120, max: 1200, precision: 120, panelVisible: true, cite: 'OSU/OsuModFlashlight.cs:24-32' },
      { kind: 'float', key: 'size_multiplier', label: 'Flashlight size', default: 1, min: 0.5, max: 2, precision: 0.1, panelVisible: true, cite: 'OG/ModFlashlight.cs:40 + OSU/OsuModFlashlight.cs:34-38' },
      { kind: 'bool', key: 'combo_based_size', label: 'Change size based on combo', default: true, panelVisible: true, cite: 'OG/ModFlashlight.cs:43 + OSU/OsuModFlashlight.cs:41' },
    ],
  },
  {
    rulesets: ['taiko'],
    acronym: 'FL',
    settings: [
      { kind: 'float', key: 'size_multiplier', label: 'Flashlight size', default: 1, min: 0.5, max: 1.5, precision: 0.1, panelVisible: true, cite: 'TKO/TaikoModFlashlight.cs:17-22' },
      { kind: 'bool', key: 'combo_based_size', label: 'Change size based on combo', default: true, panelVisible: true, cite: 'OG/ModFlashlight.cs:43 + TKO/TaikoModFlashlight.cs:24' },
    ],
  },
  {
    rulesets: ['catch'],
    acronym: 'FL',
    settings: [
      { kind: 'float', key: 'size_multiplier', label: 'Flashlight size', default: 1, min: 0.5, max: 1.5, precision: 0.1, panelVisible: true, cite: 'CTH/CatchModFlashlight.cs:16-21' },
      { kind: 'bool', key: 'combo_based_size', label: 'Change size based on combo', default: true, panelVisible: true, cite: 'OG/ModFlashlight.cs:43 + CTH/CatchModFlashlight.cs:23' },
    ],
  },
  {
    rulesets: ['mania'],
    acronym: 'FL',
    settings: [
      { kind: 'float', key: 'size_multiplier', label: 'Flashlight size', default: 1, min: 0.5, max: 3, precision: 0.1, panelVisible: true, cite: 'MAN/ManiaModFlashlight.cs:18-23' },
      { kind: 'bool', key: 'combo_based_size', label: 'Change size based on combo', default: false, panelVisible: true, cite: 'OG/ModFlashlight.cs:43 + MAN/ManiaModFlashlight.cs:25' },
    ],
  },
  // HD：只有 osu 的 OsuModHidden 有设置；taiko / catch / mania 的 HD 没有 SettingSource。
  {
    rulesets: ['osu'],
    acronym: 'HD',
    settings: [
      { kind: 'bool', key: 'only_fade_approach_circles', label: 'Only fade approach circles', default: false, panelVisible: true, cite: 'OSU/OsuModHidden.cs:23-24' },
    ],
  },
  // CO：只在 mania。枚举 CoverExpandDirection 的成员在 MAN/UI/PlayfieldCoveringWrapper.cs（不在 Mods/ 下）。
  {
    rulesets: ['mania'],
    acronym: 'CO',
    settings: [
      { kind: 'float', key: 'coverage', label: 'Coverage', default: 0.5, min: 0.2, max: 0.8, precision: 0.1, panelVisible: true, cite: 'MAN/ManiaModCover.cs:35-42' },
      {
        kind: 'enum',
        key: 'direction',
        label: 'Direction',
        default: 'alongScroll',
        members: [
          { value: 'alongScroll', official: 0 },
          { value: 'againstScroll', official: 1 },
        ],
        panelVisible: true,
        cite: 'MAN/ManiaModCover.cs:44-45 + MAN/UI/PlayfieldCoveringWrapper.cs:157-169',
      },
    ],
  },
  // AC：ModAccuracyChallenge 继承 ModFailCondition，所以 restart 在基类（OG/ModFailCondition.cs:16-17）。四模式都注册。
  {
    rulesets: FOUR_MODES,
    acronym: 'AC',
    settings: [
      { kind: 'double', key: 'minimum_accuracy', label: 'Minimum accuracy', default: 0.9, min: 0.6, max: 0.999, precision: 0.001, panelVisible: true, cite: 'OG/ModAccuracyChallenge.cs:54-62' },
      {
        kind: 'enum',
        key: 'accuracy_judge_mode',
        label: 'Accuracy mode',
        default: 'maximumAchievable',
        members: [
          { value: 'maximumAchievable', official: 0 },
          { value: 'standard', official: 1 },
        ],
        panelVisible: true,
        cite: 'OG/ModAccuracyChallenge.cs:64-65 + OG/ModAccuracyChallenge.cs:95-103',
      },
      { kind: 'bool', key: 'restart', label: 'Restart on fail', default: false, panelVisible: true, cite: 'OG/ModFailCondition.cs:16-17' },
    ],
  },
  // SD / PF：ModSuddenDeath、ModPerfect 都是 ModFailCondition 的子类，restart 在基类（OG/ModFailCondition.cs:16-17）；四模式的 DifficultyIncrease 都用 MultiMod 注册（XxxRuleset.cs）。
  // osu 的 SD 多 fail_on_slider_tail，mania 的 PF 多 require_perfect_hits；PF 的 restart 默认开，是 ModPerfect 构造里改的（OG/ModPerfect.cs:28）。
  {
    rulesets: ['osu'],
    acronym: 'SD',
    settings: [
      { kind: 'bool', key: 'fail_on_slider_tail', label: 'Also fail when missing a slider tail', default: false, panelVisible: true, cite: 'OSU/OsuModSuddenDeath.cs:22-23' },
      { kind: 'bool', key: 'restart', label: 'Restart on fail', default: false, panelVisible: true, cite: 'OG/ModFailCondition.cs:16-17 + OG/ModSuddenDeath.cs:14' },
    ],
  },
  {
    rulesets: ['taiko', 'catch', 'mania'],
    acronym: 'SD',
    settings: [
      { kind: 'bool', key: 'restart', label: 'Restart on fail', default: false, panelVisible: true, cite: 'OG/ModFailCondition.cs:16-17 + OG/ModSuddenDeath.cs:14' },
    ],
  },
  {
    rulesets: ['osu', 'taiko', 'catch'],
    acronym: 'PF',
    settings: [
      { kind: 'bool', key: 'restart', label: 'Restart on fail', default: true, panelVisible: true, cite: 'OG/ModFailCondition.cs:16-17 + OG/ModPerfect.cs:28' },
    ],
  },
  {
    rulesets: ['mania'],
    acronym: 'PF',
    settings: [
      { kind: 'bool', key: 'require_perfect_hits', label: 'Require perfect hits', default: false, panelVisible: true, cite: 'MAN/ManiaModPerfect.cs:14-15' },
      { kind: 'bool', key: 'restart', label: 'Restart on fail', default: true, panelVisible: true, cite: 'OG/ModFailCondition.cs:16-17 + OG/ModPerfect.cs:28' },
    ],
  },
  // MU：四模式子类都不覆写设置。mute_combo_count 的动态下限见 modSettings.ts（OG/ModMuted.cs:58）。
  {
    rulesets: FOUR_MODES,
    acronym: 'MU',
    settings: [
      { kind: 'bool', key: 'inverse_muting', label: 'Start muted', default: false, panelVisible: true, cite: 'OG/ModMuted.cs:40-41' },
      { kind: 'bool', key: 'enable_metronome', label: 'Enable metronome', default: true, panelVisible: true, cite: 'OG/ModMuted.cs:43-44' },
      { kind: 'int', key: 'mute_combo_count', label: 'Final volume at combo', default: 100, min: 0, max: 500, precision: 1, panelVisible: true, cite: 'OG/ModMuted.cs:46-51' },
      { kind: 'bool', key: 'affects_hit_sounds', label: 'Mute hit sounds', default: true, panelVisible: true, cite: 'OG/ModMuted.cs:53-54' },
    ],
  },
]
