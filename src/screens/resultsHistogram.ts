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

import { isBasic, isHit } from '../scoring/hitResult.ts'
import type { HitResult } from '../scoring/hitResult.ts'
import type { HitEvent } from '../scoring/hitEvent.ts'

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
 * 柱子高度占图高的比例（0..1）。官方 `Bar.heightForValue`（`:351-353`）：
 * `minimum_height + (1 - minimum_height) * value / maxValue`；`maxValue` 为 0 时偏移为 0（`:95`）。
 * 空桶也走这条公式，高度恰好是 `minimum_height`，即官方画的那个灰点（`:258-271`）；颜色由调用方决定。
 */
export function histogramBarHeightFraction(total: number, maxValue: number): number {
  const offset = maxValue === 0 ? 0 : ((1 - HISTOGRAM_MINIMUM_HEIGHT) * total) / maxValue
  return HISTOGRAM_MINIMUM_HEIGHT + offset
}
