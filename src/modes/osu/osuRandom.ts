// osu! 的 Random（缩写 RD）：重新摆放每个物件的位置。逐行移植官方 `OsuModRandom.ApplyToBeatmap` 与它调用的
// `OsuHitObjectGenerationUtils`（两个 partial 文件），pinned-b11b274d，`git show` 只读核对：
//   - osu.Game.Rulesets.Osu/Mods/OsuModRandom.cs:42-162（抽数次序、角度公式、`shouldStartNewSection`、`shouldApplyFlowChange`）
//   - osu.Game.Rulesets.Osu/Utils/OsuHitObjectGenerationUtils.cs（`RotateAwayFromEdge` :41、`RotateVectorTowardsVector` :89、
//     `FlipSliderInPlaceHorizontally` :144、`RotateSlider` :156、`IsHitObjectOnBeat` :193、`RandomGaussian` :211）
//   - osu.Game.Rulesets.Osu/Utils/OsuHitObjectGenerationUtils.Reposition.cs（`GeneratePositionInfos` :30、`RepositionHitObjects` :68、
//     `computeModifiedPosition` :128、`clampHitCircleToPlayfield` :177、`clampSliderToPlayfield` :194、`applyDecreasingShift` :244、
//     `CalculatePossibleMovementBounds` :266、`calculateCentreOfMass` :324、`getSliderRotation` :352、`getAngleDifference` :364）
//
// 相位（`WorkingBeatmap.GetPlayableBeatmap`）：HR 的反射在 P6（`ApplyToHitObject`）、堆叠在 P8（`OsuBeatmapProcessor.PostProcess`）、
// RD 在 P9（`IApplicableToBeatmap`）。所以本函数的输入是**已经算好堆叠高度**的物件，输出的 `stackHeight` 原样不变。官方
// `OsuHitObject.StackedPosition => Position + StackOffset`、`StackOffset` 由当前 `Position` 之外的 `StackHeight` 与 `Scale` 算出
// （OsuHitObject.cs:77-98），RD 只改 `Position` 与滑条路径、从不改 `StackHeight`，所以 RD 之后的堆叠偏移仍是 RD 之前算出的高度，
// 加在新位置上（推断 I2，已回源核实，见报告与单测里对 oracle 的 `stackedX/Y` 的核对）。
//
// **float32**：官方的位置（`Vector2`）、角度、距离、`ObjectPositionInfo` 的三个字段都是 C# `float`，每一步 float 运算都要在 float32 精度
// 下舍入。这里每个官方发生 float 舍入的地方都套一次 `Math.fround`：
//   - float 的 `+ - * /` 与 `Math.Max/Min/Clamp`：双精度做一次、`Math.fround` 一次（53 位 ≥ 2×24+2，二次舍入与直接舍入相同）；
//   - `Vector2.Length`：`(float)Math.Sqrt(X*X + Y*Y)`，X*X、Y*Y、和各舍入一次（osuTK `Vector2.Length`，推断：osuTK 源码不在参照树，
//     单测对 oracle 的位置逐个比，差在容差内）；
//   - `Vector2 / float`：osuTK 沿用 OpenTK 3 的写法，乘倒数（`vec * (1.0f / scale)`），只在 `calculateCentreOfMass` 里用到（推断，同上）；
//   - `Vector2.LengthFast`（`playfield_diagonal`）：OpenTK 的快速反平方根（魔数 0x5f375a86，一步牛顿迭代），不是精确的 640；
//   - `MathF.Atan2/Cos/Sin`：`Math.fround(Math.atan2(...))` 等，双精度库函数再舍入（官方走 C 运行时的 float 版本，最后一位可能不同；
//     这是本移植与 oracle 之间位置偏差的主要来源，量级 1e-5 px）；
//   - `Math.Exp`、`Math.Log`、`Math.Sin`（`RandomGaussian`、`getRelativeTargetAngle`）是 double 运算，只在官方写了 `(float)` 的地方舍入；
//   - 滑条路径：本仓 `sliderPath.ts` 全程 double，官方 `SliderPath` 的路径点是 float32。路径点在这里舍入成 float32，`PositionAt`
//     的最后一步插值（`p0 + (p1 - p0) * (float)w`）按 float 做；路径近似本身（Bézier 细分、圆弧）两边的差异没有处理。
//   - `RandomGaussian` 里的 `0.6f`、`0.4f`、`0.0008f`、`0.002f` 是 float 字面量：与 double 的 `NextDouble()` 比较时，先把 0.6f 加宽成
//     0.6000000238418579，所以这里写 `Math.fround(0.6)`，不是 0.6。
//
// 结果是新数组（不改入参）：每个物件换成新对象，`x`、`y`、滑条的 `controlPoints` 是 float32 值；转盘原样。

