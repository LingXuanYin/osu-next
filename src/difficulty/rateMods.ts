// 难度计算需要的唯一 mod 效果：变速类 mod 对 `clockRate` 的影响。
// 对齐官方 `osu.Game.Utils.ModUtils.CalculateRateWithMods`（`rate = mod.ApplyToRate(0, rate)`
// 对每个 `IApplicableToRate` mod 累乘，取 `time=0` 处的静态值——官方源码注释自陈这是已知简化，
// 动态变速没有更精细的官方算法可抄，见 14 号票草稿 §2.4）。
//
// **范围边界**：CS/AR/OD/HP 的 HR/EZ/DA 标量变换（`IApplicableToDifficulty`）不在本文件、也不在
// 12 号票范围内——那三个 mod 只影响 `BeatmapDifficulty`，不影响 `clockRate`，且官方源码里能改写
// `BeatmapDifficulty` 的 mod 类型全仓只有 `ModDifficultyAdjust`/`ModEasy`/`ModHardRock` 三个
// （14 号票草稿 §2.4 已核实），速率类 mod 一个都不在其中。HR/EZ/DA 的具体标量公式属于 22/23/24
// 号票（mod 区域）的范围，本文件不实现、也不需要实现——12 号票要求的 golden 用例（nomod、DT 变体、
// TestTimedExtended）都不涉及它们。
//
// 官方 `OsuModDoubleTime`/`OsuModNightcore` 的速率可通过 `SpeedChange` 设置调整，默认 1.5；
// `OsuModHalfTime`/`OsuModDaycore` 同理默认 0.75。本仓库目前没有 mod 面板/可调速率设置（22/23 号
// 票的范围），这里只实现固定默认值这一档——足以覆盖本票要求的 golden 用例；23 号票接入可调速率时，
// 应当替换掉这里的固定映射表，而不是叠加一层新的换算。

const RATE_MOD_MULTIPLIER: Readonly<Record<string, number>> = {
  DT: 1.5,
  NC: 1.5,
  HT: 0.75,
  DC: 0.75,
}

/**
 * 对齐 `ModUtils.CalculateRateWithMods`：从 1 开始，对每个可识别的变速 mod 累乘。
 * 未识别的 acronym（含 HR/EZ/DA 等不影响速率的 mod）原样忽略，不抛错——`filterModsForMode`
 * 那层的护栏由调用方（各模式 ruleset/registry）负责，不是本函数的职责。
 */
export function clockRateForMods(mods: readonly string[] | undefined): number {
  let rate = 1
  if (!mods) return rate
  for (const acronym of mods) {
    const multiplier = RATE_MOD_MULTIPLIER[acronym]
    if (multiplier !== undefined) rate *= multiplier
  }
  return rate
}
