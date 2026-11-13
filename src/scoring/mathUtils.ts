// 计分/HP 核心共用的数值小工具。
//
// `roundHalfToEven` 对应 C# `Math.Round(double)` 的默认舍入方式（MidpointRounding.ToEven，
// 银行家舍入），JS 内置 `Math.round` 是"总是向正无穷取整"（.5 恒进位），两者在精确落在 .5 的
// 边界上会差 1。`ScoreProcessor.updateScore()` 里的 `(long)Math.Round(...)` 对总分做了两次这样的
// 取整（一次算 TotalScoreWithoutMods，一次再乘 mod 倍率后重算 TotalScore），任何奇数分乘 0.5
// 类倍率（NF/EZ 等）都可能落在这个边界上，必须逐字复刻。

export function roundHalfToEven(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  // 恰好落在 .5：舍入到偶数。
  return floor % 2 === 0 ? floor : floor + 1;
}

/** 等价 C# `Math.Clamp`：先夹下限、再夹上限。 */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** 夹到 [0, 1]，NaN 当 0。界面动画的进度、透明度共用这一份。 */
export function clamp01(value: number): number {
  if (!(value > 0)) return 0;
  return value > 1 ? 1 : value;
}

/** 以 4 为底的对数，四模式连击分公式共用（`Math.Log(x, 4)`）。 */
export function log4(value: number): number {
  return Math.log(value) / Math.log(4);
}