import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import type { StackedObject } from '../../beatmap/stacking.ts'
import { computeSliderGeometry, type PathControlPoint } from '../../beatmap/sliderPath.ts'
import { csToRadius } from '../../difficulty/difficultyRanges.ts'
import { DotNetRandom } from '../../mods/dotnetRandom.ts'
import type { SelectedModSettings } from '../../mods/modSettings.ts'
import { randomSeedOf, randomSettingsOf } from '../../mods/modSettingsConsumers.ts'

const f = Math.fround

// ---------------------------------------------------------------------------------------------------------------- 向量（float32）

interface V {
  readonly x: number
  readonly y: number
}

function v(x: number, y: number): V {
  return { x: f(x), y: f(y) }
}

const ZERO: V = { x: 0, y: 0 }

function add(a: V, b: V): V {
  return v(a.x + b.x, a.y + b.y)
}

function sub(a: V, b: V): V {
  return v(a.x - b.x, a.y - b.y)
}

/** `Vector2 * float`（标量先是 float32 值）。 */
function mul(a: V, s: number): V {
  return v(a.x * s, a.y * s)
}

/** osuTK `Vector2 / float`：乘倒数，`float mult = 1.0f / scale; vec.X *= mult`。 */
function div(a: V, scale: number): V {
  return mul(a, f(1 / scale))
}

/** `Vector2.Length`：`(float)Math.Sqrt(X * X + Y * Y)`，平方与求和都是 float。 */
function length(a: V): number {
  return f(Math.sqrt(f(f(a.x * a.x) + f(a.y * a.y))))
}

// 官方的 float 常量。
const PI = f(Math.PI) // MathF.PI
const TWO_PI = f(2 * PI) // 2 * MathF.PI

const bits = new DataView(new ArrayBuffer(4))

/** OpenTK `MathHelper.InverseSqrtFast(float)`：位运算给初值，一步牛顿迭代。 */
function inverseSqrtFast(x: number): number {
  const xhalf = f(0.5 * x)
  bits.setFloat32(0, x)
  let i = bits.getInt32(0)
  i = (0x5f375a86 - (i >> 1)) | 0
  bits.setInt32(0, i)
  x = bits.getFloat32(0)
  return f(x * f(1.5 - f(f(xhalf * x) * x)))
}

/** `Vector2.LengthFast`：`1.0f / InverseSqrtFast(X * X + Y * Y)`。 */
function lengthFast(a: V): number {
  return f(1 / inverseSqrtFast(f(f(a.x * a.x) + f(a.y * a.y))))
}

/** `OsuPlayfield.BASE_SIZE`。 */
const BASE_SIZE: V = { x: 512, y: 384 }
const PLAYFIELD_MIDDLE: V = { x: 256, y: 192 } // BASE_SIZE / 2，两处同值（`playfield_middle`、`playfield_centre`）

/** `OsuModRandom.playfield_diagonal = OsuPlayfield.BASE_SIZE.LengthFast`（OsuModRandom.cs:38）。 */
export const OSU_PLAYFIELD_DIAGONAL: number = lengthFast(BASE_SIZE)

// OsuHitObjectGenerationUtils.cs:18-21：`playfield_edge_ratio = 0.375f`，两个边距都是 float 乘法的精确结果。
const BORDER_DISTANCE_X = f(BASE_SIZE.x * f(0.375))
const BORDER_DISTANCE_Y = f(BASE_SIZE.y * f(0.375))

/** `Math.Clamp(float, float, float)`：min > max 时官方抛 `ArgumentException`；NaN 原样通过。 */
function clamp(value: number, min: number, max: number): number {
  if (min > max) throw new RangeError(`Math.Clamp: min ${min} is greater than max ${max} (the official implementation throws ArgumentException)`)
  if (value < min) return min
  if (value > max) return max
  return value
}

// ---------------------------------------------------------------------------------------------------------------- 工作中的物件

