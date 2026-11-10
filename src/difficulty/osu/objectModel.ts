// 把 `Beatmap`（08 号票的解析结果）转换成难度计算需要的 osu! 物件模型：堆叠后的坐标、滑条嵌套物件
// （head/tick/repeat/tail，逐个都参与 combo 与 Aim/Speed/Reading/Flashlight 的位置类计算）、
// 滑条的 lazy 轨迹终点/距离/耗时。逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Osu.Objects.{OsuHitObject,Slider,HitCircle,Spinner,SliderHeadCircle,
// SliderTailCircle,SliderRepeat,SliderTick}.cs`、`osu.Game.Rulesets.Objects.SliderEventGenerator.cs`、
// `osu.Game.Rulesets.Osu.Difficulty.Preprocessing.OsuDifficultyHitObject.computeSliderCursorPosition`
// （`git show pinned-b11b274d:<path>` 只读核对）。
//
// **范围边界**：本文件只产出"难度计算需要的那部分"——不含 TimeFadeIn/TimePreempt 在 tick/repeat 上
// 各自的独立覆盖（渲染专属，`OpacityAt` 系列函数只读顶层物件的 TimePreempt 与 TimeFadeIn，见 preprocessing.ts），
// 不含采样/音效/判定语义。**HD 对 TimeFadeIn 的调整**（`OsuModHidden.ApplyToBeatmap`）在官方里递归到嵌套物件，
// 但难度计算读 TimeFadeIn 的唯一位置是 `OsuDifficultyHitObject.OpacityAt`，它读的是难度物件的 `BaseObject`
// （顶层物件），不读嵌套物件，所以这里只在顶层物件上带 `timeFadeIn`，`SliderNestedObject` 没有这个字段。哪怕将来 17 号票建正式的 osu! 物件模型，这里的 combo/lazy 轨迹计算逻辑
// 也是难度计算专属的既有事实（官方本身也是在 `OsuDifficultyHitObject` 里独立算的，不复用渲染层）。
//
// **滑条曲线精度**：`positionAtProgress`/`computeSliderGeometry` 来自 `../../beatmap/sliderPath.ts`，
// 该文件现已对 Bezier（自适应 De Casteljau 细分）/ Catmull-Rom / PerfectCurve（圆弧拟合）做真正的
// 曲线求值，逐字对齐 osu-framework 的 `PathApproximator.cs`（原先只把 3+ 控制点的分段当折线连的
// 简化已随之移除；本文件当初上报给 leader 的那条阻塞项已解决）。本文件的调用方式未受影响——
// `positionAtProgress(geometry, progress)` 接口形状不变，曲线求值实现替换是纯粹的下游透明升级。

import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { computeStacking } from '../../beatmap/stacking.ts'
import { computeSliderGeometry, positionAtProgress, type SliderGeometry } from '../../beatmap/sliderPath.ts'
import { arToPreemptMs, csToRadius, csToScale, odToHitWindows, preemptToFadeInMs, type OsuHitWindowsMs } from '../difficultyRanges.ts'
import { addF, mulF, lengthF, subF, vec2f, type Vec2f } from './vec2f.ts'
import { applyOsuRandom, type OsuRandomOptions } from '../../modes/osu/osuRandom.ts'

/**
 * `OsuModHidden.FADE_IN_DURATION_MULTIPLIER`（`OsuModHidden.cs:30`）。渲染侧在 `src/mods/visibility.ts` 里另有一份同值常量
 * （`OSU_HD_FADE_IN_MULTIPLIER`）；那个文件 import `screens/`，难度 worker 不该把它拉进来，所以这里自持。
 */
export const HIDDEN_FADE_IN_DURATION_MULTIPLIER = 0.4

/** `OsuDifficultyHitObject.NORMALISED_RADIUS`：假定圆圈半径统一为 50，方便跨 CS 比较距离。 */
export const NORMALISED_RADIUS = 50
export const NORMALISED_DIAMETER = NORMALISED_RADIUS * 2
/** `OsuDifficultyHitObject.MIN_DELTA_TIME`。 */
export const MIN_DELTA_TIME = 25

// `maximum_slider_radius`/`assumed_slider_radius` 官方声明为 `const float`（不是 double）：
// `NORMALISED_RADIUS * 2.4f` 这个乘法本身就在 float32 精度下发生，两个 fround 缺一不可。
export const MAXIMUM_SLIDER_RADIUS = Math.fround(NORMALISED_RADIUS * Math.fround(2.4))
export const ASSUMED_SLIDER_RADIUS = Math.fround(NORMALISED_RADIUS * Math.fround(1.8))
const BASE_SCORING_DISTANCE = 100
/** `SliderEventGenerator.TAIL_LENIENCY`。 */
const TAIL_LENIENCY = -36

