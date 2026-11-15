// 34d 第二阶段：选歌页星级范围滑块的数值规则（纯函数，DOM 与样式在 `StarRangeSlider.svelte`）。
//
// 官方出处（`pinned-b11b274d`，行号都在 `osu.Game/` 下）：
//   · 两端的范围、默认值与步进：`Configuration/OsuConfigManager.cs:49-50`——下界 `DisplayStarsMinimum` 默认 0、范围 [0, 10]；
//     上界 `DisplayStarsMaximum` 默认 10.1、范围 [0, 10.1]；步进都是 0.1。
//   · 两端至少差 0.1：`Screens/Select/FilterControl.cs:155`（`MinRange = 0.1f`）；联动写法在
//     `Graphics/UserInterface/ShearedRangeSlider.cs:167-168`（`LowerBoundSlider.Current.ValueChanged` / `UpperBoundSlider.Current.ValueChanged`）。
//   · 键盘步进 0.1：`ShearedRangeSlider.cs:140`、`:148`。
//   · 默认值显示：`FilterControl.DifficultyRangeSlider.cs:42` `DefaultStringUpperBound = "∞"`；`ShearedRangeSlider.cs:245-246` 只在 `Current.IsDefault` 时用它。
//   · 写进筛选条件：`FilterControl.cs:313-317`——下界不是默认值才写 `UserStarDifficulty.Min`，上界不是默认值才写 `.Max`。
//     `UserStarDifficulty` 两端闭（`FilterCriteria.cs:40-44`），与 `star` 关键字的 `StarDifficulty` 是两个区间、同时生效（`BeatmapCarouselFilterMatching.cs:81`、`:143`）。
//   · 点按落在哪一端：`ShearedRangeSlider.cs:252-256`（`ReceivePositionalInputAt`，中点 `:74-82`）——位置在两个 nub 的中点及其左侧算下界，中点右侧算上界。
//
// 全部数值按「十分位整数」算：0.1 在二进制浮点里不精确，官方靠 `BindableNumber.Precision = 0.1` 把值取整到 0.1 的倍数，这里直接用整数十分位，
// 再除以 10 还原（`x / 10` 取到的是离 x/10 最近的双精度数，与字面量 `10.1`、`0.1` 同值，所以和默认值的相等比较是精确的）。

import { t } from '../i18n/index.ts'
import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
import type { NumericFilter } from './songSelectFilter.ts'
import { STAR_SPECTRUM_POSITIONS, starColour } from './songSelectStarColour.ts'

/** 滑块区间：两端都是 0.1 的倍数。 */
export interface StarRange {
  readonly lower: number
  readonly upper: number
}

export type StarRangeBound = 'lower' | 'upper'

export const STAR_RANGE_DEFAULT_LOWER = 0
export const STAR_RANGE_DEFAULT_UPPER = 10.1
/** 下界能取到的最大值、上界能取到的最大值（官方两个滑块各自的 `MaxValue`，`OsuConfigManager.cs:49-50`）。 */
export const STAR_RANGE_MAX_LOWER = 10
export const STAR_RANGE_MAX_UPPER = 10.1
export const STAR_RANGE_STEP = 0.1
export const STAR_RANGE_MIN_GAP = 0.1

export const STAR_RANGE_DEFAULT: StarRange = { lower: STAR_RANGE_DEFAULT_LOWER, upper: STAR_RANGE_DEFAULT_UPPER }

/** 官方 `FilterControl.cs:313-317` 加 `FilterCriteria.cs:40-44`：滑块区间 → `UserStarDifficulty`（两端闭）。两端都是默认值时没有这个条件。 */
export function starRangeFilter(range: StarRange): NumericFilter | undefined {
  const lowerSet = range.lower !== STAR_RANGE_DEFAULT_LOWER
  const upperSet = range.upper !== STAR_RANGE_DEFAULT_UPPER
  if (!lowerSet && !upperSet) return undefined
  return {
    min: lowerSet ? range.lower : undefined,
    max: upperSet ? range.upper : undefined,
    lowerInclusive: true,
    upperInclusive: true,
    invert: false,
  }
}

const MAX_TENTHS: Readonly<Record<StarRangeBound, number>> = { lower: 100, upper: 101 }

function tenthsOf(value: number): number {
  return Math.round(value * 10)
}

function clampTenths(tenths: number, bound: StarRangeBound): number {
  return Math.min(MAX_TENTHS[bound], Math.max(0, tenths))
}

