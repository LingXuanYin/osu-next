// mania 的 Hold Off（HO）与 Invert（IN）：转谱之后、物件层面的谱面变换（22k）。
//
// 官方两者都是 `IApplicableAfterBeatmapConversion`（`ManiaModHoldOff.cs:18`、`ManiaModInvert.cs:18`），在 `WorkingBeatmap.GetPlayableBeatmap`
// 里排在转谱之后、难度与默认值之前（`WorkingBeatmap.cs:301-305`，P3），所以它们看到的是 `Note` 与 `HoldNote`，不是解析出来的
// 滑条或转盘。本仓的对应物是 `columnObjects.ts` 的 `ColumnTapObject` 与 `ColumnHoldObject`（`toColumnObjects` 的输出）。
// 游玩（`ManiaRuleset.loadBeatmap`）与难度（`difficulty/mania/objectModel.ts`）共用这里的函数。
//
// 纯函数：入参不改，返回新数组。物件的顺序有意义（游玩按它编号、难度按它排序），所以每个函数都按官方 LINQ 的顺序语义写：
// `OrderBy` 是稳定的（`Array.prototype.sort` 也是），`GroupBy` 保持键的首次出现顺序。
//
// NR（No Release）不在这里：它不改谱面，改的是尾判定（`ManiaModNoRelease.cs:62-72`），在 `ManiaRuleset.ts`。