/** 官方 `OsuHitObject` 在 RD 里被读写的那几个字段；位置与滑条路径是可变的，其余只读。 */
interface WorkObject {
  readonly kind: 'circle' | 'slider' | 'spinner'
  readonly source: HitObject
  readonly time: number
  readonly newCombo: boolean
  indexInCurrentCombo: number
  /** `Position`（float32）。 */
  position: V
  /** 滑条的控制点（相对于 `position`，float32）；`Path` 整体替换，和官方的 `slider.Path = new SliderPath(...)` 一样。 */
  controlPoints: readonly PathControlPoint[]
  readonly expectedDistance: number | null
  readonly slides: number
  /** `(float)Radius`（官方 `OBJECT_RADIUS * Scale`，CS 是应用 mod 之后的）。 */
  readonly radius: number
  path: PathCache | null
}

interface PathCache {
  /** `SliderPath.CalculatedPath`：按 ExpectedDistance 延伸/截断之后，float32。 */
  readonly points: readonly V[]
  /** 累积长度（double，官方 `cumulativeLength` 是 `List<double>`）。 */
  readonly cumulative: readonly number[]
  /** `SliderPath.Distance`。 */
  readonly distance: number
}

function pathOf(o: WorkObject): PathCache {
  if (o.path === null) {
    // 官方 `Slider.Path` 的 `OptimiseCatmull = true`（Slider.cs:45）；堆叠、难度、判定、游玩时长四处都开了（12c），这里读同一条路径。
    const geometry = computeSliderGeometry(o.controlPoints, o.expectedDistance, { optimiseCatmull: true })
    o.path = { points: geometry.calculatedPath.map((p) => v(p.x, p.y)), cumulative: geometry.cumulativeLength, distance: geometry.distance }
  }
  return o.path
}

/** `SliderPath.PositionAt(progress)`（SliderPath.cs:205-211、:500-523）：最后一步插值是 `p0 + (p1 - p0) * (float)w`。 */
function pathPositionAt(o: WorkObject, progress: number): V {
  const { points, cumulative, distance } = pathOf(o)
  if (points.length === 0) return ZERO

  const d = Math.min(1, Math.max(0, progress)) * distance
  let i = 0
  while (i < cumulative.length && cumulative[i]! < d) i++

  if (i <= 0) return points[0]!
  if (i >= points.length) return points[points.length - 1]!

  const p0 = points[i - 1]!
  const p1 = points[i]!
  const d0 = cumulative[i - 1]!
  const d1 = cumulative[i]!
  if (Math.abs(d0 - d1) <= 1e-7) return p0 // `Precision.AlmostEquals(double, double)`：DOUBLE_EPSILON = 1e-7
  const w = (d - d0) / (d1 - d0)
  return add(p0, mul(sub(p1, p0), f(w)))
}

function setControlPoints(o: WorkObject, points: readonly PathControlPoint[]): void {
  o.controlPoints = points
  o.path = null
}

/** `Slider.EndPosition = Position + this.CurvePositionAt(1)`（Slider.cs:35）；`CurvePositionAt(1)` 在奇数个 span 时是路径终点，偶数个时回到起点。 */
function endPositionOf(o: WorkObject): V {
  if (o.kind !== 'slider') return o.position
  return add(o.position, pathPositionAt(o, o.slides % 2 === 1 ? 1 : 0))
}

/** `getSliderRotation`：`MathF.Atan2` 路径终点向量（`PositionAt(1)`，不管 span 数）。 */
function sliderRotation(o: WorkObject): number {
  const end = pathPositionAt(o, 1)
  return f(Math.atan2(end.y, end.x))
}

// ---------------------------------------------------------------------------------------------------------------- OsuHitObjectGenerationUtils

/** `rotateVector`（OsuHitObjectGenerationUtils.cs:178）。 */
function rotateVector(vector: V, rotation: number): V {
  const angle = f(f(Math.atan2(vector.y, vector.x)) + rotation)
  const len = length(vector)
  return v(f(len * f(Math.cos(angle))), f(len * f(Math.sin(angle))))
}

/** `RotateSlider`（:156）：每个控制点绕起点转；`slider.Path = new SliderPath(points, ExpectedDistance)` 保留类型。 */
function rotateSlider(o: WorkObject, rotation: number): void {
  setControlPoints(
    o,
    o.controlPoints.map((p) => ({ position: rotateVector(p.position, rotation), type: p.type })),
  )
}