/**
 * 官方 `ShearedRangeSlider.cs:167-168` 的两条联动，按触发顺序逐步执行（每一步只在值真的变了才触发下一步，与 `Bindable` 的 `ValueChanged` 一致）：
 *   下界变了 ⇒ 上界 = max(下界 + 0.1, 上界)，再夹进 [0, 10.1]；
 *   上界变了 ⇒ 下界 = min(上界 - 0.1, 下界)，再夹进 [0, 10]。
 * 上界被拖到 0 时下界夹到 0，若下界因此变了，下界的联动又把上界顶到 0.1；下界本来就是 0 则没有变化，上界停在 0——都是官方的结果。
 */
function settle(lower: number, upper: number, first: StarRangeBound): { lower: number; upper: number } {
  let next: StarRangeBound | null = first
  while (next !== null) {
    if (next === 'lower') {
      const raised = clampTenths(Math.max(lower + 1, upper), 'upper')
      next = raised !== upper ? 'upper' : null
      upper = raised
    } else {
      const lowered = clampTenths(Math.min(upper - 1, lower), 'lower')
      next = lowered !== lower ? 'lower' : null
      lower = lowered
    }
  }
  return { lower, upper }
}

function update(range: StarRange, bound: StarRangeBound, value: number): StarRange {
  const wanted = clampTenths(tenthsOf(value), bound)
  if (wanted === tenthsOf(range[bound])) return range
  const lower = bound === 'lower' ? wanted : tenthsOf(range.lower)
  const upper = bound === 'upper' ? wanted : tenthsOf(range.upper)
  const settled = settle(lower, upper, bound)
  return { lower: settled.lower / 10, upper: settled.upper / 10 }
}

/**
 * 设置里读回来的两端（持久化是系统边界：可能是旧版本留下的、被改坏的）：不是有限数的那一端按默认值算，
 * 再按滑块自己的规则收拢——先放上界、再放下界，存下来的下界优先，上界被顶开。
 */
export function normaliseStarRange(lower: unknown, upper: unknown): StarRange {
  const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
  const withUpper = setUpper(STAR_RANGE_DEFAULT, finite(upper, STAR_RANGE_DEFAULT_UPPER))
  return setLower(withUpper, finite(lower, STAR_RANGE_DEFAULT_LOWER))
}

/** 拖动或键盘把下界设成 `value`：取整到 0.1、夹进 [0, 10]，再按官方联动调整上界。 */
export function setLower(range: StarRange, value: number): StarRange {
  return update(range, 'lower', value)
}

/** 拖动或键盘把上界设成 `value`：取整到 0.1、夹进 [0, 10.1]，再按官方联动调整下界。 */
export function setUpper(range: StarRange, value: number): StarRange {
  return update(range, 'upper', value)
}

/**
 * 双击端点：该端点回到默认值（下界 0、上界 10.1），另一端经同一条联动保持（49s）。
 * 官方 `ShearedSliderBar.cs:107-111`：端点的 `OnDoubleClicked` 里 `Current.SetDefault()`（`ShearedNub.cs:216-221` 的 `OnDoubleClick` 触发），默认值 `OsuConfigManager.cs:49-50`；
 * `SetDefault()` 改的是绑定值本身，联动（`ShearedRangeSlider.cs:167-168`）照常接着触发——下界回 0 ⇒ 上界 = max(0.1, 上界) 不变，上界回 10.1 ⇒ 下界 = min(10.0, 下界) 不变。
 * 已经在默认值时返回同一个对象（调用方据此不触发 `onchange`）。
 */
export function resetBound(range: StarRange, bound: StarRangeBound): StarRange {
  return bound === 'lower' ? setLower(range, STAR_RANGE_DEFAULT_LOWER) : setUpper(range, STAR_RANGE_DEFAULT_UPPER)
}

/** 指针在可用行程里的位置（0–1）换成值：每个端点按自己的范围归一化（官方每条 `BoundSliderBar` 各有 `MinValue` / `MaxValue`），取整到 0.1。 */
export function valueFromFraction(bound: StarRangeBound, fraction: number): number {
  const clamped = Math.min(1, Math.max(0, fraction))
  return clampTenths(Math.round(clamped * MAX_TENTHS[bound]), bound) / 10
}

/** 端点在可用行程里的位置（0–1）：官方 `NormalizedValue`。 */
export function boundFraction(range: StarRange, bound: StarRangeBound): number {
  return tenthsOf(range[bound]) / MAX_TENTHS[bound]
}

