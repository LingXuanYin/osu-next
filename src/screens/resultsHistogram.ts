// 结算页命中时间分布直方图：逐字移植分箱算法，来自
// osu.Game/Screens/Ranking/Statistics/HitEventTimingDistributionGraph.cs（pinned-b11b274d）。
// draft 07-scoring-hp-results.md §2.8："时间分布直方图 | osu!/taiko/mania 有，catch 无（无时间窗）"。
//
// 只统计 `hasHitWindows && isBasic(result) && isHit(result)` 的事件（官方
// `e.HitObject.HitWindows != HitWindows.Empty && e.Result.IsBasic() && e.Result.IsHit()`）——
// miss 类判定与 tick/bonus 都不进直方图，这跟 `affectsUnstableRate`（UR 用的过滤条件，无
// `isBasic` 这一层）刻意不同，不要混用。
//
// 分箱取整是本模块最容易抄错的地方：官方**不是**简单的 `Math.round`，是"恰好落在 .5 边界时
// 在向上/向下取整间交替、其余按远离零取整"（`updateDisplay()` 里的 `roundUp` 开关）——
// 逐事件按处理顺序变化，不是每次都用同一个方向，必须原样复刻这个状态机，不能简化成
// 一次性的 `Math.round`。

import { HitResult, isBasic, isHit } from '../scoring/hitResult.ts'
import type { HitEvent } from '../scoring/hitEvent.ts'
import { Easing, applyEasing } from '../storyboard/easing.ts'
import { judgementColourVar } from './resultsBreakdown.ts'

/** 官方 `timing_distribution_bins`：轴每一侧的格数。 */
export const HISTOGRAM_BINS_PER_SIDE = 50
/** 官方 `total_timing_distribution_bins`：两侧 + 正中一格。 */
export const HISTOGRAM_TOTAL_BINS = HISTOGRAM_BINS_PER_SIDE * 2 + 1
/** 官方 `timing_distribution_centre_bin_index`。 */
export const HISTOGRAM_CENTRE_BIN_INDEX = HISTOGRAM_BINS_PER_SIDE

export interface HistogramBin {
  readonly counts: ReadonlyMap<HitResult, number>
  readonly total: number
}

function relevantEvents(events: readonly HitEvent[]): HitEvent[] {
  return events.filter((e) => e.hasHitWindows && isBasic(e.result) && isHit(e.result))
}

/** 官方 `binSize = Math.Ceiling(hitEvents.Max(|TimeOffset|) / bins)`，下限钳到 1（防止除零）。 */
export function computeBinSizeMs(filteredEvents: readonly HitEvent[]): number {
  if (filteredEvents.length === 0) return 1
  let maxAbs = 0
  for (const e of filteredEvents) maxAbs = Math.max(maxAbs, Math.abs(e.timeOffsetMs))
  return Math.max(1, Math.ceil(maxAbs / HISTOGRAM_BINS_PER_SIDE))
}

/** 与分箱同一个 binSize（毫秒），给轴标签用；只看会进直方图的事件。 */
export function histogramBinSizeMs(events: readonly HitEvent[]): number {
  return computeBinSizeMs(relevantEvents(events))
}

/** 官方轴行高 `StatisticItem.FONT_SIZE`（`StatisticItem.cs:18`），`HitEventTimingDistributionGraph.cs:153` 的 `Height`。 */
export const HISTOGRAM_AXIS_HEIGHT = 13
/** 官方 `axis_points`：轴上正中一个、两侧各这么多个。 */
const HISTOGRAM_AXIS_POINTS = 5

export interface HistogramAxisLabel {
  /** 文字：正中 "0"，两侧 `-N` / `+N`（`axisValue.ToString("-0")` / `("+0")`，`:189`、`:200`）。 */
  readonly text: string
  /** 相对轴宽的水平偏移（文字以自己的正中为锚点，`RelativePositionAxes = X`、`X = ±position / 2`）。 */
  readonly offsetFraction: number
  /** `1 - position * 0.8`（`:180`）。 */
  readonly alpha: number
}