export type SliderNestedKind = 'head' | 'tick' | 'repeat' | 'tail'

export interface SliderNestedObject {
  readonly kind: SliderNestedKind
  readonly startTime: number
  readonly stackedPosition: Vec2f
}

/**
 * 三种顶层物件都带 `timeFadeIn`：官方 `OsuHitObject.TimeFadeIn` 在应用 mods 之后的值。
 * 默认是 `400 * min(1, TP / PREEMPT_MIN)`（`OsuHitObject.cs:180`）；开 HD 时 `OsuModHidden.ApplyToBeatmap`
 * 把**非滑条**物件改成 `TP * 0.4`，滑条保持默认（`OsuModHidden.cs:42-50`，注释「Sliders retain their default
 * TimeFadeIn to match Stable」）。由 `buildOsuBeatmapModel` 的 `hidden` 选项决定，消费者只有 `OpacityAt` 的 hidden 分支。
 */
export interface OsuCircle {
  readonly kind: 'circle'
  readonly startTime: number
  readonly endTime: number
  readonly stackedPosition: Vec2f
  readonly timeFadeIn: number
}

export interface OsuSpinner {
  readonly kind: 'spinner'
  readonly startTime: number
  readonly endTime: number
  readonly stackedPosition: Vec2f
  /** 见 `OsuCircle.timeFadeIn`：转盘不是滑条，HD 下同样是 `TP * 0.4`。 */
  readonly timeFadeIn: number
}

export interface OsuSlider {
  readonly kind: 'slider'
  readonly startTime: number
  readonly endTime: number
  readonly duration: number
  readonly spanCount: number
  readonly spanDuration: number
  readonly repeatCount: number
  readonly stackedPosition: Vec2f
  readonly pathDistance: number
  readonly lazyEndPosition: Vec2f
  readonly lazyTravelDistance: number
  readonly lazyTravelTime: number
  /** head, tick*, repeat, tick*, ..., tail —— 按时间升序（`SliderEventGenerator.Generate` 本就保证了这一点）。 */
  readonly nested: readonly SliderNestedObject[]
  readonly tailStackedPosition: Vec2f
  /** 见 `OsuCircle.timeFadeIn`：滑条恒为默认值，HD 不改。 */
  readonly timeFadeIn: number
}

export type OsuObject = OsuCircle | OsuSlider | OsuSpinner

export interface OsuBeatmapModelOptions {
  /** 谱面应用了 HD（`OsuModHidden.ApplyToBeatmap` 调整逐物件 TimeFadeIn）。默认 false。 */
  readonly hidden?: boolean
  /** 22f：谱面应用了 RD。官方相位（`WorkingBeatmap.cs:345-349`）：RD 在堆叠之后改物件位置与滑条路径，不重算堆叠高度，所以接在 `computeStacking` 的结果上。 */
  readonly random?: OsuRandomOptions
}

export interface OsuBeatmapModel {
  readonly objects: readonly OsuObject[]
  readonly radius: number
  readonly preemptMs: number
  /** 未经 mod 调整的默认 `TimeFadeIn`（`400 * min(1, TP / PREEMPT_MIN)`）；逐物件的最终值见各物件的 `timeFadeIn`。 */
  readonly timeFadeInMs: number
  readonly hitWindows: OsuHitWindowsMs
  readonly maxCombo: number
}

// 注：`beatmap.controlPoints`（`ControlPointInfo` 类实例）经 worker `postMessage` 结构化克隆后会
// 丢失方法，只剩裸数据——这里不做任何特殊处理，因为 `../beatmapWorkerSnapshot.ts` 已经把"发送前
// 导出快照、接收后用公开 API 重新灌回一个真正的 `ControlPointInfo` 实例"这件事做在 worker 边界上，
// 保证 `buildOsuBeatmapModel` 被调用时 `beatmap.controlPoints` 永远是可用的真实例——本文件因此可以
// 放心直接调用 `.timingPointAt`/`.difficultyPointAt`，不需要为跨线程场景另开一套查询接口。

function stackOffsetOf(stackHeight: number, scale: number): Vec2f {
  // `OsuHitObject.StackOffset => new Vector2(StackHeight * Scale * -6.4f)`（OsuHitObject.cs:92）：int*float*float，
  // 逐步 fround。`-6.4f` 是 float32 常数，所以常数也要 fround（12c D361：不 fround 时 double 的 -6.4 让结果与官方差 1 ulp，
  // 例：CS 1、堆叠高度 2，见 stackOffsetF32.test.mts）。
  const c = Math.fround(Math.fround(stackHeight * scale) * Math.fround(-6.4))
  return vec2f(c, c)
}