/** `FlipSliderInPlaceHorizontally`（:144）：控制点的 x 取负。 */
function flipSliderInPlaceHorizontally(o: WorkObject): void {
  setControlPoints(
    o,
    o.controlPoints.map((p) => ({ position: v(-p.position.x, p.position.y), type: p.type })),
  )
}

/** `RotateVectorTowardsVector`（:89）。 */
function rotateVectorTowardsVector(initial: V, destination: V, rotationRatio: number): V {
  const initialAngle = f(Math.atan2(initial.y, initial.x))
  const destAngle = f(Math.atan2(destination.y, destination.x))

  let diff = f(destAngle - initialAngle)
  while (diff < -PI) diff = f(diff + TWO_PI)
  while (diff > PI) diff = f(diff - TWO_PI)

  const finalAngle = f(initialAngle + f(rotationRatio * diff))
  const len = length(initial)
  return v(f(len * f(Math.cos(finalAngle))), f(len * f(Math.sin(finalAngle))))
}

/** `RotateAwayFromEdge`（:41），`rotationRatio` 默认 0.5f。 */
function rotateAwayFromEdge(prevObjectPos: V, posRelativeToPrev: V, rotationRatio = 0.5): V {
  let relativeRotationDistance = 0

  if (prevObjectPos.x < PLAYFIELD_MIDDLE.x) {
    relativeRotationDistance = Math.max(f(f(BORDER_DISTANCE_X - prevObjectPos.x) / BORDER_DISTANCE_X), relativeRotationDistance)
  } else {
    relativeRotationDistance = Math.max(f(f(prevObjectPos.x - f(BASE_SIZE.x - BORDER_DISTANCE_X)) / BORDER_DISTANCE_X), relativeRotationDistance)
  }

  if (prevObjectPos.y < PLAYFIELD_MIDDLE.y) {
    relativeRotationDistance = Math.max(f(f(BORDER_DISTANCE_Y - prevObjectPos.y) / BORDER_DISTANCE_Y), relativeRotationDistance)
  } else {
    relativeRotationDistance = Math.max(f(f(prevObjectPos.y - f(BASE_SIZE.y - BORDER_DISTANCE_Y)) / BORDER_DISTANCE_Y), relativeRotationDistance)
  }

  return rotateVectorTowardsVector(posRelativeToPrev, sub(PLAYFIELD_MIDDLE, prevObjectPos), Math.min(1, f(relativeRotationDistance * rotationRatio)))
}

/** `IsHitObjectOnBeat`（:193）：全是 double 运算，`%` 是 fmod。 */
function isHitObjectOnBeat(beatmap: Beatmap, time: number, downbeatsOnly = false): boolean {
  const timingPoint = beatmap.controlPoints.timingPointAt(time)
  const timeSinceTimingPoint = time - timingPoint.time

  let beatLength = timingPoint.beatLength
  if (downbeatsOnly) beatLength *= timingPoint.timeSignature

  // Ensure within 1ms of expected location.
  return Math.abs(timeSinceTimingPoint + 1) % beatLength < 2
}

/** `RandomGaussian(rng, mean = 0, stdDev)`（:211）：每次抽两个 `NextDouble()`，余弦那一支丢弃。 */
function randomGaussian(rng: DotNetRandom, stdDev: number): number {
  // Generate 2 random numbers in the interval (0,1].
  const x1 = 1 - rng.nextDouble()
  const x2 = 1 - rng.nextDouble()

  const stdNormal = Math.sqrt(-2 * Math.log(x1)) * Math.sin(2 * Math.PI * x2)
  return f(0 + f(stdDev * f(stdNormal)))
}

// ---------------------------------------------------------------------------------------------------------------- 位置信息与重定位

interface PositionInfo {
  readonly obj: WorkObject
  relativeAngle: number
  distanceFromPrevious: number
  rotation: number
}

/** `GeneratePositionInfos`（Reposition.cs:30）。 */
function generatePositionInfos(objects: readonly WorkObject[]): PositionInfo[] {
  const infos: PositionInfo[] = []
  let previousPosition = PLAYFIELD_MIDDLE
  let previousAngle = 0

  for (const obj of objects) {
    const relativePosition = sub(obj.position, previousPosition)
    let absoluteAngle = f(Math.atan2(relativePosition.y, relativePosition.x))
    const relativeAngle = f(absoluteAngle - previousAngle)

    const info: PositionInfo = { obj, relativeAngle, distanceFromPrevious: length(relativePosition), rotation: 0 }
    infos.push(info)

    if (obj.kind === 'slider') {
      const absoluteRotation = sliderRotation(obj)
      info.rotation = f(absoluteRotation - absoluteAngle)
      absoluteAngle = absoluteRotation
    }

    previousPosition = endPositionOf(obj)
    previousAngle = absoluteAngle
  }

  return infos
}