/**
 * 直方图下面的轴标签（官方 `createBarDrawables`，`HitEventTimingDistributionGraph.cs:162-204`）：
 * 一个正中的 "0"，加上两侧各 5 个点，点 i 的值是 `i × 50 × binSize / 5`。
 */
export function histogramAxisLabels(binSizeMs: number): HistogramAxisLabel[] {
  const maxValue = HISTOGRAM_BINS_PER_SIDE * binSizeMs
  const step = maxValue / HISTOGRAM_AXIS_POINTS
  const labels: HistogramAxisLabel[] = [{ text: '0', offsetFraction: 0, alpha: 1 }]
  for (let i = 1; i <= HISTOGRAM_AXIS_POINTS; i++) {
    const value = i * step
    const position = maxValue === 0 ? 0 : value / maxValue
    const alpha = 1 - position * 0.8
    const text = String(Math.round(value))
    labels.push({ text: `-${text}`, offsetFraction: -position / 2, alpha }, { text: `+${text}`, offsetFraction: position / 2, alpha })
  }
  return labels
}

/** 已经不在 .5 边界上的取整：远离零方向（官方 `MidpointRounding.AwayFromZero`）。 */
function roundAwayFromZero(value: number): number {
  return value >= 0 ? Math.floor(value + 0.5) : Math.ceil(value - 0.5)
}

/**
 * @param events 原始命中事件（未过滤——本函数自己按 `hasHitWindows`/`isBasic`/`isHit` 过滤）。
 * @param hitOffsetMs 官方 `HitEventTimingDistributionGraph.UpdateOffset` 对应的用户可调偏移量，
 *   本票没有这个交互控件，恒传 0（保留参数是为了不切断未来接入这个功能的路）。
 */
export function computeHistogramBins(events: readonly HitEvent[], hitOffsetMs = 0): HistogramBin[] {
  const filtered = relevantEvents(events)
  const bins: Array<Map<HitResult, number>> = Array.from({ length: HISTOGRAM_TOTAL_BINS }, () => new Map())

  if (filtered.length > 0) {
    const binSize = computeBinSizeMs(filtered)
    let roundUp = true

    for (const e of filtered) {
      const time = e.timeOffsetMs + hitOffsetMs
      let binOffset = time / binSize

      const truncated = Math.trunc(binOffset)
      if (Math.abs(binOffset - truncated) === 0.5) {
        binOffset = truncated + Math.sign(binOffset) * (roundUp ? 1 : 0)
        roundUp = !roundUp
      }

      const index = HISTOGRAM_CENTRE_BIN_INDEX + roundAwayFromZero(binOffset)
      if (index < 0 || index >= bins.length) continue

      const bin = bins[index]!
      bin.set(e.result, (bin.get(e.result) ?? 0) + 1)
    }
  }

  return bins.map((counts) => {
    let total = 0
    for (const v of counts.values()) total += v
    return { counts, total }
  })
}

/** 直方图峰值（渲染柱状图高度归一化用），全空时返回 0（调用方应据此不渲染或渲染空态）。 */
export function histogramPeak(bins: readonly HistogramBin[]): number {
  let peak = 0
  for (const b of bins) peak = Math.max(peak, b.total)
  return peak
}

/**
 * 官方 `HitEventTimingDistributionGraph.cs:213`：`minimum_height = 0.02f`，柱子最矮也有图高的 2%（46g，D286）。
 */
export const HISTOGRAM_MINIMUM_HEIGHT = 0.02

/**
 * 上移量（占图高的比例）。官方 `Bar.offsetForValue`（`:351`）：`(1 - minimum_height) × value / maxValue`；
 * `maxValue` 为 0 时为 0。
 */
