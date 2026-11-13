// AR→preempt / OD→命中窗口 / CS→半径 换算的唯一来源，对齐官方 `IBeatmapDifficultyInfo`
// （osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs）与 `LegacyRulesetExtensions.CalculateScaleFromCircleSize`
// （osu.Game/Rulesets/Objects/Legacy/LegacyRulesetExtensions.cs）。
//
// spec 448 的唯一来源：`DifficultyRange`、AR→preempt、CS→scale 全仓只在这里实现，其余模块（堆叠阈值、
// catch 的捕获器与物件缩放、游玩区边框、HP 拟合、taiko 判定窗与摇铃次数）都 import 这里（51 R1 / P1-41）。
//
// **float32 建模（16 号票《追加》一节实测核实，ticket 08 agent 确认解析器现状未做）**：官方
// `osu.Game/Beatmaps/BeatmapDifficulty.cs` 的 DrainRate/CircleSize/OverallDifficulty/ApproachRate
// 四个字段全部是 C# `float`（32 位），谱面写的 9.3 存进去变成 9.300000190734863，后续运算才 widen
// 成 double。`src/beatmap/parser.ts` 目前按 JS number（双精度）解析这四个字段，未做这一步——本应
// 在解析边界做一次 `Math.fround`，但解析器属 08 号票所有，本票不越界修改。这里改为在**消费点**
// （`fround32` 导出函数）做同一次 `Math.fround`，下游只要统一经过这四个函数读 CS/AR/OD/HP 就能
// 拿到与官方一致的 float32 值。实测影响：AR 取一位小数的 101 个值里有 40 个在 float32 与 double 下
// preempt 的整数截断结果不同（`difficultyRanges.test.mts` 有精确计数回归），不是可以忽略的边缘情况。

/** 模拟 C# `float` 字段的一次性存储舍入——四个难度参数的读取都必须先过这一步。 */
export function fround32(value: number): number {
  return Math.fround(value)
}

/**
 * 官方 `IBeatmapDifficultyInfo.DifficultyRange(double difficulty, double min, double mid, double max)`：
 * 把 [0,10] 的难度值映射到以 5 为中点的两段线性范围。
 */
export function difficultyRange(difficulty: number, min: number, mid: number, max: number): number {
  if (difficulty > 5) return mid + (max - mid) * ((difficulty - 5) / 5)
  if (difficulty < 5) return mid + (mid - min) * ((difficulty - 5) / 5)
  return mid
}

/**
 * 官方 `IBeatmapDifficultyInfo.InverseDifficultyRange(double difficultyValue, double diff0, double diff5, double diff10)`
 * （`IBeatmapDifficultyInfo.cs:132-137`）：`difficultyRange` 的反函数，把范围里的值映射回产生它的难度。选歌页的显示难度（变速后的 AR / OD）用它。
 */
export function inverseDifficultyRange(mappedValue: number, min: number, mid: number, max: number): number {
  const sameSign = Math.sign(mappedValue - mid) === Math.sign(max - mid)
  return sameSign ? ((mappedValue - mid) / (max - mid)) * 5 + 5 : ((mappedValue - mid) / (mid - min)) * 5 + 5
}

/**
 * 官方 `IBeatmapDifficultyInfo.DifficultyRangeInt`：同上，但 `(int)` 截断（C# int 转换向零截断，
 * 用 `Math.trunc` 而非 `Math.floor`——对 preempt 这类恒正值两者等价，但极端 mod 组合可能让 AR 超出
 * [0,10] 甚至让 preempt 落到 0 或负数，这时向零截断与向下取整会分叉）。
 */
export function difficultyRangeInt(difficulty: number, min: number, mid: number, max: number): number {
  return Math.trunc(difficultyRange(difficulty, min, mid, max))
}

/**
 * AR 的 preempt 范围常数，对齐 `OsuHitObject.PREEMPT_RANGE = new DifficultyRange(PREEMPT_MAX, PREEMPT_MID, PREEMPT_MIN)`
 * = `(1800, 1200, 450)`。**`DifficultyRange` 是按位置定义的记录**：第一个参数永远是"难度 0 时的值"、
 * 第三个参数永远是"难度 10 时的值"，不是"数值上更小/更大"——preempt 随 AR 增大而**减小**，所以官方把
 * 数值上的 MAX（1800）放在"难度 0"的位置。下面 `PREEMPT_MIN/MID/MAX` 三个导出常量名沿用官方按**数值**
 * 大小的命名（供其他模块按语义引用"AR10 时 preempt 是多少"更直观），调用 `difficultyRangeInt` 时必须
 * 按官方声明顺序（MAX, MID, MIN）传参，不能按名字里的 MIN/MID/MAX 顺序传——这正是本文件曾经的 bug。
 */
export const PREEMPT_MIN = 450
export const PREEMPT_MID = 1200
export const PREEMPT_MAX = 1800

