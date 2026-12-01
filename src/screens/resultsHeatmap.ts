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

// ---------------------------------------------------------------------------------------------
// 底盘的几何：深色内圆 + 白描边、±45° 辅线、箭头、Overshoot / Undershoot 文字。
// 逐项取自官方 `AccuracyHeatmap.cs:65-171`（`load()` 里的第一个 Container）；图的边长取官方 `Height = 150 + 15 + StatisticItem.FONT_SIZE * 2`
// （`OsuRuleset.cs:382`，`latest-20261126`，commit 49ebb6e；旧钉点是 250）。画在一个 `viewBox` 为 `0 0 191 191` 的 SVG 里，由 `Results.svelte` 渲染；
// 下面只给数，不画。线宽 2、文字 12、箭头臂 10 是官方的绝对数，所以 viewBox 的边长要等于图的边长（一个 viewBox 单位 = 一个官方单位），不能画 250 再缩放。
// ---------------------------------------------------------------------------------------------

/**
 * 官方图高：`150 + 15 + StatisticItem.FONT_SIZE × 2` = 191（`OsuRuleset.cs:382`，`latest-20261126`，commit 49ebb6e；旧钉点 `OsuRuleset.cs:349` 是 `Height = 250`）。
 * 官方按「150 的直方图 + 间距 15 + 两行 13 的表」算出，使它与同一行的 Timing Distribution 卡等高（本仓的表另有可见的释义行，所以实际略矮一截）。图内是 `FillMode.Fit` 的正方形（`AccuracyHeatmap.cs:70`）。
 */
export const HEATMAP_BOX = 150 + 15 + 13 * 2
/** 官方 `line_thickness`（`:47`）：内圆描边与辅线、箭头的粗细。 */
export const HEATMAP_LINE_THICKNESS = 2
/** 官方 `line_extension`（`:63`）：辅线比内圆长出的部分（占图边长的比例）。 */
const LINE_EXTENSION = 0.2
/** 内圆深色（`:90` 的 `#202624`，写在 `.cs` 里的常量，可抄）。 */
export const HEATMAP_DISC_FILL = '#202624'
/** 官方斜线容器的内边距（`:96` 的 `MarginPadding(1)`）。 */
const ROTATED_PADDING = 1
/** 官方箭头臂的长度（`:153`、`:164` 的 `Height = 10`）。 */
const ARROW_ARM_LENGTH = 10
/** 官方文字字号（`:126`、`:137` 的 `OsuFont.GetFont(size: 12)`）与文字的内边距（`:129`、`:141`）。 */
export const HEATMAP_LABEL_FONT_SIZE = 12
export const HEATMAP_LABEL_PADDING = 2

export interface HeatmapGuideGeometry {
  /** 图的中心（SVG 用户单位，原点在左上）。 */
  readonly centre: number
  /** 内圆半径：`size × inner_portion / 2`（`:83`）。 */
  readonly discRadius: number
  /** 辅线的半长：内边距 1 之后的容器边长 × `(0.8 + 0.2)`，再取一半（`:110`、`:121`）。 */
  readonly lineHalfLength: number
  /** 旋转容器的转角（度，顺时针为正）：`rotation = 45`（`:39`）；一条线再转 `-90`（`:112`），所以两条线是 `/` 与 `\`。 */
  readonly rotationDeg: number
  /** 箭头尖在旋转坐标系里的 y（负值朝上）：`-(0.8 + 0.2) / 2 × 容器边长`（`:150`、`:161`）；它在屏幕上落在右上。 */
  readonly arrowTipY: number
  readonly arrowArmLength: number
  /** 两个文字在屏幕上的锚点（`Overshoot` 在右上、`Undershoot` 在左下，文字不旋转：`-rotation` 抵消容器的转角）。 */
  readonly overshootAnchor: Point2D
  readonly undershootAnchor: Point2D
}

export function heatmapGuideGeometry(size: number = HEATMAP_BOX): HeatmapGuideGeometry {
  const centre = size / 2
  const container = size - ROTATED_PADDING * 2
  const half = (container * (INNER_PORTION + LINE_EXTENSION)) / 2
  const diagonal = Math.SQRT1_2
  return {
    centre,
    discRadius: (size * INNER_PORTION) / 2,
    lineHalfLength: half,
    rotationDeg: ROTATION_DEG,
    arrowTipY: -half,
    arrowArmLength: ARROW_ARM_LENGTH,
    // 旋转坐标系里的 (0, ∓half) 经顺时针 45° 转到屏幕：(± half·sin45, ∓ half·cos45)。
    overshootAnchor: { x: centre + half * diagonal, y: centre - half * diagonal },
    undershootAnchor: { x: centre - half * diagonal, y: centre + half * diagonal },
  }
}
