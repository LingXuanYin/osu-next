// 滑条控制点/分段解析，移植自 ppy/osu 的
// osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs（convertPathString / convertPoints /
// mergeControlPointsLists / convertPathType）与 osu.Game/Rulesets/Objects/SliderPath.cs。
//
// **范围边界（08 号票明确划定，见 issues/08-osu-parser.md）**：本文件只负责"控制点怎么切成
// 一段一段、每段是什么类型"，不负责"曲线怎么画"。calculatePath() 对 LINEAR 分段、以及任意退化成
// 两个控制点的分段（不论声明的类型是什么）是**精确**的——两点之间无论用哪种样条插值都是同一条
// 直线，这是几何事实，不是简化。但对 3 个及以上控制点的 BEZIER / CATMULL / PERFECT_CURVE 分段，
// 这里直接把控制点当折线连（不做真正的贝塞尔/Catmull-Rom 细分或圆弧拟合）——真正的曲线求值属于
// 渲染层（17 号票），官方对此也没有可比对的 golden 坐标（CLAUDE.md："曲线几何走自洽性回归"）。
// 08 号票的全部验收断言（分段解析出的控制点位置/类型、以及唯一一处需要弧长的官方用例
// duplicate-last-position-slider）都只经过两点退化路径，因此这个简化不影响任何验收结果；
// stacking.ts 用到的滑条端点位置同理全部来自线性(L)滑条。

export interface Vec2 {
  x: number
  y: number
}

export type SplineKind = 'catmull' | 'bezier' | 'linear' | 'perfectCurve' | 'bSpline'

export interface PathType {
  kind: SplineKind
  /** 仅 kind === 'bSpline' 时有意义：lazer 专属写法 "B3|..." 显式声明的阶数。 */
  degree?: number
}

export const PathType = {
  CATMULL: { kind: 'catmull' } as PathType,
  BEZIER: { kind: 'bezier' } as PathType,
  LINEAR: { kind: 'linear' } as PathType,
  PERFECT_CURVE: { kind: 'perfectCurve' } as PathType,
  bSpline(degree: number): PathType {
    return { kind: 'bSpline', degree }
  },
}

export function pathTypesEqual(a: PathType | null, b: PathType | null): boolean {
  if (a === null || b === null) return a === b
  return a.kind === b.kind && a.degree === b.degree
}

export interface PathControlPoint {
  position: Vec2
  /** null = 延续上一个分段；非 null = 本点开启一个新分段，类型即为此值。 */
  type: PathType | null
}

/** LegacyBeatmapEncoder.FIRST_LAZER_VERSION：v128 起坐标是浮点、且路径分段规则不同。 */
export const FIRST_LAZER_VERSION = 128

function vecEquals(a: Vec2, b: Vec2): boolean {
  return a.x === b.x && a.y === b.y
}

function isLinear(p0: Vec2, p1: Vec2, p2: Vec2): boolean {
  // 对齐官方 Precision.AlmostEquals(0, cross) 的默认容差；未被任何验收用例覆盖到（见文件头），
  // 这里的 epsilon 只是合理默认值。
  return Math.abs((p1.y - p0.y) * (p2.x - p0.x) - (p1.x - p0.x) * (p2.y - p0.y)) < 1e-7
}

function convertPathType(token: string): PathType {
  switch (token[0]) {
    case 'B': {
      const rest = token.slice(1)
      if (/^[0-9]+$/.test(rest)) {
        const degree = Number.parseInt(rest, 10)
        if (degree > 0) return PathType.bSpline(degree)
      }
      return PathType.BEZIER
    }
    case 'L':
      return PathType.LINEAR
    case 'P':
      return PathType.PERFECT_CURVE
    case 'C':
    default:
      return PathType.CATMULL
  }
}

function readPoint(token: string, head: Vec2, formatVersion: number): Vec2 {
  const parts = token.split(':')
  let x = Number.parseFloat(parts[0])
  let y = Number.parseFloat(parts[1])
  if (formatVersion < FIRST_LAZER_VERSION) {
    // 老格式坐标是整数——先各自截断到整数，再减去(同样已截断过的)头位置，见 Parse() 里
    // `(int)Parsing.ParseFloat(...)` 的转换点。
    x = Math.trunc(x)
    y = Math.trunc(y)
  }
  return { x: x - head.x, y: y - head.y }
}

/**
 * 把一个显式分段（相对坐标点数组）切成一个或多个"隐式分段"——当路径里出现两个连续重合的控制点时，
 * 前一段在这里结束、下一段从重合点重新开始。逐字对应 ConvertHitObjectParser.convertPoints。
 */