/** `OsuHitObject.ApplyDefaultsToSelf`：`TimePreempt = DifficultyRangeInt(AR, PREEMPT_RANGE)`。AR 先 fround。 */
export function arToPreemptMs(approachRate: number): number {
  return difficultyRangeInt(fround32(approachRate), PREEMPT_MAX, PREEMPT_MID, PREEMPT_MIN)
}

/** `OsuHitObject.TimeFadeIn = 400 * Math.Min(1, TimePreempt / PREEMPT_MIN)`。 */
export function preemptToFadeInMs(preemptMs: number): number {
  return 400 * Math.min(1, preemptMs / PREEMPT_MIN)
}

/**
 * 官方 `LegacyRulesetExtensions.CalculateScaleFromCircleSize(float circleSize, bool applyFudge)`。
 * 逐步复刻 C# 里的显式 float 转换点：`(float)(1.0f - 0.7f * DifficultyRange(cs))`，再除以 2，
 * 再乘上历史遗留的 `BROKEN_GAMEFIELD_ROUNDING_FUDGE`（`applyFudge`，只有 osu! 传 true：`OsuHitObject.cs:182`、
 * `OsuPlayfield.cs:172`；catch 的 `CatchHitObject.cs:155` 与 `Catcher.calculateScale` 不传，官方缺省 false）。
 * 每一步都是 C# 里真实发生 float 舍入的点，不能只在最外层套一次 fround。
 * 本仓缺省 `applyFudge = true`（调用方以 osu! 为主），与官方缺省值相反，catch 调用处显式传 false。
 */
const BROKEN_GAMEFIELD_ROUNDING_FUDGE = fround32(1.00041)

export function csToScale(circleSize: number, applyFudge = true): number {
  const cs = fround32(circleSize)
  // DifficultyRange(cs) 的单参数重载：(cs - 5) / 5，用 double 精度计算（cs 的 float32 值本身已经
  // 定型，widen 到 double 无损）。
  const ratio = (cs - 5) / 5
  // 19i 段 A：官方的 `0.7f`（LegacyRulesetExtensions.cs:58）与 double 的 ratio 相乘时先提升成 double，
  // 即 Math.fround(0.7)，不是字面量 0.7。
  const innerFloat = fround32(1.0 - Math.fround(0.7) * ratio)
  // `/ 2` 与 `* 1` 在 float 上都不改值，不乘 fudge 时结果就是 fround32(innerFloat / 2)。
  return fround32((innerFloat / 2) * (applyFudge ? BROKEN_GAMEFIELD_ROUNDING_FUDGE : 1))
}

/** `OsuHitObject.Radius => OBJECT_RADIUS * Scale`，两者皆 float，乘积在 C# 里以 float32 舍入。 */
export const OBJECT_RADIUS = 64

export function csToRadius(circleSize: number): number {
  return fround32(OBJECT_RADIUS * csToScale(circleSize))
}

/**
 * OD 的命中窗口范围常数，对齐 `OsuHitWindows.{GREAT,OK,MEH}_WINDOW_RANGE`。同上，`DifficultyRange`
 * 按位置定义、`.min` 永远是"难度 0 时的值"、`.max` 永远是"难度 10 时的值"——命中窗口随 OD 增大而
 * **减小**，所以这里 `.min`（80/140/200）在数值上比 `.max`（20/60/100）大。字段名沿用官方声明顺序
 * 的位置语义，不是数值大小；下面直接按声明顺序传参，不要按数值排序去"修正"它。
 */
const GREAT_WINDOW_RANGE = { min: 80, mid: 50, max: 20 } as const
const OK_WINDOW_RANGE = { min: 140, mid: 100, max: 60 } as const
const MEH_WINDOW_RANGE = { min: 200, mid: 150, max: 100 } as const

export const MISS_WINDOW_MS = 400

export interface OsuHitWindowsMs {
  great: number
  ok: number
  meh: number
  miss: number
}

/**
 * `OsuHitWindows.SetDifficulty`：`Math.Floor(DifficultyRange(od, range)) - 0.5`，对三档命中结果各一次。
 * 这里产出的是**未按速率缩放**的原始窗口（对应官方 `HitWindows.WindowFor`，单侧半宽）；
 * `DifficultyHitObject.HitWindowGreat` 那层 `2 * raw / clockRate` 的缩放不在本函数职责内
 * （由消费方——难度计算的 DifficultyHitObject 构造——负责）。
 */
export function odToHitWindows(overallDifficulty: number): OsuHitWindowsMs {
  const od = fround32(overallDifficulty)
  const great = Math.floor(difficultyRange(od, GREAT_WINDOW_RANGE.min, GREAT_WINDOW_RANGE.mid, GREAT_WINDOW_RANGE.max)) - 0.5
  const ok = Math.floor(difficultyRange(od, OK_WINDOW_RANGE.min, OK_WINDOW_RANGE.mid, OK_WINDOW_RANGE.max)) - 0.5
  const meh = Math.floor(difficultyRange(od, MEH_WINDOW_RANGE.min, MEH_WINDOW_RANGE.mid, MEH_WINDOW_RANGE.max)) - 0.5
  return { great, ok, meh, miss: MISS_WINDOW_MS }
}
