// 难度计算需要的唯一 mod 效果：变速类 mod 对 `clockRate` 的影响。
// 对齐官方 `osu.Game.Utils.ModUtils.CalculateRateWithMods`（`rate = mod.ApplyToRate(0, rate)`
// 对每个 `IApplicableToRate` mod 累乘，取 `time=0` 处的静态值——官方源码注释自陈这是已知简化，
// 动态变速没有更精细的官方算法可抄，见 14 号票草稿 §2.4）。
//
// **范围边界**：CS/AR/OD/HP 的 HR/EZ/DA 标量变换（`IApplicableToDifficulty`）不在本文件——那三个 mod
// 只影响 `BeatmapDifficulty`，不影响 `clockRate`，且官方源码里能改写 `BeatmapDifficulty` 的 mod 类型全仓
// 只有 `ModDifficultyAdjust`/`ModEasy`/`ModHardRock` 三个（14 号票草稿 §2.4 已核实），速率类 mod 一个都
// 不在其中。22c 号票起，四个难度计算器在内部施加 HR/EZ，公式只在 `src/mods/applyModsToBeatmap.ts`
// 一处（与游玩共用，spec 450），见各 `calculator.ts` 头注释。
//
// 22i：速率读选中集合里的设置值（`settings`，缺省或没有条目时取规则表默认，见 `src/mods/modSettingRules.ts`）。
// 各 mod 的 `ApplyToRate(0, rate)`（`git show pinned-b11b274d:<path>`）：
//   DT / NC / HT / DC：`rate * SpeedChange.Value`（`osu.Game/Rulesets/Mods/ModRateAdjust.cs`）；
//   WU / WD：`rate * Math.Round(ramp, 2)`，time 0 处 amount 夹到 0，ramp = InitialRate（`ModTimeRamp.cs:91-98`）；
//     InitialRate 的精度就是 0.01（规则表），取整不改变它；
//     推断：前提是谱面第一个物件不早于 0 ms（`beginRampTime` = 第一个物件的时间，`ModTimeRamp.cs:72-79`）；更早的谱面官方会取到
//     ramp 上的一点，本仓仍取 InitialRate；
//   AS：`rate * InitialRate.Value`（`ModAdaptiveSpeed.cs:160`）。
// 这七个 mod 的设置项在各模式相同（规则表里各只有一条，AS 不在 catch），所以按 osu 的规则取默认值。

import { numberSettingOfSelected, type SelectedModSettings } from '../mods/modSettings.ts'

/** 速率 = 该 mod 的哪个设置项。 */
const RATE_SETTING_KEY: Readonly<Record<string, string>> = {
  DT: 'speed_change',
  NC: 'speed_change',
  HT: 'speed_change',
  DC: 'speed_change',
  WU: 'initial_rate',
  WD: 'initial_rate',
  AS: 'initial_rate',
}

/**
 * 对齐 `ModUtils.CalculateRateWithMods`：从 1 开始，对每个可识别的变速 mod 累乘。
 * 未识别的 acronym（含 HR/EZ/DA 等不影响速率的 mod）原样忽略，不抛错——`filterModsForMode`
 * 那层的护栏由调用方（各模式 ruleset/registry）负责，不是本函数的职责。
 */
export function clockRateForMods(mods: readonly string[] | undefined, settings?: SelectedModSettings): number {
  let rate = 1
  if (!mods) return rate
  for (const acronym of mods) {
    const key = RATE_SETTING_KEY[acronym]
    if (key === undefined) continue
    rate *= numberSettingOfSelected('osu', settings, acronym, key)
  }
  return rate
}
