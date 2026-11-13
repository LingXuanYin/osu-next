// 22i：Mods 浮层定制区（`src/screens/ModCustomisationPanel.svelte`）要渲染什么。纯数据，不碰 DOM。
//
// 官方出处（`pinned-b11b274d`）：
//   · 分组与顺序：`osu.Game/Overlays/Mods/ModCustomisationPanel.cs:174-189`——按 `SelectedMods` 的顺序（面板已经排好，不再 `AsOrdered`），
//     `CreateSettingsControls()` 非空的 mod 才有一组；组标题是 `Mod.Name`（`ModCustomisationSection.cs:56`）。
//   · 组内顺序：`SettingSourceAttribute.cs` 的 `GetOrderedSettingsSourceProperties`，有 `OrderPosition` 的排前；本仓规则表的声明顺序已经是官方实际顺序
//     （第一阶段用官方代码反射核过，`modSettingRules.ts` 头注释）。
//   · 本仓只露出 `panelVisible` 的项（票面红线：面板不得出现没有消费方读的设置）。
//   · 数值文字：滑块的提示文字 `OsuSliderBar.cs:86` → `NumberFormattingExtensions.cs:23-42`（最多 5 位小数，去掉尾随 0，N{位数}；百分比 `0.{位数−2 个 0}%`）；
//     速率类 `MultiplierSettingsSlider.cs:21` 尾加 "x"；AC 的最低准确率是 `SettingsPercentageSlider`（`ModAccuracyChallenge.cs:54,106`）；
//     MU 的连击数是 `MuteComboSlider`，0 显示 "always muted"（`ModMuted.cs:46,117-120`）。
//   · 枚举选项文字：`[Description]` / `LocalisableDescription`，见 `enumOptionLabel`。

import type { RulesetId } from '../beatmap/types.ts'
import type { ModType } from './catalogue.ts'
import { settingRulesFor } from './modSettings.ts'
import type { DifficultySettingRule, NumberSettingRule, SettingRule } from './modSettingRules.ts'

/** 面板上的 mod（目录条目里定制区要用的三个字段）。 */
export interface PanelModInfo {
  readonly acronym: string
  readonly name: string
  readonly type: ModType
}

export interface CustomisationSection extends PanelModInfo {
  /** 露出的设置项，按官方顺序。 */
  readonly settings: readonly SettingRule[]
}

/** 定制区的分组：`selected` 的顺序，只留有露出设置项的 mod。名字与类型从 `panelMods`（当前模式的面板目录）取；查不到的不出组。 */
export function customisationSections(mode: RulesetId, selected: readonly string[], panelMods: readonly PanelModInfo[]): CustomisationSection[] {
  const out: CustomisationSection[] = []
  for (const acronym of selected) {
    const mod = panelMods.find((m) => m.acronym === acronym)
    const settings = settingRulesFor(mode, acronym).filter((rule) => rule.panelVisible)
    if (mod === undefined || settings.length === 0) continue
    out.push({ acronym, name: mod.name, type: mod.type, settings })
  }
  return out
}

const MULTIPLIER_SLIDERS = new Set(['DT.speed_change', 'NC.speed_change', 'HT.speed_change', 'DC.speed_change', 'WU.initial_rate', 'WU.final_rate', 'WD.initial_rate', 'WD.final_rate', 'AS.initial_rate'])
const PERCENTAGE_SLIDERS = new Set(['AC.minimum_accuracy'])
const MAX_DECIMAL_DIGITS = 5 // OsuSliderBar.cs:33

/** 去掉尾随 0 之后的小数位数（`NumberFormattingExtensions.Normalise` + `FormatUtils.FindPrecision`）。 */
function significantDecimals(value: number): number {
  const text = Number(value.toFixed(MAX_DECIMAL_DIGITS)).toString()
  const dot = text.indexOf('.')
  return dot < 0 ? 0 : text.length - dot - 1
}

/** 数值设置在控件旁显示的文字（官方是滑块的提示文字）。22f：DA 的 `DifficultyBindable` 项也是普通滑块（没有 x 后缀、不是百分比）。 */
export function formatSettingValue(acronym: string, rule: NumberSettingRule | DifficultySettingRule, value: number): string {
  const id = `${acronym}.${rule.key}`
  if (id === 'MU.mute_combo_count' && value === 0) return 'always muted'
  const digits = significantDecimals(value)
  if (PERCENTAGE_SLIDERS.has(id)) {
    const percentDigits = Math.max(0, digits - 2)
    return `${(value * 100).toFixed(percentDigits)}%`
  }
  const text = value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return MULTIPLIER_SLIDERS.has(id) ? `${text}x` : text
}

