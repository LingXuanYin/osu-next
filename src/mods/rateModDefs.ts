// 23 号票：Wind Up / Wind Down / Adaptive Speed 的 mod 目录数据——**提案，不是接线**。
//
// 本文件不修改 `catalogue.ts`（票面文件所有权明令"不要改 22 号票已有的 catalogue.ts 的既有
// 行为，需要扩就在报告里说"）。这里给出的是 leader 把这三个 mod 合并进 `CORE_MODS`/
// `EXCLUSION_GROUPS` 时可以直接抄的数据，形状复用 `catalogue.ts` 已经定义的 `CoreModDef`/
// `ModType`，不新造一套类型。
//
// 出处（`git show pinned-b11b274d:<path>` 逐字核对）：
//   - `osu.Game/Rulesets/Mods/ModWindUp.cs`：acronym "WU"，Name "Wind Up"，InitialRate 默认 1
//     范围 [0.5,1.99]，FinalRate 默认 1.5 范围 [0.51,2]，AdjustPitch 默认 true
//   - `osu.Game/Rulesets/Mods/ModWindDown.cs`：acronym "WD"，Name "Wind Down"，InitialRate 默认 1
//     范围 [0.51,2]，FinalRate 默认 0.75 范围 [0.5,1.99]，AdjustPitch 默认 true
//   - `osu.Game/Rulesets/Mods/ModAdaptiveSpeed.cs`：acronym "AS"，Name "Adaptive Speed"，
//     Type 显式覆盖成 `ModType.Fun`；InitialRate 默认 1 范围 [0.5,2]，AdjustPitch 默认 true；
//     **catch 官方没有注册这个 mod**（05 号草稿 §1 已核实）——`appliesTo` 只有 osu!/taiko/mania。
//   - `ModTimeRamp.cs`（WU/WD 的公共基类）没有覆盖 `Type`，沿用 `Mod.Type` 默认值 `ModType.Fun`。
//   - `ModRateAdjust.IncompatibleMods`：`[ModTimeRamp, ModAdaptiveSpeed, ModRateAdjust]`；
//     `ModTimeRamp.IncompatibleMods`：`[ModRateAdjust, ModAdaptiveSpeed]`（`ModWindUp`/
//     `ModWindDown` 各自再手动追加对方）；`ModAdaptiveSpeed.IncompatibleMods`：
//     `[ModRateAdjust, ModTimeRamp, ModAutoplay]`——三者本质是"变速类两两互斥，且都与
//     `ModAutoplay` 互斥"（本项目没有 Autoplay，这条本文件不需要登记）。合起来就是
//     `catalogue.ts` 现有的速率整簇互斥组（`['DT','HT','NC','DC']`）需要扩成
//     `['DT','HT','NC','DC','WU','WD','AS']` 这一整簇——不是新增一个独立的组。
//   - `ClassicModHotkeyHandler.mod_type_lookup`：WU/WD/AS 均不在表中 ⇒ `classicHotkey: null`。
//
// **`AdjustPitch` 对 WU / WD / AS 故意不当作「可配置项」露出**：DT / HT 的 `adjust_pitch` 自 23c 起落地了真正的时间伸缩（`src/mods/pitchPreservation.ts`、
// `trackTempoOf`），可以露出；WU / WD / AS 的时间伸缩要沿变速曲线做，预渲染只能伸缩一个固定倍数，没有做——这个开关若被渲染成「可以勾选」的控件，
// 等于给玩家一个勾了也没用的选项（CLAUDE.md 对「可选却完全无效」的禁令同样适用于 mod 内部的 setting），所以它们的 `panelVisible` 为 false（`modSettingRules.ts`）。

import type { CoreModDef } from './catalogue.ts'

export interface RateRange {
  readonly min: number
  readonly default: number
  readonly max: number
}

export interface TimeRampModDef extends CoreModDef {
  readonly initialRate: RateRange
  readonly finalRate: RateRange
}

export interface AdaptiveSpeedModDef extends CoreModDef {
  readonly initialRate: RateRange
}

export const WIND_UP_DEF: TimeRampModDef = {
  acronym: 'WU',
  name: 'Wind Up',
  type: 'Fun',
  classicHotkey: null,
  initialRate: { min: 0.5, default: 1, max: 1.99 },
  finalRate: { min: 0.51, default: 1.5, max: 2 },
}

export const WIND_DOWN_DEF: TimeRampModDef = {
  acronym: 'WD',
  name: 'Wind Down',
  type: 'Fun',
  classicHotkey: null,
  initialRate: { min: 0.51, default: 1, max: 2 },
  finalRate: { min: 0.5, default: 0.75, max: 1.99 },
}

/** catch 官方没有注册 `ModAdaptiveSpeed`——调用方（面板的 `coreModsForRuleset` 等价物）不应该
 *  对 catch 暴露这个 acronym。 */
export const ADAPTIVE_SPEED_DEF: AdaptiveSpeedModDef = {
  acronym: 'AS',
  name: 'Adaptive Speed',
  type: 'Fun',
  classicHotkey: null,
  initialRate: { min: 0.5, default: 1, max: 2 },
}

export const ADAPTIVE_SPEED_APPLIES_TO = ['osu', 'taiko', 'mania'] as const

/** 扩展后的速率整簇互斥组——`catalogue.ts` 现有的 `['DT','HT','NC','DC']` 需要扩成这一整簇，
 *  不是新增一个独立的组（见文件头 `IncompatibleMods` 出处）。 */
export const EXPANDED_RATE_EXCLUSION_GROUP: readonly string[] = ['DT', 'HT', 'NC', 'DC', 'WU', 'WD', 'AS']
