// 官方 `osu.Game/Utils/FormatUtils.cs`（`pinned-b11b274d`）里与成绩显示相关的三个函数的移植。
// 一件事只在这里写全：成绩卡、结算页、游玩 HUD 的准确率都走 `formatAccuracy`，名次缩写走 `formatRank`。
// （`FormatStarRating` 在 `src/screens/songSelectStarRating.ts` 的 `formatStarRating`；它现在直接调用本文件的
// `floorToDecimalDigits(stars, 2)`，不再有自己的 1e-9 容差，两处取整是同一份函数（ticket 43t，2026-10-15）。）
//
// 逐位复现官方的浮点行为，**不加容差**：`FloorToDecimalDigits` 就是 `Math.Floor(value * 10^d) / 10^d`
// （`FormatUtils.cs:16-20`），C# 与 JS 的 double 乘法逐位相同，所以同一个 accuracy 在两边会落在同一个整数上
// ——包括官方自己的那点浮点尾巴（例如 0.57 × 10000 = 5699.999999999999，官方同样显示 56.99%）。

/** `FormatUtils.FloorToDecimalDigits`（`:16-20`）。 */
export function floorToDecimalDigits(value: number, digits: number): number {
  const base10 = Math.pow(10, digits)
  return Math.floor(value * base10) / base10
}

/**
 * `FormatUtils.FormatAccuracy`（`:22-34`）：`accuracy.FloorToDecimalDigits(4).ToLocalisableString("0.00%")`。
 * 向下取整到 4 位小数（即百分比的两位），**永不进位**：89.99999% 不能显示成 90%，因为评级门槛在整数百分比上，
 * 显示 90% 却是低一档的评级会让人困惑（官方注释原话）。
 */
export function formatAccuracy(accuracy: number): string {
  return `${(floorToDecimalDigits(accuracy, 4) * 100).toFixed(2)}%`
}

/** .NET `Math.Round(double, int)`（默认 `MidpointRounding.ToEven`）：先乘 10^d、舍入到偶数、再除回去。 */
function roundHalfEven(value: number, digits: number): number {
  const power10 = Math.pow(10, digits)
  const scaled = value * power10
  const floor = Math.floor(scaled)
  const diff = scaled - floor
  let rounded: number
  if (diff < 0.5) rounded = floor
  else if (diff > 0.5) rounded = floor + 1
  else rounded = floor % 2 === 0 ? floor : floor + 1
  return rounded / power10
}

const METRIC_SYMBOLS = ['k', 'M', 'G', 'T', 'P', 'E', 'Z', 'Y'] as const

/**
 * `FormatUtils.FormatRank`（`:36-40`）：`rank.ToMetric(decimals: rank < 10_000 ? 1 : 0)`。
 * `ToMetric` 是 Humanizer 2.14.1（`osu.Game.csproj:28` 钉的版本）的 `MetricNumeralExtensions`：
 *   - `input == 0` 返回 `"0"`；
 *   - 指数 `floor(log10(|x|) / 3)`；指数为 0（< 1000）时 `Math.Round(x, decimals).ToString()`；
 *   - 否则 `Math.Round(x · 1000^-e, decimals)` 以 `G15` 输出，再接符号 `k / M / G …`。
 * 舍入是**银行家舍入**（ToEven），所以 1250 → `1.2k`，1350 → `1.4k`；999999 → `1000k`（官方就是这样，不修）。
 */
export function formatRank(rank: number): string {
  if (rank === 0) return '0'
  const decimals = rank < 10_000 ? 1 : 0
  const exponent = Math.floor(Math.log10(Math.abs(rank)) / 3)
  if (exponent === 0) return String(roundHalfEven(rank, decimals))
  const symbol = METRIC_SYMBOLS[exponent - 1]
  if (symbol === undefined) return String(rank)
  const number = roundHalfEven(rank * Math.pow(1000, -exponent), decimals)
  return `${Number(number.toPrecision(15))}${symbol}`
}