const ENUM_LABELS: Readonly<Record<string, string>> = {
  alongScroll: 'Along scroll', // osu.Game.Rulesets.Mania/UI/PlayfieldCoveringWrapper.cs:162
  againstScroll: 'Against scroll', // :168
  maximumAchievable: 'Maximum achievable', // ModAccuracyChallenge.cs:97 → GameplayAccuracyCounterStrings.cs:30
  standard: 'Standard', // ModAccuracyChallenge.cs:100 → GameplayAccuracyCounterStrings.cs:25
  // 22f：`OsuModMirror.MirrorType`（`OsuModMirror.cs:48-53`）的成员没有 `[Description]`，官方取成员名。
  horizontal: 'Horizontal',
  vertical: 'Vertical',
  both: 'Both',
}

/** 枚举成员（规则表里的内部名）在下拉框里显示的文字。 */
export function enumOptionLabel(value: string): string {
  const label = ENUM_LABELS[value]
  if (label === undefined) throw new Error(`No label registered for enum member ${value}`)
  return label
}

/** 选中的谱面自己的四个难度值（未施加任何 mod）：DA 的控件在设置为空时显示它们（官方 `ModDifficultyAdjust.ReadFromDifficulty`）。 */
export interface PanelBeatmapDifficulty {
  readonly circleSize: number
  readonly approachRate: number
  readonly overallDifficulty: number
  readonly hpDrainRate: number
}

/**
 * DA 的一项在控件上显示的值：设了值就是它；空时是谱面自己的值（官方 `DifficultyBindable.ReadCurrentFromDifficulty`，`readFrom` 指哪一项，
 * `TaikoModDifficultyAdjust.cs:19` 的 Scroll Speed 是 `_ => 1`，规则表里是 `null`）。没有选中的谱面时退到 0（面板可以在没有选歌时打开）。
 */
export function shownDifficultyValue(rule: DifficultySettingRule, value: number | null, beatmap: PanelBeatmapDifficulty | null): number {
  if (value !== null) return value
  if (rule.readFrom === null) return 1
  return beatmap === null ? 0 : beatmap[rule.readFrom]
}

/**
 * 种子框的输入（官方 `SettingsNumberBox.NumberControl`，`SettingsNumberBox.cs:36-52`、`:70`）：框里只收数字（`CanAddCharacter => IsAsciiDigit`）；
 * 空文本是空；`int.TryParse` 成功是该整数；溢出时官方让框报错并恢复原值，这里返回 `undefined` 表示拒绝（调用方保留原值）。
 */
export function parseSeedText(text: string): number | null | undefined {
  if (text === '') return null
  if (!/^[0-9]+$/.test(text)) return undefined
  const value = Number(text)
  return value <= 2147483647 ? value : undefined
}

/** 官方 `Mod.RequiresConfiguration`（`Mod.cs:114`，默认 false）：只有 DA 覆写为 true（`ModDifficultyAdjust.cs:28`；`ModAccuracyChallenge.cs:35` 明写 false）。 */
const REQUIRES_CONFIGURATION: ReadonlySet<string> = new Set(['DA'])

/**
 * 官方 `ModPanel.Select()`（用户点 mod 卡）把 `PendingConfiguration` 置成该 mod 的 `RequiresConfiguration`（`ModPanel.cs:79-83`），`Deselect()` 清掉（`:86-90`）；
 * `ModSelectOverlay.updateCustomisation`（`ModSelectOverlay.cs:380-405`）见到有待配置的 mod 就把定制区展开成 `ExpandedByMod`。预设走 `ModPresetPanel.Select()`
 * （`ModPresetPanel.cs:91-101`）直接改 `SelectedMods`，不置待配置，所以应用带 DA 的预设不展开。
 *
 * 这里：`picked` 是用户点选过的 mod（点卡、热键），`next` 里有 `previous` 没有、点选过、且要配置的 mod ⇒ 展开。点掉的（`next` 里没有）与预设带入的（不在 `picked` 里）都不算。
 */
export function addedModsRequiringConfiguration(previous: readonly string[], next: readonly string[], picked: ReadonlySet<string>): boolean {
  return next.some((acronym) => REQUIRES_CONFIGURATION.has(acronym) && picked.has(acronym) && !previous.includes(acronym))
}