/**
 * 官方 `LegacyRulesetExtensions.GetPrecisionAdjustedBeatLength`（osu!/fruits 分支，clamp [10,1000]）：
 * 故意引入的历史浮点误差，用于对齐 osu!stable 的绿线速度换算。
 */
function precisionAdjustedBeatLength(sliderVelocityMultiplier: number, beatLength: number): number {
  const sliderVelocityAsBeatLength = -100 / sliderVelocityMultiplier
  const bpmMultiplier = sliderVelocityAsBeatLength < 0 ? Math.min(1000, Math.max(10, Math.fround(-sliderVelocityAsBeatLength))) / 100.0 : 1
  return beatLength * bpmMultiplier
}

interface RawSliderEvent {
  readonly kind: SliderNestedKind
  readonly time: number
  readonly pathProgress: number
}

/**
 * 对应 `SliderEventGenerator.Generate`，但只产出难度计算实际消费的四类事件（Head/Tick/Repeat/Tail）
 * ——`LegacyLastTick` 从不被 `Slider.CreateNestedHitObjects` 转成 nested 物件，`OsuDifficultyHitObject`
 * 的 `computeSliderCursorPosition` 也是独立重新推 trackingEndTime，不读这个事件的时间值，见该函数
 * 官方源码注释。因此这里连生成都省略，不是遗漏。
 */
function generateSliderEvents(startTime: number, spanDuration: number, tickDistanceRaw: number, pathDistance: number, spanCount: number, velocity: number): RawSliderEvent[] {
  const length = Math.min(100000, pathDistance)
  const tickDistance = Math.min(length, Math.max(0, tickDistanceRaw))
  const minDistanceFromEnd = velocity * 10

  const events: RawSliderEvent[] = [{ kind: 'head', time: startTime, pathProgress: 0 }]

  for (let span = 0; span < spanCount; span++) {
    const spanStartTime = startTime + span * spanDuration
    const reversed = span % 2 === 1

    if (tickDistance !== 0 && Number.isFinite(tickDistance)) {
      const ticks: RawSliderEvent[] = []
      for (let d = tickDistance; d <= length; d += tickDistance) {
        if (d >= length - minDistanceFromEnd) break
        const pathProgress = d / length
        const timeProgress = reversed ? 1 - pathProgress : pathProgress
        ticks.push({ kind: 'tick', time: spanStartTime + timeProgress * spanDuration, pathProgress })
      }
      if (reversed) ticks.reverse()
      events.push(...ticks)
    }

    if (span < spanCount - 1) {
      events.push({ kind: 'repeat', time: spanStartTime + spanDuration, pathProgress: (span + 1) % 2 })
    }
  }

  events.push({ kind: 'tail', time: startTime + spanCount * spanDuration, pathProgress: spanCount % 2 })
  return events
}

function nestedPositionAt(pathProgress: number, geometry: SliderGeometry, unstackedPos: Vec2f, stackOffset: Vec2f): Vec2f {
  const p = positionAtProgress(geometry, pathProgress)
  return addF(addF(unstackedPos, vec2f(p.x, p.y)), stackOffset)
}

interface LazyTravelResult {
  lazyEndPosition: Vec2f
  lazyTravelDistance: number
  lazyTravelTime: number
}

/**
 * 对应 `OsuDifficultyHitObject.computeSliderCursorPosition`：以"用最省力的移动方式跟随滑条"为模型，
 * 推出滑条被视为完成时光标的位置/累计移动距离/耗时。这一段官方也是纯难度计算专属的近似模型，不是
 * 真实判定逻辑（真实判定见判定/HP 区域）。
 */