function convertPoints(inputType: PathType, points: Vec2[], endPoint: Vec2 | null, formatVersion: number): PathControlPoint[][] {
  const vertices: PathControlPoint[] = points.map((p) => ({ position: p, type: null }))
  let type = inputType

  if (type.kind === 'perfectCurve') {
    const endPointLength = endPoint === null ? 0 : 1

    if (formatVersion < FIRST_LAZER_VERSION) {
      if (vertices.length + endPointLength !== 3) {
        type = PathType.BEZIER
      } else if (isLinear(points[0], points[1], endPoint ?? points[2])) {
        // osu!stable 把三点共线的圆弧特判成直线。
        type = PathType.LINEAR
      }
    } else if (vertices.length + endPointLength > 3) {
      // lazer 支持少于 3 点或共线的圆弧，但超过 3 点时退回贝塞尔。
      type = PathType.BEZIER
    }
  }

  // 分段的第一个控制点必须有明确类型。
  vertices[0].type = type

  const segments: PathControlPoint[][] = []
  let startIndex = 0
  let endIndex = 0

  while (++endIndex < vertices.length) {
    if (!vecEquals(vertices[endIndex].position, vertices[endIndex - 1].position)) continue

    // 旧版 CATMULL 滑条不支持多段，相邻的隐式 CATMULL 分段视为同一段（首个控制点除外）。
    if (type.kind === 'catmull' && endIndex > 1 && formatVersion < FIRST_LAZER_VERSION) continue

    // 每段的最后一个控制点不允许再开启一个新的隐式分段。
    if (endIndex === vertices.length - 1) continue

    vertices[endIndex - 1].type = type
    segments.push(vertices.slice(startIndex, endIndex))
    startIndex = endIndex + 1
  }

  if (startIndex < endIndex) segments.push(vertices.slice(startIndex, endIndex))

  return segments
}

/**
 * 解析 `.osu` HitObjects 行里滑条那一段控制点字符串（形如 `P|224:57|B|439:298|131:316`），
 * 产出扁平的控制点列表——多个显式/隐式分段已经合并好，第一个控制点的 type 恒非 null。
 * 逐字对应 ConvertHitObjectParser.convertPathString + mergeControlPointsLists。
 */
export function parseSliderPath(pointString: string, headPosition: Vec2, formatVersion: number): PathControlPoint[] {
  const tokens = pointString.split('|')
  const points: Vec2[] = []
  const segmentStarts: Array<{ type: PathType; startIndex: number }> = []

  for (const token of tokens) {
    if (token.length > 0 && /[A-Za-z]/.test(token[0])) {
      segmentStarts.push({ type: convertPathType(token), startIndex: points.length })
      // 第一段前面隐式补一个 (0,0)（相对头部）的起点。
      if (points.length === 0) points.push({ x: 0, y: 0 })
    } else {
      points.push(readPoint(token, headPosition, formatVersion))
    }
  }

  const merged: PathControlPoint[] = []
  for (let i = 0; i < segmentStarts.length; i++) {
    const { type, startIndex } = segmentStarts[i]
    const isLast = i === segmentStarts.length - 1
    const endIndex = isLast ? points.length : segmentStarts[i + 1].startIndex
    const slice = points.slice(startIndex, endIndex)
    const endPoint = isLast ? null : points[endIndex]
    for (const segment of convertPoints(type, slice, endPoint, formatVersion)) merged.push(...segment)
  }

  return merged
}

export interface SliderGeometry {
  /** 折线化后的路径点（按 ExpectedDistance 延伸/截断之后的最终版本）。 */
  calculatedPath: Vec2[]
  /** 与 calculatedPath 等长，calculatedPath[i] 到起点的累积弧长。 */
  cumulativeLength: number[]
  /** 延伸/截断之后的最终弧长——滑条的"实际长度"以这个为准，不是控制点连线的原始长度。 */
  distance: number
}

/**
 * 计算滑条路径的折线化结果与弧长，含 ExpectedDistance 的延伸/截断规则。
 * 逐字对应 SliderPath.calculatePath() + calculateLength()，但 calculateSubPath() 只精确处理
 * LINEAR 与两点退化分段——见文件头的范围边界说明。
 */
