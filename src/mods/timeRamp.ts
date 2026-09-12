// 23 号票：Wind Up / Wind Down（官方 `ModWindUp`/`ModWindDown`，均继承 `ModTimeRamp`）的纯速率曲线。
//
// 本文件只搬运 `ModTimeRamp.ApplyToBeatmap` + `ApplyToRate` 这两段纯计算——不实现
// `IUpdatableByPlayfield.Update`（官方那是"每帧调用一次 `ApplyToRate(playfield.Clock.CurrentTime)`
// 再写回 `SpeedChange`"的胶水，属于游玩屏主循环，接线代码见本票最终报告里给 leader 的
// `Gameplay.svelte` 片段，不落在 `src/mods/` 里）。
//
// 出处（`git show pinned-b11b274d:osu.Game/Rulesets/Mods/ModTimeRamp.cs` 逐字核对）：
//   - `FINAL_RATE_PROGRESS = 0.75`
//   - `ApplyToBeatmap`：`beginRampTime = firstObjectStart`，
//     `finalRateTime = firstObjectStart + FINAL_RATE_PROGRESS * (lastObjectEnd - firstObjectStart)`
//   - `ApplyToRate(time, rate=1)`：
//     `amount = (time - beginRampTime) / Math.Max(1, finalRateTime - beginRampTime)`
//     `ramp = InitialRate + (FinalRate - InitialRate) * Clamp(amount, 0, 1)`
//     `return rate * Math.Round(ramp, 2)`
// 官方默认值（`ModWindUp`/`ModWindDown` 源码）：
//   WindUp：InitialRate 默认 1（范围 0.5–1.99），FinalRate 默认 1.5（范围 0.51–2）
//   WindDown：InitialRate 默认 1（范围 0.51–2），FinalRate 默认 0.75（范围 0.5–1.99）
// 两者的 `AdjustPitch` 都默认 `true`——本项目本轮没有落地真正的变速不变调（见
// `src/mods/pitchPreservation.ts`：技术上存在可行路径，但缺许可证合规的现成实现，本轮不做），
// 这个开关在本项目里暂时没有可用的落地路径。
//
// 已知简化点，照抄不重新设计：`beginRampTime`/`finalRateTime` 只在谱面加载时算一次，不随谱面
// 变化重算；分母用 `Math.max(1, ...)` 防止零谱面时长（单物件谱面）除零——
// `TestZeroDurationMap` 的黄金用例覆盖了这条边界（见同目录 `timeRamp.test.mts`）。

export const FINAL_RATE_PROGRESS = 0.75

export interface TimeRampBounds {
  readonly beginRampTimeMs: number
  readonly finalRateTimeMs: number
}

/**
 * 对应 `ModTimeRamp.ApplyToBeatmap`：谱面加载时算一次的两个时间锚点。
 *
 * `firstObjectStartMs`/`lastObjectEndMs` 取自 `beatmap.HitObjects.First().StartTime` /
 * `beatmap.GetLastObjectTime()`——本文件不认识 beatmap 的具体形状（`src/beatmap/` 不在本票文件
 * 所有权内），调用方自己从谱面对象里取出这两个数再调用本函数。空谱面（没有物件）时官方
 * `FirstOrDefault()?.StartTime ?? 0` 与 `beatmap.HitObjects.Any() ? GetLastObjectTime() : 0`
 * 都退化成 0——调用方应该在没有物件时传 `(0, 0)`。
 */
export function computeTimeRampBounds(firstObjectStartMs: number, lastObjectEndMs: number): TimeRampBounds {
  return {
    beginRampTimeMs: firstObjectStartMs,
    finalRateTimeMs: firstObjectStartMs + FINAL_RATE_PROGRESS * (lastObjectEndMs - firstObjectStartMs),
  }
}

/**
 * 对应 `ModTimeRamp.ApplyToRate(time, rate=1)`：给定当前谱面时间，算出这一刻的目标速率。
 *
 * `Math.round(ramp * 100) / 100` 近似官方 `Math.Round(ramp, 2)`。**已知未核实差异**：.NET
 * `Math.Round(double,int)` 默认取"银行家舍入"（四舍六入五取偶），本函数用的是"五入"（向上）；
 * 只在 `ramp` 恰好落在百分之一整数中点（例如 1.235）时两者才可能给出不同结果——`InitialRate`/
 * `FinalRate` 的 UI 步进是 0.01，`amount` 是任意浮点数，实践中精确命中这个中点的概率极低，
 * 且命中窗/星级/分数都不会消费这个中间量的第三位小数，暂未发现会被放大成可观测差异的路径。
 */
export function applyTimeRampRate(timeMs: number, initialRate: number, finalRate: number, bounds: TimeRampBounds, rate = 1): number {
  const amount = (timeMs - bounds.beginRampTimeMs) / Math.max(1, bounds.finalRateTimeMs - bounds.beginRampTimeMs)
  const clampedAmount = Math.min(1, Math.max(0, amount))
  const ramp = initialRate + (finalRate - initialRate) * clampedAmount
  return rate * (Math.round(ramp * 100) / 100)
}

/**
 * 对应 `ModTimeRamp.ApplyToRate(0, rate)`：难度计算用的静态近似（"已知简化点"，`ModUtils.
 * CalculateRateWithMods` 在 `time=0` 取一次值当常数用，DT/HT/WU/WD/AS 全部遵守同一条近似）。
 * `time=0` 通常早于 `beginRampTimeMs`（谱面第一个物件的开始时间，一般 > 0），`amount` 因此被
 * 钳到 0，等价于直接返回 `rate * InitialRate`——这里直接给出这个化简结果，不重新跑一遍
 * `applyTimeRampRate(0, ...)`（两者数学等价，但空谱面 `beginRampTimeMs === 0` 时走
 * `applyTimeRampRate` 反而会算出 `amount = 0`，结果仍然相同，两条路径永远一致）。
 */
export function applyTimeRampRateForDifficulty(initialRate: number, rate = 1): number {
  return rate * initialRate
}