function computeLazyTravel(
  startTime: number,
  duration: number,
  spanDuration: number,
  nested: readonly SliderNestedObject[],
  geometry: SliderGeometry,
  unstackedPos: Vec2f,
  stackOffset: Vec2f,
  radius: number,
): LazyTravelResult {
  let trackingEndTime = Math.max(startTime + duration + TAIL_LENIENCY, startTime + duration / 2)

  let lastRealTickIndex = -1
  for (let i = 0; i < nested.length; i++) if (nested[i].kind === 'tick') lastRealTickIndex = i

  let ordered = nested
  if (lastRealTickIndex >= 0 && nested[lastRealTickIndex].startTime > trackingEndTime) {
    trackingEndTime = nested[lastRealTickIndex].startTime
    const lastRealTick = nested[lastRealTickIndex]
    ordered = [...nested.slice(0, lastRealTickIndex), ...nested.slice(lastRealTickIndex + 1), lastRealTick]
  }

  const lazyTravelTime = trackingEndTime - startTime

  let endTimeMin = lazyTravelTime / spanDuration
  endTimeMin = endTimeMin % 2 >= 1 ? 1 - (endTimeMin % 1) : endTimeMin % 1

  // 官方 OsuDifficultyHitObject.cs:333：`LazyEndPosition = slider.StackedPosition + slider.Path.PositionAt(endTimeMin)`，
  // 即 (Position + StackOffset) + PositionAt。嵌套物件位置是 (Position + PositionAt) + StackOffset（见 `nestedPositionAt`），
  // 只有 LazyEndPosition 是另一个结合顺序；两种顺序的 float 结果会不同（osu 夹具的 76 个滑条里只有 ow-old-stack-v5 的一个滑条不同，
  // 差 2 个 float ulp，19i 段 C2 测得），所以这里单独写，不复用 `nestedPositionAt`。
  const lazyPathPoint = positionAtProgress(geometry, endTimeMin)
  let lazyEndPosition = addF(addF(unstackedPos, stackOffset), vec2f(lazyPathPoint.x, lazyPathPoint.y))

  let currCursorPosition = addF(unstackedPos, stackOffset)
  // 官方这里的 scalingFactor 是 `NORMALISED_RADIUS / slider.Radius`（int / double = double 除法），
  // 与 `setDistances` 里那个显式 `(float)` 转型过的同名变量精度不同——两处都要各自保真，不能合并。
  const scalingFactor = NORMALISED_RADIUS / radius
  let lazyTravelDistance = 0

  for (let i = 1; i < ordered.length; i++) {
    const currMovementObj = ordered[i]
    let currMovement = subF(currMovementObj.stackedPosition, currCursorPosition)
    let currMovementLength = scalingFactor * lengthF(currMovement)
    let requiredMovement = ASSUMED_SLIDER_RADIUS

    if (i === ordered.length - 1) {
      const lazyMovement = subF(lazyEndPosition, currCursorPosition)
      if (lengthF(lazyMovement) < lengthF(currMovement)) currMovement = lazyMovement
      currMovementLength = scalingFactor * lengthF(currMovement)
    } else if (currMovementObj.kind === 'repeat') {
      requiredMovement = NORMALISED_RADIUS
    }

    if (currMovementLength > requiredMovement) {
      const factor = (currMovementLength - requiredMovement) / currMovementLength
      currCursorPosition = addF(currCursorPosition, mulF(currMovement, factor))
      currMovementLength *= factor
      lazyTravelDistance += currMovementLength
    }

    if (i === ordered.length - 1) lazyEndPosition = currCursorPosition
  }

  return { lazyEndPosition, lazyTravelDistance, lazyTravelTime }
}

