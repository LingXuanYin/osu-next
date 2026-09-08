// 难度计算用到的纯数学工具函数，逐字对照 ppy/osu 的
// osu.Game/Rulesets/Difficulty/Utils/DiffUtils.cs（`git show pinned-b11b274d:<path>` 只读核对）。
// 另外补了两个官方放在别处、但难度计算直接依赖的小工具：
// - `lerp`：对齐 osu.Framework.Utils.Interpolation.Lerp / C# 11 的 `double.Lerp`，两者语义相同，
//   都是无 clamp 的 `a + (b - a) * t`（调用方在传入前自己 clamp）。
// - `degToRad`：对齐 C# `double.DegreesToRadians`。
//
// 本文件不含任何模式专属逻辑，四个模式的难度计算器（本票只做 osu!，其余三个见 13 号票）共享同一份。
//
// DiffUtils.Pow 在官方有一个 `Pow(double, int)` 重载，对 0..5 次幂改用连乘代替 Math.Pow 换取一点
// 性能，数值上（IEEE 754 语境下）两种算法结果可能相差最后一个比特——这个仓库的验收容差是 1e-5，
// 远大于那种差异，所以这里统一用 Math.pow，不复刻这个微优化。

/** sqrt(2)，与官方 DiffUtils.SQRT2 同值同精度。 */
export const SQRT2 = 1.4142135623730950

export function pow(x: number, exponent: number): number {
  return Math.pow(x, exponent)
}

export function bpmToMilliseconds(bpm: number, delimiter = 4): number {
  return 60000.0 / delimiter / bpm
}

export function millisecondsToBPM(ms: number, delimiter = 4): number {
  return 60000.0 / (ms * delimiter)
}

/** 对应 DiffUtils.Logistic(double exponent, double maxValue = 1)。 */
export function logistic(exponent: number, maxValue = 1): number {
  return maxValue / (1 + Math.exp(exponent))
}

/** 对应 DiffUtils.Logistic(double x, double midpointOffset, double multiplier, double maxValue = 1)。 */
export function logisticAt(x: number, midpointOffset: number, multiplier: number, maxValue = 1): number {
  return maxValue / (1 + Math.exp(multiplier * (midpointOffset - x)))
}

/** p-范数，对应 DiffUtils.Norm。 */
export function norm(p: number, ...values: number[]): number {
  let sum = 0
  for (const x of values) sum += pow(x, p)
  return pow(sum, 1.0 / p)
}

export function bellCurve(x: number, mean: number, width: number, multiplier = 1.0): number {
  return multiplier * Math.exp(Math.E * -(pow(x - mean, 2) / pow(width, 2)))
}

export function smoothstep(x: number, start: number, end: number): number {
  x = Math.min(1, Math.max(0, (x - start) / (end - start)))
  return x * x * (3.0 - 2.0 * x)
}

export function smootherstep(x: number, start: number, end: number): number {
  x = Math.min(1, Math.max(0, (x - start) / (end - start)))
  return x * x * x * (x * (6.0 * x - 15.0) + 10.0)
}

/** 无参数版本：x=0.5 处取峰值 1，两侧对称降到 0（对应 DiffUtils.SmoothstepBellCurve(double x)）。 */
export function smoothstepBellCurveUnit(x: number): number {
  x = 0.5 - Math.abs(x - 0.5)
  x = Math.min(1.0, Math.max(0.0, x * 2.0))
  return x * x * (3.0 - 2.0 * x)
}

export function reverseLerp(x: number, start: number, end: number): number {
  return Math.min(1, Math.max(0, (x - start) / (end - start)))
}

/** 对应 osu.Framework.Utils.Interpolation.Lerp / C# `double.Lerp`：无 clamp 的线性插值。 */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180
}
