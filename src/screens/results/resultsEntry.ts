// #17 PR-2：Argon 版式的分组入场。官方 V2 的面板按「动画组」入场（`osu.Game/Skinning/IAnimatableSkinnable.cs`，`latest-20261126`）：
//   组 0 谱面信息（`ArgonBeatmapInfoPanel`）→ 组 1 玩家信息（`ArgonPlayerInfoPanel`，`GroupNumber = 1`）→ 组 2 总分与评级盘（`ArgonTotalScorePanel` /
//   `ArgonScoreRankDisplay`，`= 2`）→ 组 3 统计格（`ArgonScoreStatisticsGrid`，`= 3`）。面板从左 50 滑入并淡入，500 ms OutQuint（`ArgonBeatmapInfoPanel.cs:277-287`、
//   `ArgonPlayerInfoPanel.cs:236-251`、`ArgonTotalScorePanel.cs:225-237`）；统计格逐格从左 30 滑入，300 ms OutQuint（`ArgonScoreStatisticsGrid.cs:39-40`、`:434-445`）。
//
// 时刻：官方的组严格串行（上一组走完下一组才起步），整页要 4 s 以上才出齐。本仓保留 PR-1 的揭晓时刻表（分数 450 起滚，第 i 项统计 450 + 200 i 起滚，
// 评级 1950 落下），所以组的起步互相重叠：组 2 在分数开始滚之前基本到位，第 i 格在它的数字开始滚之前进场。这是有意偏离（PR 正文登记）。
// 纯函数；组件读结算页已有的那一个时钟（`Results.svelte` 的 `$clock`），不另开循环。

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { clamp01 } from '../../scoring/mathUtils.ts'
import { statRollStart } from './resultsRolling.ts'

export const PANEL_ENTRY_DURATION = 500
export const PANEL_OFFSET_UNITS = 50
export const CELL_ENTRY_DURATION = 300
export const CELL_OFFSET_UNITS = 30
/** 组 0、1、2 的起步时刻（ms）。相邻两组错开 90 ms（本仓值，见头注释）。 */
export const ENTRY_GROUP_START = [0, 90, 180] as const
/** 统计格比它的数字早多少进场（本仓值）。 */
export const CELL_ENTRY_LEAD = 150

export interface EntryState {
  readonly opacity: number
  /** 横向位移，单位数（负数在左）。 */
  readonly offsetX: number
}

function entryAt(elapsed: number, start: number, duration: number, offset: number): EntryState {
  if (Number.isNaN(elapsed)) return { opacity: 0, offsetX: -offset }
  if (elapsed === Number.POSITIVE_INFINITY) return { opacity: 1, offsetX: 0 }
  if (elapsed < start) return { opacity: 0, offsetX: -offset }
  const q = applyEasing(Easing.OutQuint, clamp01((elapsed - start) / duration))
  return { opacity: q, offsetX: -offset * (1 - q) }
}

/** 第 `group` 组面板（0、1、2）在 `elapsed` 时的入场状态。 */
export function panelEntryAt(group: 0 | 1 | 2, elapsed: number): EntryState {
  return entryAt(elapsed, ENTRY_GROUP_START[group], PANEL_ENTRY_DURATION, PANEL_OFFSET_UNITS)
}

/** 统计格 `slot`（序号同 `resultsRolling.ts`：0 准确率、1 最大连击、3 起判定明细）的进场时刻。 */
export function cellEntryStart(slot: number): number {
  return statRollStart(slot) - CELL_ENTRY_LEAD
}

export function cellEntryAt(slot: number, elapsed: number): EntryState {
  return entryAt(elapsed, cellEntryStart(slot), CELL_ENTRY_DURATION, CELL_OFFSET_UNITS)
}
