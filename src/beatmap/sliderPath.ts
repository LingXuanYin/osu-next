// 滑条控制点/分段解析，移植自 ppy/osu 的
// osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs（convertPathString / convertPoints /
// mergeControlPointsLists / convertPathType）与 osu.Game/Rulesets/Objects/SliderPath.cs。
//
// **范围**：本文件既负责"控制点怎么切成一段一段、每段是什么类型"（parseSliderPath /
// convertPoints），也负责"每段曲线具体怎么求值"（calculateSubPath 及以下的一组函数）。曲线求值
// 逐字对应 osu-framework 的 osu.Framework/Utils/PathApproximator.cs 与 CircularArcProperties.cs
// （均钉在 pinned-framework-2026.629.0，commit a0b031e，即 osu.Game.csproj 锁定的版本）：
// - LINEAR 分段直接返回控制点本身——折线就是精确曲线，这是几何事实。
// - BEZIER（含没有显式 P|/C| 前缀的隐式贝塞尔）与显式 bSpline 都走同一条路径：先用 Boehm 算法
//   在节点处拆成若干段普通贝塞尔（BEZIER 因为 Degree 恒为 null、clamp 后等价于整段不拆），
//   再对每段做自适应中点细分（De Casteljau），用二阶有限差分近似曲率、容差 BEZIER_TOLERANCE=0.25
//   作为"足够平"的终止判据——容差与终止判据都照抄参照实现，不自定义步长。
// - CATMULL 每相邻四个控制点一组（首尾各自用线性外推补一个虚拟点），每组用 catmullFindPoint
//   均匀采样 CATMULL_DETAIL=50 段；这里的 catmull-rom 实际是 uniform 参数化，不是 centripetal——
//   继承自上游的措辞（"centripetalCatmullRom"是误名，见 CLAUDE.md），照官方实现走，不要"修正"。
//   折线化之后的精简（OptimiseCatmull，SliderPath.cs:371-420）由 computeSliderGeometry 的 optimiseCatmull 选项控制，默认关。
// - PERFECT_CURVE 只在恰好 3 个控制点、且三点不(近似)共线时拟合外接圆弧，容差
//   CIRCULAR_ARC_TOLERANCE=0.1；其余情况（点数不为 3、三点共线、拟合出的采样点数达到病态量级）
//   一律回退到 BEZIER 路径，逐字对应 SliderPath.calculateSubPath 里的这条回退分支。
//
// calculatePath() 对 LINEAR 分段、以及任意退化成两个控制点的分段（不论声明的类型是什么）依旧是
// **精确**的——两点之间无论用哪种样条插值都收敛到同一条直线，这只是上面通用算法在两点输入下的
// 特例，不再是本文件单独维护的简化路径。stacking.ts 用到的滑条端点：线性(L)滑条的端点不受本文件
// 曲线求值实现的影响；Catmull(C) 滑条在 osu 物件的各处调用（堆叠、难度、判定、游玩时长）里开启
// optimiseCatmull（官方 osu Slider 的 Path 为开，Slider.cs:45），对照见 catmullOptimise.test.mts；其余曲线
// 类型的端点仍取决于本文件的求值实现。

import { officialParseCoordinate, officialTryParseInt } from './legacyNumber.ts'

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
  // 对齐官方 ConvertHitObjectParser.isLinear：`Precision.AlmostEquals(0, cross)`，cross 在官方是
  // Vector2（float）分量算出来的，走 float 重载、默认 epsilon 是 `Precision.FLOAT_EPSILON = 1e-3`
  // （不是 double 重载的 1e-7）。这条分支只在 v14 以前的旧格式坐标（parseSliderPath 的 readPoint
  // 已经把它们截断成整数）下触发，整数坐标算出的 cross 恒为整数，0 与 ≥1 之间没有中间地带，因此
  // 1e-3/1e-7 两个候选阈值在本仓库实际不可能产生不同的判定结果——但既然官方走的是 float 重载，
  // 这里就按 float 重载的默认值写，不留一个数值上凑巧对但依据错误的常量。
  return Math.abs((p1.y - p0.y) * (p2.x - p0.x) - (p1.x - p0.x) * (p2.y - p0.y)) < 1e-3
}