import type { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { mostCommonBeatLengthOf } from '../../beatmap/mostCommonBeatLength.ts'
import type { HitObject } from '../../beatmap/types.ts'
import type { ColumnHoldObject, ColumnObject, ColumnTapObject } from './columnObjects.ts'

/** 官方 `Precision.AlmostEquals(double, double)` 的默认容差（`osu.Framework/Utils/Precision.cs:23、:86`）。 */
const DOUBLE_EPSILON = 1e-7
/** 官方 `EffectControlPoint.ScrollSpeedBindable` 的域（`EffectControlPoint.cs:19-23`）。 */
const SCROLL_SPEED_MIN = 0.01
const SCROLL_SPEED_MAX = 10

function startTimeOf(object: ColumnObject): number {
  return object.kind === 'hold' ? object.headTime : object.time
}

/** 官方 `GetLastObjectTime()`：每个物件结束时刻的最大值（`IBeatmap.cs:179`）；没有物件为 `null`，`mostCommonBeatLengthOf` 据此走无物件分支。 */
function lastObjectTimeOf(objects: readonly ColumnObject[]): number | null {
  let latest: number | null = null
  for (const object of objects) {
    const end = object.kind === 'hold' ? object.tailTime : object.time
    if (latest === null || end > latest) latest = end
  }
  return latest
}

export interface HoldOffResult {
  readonly objects: ColumnObject[]
  /** 绿线缩放之后的控制点：拍长没变时就是传入的那一份，变了是克隆（传入的不动）。 */
  readonly controlPoints: ControlPointInfo
}

/**
 * `ManiaModHoldOff.ApplyToBeatmap`（`ManiaModHoldOff.cs:32-62`）：
 *   - 每个长条换成它头部时刻的一个单点，采样取 `GetNodeSamples(0)`（`:40-49`）；长条的尾与其余节点采样都丢掉；
 *   - 新的物件序 = 原有单点（`OfType<Note>()`）在前、换出来的在后，再按开始时间稳定排序（`:51`）；
 *   - 去掉长条可能缩短谱面的游玩时长，从而改变最常见拍长、改变滚动速度。官方为了保住谱面本来的滚动速度，在最常见拍长
 *     换前换后不一样时（`Precision.AlmostEquals`，差 ≤ 1e-7）把每个 effect 点的 `ScrollSpeed` 乘 `换前 / 换后`（`:36、:53、:58-62`）。
 *     `ScrollSpeed` 是有域的绑定值，赋值时夹在 [0.01, 10]（`EffectControlPoint.cs:19-23`）。官方只改 `ControlPointInfo.EffectPoints`
 *     里明写出来的点；没有 effect 点的谱面（`effectPointAt` 取默认值 1）不受影响。
 */
export function applyHoldOff(objects: readonly ColumnObject[], controlPoints: ControlPointInfo): HoldOffResult {
  const before = mostCommonBeatLengthOf(controlPoints.timingPoints, lastObjectTimeOf(objects))

  const taps = objects.filter((o): o is ColumnTapObject => o.kind === 'tap')
  const fromHolds: ColumnTapObject[] = objects
    .filter((o): o is ColumnHoldObject => o.kind === 'hold')
    .map((hold) => ({ kind: 'tap', column: hold.column, time: hold.headTime, samples: hold.headSamples }))
  const result = [...taps, ...fromHolds].sort((a, b) => a.time - b.time)

  const after = mostCommonBeatLengthOf(controlPoints.timingPoints, lastObjectTimeOf(result))
  if (Math.abs(before - after) <= DOUBLE_EPSILON) return { objects: result, controlPoints }

  const ratio = before / after
  const scaled = controlPoints.deepClone()
  for (const point of scaled.effectPoints) {
    point.scrollSpeed = Math.min(SCROLL_SPEED_MAX, Math.max(SCROLL_SPEED_MIN, point.scrollSpeed * ratio))
  }
  return { objects: result, controlPoints: scaled }
}

export interface InvertResult {
  readonly objects: ColumnHoldObject[]
}

/**
 * `ManiaModInvert.ApplyToBeatmap`（`ManiaModInvert.cs:32-77`）。对每一列：
 *   - 取这一列所有单点的开始时刻与所有长条**头**的开始时刻（长条的尾不算），连同各自的头采样，按时刻稳定排序
 *     （单点在前、长条头在后再排，`:42-47`）；
 *   - 对相邻的两个时刻 i、i+1 生成一个长条：从 i 开始，时长 `max(间隔 / 2, 间隔 − 拍长 / 4)`，拍长取 i+1 处生效的时间点
 *     （`:49-58`，注释「最多减去 1/4 拍，保证没有瞬时的音符」）；头采样取 i 的采样，尾采样为空（`:60-65`）；
 *   - 新长条自己的 `Samples` 没设（空），也不放滑行音（`:66` 的注释：「在这个 mod 里不起作用」）；
 *   - 每列的最后一个时刻不生成物件（循环到 `Count - 2`，`:49`）。
 * 结果只有长条，没有单点。整体按开始时间稳定排序；同一时刻的先后由列的首次出现顺序（`GroupBy`）与列内顺序决定（`:38、:73`）。
 * 最后官方还把 `Breaks` 清空（`:76`）——那是谱面上的休息段，不是物件，由调用方（`ManiaRuleset.loadBeatmap`）负责。
 */
export function applyInvert(objects: readonly ColumnObject[], controlPoints: ControlPointInfo): InvertResult {
  const columns = new Map<number, ColumnObject[]>()
  for (const object of objects) {
    const list = columns.get(object.column)
    if (list) list.push(object)
    else columns.set(object.column, [object])
  }

  const created: ColumnHoldObject[] = []
  for (const [column, columnObjects] of columns) {
    const locations = [
      ...columnObjects.filter((o): o is ColumnTapObject => o.kind === 'tap').map((o) => ({ startTime: o.time, samples: o.samples })),
      ...columnObjects.filter((o): o is ColumnHoldObject => o.kind === 'hold').map((o) => ({ startTime: o.headTime, samples: o.headSamples })),
    ].sort((a, b) => a.startTime - b.startTime)

    for (let i = 0; i < locations.length - 1; i++) {
      const start = locations[i]!
      const next = locations[i + 1]!
      const gap = next.startTime - start.startTime
      const beatLength = controlPoints.timingPointAt(next.startTime).beatLength
      const duration = Math.max(gap / 2, gap - beatLength / 4)
      created.push({
        kind: 'hold',
        column,
        headTime: start.startTime,
        tailTime: start.startTime + duration,
        playSlidingSamples: false,
        samples: [],
        headSamples: start.samples,
        tailSamples: [],
      })
    }
  }

  return { objects: created.sort((a, b) => startTimeOf(a) - startTimeOf(b)) }
}

export interface ManiaModConversion {
  readonly objects: ColumnObject[]
  /** HO 缩放绿线之后的控制点；没有 HO 时就是传入的那一份。 */
  readonly controlPoints: ControlPointInfo
  /** IN 清空休息段（`ManiaModInvert.cs:76`）。 */
  readonly clearBreaks: boolean
  /** 有没有任何 mod 动了谱面（HO 或 IN）；没有时 `objects` 就是传入的那份数组。 */
  readonly changed: boolean
}

/**
 * 按 mods 列表的顺序施加 HO、IN（官方 `WorkingBeatmap.cs:301-305` 对 `IApplicableAfterBeatmapConversion` 逐个 `ApplyToBeatmap`）。
 * 游玩（`ManiaRuleset.loadBeatmap`）与难度（`difficulty/mania/objectModel.ts`）共用这一个函数，两边看到的物件序一致。
 * 面板里 HO、IN、NR 互斥（`catalogue.ts`），列表里同时出现时仍按官方照列表顺序逐个施加。
 */
export function applyManiaConversionMods(objects: readonly ColumnObject[], controlPoints: ControlPointInfo, mods: readonly string[]): ManiaModConversion {
  let current: ColumnObject[] = objects as ColumnObject[]
  let points = controlPoints
  let clearBreaks = false
  let changed = false
  for (const acronym of mods) {
    if (acronym === 'HO') {
      const result = applyHoldOff(current, points)
      current = result.objects
      points = result.controlPoints
      changed = true
    } else if (acronym === 'IN') {
      current = applyInvert(current, points).objects
      clearBreaks = true
      changed = true
    }
  }
  return { objects: current, controlPoints: points, clearBreaks, changed }
}

/**
 * 渲染器读的「可玩谱面」里的物件。官方此时 `ManiaBeatmap.HitObjects` 是 `Note` 与 `HoldNote`；本仓的 `Beatmap.hitObjects`
 * 是解析出来的 `circle` / `maniaHold`，正好表达同样两种形状。只有时刻与采样有意义：小节线与滚动位置只读第一个物件的开始
 * 时刻与最后一个物件的结束时刻（`barLines.ts`、`scrollAlgorithm.ts`），换掉物件之后它们才会读到换后的值。
 * `x` 取该列的中心，只是为了让这个物件与解析器出来的物件同形。输入要已按开始时间排序。
 */
export function toPlayableHitObjects(objects: readonly ColumnObject[], totalColumns: number): HitObject[] {
  return objects.map((object): HitObject => {
    const x = Math.floor(((object.column + 0.5) * 512) / totalColumns)
    if (object.kind === 'hold') {
      return { kind: 'maniaHold', x, y: 192, time: object.headTime, endTime: object.tailTime, newCombo: false, comboColourSkip: 0, samples: [...object.samples] }
    }
    return { kind: 'circle', x, y: 192, time: object.time, newCombo: false, comboColourSkip: 0, samples: [...object.samples] }
  })
}