/** 点按落在哪个端点：两个端点中心的中点及其左侧归下界，右侧归上界（官方 `ShearedRangeSlider.cs:252-256`，`ScreenSpaceHalfwayPoint`（`:74-82`）是两个 nub 左上角连线的中点）。 */
export function pickBound(x: number, lowerCentreX: number, upperCentreX: number): StarRangeBound {
  return x <= lowerCentreX + (upperCentreX - lowerCentreX) / 2 ? 'lower' : 'upper'
}

/** 上界在默认值（10.1）：官方 `Current.IsDefault && isUpper`。 */
export function isUpperUnlimited(range: StarRange): boolean {
  return range.upper === STAR_RANGE_DEFAULT_UPPER
}

/** 端点上的字（官方 `ShearedRangeSlider.cs:245-248`）：N1 格式；上界在默认值时写 `DefaultStringUpperBound`「∞」，下界没设默认串，默认值也照写数字。 */
export function starRangeNubText(range: StarRange, bound: StarRangeBound): string {
  if (bound === 'upper' && isUpperUnlimited(range)) return '∞'
  return range[bound].toFixed(1)
}

/** 读屏的当前值：官方悬停提示的同一口径（`DifficultyRangeSlider.cs:129-136` 的 `TooltipText`：上界在默认值时 `NoLimit`，其余 `Stars(value 0.##)`）。 */
export function starRangeValueText(range: StarRange, bound: StarRangeBound): string {
  if (bound === 'upper' && isUpperUnlimited(range)) return t(SongSelectStrings.starRangeNoLimit)
  const value = Number(range[bound].toFixed(2))
  return t(value === 1 ? SongSelectStrings.starRangeStarsOne : SongSelectStrings.starRangeStarsMany, { value })
}

// ---- 颜色（`FilterControl.DifficultyRangeSlider.cs`） ----

/** 底色色谱的逐个色标：`spectrum = STAR_DIFFICULTY_SPECTRUM.Skip(1).Prepend((0.0, 第 1 项色))`（`:34-36`），位置 ÷ 10 铺满整条轨道（`:60-69`，`X = p.First.Item1 / 10f`）。 */
export function starRangeSpectrumCss(): string {
  const stops = [`var(--star-1) 0%`]
  for (let i = 1; i < STAR_SPECTRUM_POSITIONS.length; i++) {
    stops.push(`var(--star-${i}) ${Number(((STAR_SPECTRUM_POSITIONS[i]! / 10) * 100).toFixed(2))}%`)
  }
  return `linear-gradient(in srgb-linear to right, ${stops.join(', ')})`
}

/** 官方 `DifficultyBoundSliderBar.UpdateDisplay`（`:165-173`）：端点底色取星级色谱上的颜色；7.5 到 8.0 之间按 `(值 - 7.5) / 0.5` 向 Gray4 过渡，8.0 起整个是 Gray4（颜色和谐的边缘情况）。灰取 `--gray-500`。 */
export function starRangeNubFillCss(value: number): string {
  if (value >= 8) return 'var(--gray-500)'
  if (value >= 7.5) {
    const percent = Number((((value - 7.5) / 0.5) * 100).toFixed(4))
    return `color-mix(in srgb-linear, var(--gray-500) ${percent}%, ${starColour(value)})`
  }
  return starColour(value)
}

/**
 * 端点上字的深浅（'dark' = 纯黑，'light' = 纯白，两个颜色在 `app.css` 的 `--star-text-dark` / `--star-text-light`）。官方字色走 `ForStarDifficultyText`（`:178`），无限时（上界默认值）取 `ForegroundTextColourFor(端点底色)`（`:180-181`）；
 * 本仓色板是原创的，端点底色又在 7.5 以后掺了灰，所以照 `songSelectStarColour.ts` 的做法，由色板逐档推出黑白两档里对比度高的那一档：
 * 值只取 0.1 的倍数，逐个值核对在 `songSelectStarRangeContrast.test.mts`（每一档 ≥ 4.5:1，色板或灰变了那条测试会红）。
 */
export const STAR_RANGE_NUB_LIGHT_TEXT: readonly (readonly [from: number, to: number])[] = [
  [3.1, 3.4],
  [7.8, Infinity],
]

export function starRangeNubTextBand(value: number): 'dark' | 'light' {
  for (const [from, to] of STAR_RANGE_NUB_LIGHT_TEXT) {
    if (value >= from && value < to) return 'light'
  }
  return 'dark'
}
