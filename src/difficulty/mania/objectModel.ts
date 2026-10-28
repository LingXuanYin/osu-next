// 把 `Beatmap`（08 号票的解析结果）转换成 mania 难度计算需要的最小物件模型：列号（column）+
// 排序后的物件序列 + MaxCombo。逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Mania.Beatmaps.ManiaBeatmapConverter`（`getColumnCount`/`GetColumn` 两处）、
// `osu.Game.Rulesets.Mania.Beatmaps.Patterns.Legacy.LegacyPatternGenerator.GetColumn`、
// `ManiaDifficultyCalculator.{CreateDifficultyHitObjects, maxComboForObject}`
// （`git show pinned-b11b274d:<path>` 只读核对）。
//
// **范围边界**：只做原生 mania 谱面的「列号必经换算」——.osu 文件存的是像素 X 坐标，不是列号，
// 这一步哪怕谱面本就是 mania（`IsForCurrentRuleset == true`）也要做（`PassThroughPatternGenerator`）。
// 跨模式转谱（osu!/taiko/catch → mania）不做，`Dual`（双面 8K+ 供有 stage）与 HR/EZ 的 CS 调整同样
// 不做——三个官方 golden 用例（nomod + DT）都不触发这些分支。

import type { Beatmap } from '../../beatmap/types.ts'
import { fround32 } from '../difficultyRanges.ts'
import { legacySort } from './legacySortHelper.ts'
import { toColumnObjects, type ColumnObject } from '../../modes/mania/columnObjects.ts'

export interface ManiaObject {
  readonly kind: 'note' | 'hold'
  readonly column: number
  /** 未按 clockRate 缩放的原始谱面时间（毫秒）。 */
  readonly startTime: number
  readonly endTime: number
}

export interface ManiaBeatmapModel {
  /** 按官方 `LegacySortHelper`（非稳定排序，见 `legacySortHelper.ts` 头注释）重排后的物件序列。 */
  readonly objects: readonly ManiaObject[]
  readonly totalColumns: number
  readonly maxCombo: number
}

/**
 * 对应 C# `Math.Round(double)` 默认的 `MidpointRounding.ToEven`（银行家舍入）：JS `Math.round`
 * 在 `.5` 处恒向 `+∞` 舍入，两者在偶数.5/奇数.5 处分叉。官方两处都显式依赖这个语义：
 * `getColumnCount` 对 CS 取整、`CreateDifficultyHitObjects` 排序键对 StartTime 取整。
 */
function roundToEven(x: number): number {
  const floor = Math.floor(x)
  const diff = x - floor
  if (diff < 0.5) return floor
  if (diff > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/** `ManiaBeatmapConverter.getColumnCount`（`SourceRuleset.ShortName == "mania"` 分支，本仓库恒成立）。 */
function totalColumnsFor(beatmap: Beatmap): number {
  const roundedCircleSize = roundToEven(fround32(beatmap.difficulty.circleSize))
  return Math.max(1, roundedCircleSize)
}

/** `ManiaDifficultyCalculator.maxComboForObject`：用**原始**（未按 clockRate 缩放）的物件时长。 */
function maxComboForObject(object: ColumnObject): number {
  if (object.kind === 'hold') return 1 + Math.trunc((object.tailTime - object.headTime) / 100)
  return 1
}

export function buildManiaBeatmapModel(beatmap: Beatmap): ManiaBeatmapModel {
  const totalColumns = totalColumnsFor(beatmap)

  // 20c 号票：与游玩同一个转谱函数（`modes/mania/columnObjects.ts`）。滑条行是长条，止 = 起 + 滑条时长（官方
  // `PassThroughPatternGenerator.cs:33-47` 对带时长物件都生成 `HoldNote`）。转谱输出与 `beatmap.hitObjects` 一一对应，
  // `legacySort` 按原始序排序后再取值，排序键与之前一致（物件起点，`roundToEven`）。
  const converted = toColumnObjects(beatmap, totalColumns)
  const startOf = (object: ColumnObject): number => (object.kind === 'hold' ? object.headTime : object.time)
  const sorted = [...converted]
  legacySort(sorted, (a, b) => roundToEven(startOf(a)) - roundToEven(startOf(b)))

  const objects: ManiaObject[] = sorted.map((object) =>
    object.kind === 'hold'
      ? { kind: 'hold', column: object.column, startTime: object.headTime, endTime: object.tailTime }
      : { kind: 'note', column: object.column, startTime: object.time, endTime: object.time },
  )

  let maxCombo = 0
  for (const object of sorted) maxCombo += maxComboForObject(object)

  return { objects, totalColumns, maxCombo }
}