export function computeSliderGeometry(controlPoints: readonly PathControlPoint[], expectedDistance: number | null): SliderGeometry {
  if (controlPoints.length === 0) return { calculatedPath: [], cumulativeLength: [0], distance: 0 }

  // calculatePath()
  const calculatedPath: Vec2[] = []
  let start = 0
  for (let i = 0; i < controlPoints.length; i++) {
    if (controlPoints[i].type === null && i < controlPoints.length - 1) continue

    const segmentVertices = controlPoints.slice(start, i + 1).map((c) => c.position)

    if (segmentVertices.length === 1) {
      calculatedPath.push(segmentVertices[0])
    } else if (segmentVertices.length > 1) {
      // LINEAR、以及任意退化成两点的分段：折线就是精确曲线本身。3+ 点的非 LINEAR 分段
      // 在这里被当成折线连——已知简化，见文件头。
      const subPath = segmentVertices
      const skipFirst = calculatedPath.length > 0 && subPath.length > 0 && vecEquals(calculatedPath[calculatedPath.length - 1], subPath[0])
      for (let j = skipFirst ? 1 : 0; j < subPath.length; j++) calculatedPath.push(subPath[j])
    }

    start = i
  }

  // calculateLength()
  const cumulativeLength: number[] = [0]
  let calculatedLength = 0
  for (let i = 0; i < calculatedPath.length - 1; i++) {
    calculatedLength += Math.hypot(calculatedPath[i + 1].x - calculatedPath[i].x, calculatedPath[i + 1].y - calculatedPath[i].y)
    cumulativeLength.push(calculatedLength)
  }

  if (expectedDistance !== null && calculatedLength !== expectedDistance) {
    const n = calculatedPath.length

    // osu!stable 的特例：滑条路径最后两点重合时，即使声明长度更长也不延伸。
    if (n >= 2 && vecEquals(calculatedPath[n - 1], calculatedPath[n - 2]) && expectedDistance > calculatedLength) {
      cumulativeLength.push(calculatedLength)
      return { calculatedPath, cumulativeLength, distance: cumulativeLength[cumulativeLength.length - 1] }
    }

    // 最后一个累积长度总是不对的（对应即将被截断/延伸的终点），先丢弃。
    cumulativeLength.pop()
    let pathEndIndex = calculatedPath.length - 1

    if (calculatedLength > expectedDistance) {
      // 需要截短：把多余的折线段连同其累积长度一起去掉。
      while (cumulativeLength.length > 0 && cumulativeLength[cumulativeLength.length - 1] >= expectedDistance) {
        cumulativeLength.pop()
        calculatedPath.splice(pathEndIndex, 1)
        pathEndIndex -= 1
      }
    }

    if (pathEndIndex <= 0) {
      // 声明长度非正——不允许负长度路径。
      cumulativeLength.push(0)
      return { calculatedPath, cumulativeLength, distance: 0 }
    }

    const dirX = calculatedPath[pathEndIndex].x - calculatedPath[pathEndIndex - 1].x
    const dirY = calculatedPath[pathEndIndex].y - calculatedPath[pathEndIndex - 1].y
    const len = Math.hypot(dirX, dirY) || 1
    const extend = expectedDistance - cumulativeLength[cumulativeLength.length - 1]

    calculatedPath[pathEndIndex] = {
      x: calculatedPath[pathEndIndex - 1].x + (dirX / len) * extend,
      y: calculatedPath[pathEndIndex - 1].y + (dirY / len) * extend,
    }
    cumulativeLength.push(expectedDistance)
  }

  return { calculatedPath, cumulativeLength, distance: cumulativeLength[cumulativeLength.length - 1] ?? 0 }
}

function interpolateVertices(path: Vec2[], cumulativeLength: number[], i: number, d: number): Vec2 {
  if (path.length === 0) return { x: 0, y: 0 }
  if (i <= 0) return path[0]
  if (i >= path.length) return path[path.length - 1]

  const p0 = path[i - 1]
  const p1 = path[i]
  const d0 = cumulativeLength[i - 1]
  const d1 = cumulativeLength[i]

  if (Math.abs(d1 - d0) < 1e-10) return p0

  const w = (d - d0) / (d1 - d0)
  return { x: p0.x + (p1.x - p0.x) * w, y: p0.y + (p1.y - p0.y) * w }
}

/** 路径上进度 progress∈[0,1] 处的位置。逐字对应 SliderPath.PositionAt。 */
export function positionAtProgress(geometry: SliderGeometry, progress: number): Vec2 {
  const { calculatedPath, cumulativeLength, distance } = geometry
  if (calculatedPath.length === 0) return { x: 0, y: 0 }

  const clamped = Math.min(1, Math.max(0, progress))
  const d = clamped * distance

  let i = 0
  while (i < cumulativeLength.length && cumulativeLength[i] < d) i++

  return interpolateVertices(calculatedPath, cumulativeLength, i, d)
}