interface WorkingObject {
  readonly info: PositionInfo
  readonly obj: WorkObject
  readonly rotationOriginal: number
  positionModified: V
  endPositionModified: V
}

/** `CalculatePossibleMovementBounds`（Reposition.cs:266）：`RectangleF` 的 `Right = X + Width`、`Bottom = Y + Height` 都是 float 加法。 */
function possibleMovementBounds(slider: WorkObject): { left: number; top: number; width: number; height: number; right: number; bottom: number } {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity

  for (const p of pathOf(slider).points) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }

  // Take the circle radius into account.
  const radius = slider.radius
  minX = f(minX - radius)
  minY = f(minY - radius)
  maxX = f(maxX + radius)
  maxY = f(maxY + radius)

  const left = f(-minX)
  const right = f(BASE_SIZE.x - maxX)
  const top = f(-minY)
  const bottom = f(BASE_SIZE.y - maxY)

  const width = f(right - left)
  const height = f(bottom - top)
  return { left, top, width, height, right: f(left + width), bottom: f(top + height) }
}

/** `clampToPlayfieldWithPadding`（Reposition.cs:311）。 */
function clampToPlayfieldWithPadding(position: V, padding: number): V {
  return v(clamp(position.x, padding, f(BASE_SIZE.x - padding)), clamp(position.y, padding, f(BASE_SIZE.y - padding)))
}

/** `getAngleDifference`（:364）：`%` 是 fmod。 */
function angleDifference(angle1: number, angle2: number): number {
  const diff = f(Math.abs(f(angle1 - angle2)) % TWO_PI)
  return Math.min(diff, f(TWO_PI - diff))
}

/** `calculateCentreOfMass`（:324）。 */
function calculateCentreOfMass(slider: WorkObject): V {
  const sampleStep = 50
  const { distance } = pathOf(slider)

  // just sample the start and end positions if the slider is too short
  if (distance <= sampleStep) return div(pathPositionAt(slider, 1), 2)

  let count = 0
  let sum = ZERO
  for (let i = 0; i < distance; i += sampleStep) {
    sum = add(sum, pathPositionAt(slider, i / distance))
    count++
  }

  return div(sum, count)
}

/** `computeModifiedPosition`（:128）。 */
function computeModifiedPosition(current: WorkingObject, previous: WorkingObject | null, beforePrevious: WorkingObject | null): void {
  let previousAbsoluteAngle = 0

  if (previous !== null) {
    if (previous.obj.kind === 'slider') {
      previousAbsoluteAngle = sliderRotation(previous.obj)
    } else {
      const earliestPosition = beforePrevious !== null ? endPositionOf(beforePrevious.obj) : PLAYFIELD_MIDDLE
      const relativePosition = sub(previous.obj.position, earliestPosition)
      previousAbsoluteAngle = f(Math.atan2(relativePosition.y, relativePosition.x))
    }
  }

  let absoluteAngle = f(previousAbsoluteAngle + current.info.relativeAngle)

  let posRelativeToPrev = v(f(current.info.distanceFromPrevious * f(Math.cos(absoluteAngle))), f(current.info.distanceFromPrevious * f(Math.sin(absoluteAngle))))

  const lastEndPosition = previous !== null ? previous.endPositionModified : PLAYFIELD_MIDDLE

  posRelativeToPrev = rotateAwayFromEdge(lastEndPosition, posRelativeToPrev)

  current.positionModified = add(lastEndPosition, posRelativeToPrev)

  if (current.obj.kind !== 'slider') return
  const slider = current.obj

  absoluteAngle = f(Math.atan2(posRelativeToPrev.y, posRelativeToPrev.x))

  const centreOfMassOriginal = calculateCentreOfMass(slider)
  let centreOfMassModified = rotateVector(centreOfMassOriginal, f(f(current.info.rotation + absoluteAngle) - sliderRotation(slider)))
  centreOfMassModified = rotateAwayFromEdge(current.positionModified, centreOfMassModified)

  const relativeRotation = f(f(Math.atan2(centreOfMassModified.y, centreOfMassModified.x)) - f(Math.atan2(centreOfMassOriginal.y, centreOfMassOriginal.x)))
  if (!(Math.abs(relativeRotation) <= f(1e-3))) rotateSlider(slider, relativeRotation) // `Precision.AlmostEquals(float, float)`，FLOAT_EPSILON = 1e-3f
}