function buildSlider(beatmap: Beatmap, sliderObj: Extract<HitObject, { kind: 'slider' }>, stackHeight: number, radius: number, timeFadeIn: number): OsuSlider {
  const scale = csToScale(beatmap.difficulty.circleSize)
  const stackOffset = stackOffsetOf(stackHeight, scale)
  const unstackedPos = vec2f(sliderObj.x, sliderObj.y)
  const stackedPos = addF(unstackedPos, stackOffset)

  const geometry = computeSliderGeometry(sliderObj.controlPoints, sliderObj.expectedDistance, { optimiseCatmull: true })
  const pathDistance = geometry.distance

  // 官方 `ConvertHitObjectParser.createSlider`：零长度滑条的 repeatCount 重置为 0（`Precision
  // .AlmostEquals(path.Distance, 0)`——`path.Distance` 是 `double`，这个重载的默认 epsilon 是
  // `Precision.DOUBLE_EPSILON = 1e-7`，不是 float 重载的 1e-3；两个重载按参数类型分派，这里的
  // 两个参数都是 double）——防止 stable 上的连击刷分漏洞在 lazer"每个 nested object 都要判定"的
  // 模型下被放大。这一步理论上属于"解析/转换"而非难度计算本身，但 08 号票的 `Slider.slides` 是
  // 未经这一步调整的原始值，本票在这里补上，供 MaxCombo 与 Aim 的 RepeatCount 相关计算共用同一个
  // repeatCount。
  const isZeroLength = Math.abs(pathDistance) < 1e-7
  const repeatCount = isZeroLength ? 0 : Math.max(0, sliderObj.slides - 1)
  const spanCount = repeatCount + 1

  const timingPoint = beatmap.controlPoints.timingPointAt(sliderObj.time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(sliderObj.time)

  const velocity = (BASE_SCORING_DISTANCE * beatmap.difficulty.sliderMultiplier) / precisionAdjustedBeatLength(difficultyPoint.sliderVelocity, timingPoint.beatLength)
  const scoringDistance = velocity * timingPoint.beatLength
  const tickDistance = difficultyPoint.generateTicks ? scoringDistance / beatmap.difficulty.sliderTickRate : Number.POSITIVE_INFINITY

  const duration = (spanCount * pathDistance) / velocity
  const spanDuration = duration / spanCount

  const rawEvents = generateSliderEvents(sliderObj.time, spanDuration, tickDistance, pathDistance, spanCount, velocity)
  const nested: SliderNestedObject[] = rawEvents.map((e) => ({
    kind: e.kind,
    startTime: e.time,
    stackedPosition: nestedPositionAt(e.pathProgress, geometry, unstackedPos, stackOffset),
  }))

  const { lazyEndPosition, lazyTravelDistance, lazyTravelTime } = computeLazyTravel(sliderObj.time, duration, spanDuration, nested, geometry, unstackedPos, stackOffset, radius)

  return {
    kind: 'slider',
    startTime: sliderObj.time,
    endTime: sliderObj.time + duration,
    duration,
    spanCount,
    spanDuration,
    repeatCount,
    stackedPosition: stackedPos,
    pathDistance,
    lazyEndPosition,
    lazyTravelDistance,
    lazyTravelTime,
    nested,
    tailStackedPosition: nested[nested.length - 1].stackedPosition,
    timeFadeIn,
  }
}

/**
 * 构建难度计算用的完整物件模型：先跑 08 号票的 `computeStacking` 拿堆叠高度，再逐物件算出
 * 半径/时间窗口/滑条嵌套物件/MaxCombo。CS/AR/OD 的 float32 建模统一经 `difficultyRanges.ts`
 * 完成，本函数不重复处理。
 */
export function buildOsuBeatmapModel(beatmap: Beatmap, options: OsuBeatmapModelOptions = {}): OsuBeatmapModel {
  const radius = csToRadius(beatmap.difficulty.circleSize)
  const preemptMs = arToPreemptMs(beatmap.difficulty.approachRate)
  const timeFadeInMs = preemptToFadeInMs(preemptMs)
  // `OsuModHidden.ApplyToBeatmap`（`OsuModHidden.cs:42-50`）：非滑条的 TimeFadeIn = TimePreempt * 0.4，滑条保持默认。
  // 顶层物件的 TimePreempt 都是同一个值（`OsuHitObject.ApplyDefaultsToSelf`），所以只算一次。
  const nonSliderTimeFadeIn = options.hidden === true ? preemptMs * HIDDEN_FADE_IN_DURATION_MULTIPLIER : timeFadeInMs
  const hitWindows = odToHitWindows(beatmap.difficulty.overallDifficulty)
  const scale = csToScale(beatmap.difficulty.circleSize)

  const stackedBeforeRandom = computeStacking(beatmap)
  const stacked = options.random ? applyOsuRandom(beatmap, stackedBeforeRandom, options.random) : stackedBeforeRandom
  const objects: OsuObject[] = []
  let maxCombo = 0

  for (const { object, stackHeight } of stacked) {
    if (object.kind === 'circle') {
      const stackedPosition = addF(vec2f(object.x, object.y), stackOffsetOf(stackHeight, scale))
      objects.push({ kind: 'circle', startTime: object.time, endTime: object.time, stackedPosition, timeFadeIn: nonSliderTimeFadeIn })
      maxCombo += 1
    } else if (object.kind === 'spinner') {
      // `Spinner.StackOffset` 官方硬编码为 `Vector2.Zero`，转盘从不参与堆叠位移。
      objects.push({ kind: 'spinner', startTime: object.time, endTime: object.endTime, stackedPosition: vec2f(object.x, object.y), timeFadeIn: nonSliderTimeFadeIn })
      maxCombo += 1
    } else if (object.kind === 'slider') {
      const slider = buildSlider(beatmap, object, stackHeight, radius, timeFadeInMs)
      objects.push(slider)
      // 非 classic 行为：滑条本体是 `OsuIgnoreJudgement`（不计 combo），head/tick/repeat/tail 四类
      // nested 物件的 MaxResult 全部落在 `HitResult.AffectsCombo()` 为真的集合里，逐个计 1。
      maxCombo += slider.nested.length
    }
    // maniaHold 不会出现在 osu! 谱面（parser 按 general.mode 分支产出物件类型），此处无需处理。
  }

  return { objects, radius, preemptMs, timeFadeInMs, hitWindows, maxCombo }
}