export function histogramOffsetFraction(value: number, maxValue: number): number {
  return maxValue === 0 ? 0 : ((1 - HISTOGRAM_MINIMUM_HEIGHT) * value) / maxValue
}

/**
 * 柱子高度占图高的比例（0..1）。官方 `Bar.heightForValue`（`:353`）：`minimum_height + offsetForValue(value)`。
 * 空桶也走这条公式，高度恰好是 `minimum_height`，即官方画的那个灰点（`:258-271`）；颜色由调用方决定。
 */
export function histogramBarHeightFraction(total: number, maxValue: number): number {
  return HISTOGRAM_MINIMUM_HEIGHT + histogramOffsetFraction(total, maxValue)
}

/** 官方判定显示顺序（`osu.Game/Rulesets/Scoring/HitResult.cs` 的 `[Order]`：Perfect 0、Great 1、Good 2、Ok 3、Meh 4、Miss 5）。 */
const ORDERED_DISPLAY: readonly HitResult[] = [
  HitResult.Perfect,
  HitResult.Great,
  HitResult.Good,
  HitResult.Ok,
  HitResult.Meh,
  HitResult.Miss,
]

function displayIndex(result: HitResult): number {
  const i = ORDERED_DISPLAY.indexOf(result)
  return i < 0 ? ORDERED_DISPLAY.length : i
}

export interface HistogramSegment {
  /** 判定档；空桶的那一个灰点（正中为白点）为 null。 */
  readonly result: HitResult | null
  /** 该段的计数（空桶为 0）。 */
  readonly count: number
  /** 段高，占图高的比例（官方 `heightForValue(count)`）。 */
  readonly heightFraction: number
  /** 段底的上移量，占图高的比例（官方 `offsetForValue`，取前面各段的累计值）。 */
  readonly offsetFraction: number
  /** 段的颜色变量：判定色 `--judgement-*`；正中那一桶的第一段与正中的空点为白色 `--text-primary`；其余空桶 `--gray-500`。 */
  readonly colourVar: string
}

/**
 * 一根柱子分段堆叠后的各段（官方 `Bar.updateMetrics`，`:319-335`）：按判定显示顺序，第 i 段高 `heightForValue(count_i)`，
 * 底部上移前面各段的累计值。正中那一桶的第一段（显示顺序最前，即最底下的一段）是白色（`:250`）。
 * 空桶只有一个灰点，正中的是白点（`:258-271`）。
 */
export function histogramSegments(bin: HistogramBin, maxValue: number, isCentre: boolean): HistogramSegment[] {
  if (bin.total === 0) {
    return [
      {
        result: null,
        count: 0,
        heightFraction: histogramBarHeightFraction(0, maxValue),
        offsetFraction: 0,
        colourVar: isCentre ? '--text-primary' : '--gray-500',
      },
    ]
  }
  const present = [...bin.counts.entries()]
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => displayIndex(a) - displayIndex(b))
  let below = 0
  return present.map(([result, count], i) => {
    const segment: HistogramSegment = {
      result,
      count,
      heightFraction: histogramBarHeightFraction(count, maxValue),
      offsetFraction: histogramOffsetFraction(below, maxValue),
      colourVar: isCentre && i === 0 ? '--text-primary' : judgementColourVar(result),
    }
    below += count
    return segment
  })
}

/** 载入时各段从 0 长到终值的时长（官方 `Bar` 的 `duration`，`HitEventTimingDistributionGraph.cs:226`、`:279`、`:329-330`）。 */
export const HISTOGRAM_LOAD_DURATION = 300

/**
 * 载入动画的进度（0..1，已缓动）。`elapsed` 是挂载后的毫秒数，`Infinity` 为终态。
 * 柱段的高与上移量都从 0 变到终值，乘上这个进度即可。
 */
export function histogramGrowthAt(elapsed: number): number {
  return applyEasing(Easing.OutQuint, Math.min(1, Math.max(0, elapsed / HISTOGRAM_LOAD_DURATION)))
}