/** `clampHitCircleToPlayfield`（:177）。 */
function clampHitCircleToPlayfield(working: WorkingObject): V {
  const previousPosition = working.positionModified
  working.positionModified = clampToPlayfieldWithPadding(working.positionModified, working.obj.radius)
  working.endPositionModified = working.positionModified

  working.obj.position = working.positionModified

  return sub(working.positionModified, previousPosition)
}

/** `clampSliderToPlayfield`（:194）。 */
function clampSliderToPlayfield(working: WorkingObject): V {
  const slider = working.obj
  let bounds = possibleMovementBounds(slider)

  // The slider rotation applied in computeModifiedPosition might make it impossible to fit the slider into the playfield
  // For example, a long horizontal slider will be off-screen when rotated by 90 degrees
  // In this case, limit the rotation to either 0 or 180 degrees
  if (bounds.width < 0 || bounds.height < 0) {
    const currentRotation = sliderRotation(slider)
    const diff1 = angleDifference(working.rotationOriginal, currentRotation)
    const diff2 = angleDifference(f(working.rotationOriginal + PI), currentRotation)

    if (diff1 < diff2) {
      rotateSlider(slider, f(working.rotationOriginal - sliderRotation(slider)))
    } else {
      rotateSlider(slider, f(f(working.rotationOriginal + PI) - sliderRotation(slider)))
    }

    bounds = possibleMovementBounds(slider)
  }

  const previousPosition = working.positionModified

  // Clamp slider position to the placement area
  // If the slider is larger than the playfield, at least make sure that the head circle is inside the playfield
  const newX = bounds.width < 0 ? clamp(bounds.left, 0, BASE_SIZE.x) : clamp(previousPosition.x, bounds.left, bounds.right)
  const newY = bounds.height < 0 ? clamp(bounds.top, 0, BASE_SIZE.y) : clamp(previousPosition.y, bounds.top, bounds.bottom)

  slider.position = working.positionModified = v(newX, newY)
  working.endPositionModified = endPositionOf(slider)

  return sub(working.positionModified, previousPosition)
}

/** `applyDecreasingShift`（:244）：第一个移得最多，最后一个最少。 */
function applyDecreasingShift(hitObjects: readonly WorkObject[], shift: V): void {
  for (let i = 0; i < hitObjects.length; i++) {
    const hitObject = hitObjects[i]!
    // The first object is shifted by a vector slightly smaller than shift
    // The last object is shifted by a vector slightly larger than zero
    const position = add(hitObject.position, mul(shift, f((hitObjects.length - i) / f(hitObjects.length + 1))))

    hitObject.position = clampToPlayfieldWithPadding(position, hitObject.radius)
  }
}

/** `RepositionHitObjects`（:68）：就地改 `WorkObject`（官方改 `OsuHitObject`）。 */
function repositionHitObjects(infos: readonly PositionInfo[]): void {
  const workingObjects: WorkingObject[] = infos.map((info) => ({
    info,
    obj: info.obj,
    rotationOriginal: info.obj.kind === 'slider' ? sliderRotation(info.obj) : 0,
    positionModified: info.obj.position,
    endPositionModified: endPositionOf(info.obj),
  }))
  let previous: WorkingObject | null = null

  for (let i = 0; i < workingObjects.length; i++) {
    const current = workingObjects[i]!
    const hitObject = current.obj

    if (hitObject.kind === 'spinner') {
      previous = current
      continue
    }

    computeModifiedPosition(current, previous, i > 1 ? workingObjects[i - 2]! : null)

    // Move hit objects back into the playfield if they are outside of it
    let shift = ZERO

    if (hitObject.kind === 'circle') shift = clampHitCircleToPlayfield(current)
    else shift = clampSliderToPlayfield(current)

    if (shift.x !== 0 || shift.y !== 0) {
      const toBeShifted: WorkObject[] = []

      for (let j = i - 1; j >= i - PRECEDING_HITOBJECTS_TO_SHIFT && j >= 0; j--) {
        // only shift hit circles
        if (workingObjects[j]!.obj.kind !== 'circle') break

        toBeShifted.push(workingObjects[j]!.obj)
      }

      if (toBeShifted.length > 0) applyDecreasingShift(toBeShifted, shift)
    }

    previous = current
  }
}

