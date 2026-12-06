// 结算页两块下半屏面板里「出现哪些块」的判断，纯函数，组件只读结果。
//
// 左面板（判定）：判定计数与其余判定的小条，只看计数能不能显示。
// 右面板（命中分析）：命中时序刻度条（UR、平均偏差、300 窗）、命中位置（osu 的热力图、catch 的接盘位置分布）、最大连击与全曲连击条。
// 官方统计面板里的「命中时间分布」直方图不再出现：刻度条已经给出同一批命中的中心（平均偏差）、离散度（±1σ / ±2σ）与 300 窗，
// 再画一遍柱子只是重复；UR 与平均偏差也只留刻度条上的这一份。
//
// 数据来源与官方的对应（draft 07 §2.8，已用 `pinned-b11b274d` 的四份 `CreateStatisticsForScore` 核实）：时间类统计 osu / taiko / mania 有、catch 没有（无时间判定窗），
// 热力图只有 osu 有；catch 的接盘位置分布是本仓补的。

import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'

export interface PanelBlockInput {
  /** #160: arcade runs have timed judgements (the gauge) but no positions (no heatmap, no catch distribution). */
  readonly mode: PlayModeId | undefined
  /** 成绩详情页重新模拟不了时的说明（有值 = 靠命中事件算的统计都不能给）。 */
  readonly statsUnavailable: boolean
  /** 判定计数能不能显示（`!statsUnavailable || 记录里存了判定计数`）。 */
  readonly countsShown: boolean
  /** osu 热力图要 CS 才能换算物件半径。 */
  readonly hasCircleSize: boolean
}

export interface PanelBlocks {
  /** 左面板：判定计数。 */
  readonly judgements: boolean
  /** 右面板：命中时序刻度条（含 UR 与平均偏差）。 */
  readonly gauge: boolean
  /** 右面板：osu 的命中位置热力图。 */
  readonly heatmap: boolean
  /** 右面板：catch 的接盘位置分布。 */
  readonly catchPositions: boolean
  /** 右面板：全曲连击条（没有命中事件时只留最大连击，条与断连摘要不画）。 */
  readonly comboStrip: boolean
  /** 右面板：说明「这些统计在本条成绩上给不出」的一句话。 */
  readonly unavailableNote: boolean
}

export function panelBlocks(input: PanelBlockInput): PanelBlocks {
  const { mode, statsUnavailable, countsShown, hasCircleSize } = input
  const live = !statsUnavailable
  return {
    judgements: mode !== undefined && countsShown,
    gauge: live && (mode === 'osu' || mode === 'taiko' || mode === 'mania' || (mode !== undefined && isArcadeMode(mode))),
    heatmap: live && mode === 'osu' && hasCircleSize,
    catchPositions: live && mode === 'catch',
    comboStrip: live,
    unavailableNote: statsUnavailable,
  }
}

/** 右面板的版式：有热力图时它占左列、其余块占右列；其余情形单列。 */
export type RightPanelLayout = 'with-heatmap' | 'single'

export function rightPanelLayout(blocks: PanelBlocks): RightPanelLayout {
  return blocks.heatmap ? 'with-heatmap' : 'single'
}
