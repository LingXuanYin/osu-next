// mania 滚动速度（设置项「滚动速度」，1.0–40.0）的换算、落值与热键调速。纯函数，不 import Pixi。
//
// 官方依据（pinned-b11b274d，参照树只读）：
//   - 设置域与精度：osu.Game.Rulesets.Mania/Configuration/ManiaRulesetConfigManager.cs:24
//     `SetDefault(ScrollSpeed, 8.0, 1.0, 40.0, 0.1)`：默认 8，域 [1, 40]，精度 0.1。
//     精度经 osu.Framework/Configuration/ConfigManager.cs:106、:137 `bindable.Precision = precision` 落到 BindableNumber。
//   - 落值：osu.Framework/Bindables/BindableNumber.cs:75-86 `setValue`：先 `T.Clamp(value, MinValue, MaxValue)`，
//     再在 decimal 上 `Math.Round(x / Precision) * Precision`。`Math.Round` 不带 MidpointRounding 参数时取偶（.NET 标准库行为，
//     参照树外，记为外部事实）。结论：四舍五入、中点取偶，先夹后取整。
//   - 目标跨度：osu.Game.Rulesets.Mania/UI/DrawableManiaRuleset.cs:43（MAX_TIME_RANGE = 11485）、:183（ComputeScrollTime = 11485 / 速度）。
//   - 实际跨度：同文件 :167-176 `updateTimeRange`：TimeRange = 目标 × 倍速 × (768 − hitPosition) / (768 − DEFAULT_HIT_POSITION)。
//     本仓把分子换成「实际滚动长度」参数（票面裁定 2：本仓舞台顶上留了 60，滚动长度不等于 768 − 判定线位置）。
//     分母 768 − 124.8，其中 124.8 = (480 − 402) × POSITION_SCALE_FACTOR（1.6f）：
//     osu.Game/Skinning/LegacyManiaSkinConfiguration.cs:17、:24。
//   - 夹取 [1, 11485]：同文件 :74-75（TimeRange.MinValue = 1，MaxValue = MAX_TIME_RANGE）。
//   - 热键：同文件 :139 `AdjustScrollSpeed(int amount) => configScrollSpeed.Value += amount`，步长 ±1。
//     写回的是设置值，经 setter 走夹取与落值。

/** 官方 `DrawableManiaRuleset.MAX_TIME_RANGE`（DrawableManiaRuleset.cs:43）。 */
export const MAX_TIME_RANGE_MS = 11485

/** 官方 `TimeRange.MinValue = 1`（DrawableManiaRuleset.cs:74）。 */
export const MIN_TIME_RANGE_MS = 1

/** 官方设置域 `SetDefault(ScrollSpeed, 8.0, 1.0, 40.0, 0.1)`（ManiaRulesetConfigManager.cs:24）。 */
export const SCROLL_SPEED_DEFAULT = 8
export const SCROLL_SPEED_MIN = 1
export const SCROLL_SPEED_MAX = 40
export const SCROLL_SPEED_PRECISION = 0.1

/** `768 − DEFAULT_HIT_POSITION`，`DEFAULT_HIT_POSITION = (480 − 402) × 1.6`（LegacyManiaSkinConfiguration.cs:24）。
 *  官方是 float 运算（1.6f），这里是 double：相对差约 3e-9，远低于一毫秒的任何判据。 */
const LENGTH_TO_DEFAULT_HIT_POSITION = 768 - (480 - 402) * 1.6

/**
 * 速度 → 目标跨度（毫秒）。官方 `DrawableManiaRuleset.ComputeScrollTime`（DrawableManiaRuleset.cs:183）。
 */
export function targetTimeRangeMs(speed: number): number {
  return MAX_TIME_RANGE_MS / speed
}

/**
 * 速度 → 实际跨度（毫秒），即渲染器里 TimeRange 的值。
 *
 * - `rate` = 倍速，官方是 `AggregateTempo × AggregateFrequency`（DrawableManiaRuleset.cs:175）；
 *   RateAdjustModHelper 只会设置其中一个，乘积即速率。
 * - `scrollLength` = 本仓渲染器当前几何的滚动长度（逻辑单位，现在是 558）。票面裁定 2 要它做分子，不写死。
 * - 结果夹到 [1, 11485]（DrawableManiaRuleset.cs:74-75）。
 *
 * 手算（速度 8、倍速 1、滚动长度 558）：1435.625 × 558 / 643.2 = 801078.75 / 643.2 ≈ 1245.4582556 ms。
 */
export function actualTimeRangeMs(args: { speed: number; rate: number; scrollLength: number }): number {
  const raw = (targetTimeRangeMs(args.speed) * args.rate * args.scrollLength) / LENGTH_TO_DEFAULT_HIT_POSITION
  return Math.min(MAX_TIME_RANGE_MS, Math.max(MIN_TIME_RANGE_MS, raw))
}

/** 精度 0.1 对应的整数格数：一个单位内 10 格。 */
const STEPS_PER_UNIT = Math.round(1 / SCROLL_SPEED_PRECISION)

/**
 * 把速度夹到 [1, 40] 并按 0.1 落值，中点取偶（见文件头 BindableNumber 依据）。
 *
 * 实现：q = 夹取后的值 × 10，q 的小数部分恰为 0.5 时取偶，其余四舍五入。
 * 十分位中点（如 1.25、1.35）乘 10 是精确的（已穷举 1.05–39.95 核过）；判定带 1e-9 容差只为
 * 由加减得到的值兜底（如 0.1 + 0.2 = 0.30000000000000004 这类误差）。
 * 结果用 `n / STEPS_PER_UNIT` 得到，而不是 `n × 0.1`：后者会漂移（3 × 0.1 = 0.30000000000000004）。
 */
export function normaliseScrollSpeed(value: number): number {
  const clamped = Math.min(SCROLL_SPEED_MAX, Math.max(SCROLL_SPEED_MIN, value))
  const q = clamped * STEPS_PER_UNIT
  const floor = Math.floor(q)
  let n: number
  if (Math.abs(q - floor - 0.5) < 1e-9) n = floor % 2 === 0 ? floor : floor + 1
  else n = Math.round(q)
  return n / STEPS_PER_UNIT
}

/**
 * 游玩中热键调速（F3 减、F4 增）。官方 `DrawableManiaRuleset.AdjustScrollSpeed`（DrawableManiaRuleset.cs:139）：
 * `configScrollSpeed.Value += amount`，即当前值加步长后走 setter 的夹取与落值。
 */
export function adjustScrollSpeed(current: number, amount: number): number {
  return normaliseScrollSpeed(current + amount)
}