/** `preceding_hitobjects_to_shift`（Reposition.cs:20）。 */
const PRECEDING_HITOBJECTS_TO_SHIFT = 10

// ---------------------------------------------------------------------------------------------------------------- OsuModRandom

export interface OsuRandomOptions {
  /** `Seed.Value`（`new Random((int)Seed.Value)`）：32 位整数。 */
  readonly seed: number
  /** `AngleSharpness.Value`：官方是 `BindableFloat`（精度 0.1、范围 [1, 10]、默认 7），这里要的是绑定值（已按精度舍入的 float32）。 */
  readonly angleSharpness: number
}

// OsuModRandom.cs:30-36 的 `AngleSharpness` 的最大值与默认值。
const ANGLE_SHARPNESS_MAX = 10
const ANGLE_SHARPNESS_DEFAULT = 7

/** 选了 RD 才有：从本局的 mod 与设置得到 `applyOsuRandom` 的参数（游玩的 `OsuRuleset.loadBeatmap` 与难度的物件模型共用）。 */
export function osuRandomOptionsOf(mods: readonly string[], settings: SelectedModSettings | undefined): OsuRandomOptions | null {
  if (!mods.includes('RD')) return null
  return { seed: randomSeedOf('osu', settings ?? {}), angleSharpness: randomSettingsOf('osu', settings ?? {}).angleSharpness }
}

function toWorkObjects(stacked: readonly StackedObject[], radius: number): WorkObject[] {
  const result: WorkObject[] = []
  let last: WorkObject | null = null

  for (const { object } of stacked) {
    if (object.kind === 'maniaHold') throw new RangeError('The osu! Random does not handle maniaHold')

    // `OsuHitObject.UpdateComboInformation`（OsuHitObject.cs:191-209），`BeatmapProcessor.PreProcess` 按物件顺序调用它。
    let indexInCurrentCombo = last === null ? 0 : last.indexInCurrentCombo + 1
    if (object.kind !== 'spinner' && (object.newCombo || last === null || last.kind === 'spinner')) indexInCurrentCombo = 0

    const work: WorkObject = {
      kind: object.kind,
      source: object,
      time: object.time,
      newCombo: object.newCombo,
      indexInCurrentCombo,
      position: v(object.x, object.y),
      controlPoints: object.kind === 'slider' ? object.controlPoints.map((p) => ({ position: v(p.position.x, p.position.y), type: p.type })) : [],
      expectedDistance: object.kind === 'slider' ? object.expectedDistance : null,
      slides: object.kind === 'slider' ? object.slides : 1,
      radius,
      path: null,
    }
    result.push(work)
    last = work
  }

  return result
}

/**
 * `OsuModRandom.ApplyToBeatmap`（OsuModRandom.cs:42-102）。
 *
 * - `beatmap`：应用 mod 之后的谱面（读 CS 得到半径、读时间点判断是否在拍子上）。
 * - `stacked`：`computeStacking(beatmap)` 的结果，即官方 P8 堆叠之后的物件；`stackHeight` 不被改（官方不重算）。
 * - 返回：同样长度、同样顺序的 `StackedObject`，物件换成新的位置与路径。
 */
