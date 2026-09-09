// 结算页命中位置热力图（osu! 专属，票 31 验收条第 4 行，draft 07-scoring-hp-results.md §2.8：
// "命中位置热力图（33×33 网格）| 数据源 HitEvent.Position"）。逐字移植官方几何算法，来自
// osu.Game.Rulesets.Osu/Statistics/AccuracyHeatmap.cs（pinned-b11b274d）的
// `FindRelativeHitPosition` + `AddPoint` 两段——投影公式、两套不同的"网格中心/半径"常数
// （分类用 33/2、落点用 (33-1)/2）都原样保留，没有合并成一套，官方本来就是两套。
//
// 本模块刻意不认识 osu! 具体物件形状（`OsuCircleState` 等定义在 `src/modes/osu/OsuRuleset.ts`，
// 那是"票 31 不得修改"的范围）——`extractHeatmapSourcePoints` 只用一个鸭子类型守卫
// （`sliderRef` 字段是否存在）从 `HitEvent.hitObject`/`lastHitObject` 里认出"这是一次圆圈判定
// （含滑条头，不含滑条尾——滑条尾走 `judgeSliderNested`，产出的嵌套物件形状天然没有
// `sliderRef` 字段，不需要额外过滤）"，对应官方 `HitObject is HitCircle && !(is SliderTailCircle)`
// 这一条件；只读 import 类型判断用得到的字段名，不 import 任何具体类。

import { roundHalfToEven } from '../scoring/mathUtils.ts'
import type { HitEvent } from '../scoring/hitEvent.ts'

/** 官方 `points_per_dimension`。 */
export const HEATMAP_GRID_SIZE = 33
/** 官方 `inner_portion`：内圈（"命中区"，超出的算"脱靶区"）相对整个热力图的占比。 */
const INNER_PORTION = 0.8
/** 官方 `rotation`（度）：热力图坐标系相对"上一物件→本物件"运动方向的旋转量。 */
const ROTATION_DEG = 45

export interface Point2D {
  readonly x: number
  readonly y: number
}

/**
 * 判定"网格第 (row, col) 格是否落在内圈（命中区）"——只影响渲染时这一格是画实心点还是脱靶叉，
 * 不影响落点计数本身（官方 `AddPoint` 对内圈外圈一视同仁地累加，只有初始的 Hit/MissPoint 分类
 * 用这条判据）。官方用整数网格坐标 `(c+0.5, r+0.5)` 到 `(33/2, 33/2)` 的距离比较
 * `innerRadius = (33/2) * 0.8`——注意这套中心/半径跟 `heatmapCellForRelativePosition` 里
 * 落点用的那套（`(33-1)/2` 为中心）不是同一套，官方本来就是两套常数，不要合并。
 */
export function isHeatmapCellInHitZone(row: number, col: number): boolean {
  const centre = HEATMAP_GRID_SIZE / 2
  const innerRadius = centre * INNER_PORTION
  const dx = col + 0.5 - centre
  const dy = row + 0.5 - centre
  return Math.sqrt(dx * dx + dy * dy) <= innerRadius
}

/**
 * 官方 `AccuracyHeatmap.FindRelativeHitPosition` 的逐字移植：把命中点表达成"相对于
 * 上一物件→本物件这条运动方向"的归一化向量（原点=物件中心，半径=物件半径归一到 1）。
 */
export function findRelativeHitPosition(previous: Point2D, next: Point2D, hit: Point2D, objectRadius: number): Point2D {
  const angle1 = Math.atan2(next.y - hit.y, hit.x - next.x)
  const angle2 = Math.atan2(next.y - previous.y, previous.x - next.x)
  const finalAngle = angle2 - angle1
  const normalisedDistance = Math.hypot(hit.x - next.x, hit.y - next.y) / objectRadius

  const rotatedAngle = finalAngle - (ROTATION_DEG * Math.PI) / 180
  return {
    x: -normalisedDistance * Math.cos(rotatedAngle),
    y: -normalisedDistance * Math.sin(rotatedAngle),
  }
}

