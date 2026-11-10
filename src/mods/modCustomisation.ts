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
import type { NumberSettingRule, SettingRule } from './modSettingRules.ts'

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

/** 数值设置在控件旁显示的文字（官方是滑块的提示文字）。 */
export function formatSettingValue(acronym: string, rule: NumberSettingRule, value: number): string {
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
}

/** 枚举成员（规则表里的内部名）在下拉框里显示的文字。 */
export function enumOptionLabel(value: string): string {
  const label = ENUM_LABELS[value]
  if (label === undefined) throw new Error(`没有登记枚举成员 ${value} 的文字`)
  return label
}