export function applyOsuRandom(beatmap: Beatmap, stacked: readonly StackedObject[], options: OsuRandomOptions): StackedObject[] {
  const objects = toWorkObjects(stacked, csToRadius(beatmap.difficulty.circleSize))
  const angleSharpness = f(options.angleSharpness)

  const random = new DotNetRandom(options.seed | 0)
  const positionInfos = generatePositionInfos(objects)

  // `getRandomOffset`（:104）。
  const customMultiplier = f(f(f(1.5 * ANGLE_SHARPNESS_MAX) - angleSharpness) / f(f(1.5 * ANGLE_SHARPNESS_MAX) - ANGLE_SHARPNESS_DEFAULT))
  const getRandomOffset = (stdDev: number): number => randomGaussian(random, f(f(stdDev) * customMultiplier))

  /** `getRelativeTargetAngle`（:116）。 */
  const getRelativeTargetAngle = (targetDistanceIn: number, offset: number, flowDirection: boolean): number => {
    // Range: [0.1, 1]
    const sharpness = f(angleSharpness / ANGLE_SHARPNESS_MAX)
    // Range: [0, 0.9]
    const wideness = f(1 - sharpness)

    // Range: [-60, 30]
    const customOffsetX = f(f(sharpness * 100) - 70)
    // Range: [-0.075, 0.15]
    const customOffsetY = f(f(wideness * f(0.25)) - f(0.075))

    const targetDistance = f(targetDistanceIn + customOffsetX)
    let angle = f(2.16 / (1 + 200 * Math.exp(0.036 * f(f(targetDistance - 310) + customOffsetX))) + 0.5)
    angle = f(angle + f(offset + customOffsetY))

    const relativeAngle = f(PI - angle)

    return flowDirection ? -relativeAngle : relativeAngle
  }

  const previousObjectStartedCombo = (i: number): boolean => positionInfos[Math.max(0, i - 2)]!.obj.indexInCurrentCombo > 1 && positionInfos[i - 1]!.obj.newCombo

  /** `shouldStartNewSection`（:138）：`(A && draw < 0.6f) || D || (B && draw < 0.4f)`，短路求值决定抽几次。 */
  const shouldStartNewSection = (i: number): boolean => {
    if (i === 0) return true

    // Exclude new-combo-spam and 1-2-combos.
    const startedCombo = previousObjectStartedCombo(i)
    const previousObjectWasOnDownbeat = isHitObjectOnBeat(beatmap, positionInfos[i - 1]!.obj.time, true)
    const previousObjectWasOnBeat = isHitObjectOnBeat(beatmap, positionInfos[i - 1]!.obj.time)

    return (startedCombo && random.nextDouble() < f(0.6)) || previousObjectWasOnDownbeat || (previousObjectWasOnBeat && random.nextDouble() < f(0.4))
  }

  /** `shouldApplyFlowChange`（:155）。 */
  const shouldApplyFlowChange = (i: number): boolean => previousObjectStartedCombo(i) && random.nextDouble() < f(0.6)

  // Offsets the angles of all hit objects in a "section" by the same amount.
  let sectionOffset = 0

  // Whether the angles are positive or negative (clockwise or counter-clockwise flow).
  let flowDirection = false

  for (let i = 0; i < positionInfos.length; i++) {
    const info = positionInfos[i]!

    if (shouldStartNewSection(i)) {
      sectionOffset = getRandomOffset(f(0.0008))
      flowDirection = !flowDirection
    }

    if (info.obj.kind === 'slider' && random.nextDouble() < 0.5) flipSliderInPlaceHorizontally(info.obj)

    if (i === 0) {
      info.distanceFromPrevious = f((random.nextDouble() * BASE_SIZE.y) / 2)
      info.relativeAngle = f(random.nextDouble() * 2 * Math.PI - Math.PI)
    } else {
      // Offsets only the angle of the current hit object if a flow change occurs.
      let flowChangeOffset = 0

      // Offsets only the angle of the current hit object.
      const oneTimeOffset = getRandomOffset(f(0.002))

      if (shouldApplyFlowChange(i)) {
        flowChangeOffset = getRandomOffset(f(0.002))
        flowDirection = !flowDirection
      }

      const totalOffset = f(
        // sectionOffset and oneTimeOffset should mainly affect patterns with large spacing.
        f(f(sectionOffset + oneTimeOffset) * info.distanceFromPrevious) +
          // flowChangeOffset should mainly affect streams.
          f(flowChangeOffset * f(OSU_PLAYFIELD_DIAGONAL - info.distanceFromPrevious)),
      )

      info.relativeAngle = getRelativeTargetAngle(info.distanceFromPrevious, totalOffset, flowDirection)
    }
  }

  repositionHitObjects(positionInfos)

  return objects.map((work, i) => {
    const original = stacked[i]!
    if (work.kind === 'spinner') return original
    if (work.source.kind === 'slider') {
      return { object: { ...work.source, x: work.position.x, y: work.position.y, controlPoints: work.controlPoints.map((p) => ({ position: { x: p.position.x, y: p.position.y }, type: p.type })) }, stackHeight: original.stackHeight }
    }
    return { object: { ...work.source, x: work.position.x, y: work.position.y }, stackHeight: original.stackHeight }
  })
}
