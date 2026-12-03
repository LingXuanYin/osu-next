// 结算页柱状图（catch 的接盘位置分布）载入时从 0 长到终值的进度。出处：官方 `HitEventTimingDistributionGraph` 里各柱段的 `Bar` 载入动画
// （`HitEventTimingDistributionGraph.cs:226`、`:279`、`:329-330`，300 ms、OutQuint）；本仓的命中时间直方图已去掉，这一条留给 catch 的柱子沿用同一条曲线。

import { Easing, applyEasing } from '../../storyboard/easing.ts'

/** 载入时各柱从 0 长到终值的时长。 */
export const BAR_GROWTH_DURATION = 300

/** 载入动画的进度（0..1，已缓动）。`elapsed` 是挂载后的毫秒数，`Infinity` 为终态。 */
export function barGrowthAt(elapsed: number): number {
  return applyEasing(Easing.OutQuint, Math.min(1, Math.max(0, elapsed / BAR_GROWTH_DURATION)))
}