/**
 * 把 `findRelativeHitPosition` 算出的归一化向量映射成网格格子下标；越界（脱靶太远）返回 null，
 * 对应官方 `AddPoint` 里的越界直接丢弃（"may be out of range when applying an offset"）。
 * 官方 `(int)Math.Round(...)` 用的是 C# 默认舍入（`MidpointRounding.ToEven`，银行家舍入），
 * 不是 JS 内置 `Math.round`（恒向正无穷）——必须用 `roundHalfToEven`。
 */
export function heatmapCellForRelativePosition(relative: Point2D): { row: number; col: number } | null {
  const localCentre = (HEATMAP_GRID_SIZE - 1) / 2
  const localRadius = localCentre * INNER_PORTION

  const localX = localCentre + localRadius * relative.x
  const localY = localCentre + localRadius * relative.y

  const row = roundHalfToEven(localY)
  const col = roundHalfToEven(localX)

  if (row < 0 || row >= HEATMAP_GRID_SIZE || col < 0 || col >= HEATMAP_GRID_SIZE) return null
  return { row, col }
}

/** 喂给 `buildHeatmapGrid` 的一个原始命中点：调用方已经从 `HitEvent` 里抽出的三个坐标。 */
export interface HeatmapSourcePoint {
  readonly lastPosition: Point2D
  readonly position: Point2D
  readonly hitPosition: Point2D
}

/** `grid[row][col]` = 落在该格的命中次数。半径非正时直接返回全 0 网格（防御性——CS 换算异常）。 */
export function buildHeatmapGrid(points: readonly HeatmapSourcePoint[], objectRadius: number): number[][] {
  const grid: number[][] = Array.from({ length: HEATMAP_GRID_SIZE }, () => new Array<number>(HEATMAP_GRID_SIZE).fill(0))
  if (objectRadius <= 0) return grid

  for (const p of points) {
    const relative = findRelativeHitPosition(p.lastPosition, p.position, p.hitPosition, objectRadius)
    const cell = heatmapCellForRelativePosition(relative)
    if (!cell) continue
    grid[cell.row]![cell.col]!++
  }
  return grid
}

/** 网格里最大的单格计数——渲染归一化用；全空时返回 0。 */
export function heatmapPeak(grid: readonly (readonly number[])[]): number {
  let peak = 0
  for (const row of grid) for (const v of row) peak = Math.max(peak, v)
  return peak
}

// ---------------------------------------------------------------------------------------------
// 从真实 HitEvent[] 抽取热力图源点：鸭子类型守卫，见文件头注释。
// ---------------------------------------------------------------------------------------------

/** 只用来做结构判断，不代表本模块认识完整的 `OsuCircleState` 形状。 */
interface OsuCircleLikeObject {
  readonly x: number
  readonly y: number
}

function isOsuCircleLikeObject(value: unknown): value is OsuCircleLikeObject {
  return (
    typeof value === 'object' &&
    value !== null &&
    'sliderRef' in value &&
    typeof (value as Record<string, unknown>).x === 'number' &&
    typeof (value as Record<string, unknown>).y === 'number'
  )
}

/**
 * 从命中事件序列里抽出热力图需要的三元组：上一物件坐标 / 本物件坐标 / 命中坐标。
 * 对应官方过滤条件 `e.HitObject is HitCircle && !(is SliderTailCircle) && e.Position != null &&
 * e.LastHitObject != null`——`sliderRef` 字段守卫天然把滑条尾（走 `judgeSliderNested`、
 * 嵌套物件形状没有这个字段）与转盘 tick 排除在外，不需要额外按判定类型过滤。
 */
export function extractHeatmapSourcePoints(hitEvents: readonly HitEvent[]): HeatmapSourcePoint[] {
  const points: HeatmapSourcePoint[] = []
  for (const e of hitEvents) {
    if (e.position === null) continue
    if (!isOsuCircleLikeObject(e.hitObject)) continue
    if (!isOsuCircleLikeObject(e.lastHitObject)) continue
    points.push({
      lastPosition: { x: e.lastHitObject.x, y: e.lastHitObject.y },
      position: { x: e.hitObject.x, y: e.hitObject.y },
      hitPosition: e.position,
    })
  }
  return points
}