function convertPathType(token: string): PathType {
  switch (token[0]) {
    case 'B': {
      // 官方 ConvertHitObjectParser.cs:245-249：input.Length > 1 && int.TryParse(input.AsSpan(1), out degree) && degree > 0，否则 BEZIER。
      const degree = officialTryParseInt(token.slice(1))
      if (degree !== null && degree > 0) return PathType.bSpline(degree)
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
  // 对照官方 ConvertHitObjectParser.readPoint（:343-344）：两个分量各用 ParseFloat(…, MAX_COORDINATE_VALUE)，
  // v128 起保留浮点，之前是 (int)ParseFloat。整串不合法、超出 ±131072、或缺第二个分量（vertexSplit[1] 越界）都抛错，
  // 由 parser.ts 的逐行 try/catch 整行丢弃（官方同样如此）。
  const parts = token.split(':')
  if (parts.length < 2) throw new Error(`slider vertex without y component: "${token}"`)
  const keepFloat = formatVersion >= FIRST_LAZER_VERSION
  const x = officialParseCoordinate(parts[0], keepFloat)
  const y = officialParseCoordinate(parts[1], keepFloat)
  // 官方 :345 pos -= startPos 是 float 减法，结果存成 float（D370）。
  return { x: Math.fround(x - head.x), y: Math.fround(y - head.y) }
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

// ---- 曲线求值：逐字对应 osu-framework PathApproximator.cs / CircularArcProperties.cs ----

const BEZIER_TOLERANCE = 0.25
const CATMULL_DETAIL = 50
/**
 * 官方 `SliderPath.calculateSubPath` 的 `catmull_segment_length = catmull_detail * 2`（SliderPath.cs:406）：
 * 每个结点区间的细分点数（50 × 2 = 100）。OptimiseCatmull 每隔这么多顶点保留一个点，即结点末端。
 */
const CATMULL_SEGMENT_LENGTH = CATMULL_DETAIL * 2
// 官方 osu-framework `PathApproximator.cs:25`：`private const float circular_arc_tolerance = 0.1f`，float 常量，取 f32 值。
const CIRCULAR_ARC_TOLERANCE = Math.fround(0.1)

/**
 * 官方 `Vector2.Distance`（SliderPath.cs:401-402）与 `Vector2.Length`（SliderPath.cs:434-435）：
 * 差分、平方和、开方都是 float 运算，结果再按 double 累加。stacking.ts 的 dist 是同一个函数。
 */
function f32Dist(a: Vec2, b: Vec2): number {
  const dx = Math.fround(b.x - a.x)
  const dy = Math.fround(b.y - a.y)
  return Math.fround(Math.sqrt(Math.fround(Math.fround(dx * dx) + Math.fround(dy * dy))))
}

/** LinearToPiecewiseLinear：LINEAR 分段本来就是精确曲线，原样返回一份拷贝。 */
function linearToPiecewiseLinear(controlPoints: readonly Vec2[]): Vec2[] {
  return controlPoints.slice()
}

/**
 * bezierIsFlatEnough：二阶有限差分近似曲率，判断这段贝塞尔控制点是否已经足够"平"。
 * 官方 PathApproximator.cs:835：`(c[i-1] - 2 * c[i] + c[i+1]).LengthSquared`，逐步 float。
 */
function bezierIsFlatEnough(controlPoints: readonly Vec2[]): boolean {
  for (let i = 1; i < controlPoints.length - 1; i++) {
    const dx = Math.fround(Math.fround(controlPoints[i - 1].x - Math.fround(2 * controlPoints[i].x)) + controlPoints[i + 1].x)
    const dy = Math.fround(Math.fround(controlPoints[i - 1].y - Math.fround(2 * controlPoints[i].y)) + controlPoints[i + 1].y)
    if (Math.fround(Math.fround(dx * dx) + Math.fround(dy * dy)) > BEZIER_TOLERANCE * BEZIER_TOLERANCE * 4) return false
  }
  return true
}

/** bezierSubdivide：De Casteljau 中点细分，把一段贝塞尔控制点一分为二（左右各自等价于原曲线的一半）。 */
function bezierSubdivide(controlPoints: readonly Vec2[]): { left: Vec2[]; right: Vec2[] } {
  const count = controlPoints.length
  const midpoints = controlPoints.slice()
  const left: Vec2[] = new Array(count)
  const right: Vec2[] = new Array(count)

  for (let i = 0; i < count; i++) {
    left[i] = midpoints[0]
    right[count - i - 1] = midpoints[count - i - 1]
    for (let j = 0; j < count - i - 1; j++) {
      // 官方 PathApproximator.cs:865：`(midpoints[j] + midpoints[j + 1]) / 2`，Vector2 与 float 运算，逐步 fround。
      midpoints[j] = { x: Math.fround(Math.fround(midpoints[j].x + midpoints[j + 1].x) / 2), y: Math.fround(Math.fround(midpoints[j].y + midpoints[j + 1].y) / 2) }
    }
  }

  return { left, right }
}

/** bezierApproximate：对已经"足够平"的一段贝塞尔，用一次细分取中点得到折线近似。 */
function bezierApproximate(controlPoints: readonly Vec2[], output: Vec2[]): void {
  const count = controlPoints.length
  const { left, right } = bezierSubdivide(controlPoints)
  const l = left.slice()
  for (let i = 0; i < count - 1; i++) l[count + i] = right[i + 1]

  output.push(controlPoints[0])
  for (let i = 1; i < count - 1; i++) {
    const index = 2 * i
    // 官方 PathApproximator.cs:892-893：`0.25f * (l[index - 1] + 2 * l[index] + l[index + 1])`，float 运算，从左到右逐步 fround。
    output.push({
      x: Math.fround(0.25 * Math.fround(Math.fround(l[index - 1].x + Math.fround(2 * l[index].x)) + l[index + 1].x)),
      y: Math.fround(0.25 * Math.fround(Math.fround(l[index - 1].y + Math.fround(2 * l[index].y)) + l[index + 1].y)),
    })
  }
}

/**
 * bSplineToBezierInternal：Boehm 算法把一条 B-spline 在其节点处拆成若干段普通贝塞尔，按从左到右
 * 的顺序返回每一段的控制点数组。degree === 控制点数-1（BEZIER 类型恒如此，Degree 为 null）时
 * 不需要拆分，整段就是一条贝塞尔。
 */
function bSplineToBezierSegments(controlPoints: readonly Vec2[], degreeIn: number): Vec2[][] {
  const degree = Math.min(degreeIn, controlPoints.length - 1)
  const pointCount = controlPoints.length - 1
  const points = controlPoints.slice()

  if (degree === pointCount) return [points]

  const segments: Vec2[][] = []
  for (let i = 0; i < pointCount - degree; i++) {
    const subBezier: Vec2[] = new Array(degree + 1)
    subBezier[0] = points[i]

    for (let j = 0; j < degree - 1; j++) {
      subBezier[j + 1] = points[i + 1]
      for (let k = 1; k < degree - j; k++) {
        const l = Math.min(k, pointCount - degree - i)
        // 官方 PathApproximator.cs:807：`(l * points[i + k] + points[i + k + 1]) / (l + 1)`，Vector2 的 float 运算，逐步 fround。
        points[i + k] = {
          x: Math.fround(Math.fround(Math.fround(l * points[i + k].x) + points[i + k + 1].x) / (l + 1)),
          y: Math.fround(Math.fround(Math.fround(l * points[i + k].y) + points[i + k + 1].y) / (l + 1)),
        }
      }
    }

    subBezier[degree] = points[i + 1]
    segments.push(subBezier)
  }

  segments.push(points.slice(pointCount - degree))
  return segments
}

/**
 * BSplineToPiecewiseLinear：先按节点把 B-spline 拆成贝塞尔子段，再对每段做自适应中点细分直到
 * 满足平坦度容差。BEZIER 类型（含 PERFECT_CURVE 的回退路径）也走这里——官方把普通贝塞尔实现成
 * degree = 控制点数的 B-spline 特例，clamp 后等价于整段一次性贝塞尔，不再按节点拆分。
 */
function bSplineToPiecewiseLinear(controlPoints: readonly Vec2[], degreeIn: number): Vec2[] {
  if (controlPoints.length < 2) return controlPoints.length === 0 ? [] : [controlPoints[0]]

  const pointCount = controlPoints.length - 1
  const output: Vec2[] = []

  // 待拍平的栈：bSplineToBezierSegments 已经按从左到右顺序返回，这里反转数组使得
  // pop() 先取到最左边一段——等价于官方 Stack<Vector2[]> 经过两次反转后的出栈顺序。
  const stack = bSplineToBezierSegments(controlPoints, degreeIn).reverse()

  while (stack.length > 0) {
    const parent = stack.pop()!

    if (bezierIsFlatEnough(parent)) {
      bezierApproximate(parent, output)
      continue
    }

    const { left, right } = bezierSubdivide(parent)
    stack.push(right)
    stack.push(left)
  }

  output.push(controlPoints[pointCount])
  return output
}

/** BezierToPiecewiseLinear：无节点的普通贝塞尔，等价于 degree = 控制点数-1 的 B-spline。 */
function bezierToPiecewiseLinear(controlPoints: readonly Vec2[]): Vec2[] {
  return bSplineToPiecewiseLinear(controlPoints, Math.max(1, controlPoints.length - 1))
}

/**
 * catmullFindPoint：uniform Catmull-Rom 样条在参数 t∈[0,1] 处的取值（不是 centripetal，见文件头）。
 * 官方 PathApproximator.cs:907-916：`t`、`t2`、`t3` 与各项都是 float，按 C# 的从左到右顺序逐步 fround。
 */
function catmullFindPoint(v1: Vec2, v2: Vec2, v3: Vec2, v4: Vec2, t: number): Vec2 {
  const fr = Math.fround
  const t2 = fr(t * t)
  const t3 = fr(t * t2)
  const comp = (p1: number, p2: number, p3: number, p4: number): number => {
    const sum1 = fr(fr(2 * p2) + fr(fr(-p1 + p3) * t))
    const quad = fr(fr(fr(fr(2 * p1) - fr(5 * p2)) + fr(4 * p3)) - p4)
    const sum2 = fr(sum1 + fr(quad * t2))
    const cubic = fr(fr(fr(-p1 + fr(3 * p2)) - fr(3 * p3)) + p4)
    const sum3 = fr(sum2 + fr(cubic * t3))
    return fr(0.5 * sum3)
  }
  return { x: comp(v1.x, v2.x, v3.x, v4.x), y: comp(v1.y, v2.y, v3.y, v4.y) }
}

/** CatmullToPiecewiseLinear：每相邻四个控制点一组（首尾各自线性外推补一个虚拟点），每组均匀采样 50 段。 */
function catmullToPiecewiseLinear(controlPoints: readonly Vec2[]): Vec2[] {
  const result: Vec2[] = []

  for (let i = 0; i < controlPoints.length - 1; i++) {
    const v1 = i > 0 ? controlPoints[i - 1] : controlPoints[i]
    const v2 = controlPoints[i]
    // 官方 PathApproximator.cs:158-159：`v2 + v2 - v1`、`v3 + v3 - v2`（Vector2 float 运算）。
    const v3 = i < controlPoints.length - 1 ? controlPoints[i + 1] : { x: Math.fround(Math.fround(v2.x + v2.x) - v1.x), y: Math.fround(Math.fround(v2.y + v2.y) - v1.y) }
    const v4 = i < controlPoints.length - 2 ? controlPoints[i + 2] : { x: Math.fround(Math.fround(v3.x + v3.x) - v2.x), y: Math.fround(Math.fround(v3.y + v3.y) - v2.y) }

    for (let c = 0; c < CATMULL_DETAIL; c++) {
      // 官方 PathApproximator.cs:163-164：`(float)c / catmull_detail`，参数 t 是 float。
      result.push(catmullFindPoint(v1, v2, v3, v4, Math.fround(c / CATMULL_DETAIL)))
      result.push(catmullFindPoint(v1, v2, v3, v4, Math.fround((c + 1) / CATMULL_DETAIL)))
    }
  }

  return result
}

interface CircularArcProperties {
  isValid: boolean
  thetaStart: number
  thetaRange: number
  direction: number
  radius: number
  centre: Vec2
}

/**
 * 逐字对应 CircularArcProperties(ReadOnlySpan<Vector2>) 构造函数：给定弧上三个不同的点，解出外接
 * 圆心/半径与起始角/张角/方向。三点(近似)共线时 isValid=false（阈值对齐 Precision.AlmostEquals
 * 的 float 重载默认容差 1e-3，是官方对这个退化检测实际使用的容差，跟 convertPoints 里那个不共享）。
 */
function computeCircularArcProperties(a: Vec2, b: Vec2, c: Vec2): CircularArcProperties {
  const cross = Math.fround(Math.fround(Math.fround(b.y - a.y) * Math.fround(c.x - a.x)) - Math.fround(Math.fround(b.x - a.x) * Math.fround(c.y - a.y)))
  if (Math.abs(cross) <= 1e-3) {
    return { isValid: false, thetaStart: 0, thetaRange: 0, direction: 0, radius: 0, centre: { x: 0, y: 0 } }
  }

  // 官方 osu-framework CircularArcProperties.cs:53-81：cross、d、aSq、Centre、dA、Radius、orthoAtoC、Dot 是 float，
  // 每一步 fround；ThetaStart、ThetaEnd、ThetaRange、Direction 是 double。
  const fr = Math.fround
  const bcY = fr(b.y - c.y)
  const caY = fr(c.y - a.y)
  const abY = fr(a.y - b.y)
  const d = fr(2 * fr(fr(fr(a.x * bcY) + fr(b.x * caY)) + fr(c.x * abY)))
  const aSq = fr(fr(a.x * a.x) + fr(a.y * a.y))
  const bSq = fr(fr(b.x * b.x) + fr(b.y * b.y))
  const cSq = fr(fr(c.x * c.x) + fr(c.y * c.y))
  const cbX = fr(c.x - b.x)
  const acX = fr(a.x - c.x)
  const baX = fr(b.x - a.x)

  const centre: Vec2 = {
    x: fr(fr(fr(fr(aSq * bcY) + fr(bSq * caY)) + fr(cSq * abY)) / d),
    y: fr(fr(fr(fr(aSq * cbX) + fr(bSq * acX)) + fr(cSq * baX)) / d),
  }

  const dA = { x: fr(a.x - centre.x), y: fr(a.y - centre.y) }
  const dC = { x: fr(c.x - centre.x), y: fr(c.y - centre.y) }
  const radius = fr(Math.sqrt(fr(fr(dA.x * dA.x) + fr(dA.y * dA.y))))

  const thetaStart = Math.atan2(dA.y, dA.x)
  let thetaEnd = Math.atan2(dC.y, dC.x)
  while (thetaEnd < thetaStart) thetaEnd += 2 * Math.PI

  let direction = 1
  let thetaRange = thetaEnd - thetaStart

  // b 落在弦 AC 的哪一侧决定画弧的方向（走劣弧还是优弧）。
  const orthoX = Math.fround(c.y - a.y)
  const orthoY = -Math.fround(c.x - a.x)
  if (Math.fround(Math.fround(orthoX * baX) + Math.fround(orthoY * Math.fround(b.y - a.y))) < 0) {
    direction = -direction
    thetaRange = 2 * Math.PI - thetaRange
  }

  return { isValid: true, thetaStart, thetaRange, direction, radius, centre }
}

/**
 * amountPoints 的选取公式：discrete curvature 小于 CIRCULAR_ARC_TOLERANCE 所需的采样密度。
 * 官方 PathApproximator.cs:186：`2 * pr.Radius <= circular_arc_tolerance` 与 `1 - circular_arc_tolerance / pr.Radius` 是 float；
 * `Math.Acos` 取 double，参数是 f32 值。
 */
function circularArcAmountPoints(pr: CircularArcProperties): number {
  if (Math.fround(2 * pr.radius) <= CIRCULAR_ARC_TOLERANCE) return 2
  return Math.max(2, Math.ceil(pr.thetaRange / (2 * Math.acos(Math.fround(1 - Math.fround(CIRCULAR_ARC_TOLERANCE / pr.radius))))))
}

/** CircularArcToPiecewiseLinear：圆弧无法拟合时回退到 BezierToPiecewiseLinear。 */
function circularArcToPiecewiseLinear(controlPoints: readonly Vec2[]): Vec2[] {
  const pr = computeCircularArcProperties(controlPoints[0], controlPoints[1], controlPoints[2])
  if (!pr.isValid) return bezierToPiecewiseLinear(controlPoints)

  const amountPoints = circularArcAmountPoints(pr)
  const output: Vec2[] = []
  for (let i = 0; i < amountPoints; i++) {
    // 官方 PathApproximator.cs:192-195：fract、theta 是 double；`(float)Math.Cos(theta) * Radius` 与 `Centre + o` 是 float。
    const fract = i / (amountPoints - 1)
    const theta = pr.thetaStart + pr.direction * fract * pr.thetaRange
    const ox = Math.fround(Math.fround(Math.cos(theta)) * pr.radius)
    const oy = Math.fround(Math.fround(Math.sin(theta)) * pr.radius)
    output.push({ x: Math.fround(pr.centre.x + ox), y: Math.fround(pr.centre.y + oy) })
  }
  return output
}

/**
 * OptimiseCatmull 的精简（逐行对应 SliderPath.cs:385-419，即 osu!stable 绘制时的 6 px 精简的基础版本）。
 * 保留的点：离上一个保留点超过 6 px 的顶点、每 `catmull_detail × 2` = 100 个顶点的结点末端、路径终点。
 * 被删的那段长度不丢掉：返回值是要从路径长度里扣掉的 `optimisedLength` 增量，`computeSliderGeometry` 据此把
 * 路径长度算回官方的值，`ExpectedDistance` 的延长/截断因此不会把路径拉长。
 */
function optimiseCatmullPath(subPath: readonly Vec2[]): { path: Vec2[]; removedLength: number } {
  const optimisedPath: Vec2[] = []
  let lastStart: Vec2 | null = null
  let lengthRemovedSinceStart = 0
  let removedLength = 0

  for (let i = 0; i < subPath.length; i++) {
    if (lastStart === null) {
      optimisedPath.push(subPath[i])
      lastStart = subPath[i]
      continue
    }

    // 官方 SliderPath.cs:401-402：`Vector2.Distance` 是 float，加到 double 的 lengthRemovedSinceStart 上。
    const distFromStart = f32Dist(lastStart, subPath[i])
    lengthRemovedSinceStart += f32Dist(subPath[i - 1], subPath[i])

    // 官方注释：Either 6px from the start, the last vertex at every knot, or the end of the path.
    if (distFromStart > 6 || (i + 1) % CATMULL_SEGMENT_LENGTH === 0 || i === subPath.length - 1) {
      optimisedPath.push(subPath[i])
      removedLength += lengthRemovedSinceStart - distFromStart
      lastStart = null
      lengthRemovedSinceStart = 0
    }
  }

  return { path: optimisedPath, removedLength }
}

/**
 * 逐字对应 SliderPath.calculateSubPath：按分段类型分派到具体的曲线求值。PERFECT_CURVE 只在
 * 恰好 3 个控制点、三点不共线、且预计采样点数低于 1000（官方对病态超长圆弧的保护性上限）时才
 * 真正拟合圆弧，其余一律回退到 BEZIER 路径（degree = 控制点数，clamp 后等价于整段贝塞尔）。
 *
 * `optimiseCatmull` 对应官方 `SliderPath.OptimiseCatmull`：只影响 Catmull 分段；返回的 `removedLength` 是这一段
 * 被精简掉的长度（官方的 `optimisedLength` 增量），其余类型恒为 0。
 */
function calculateSubPath(segmentVertices: readonly Vec2[], type: PathType, optimiseCatmull: boolean): { path: Vec2[]; removedLength: number } {
  if (type.kind === 'linear') return { path: linearToPiecewiseLinear(segmentVertices), removedLength: 0 }
  if (type.kind === 'catmull') {
    const subPath = catmullToPiecewiseLinear(segmentVertices)
    if (!optimiseCatmull) return { path: subPath, removedLength: 0 }
    return optimiseCatmullPath(subPath)
  }

  if (type.kind === 'perfectCurve' && segmentVertices.length === 3) {
    const pr = computeCircularArcProperties(segmentVertices[0], segmentVertices[1], segmentVertices[2])
    if (pr.isValid) {
      const amountPoints = circularArcAmountPoints(pr)
      if (amountPoints < 1000) {
        const subPath = circularArcToPiecewiseLinear(segmentVertices)
        if (subPath.length > 0) return { path: subPath, removedLength: 0 }
      }
    }
  }

  const degree = type.kind === 'bSpline' ? type.degree : undefined
  return { path: bSplineToPiecewiseLinear(segmentVertices, degree ?? segmentVertices.length), removedLength: 0 }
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
 * 逐字对应 SliderPath.calculatePath() + calculateLength()。
 */
export interface SliderGeometryOptions {
  /**
   * 对应官方 `SliderPath.OptimiseCatmull`（SliderPath.cs:160）。官方只在 osu! 的 `Slider` 上打开
   * （`osu.Game.Rulesets.Osu/Objects/Slider.cs:45`）；catch 的 JuiceStream 与 legacy 的 ConvertSlider 都是关的。
   * 默认 false，调用方逐个写明开或关。
   */
  readonly optimiseCatmull?: boolean
}

export function computeSliderGeometry(controlPoints: readonly PathControlPoint[], expectedDistance: number | null, options: SliderGeometryOptions = {}): SliderGeometry {
  if (controlPoints.length === 0) return { calculatedPath: [], cumulativeLength: [0], distance: 0 }
  const optimiseCatmull = options.optimiseCatmull ?? false

  // calculatePath()：官方 `optimisedLength` 在这里累积（SliderPath.cs:291 清零，:412 每次精简时 += ）。
  const calculatedPath: Vec2[] = []
  let optimisedLength = 0
  let start = 0
  for (let i = 0; i < controlPoints.length; i++) {
    if (controlPoints[i].type === null && i < controlPoints.length - 1) continue

    const segmentVertices = controlPoints.slice(start, i + 1).map((c) => c.position)

    if (segmentVertices.length === 1) {
      calculatedPath.push(segmentVertices[0])
    } else if (segmentVertices.length > 1) {
      const segmentType = controlPoints[start].type ?? PathType.LINEAR
      const { path: subPath, removedLength } = calculateSubPath(segmentVertices, segmentType, optimiseCatmull)
      optimisedLength += removedLength
      const skipFirst = calculatedPath.length > 0 && subPath.length > 0 && vecEquals(calculatedPath[calculatedPath.length - 1], subPath[0])
      for (let j = skipFirst ? 1 : 0; j < subPath.length; j++) calculatedPath.push(subPath[j])
    }

    start = i
  }

  // calculateLength()：官方 `calculatedLength = optimisedLength`（SliderPath.cs:428），即精简掉的长度先计入，
  // 之后 ExpectedDistance 的延长/截断才以这个总长为准，所以路径不会因为精简而被延长。
  const cumulativeLength: number[] = [0]
  let calculatedLength = optimisedLength
  for (let i = 0; i < calculatedPath.length - 1; i++) {
    // 官方 SliderPath.cs:434-435：`Vector2 diff = …; calculatedLength += diff.Length`，Length 是 float，加到 double 上。
    calculatedLength += f32Dist(calculatedPath[i], calculatedPath[i + 1])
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

    // 官方 SliderPath.cs:480、482：`dir = (…).Normalized()`、`dir * (float)(expectedDistance - cumulativeLength[^1])`、
    // `p + …`，全是 float；extend 的 `(float)` 截断在这里 fround。`Normalized()` 来自 osuTK（ppy/osuTK，不在两棵参照树里）：
    // `src/osuTK/Math/Vector2.cs:171-176` 的 `Normalized()` 调 `Normalize()`，`:180-185` 的 `Normalize()` 是
    // `float scale = 1.0f / this.Length; X *= scale; Y *= scale;`；`Length`（:103-109）是 `(float)System.Math.Sqrt(X * X + Y * Y)`。
    // 该文件最后一次改动是 2018-11-01；osu-framework 2026.629.0 的 csproj 引用 `ppy.osuTK.NS20` 1.0.211。
    // 所以下面的 `v * (1/len)`（倒数先 fround 再乘分量）就是官方的步骤，`len` 同样是 float 的 `Length`。
    // oracle 读数与之一致：换成 `v / len` 时 228 个滑条终点里 X 有 9 个、Y 有 6 个逐位不等，2842 个 catch 嵌套 X 里 84 个不等，
    // 72 个 catch 星级里 18 个不等（都在 1e-5 内）；换成 `v * (1/len)` 后三组全部逐位相等（19i 段 C2 的 H1 副本）。
    // 倒数改在 double 里算（H1b）时读数与 `v / len` 原版逐个相同，被否决。
    const dirX = Math.fround(calculatedPath[pathEndIndex].x - calculatedPath[pathEndIndex - 1].x)
    const dirY = Math.fround(calculatedPath[pathEndIndex].y - calculatedPath[pathEndIndex - 1].y)
    // 有意偏离官方：最后两个路径点重合时 dirX = dirY = 0，`Length` 为 0。官方 `Normalized()` 的
    // `1.0f / this.Length` 是 +Inf，`0 · +Inf` 为 NaN，`dir` 成了 NaN，`calculatedPath[pathEndIndex]` 的位置随之变成 NaN
    // （`SliderPath.cs:480`、`:482`；`Normalize()` 的出处见上）。本仓不复制 NaN：`|| 1` 让倒数取 1，方向取 0，延长段落留在前一点上
    // （终点 = 前一个路径点，累积长度照记 expectedDistance）。理由：NaN 位置会流进渲染与判定（滑条的位置、接盘判定的 X），
    // 官方这里没有可对照的数值，保留一个有限的位置比复制 NaN 稳妥。
    const len = Math.fround(Math.sqrt(Math.fround(Math.fround(dirX * dirX) + Math.fround(dirY * dirY)))) || 1
    const invLen = Math.fround(1 / len)
    const extend = Math.fround(expectedDistance - cumulativeLength[cumulativeLength.length - 1])

    calculatedPath[pathEndIndex] = {
      x: Math.fround(calculatedPath[pathEndIndex - 1].x + Math.fround(Math.fround(dirX * invLen) * extend)),
      y: Math.fround(calculatedPath[pathEndIndex - 1].y + Math.fround(Math.fround(dirY * invLen) * extend)),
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

  // 官方 SliderPath.cs:520-521：`double w = (d - d0) / (d1 - d0)`，`p0 + (p1 - p0) * (float)w`；w 在乘法里截成 float，乘加都是 float。
  const w = Math.fround((d - d0) / (d1 - d0))
  return { x: Math.fround(p0.x + Math.fround(Math.fround(p1.x - p0.x) * w)), y: Math.fround(p0.y + Math.fround(Math.fround(p1.y - p0.y) * w)) }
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
