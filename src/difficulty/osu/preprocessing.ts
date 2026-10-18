// `OsuDifficultyHitObject`：难度计算实际消费的物件包装，含跳跃距离/角度/滑条轨迹等派生量。
// 逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Difficulty.Preprocessing.DifficultyHitObject.cs` +
// `osu.Game.Rulesets.Osu.Difficulty.Preprocessing.OsuDifficultyHitObject.cs`
// （`git show pinned-b11b274d:<path>` 只读核对）。

import type { MinimalDifficultyHitObject } from '../skillBase.ts'
import { pow, reverseLerp } from '../mathUtils.ts'
import type { OsuObject, OsuSlider } from './objectModel.ts'
import { ASSUMED_SLIDER_RADIUS, MAXIMUM_SLIDER_RADIUS, MIN_DELTA_TIME, NORMALISED_DIAMETER, NORMALISED_RADIUS } from './objectModel.ts'
import { detF, dotF, lengthF, subF, type Vec2f } from './vec2f.ts'

/** `OsuModHidden.FADE_OUT_DURATION_MULTIPLIER`。 */
const HIDDEN_FADE_OUT_DURATION_MULTIPLIER = 0.3

function isSlider(o: OsuObject): o is OsuSlider {
  return o.kind === 'slider'
}

/** `getEndCursorPosition`：非滑条物件（或滑条但 LazyEndPosition 未计算——本仓库恒计算）退回 StackedPosition。 */
function endCursorPositionOf(dho: OsuDifficultyHitObject): Vec2f {
  return isSlider(dho.baseObject) ? dho.baseObject.lazyEndPosition : dho.baseObject.stackedPosition
}

function calculateAngle(current: Vec2f, last: Vec2f, lastLast: Vec2f): number {
  const v1 = subF(lastLast, last)
  const v2 = subF(current, last)
  const dot = dotF(v1, v2)
  const det = detF(v1, v2)
  return Math.abs(Math.atan2(det, dot))
}

export class OsuDifficultyHitObject implements MinimalDifficultyHitObject {
  readonly index: number
  readonly baseObject: OsuObject
  readonly lastObject: OsuObject
  readonly startTime: number
  readonly endTime: number
  readonly deltaTime: number
  readonly clockRate: number
  readonly hitWindowGreat: number
  readonly adjustedDeltaTime: number
  readonly lastObjectEndDeltaTime: number
  /** 按 clockRate 缩放后的 preempt（`OsuDifficultyHitObject.Preempt`）。 */
  readonly preempt: number
  /**
   * 未缩放的原始 preempt，以及**未经 HD 调整**的默认淡入时长（`400 * min(1, TP / PREEMPT_MIN)`）——`OpacityAt` 系列函数专用，
   * 见该函数官方源码里全程用 `BaseObject.*` 的说明。HD 调整后的逐物件值读 `baseObject.timeFadeIn`，不读这里。
   */
  private readonly rawPreempt: number
  private readonly rawTimeFadeIn: number
  private readonly radius: number

  jumpDistance = 0
  lazyJumpDistance = 0
  minimumJumpDistance = 0
  minimumJumpTime = 0
  travelDistance = 0
  travelTime = 0
  angle: number | null = null
  normalisedVectorAngle: number | null = null

  private readonly all: readonly OsuDifficultyHitObject[]

  constructor(
    baseObject: OsuObject,
    lastObject: OsuObject,
    clockRate: number,
    all: readonly OsuDifficultyHitObject[],
    index: number,
    rawGreatHitWindow: number,
    rawPreempt: number,
    rawTimeFadeIn: number,
    radius: number,
  ) {
    this.baseObject = baseObject
    this.lastObject = lastObject
    this.clockRate = clockRate
    this.all = all
    this.index = index
    this.rawPreempt = rawPreempt
    this.rawTimeFadeIn = rawTimeFadeIn
    this.radius = radius

    this.deltaTime = (baseObject.startTime - lastObject.startTime) / clockRate
    this.startTime = baseObject.startTime / clockRate
    this.endTime = baseObject.endTime / clockRate
    // `DifficultyHitObject.getRawHitWindow`：先看 BaseObject 自己的 HitWindows，Empty 则退而查
    // NestedHitObjects，全部 Empty 才回落到 0。osu! 里 Circle/Slider 都能从自己或嵌套的
    // SliderHeadCircle 拿到 OD 派生的真实窗口，只有 Spinner（`Spinner.CreateHitWindows() =>
    // HitWindows.Empty`，其嵌套 SpinnerTick 同样 Empty）真正落到这个"什么都没有"分支、
    // 拿到 0。`buildOsuBeatmapModel` 不区分物件类型统一算出一个 OD 派生窗口传进来，这里按
    // baseObject.kind 补上这个分支——传入的是未缩放的原始值，`HitWindow` 的 `2 * raw / ClockRate`
    // 缩放对 0 依然成立（0/clockRate 恒为 0），故只需在这一处短路，不需要改调用方或 objectModel.ts。
    this.hitWindowGreat = baseObject.kind === 'spinner' ? 0 : (2 * rawGreatHitWindow) / clockRate

    this.adjustedDeltaTime = Math.max(this.deltaTime, MIN_DELTA_TIME)
    const prevDho = this.previous(0)
    this.lastObjectEndDeltaTime = prevDho !== null ? Math.max(this.startTime - prevDho.endTime, MIN_DELTA_TIME) : this.adjustedDeltaTime

    this.preempt = rawPreempt / clockRate

    this.setDistances(clockRate)
  }

  previous(skipCount = 0): OsuDifficultyHitObject | null {
    const i = this.index - (skipCount + 1)
    return i >= 0 && i < this.all.length ? this.all[i] : null
  }

  next(skipCount = 0): OsuDifficultyHitObject | null {
    const i = this.index + (skipCount + 1)
    return i >= 0 && i < this.all.length ? this.all[i] : null
  }

  /** `OsuDifficultyHitObject.SmallCircleBonus`。 */
  get smallCircleBonus(): number {
    return Math.max(1.0, 1.0 + (30 - this.radius) / 70)
  }

  /** `OsuDifficultyHitObject.OverallDifficulty`：从命中窗口反推出的物件级 OD（已含速率）。 */
  get overallDifficulty(): number {
    return (79.5 - this.hitWindowGreat / 2) / 6
  }

  /**
   * `OsuDifficultyHitObject.OpacityAt`：整段函数全程使用**未按速率缩放**的谱面时间——调用方
   * （ReadingEvaluator/FlashlightEvaluator）传进来的 `time` 同样是原始 `BaseObject.StartTime`，
   * 不是 `DifficultyHitObject.StartTime`，两者不能混用。
   *
   * **两个「淡入时长」不是同一个量**（官方 `OsuDifficultyHitObject.cs:156-174`）：
   *   - 淡入时长 `fadeInDuration`（`:159`）是**未调整**的 `400 * min(1, TP / PREEMPT_MIN)`，HD 开不开都一样 → `rawTimeFadeIn`；
   *   - hidden 分支的淡出起点读 `BaseObject.TimeFadeIn`（`:164`），那是 `OsuModHidden.ApplyToBeatmap` 调整之后的值
   *     （非滑条 `TP * 0.4`，滑条保持默认，`OsuModHidden.cs:42-50`）→ `baseObject.timeFadeIn`。
   */
  opacityAt(time: number, hidden: boolean): number {
    if (time > this.baseObject.startTime) return 0.0

    const fadeInStartTime = this.baseObject.startTime - this.rawPreempt
    const fadeInDuration = this.rawTimeFadeIn

    if (hidden) {
      const fadeOutStartTime = this.baseObject.startTime - this.rawPreempt + this.baseObject.timeFadeIn
      const fadeOutDuration = this.rawPreempt * HIDDEN_FADE_OUT_DURATION_MULTIPLIER
      return Math.min(clamp01((time - fadeInStartTime) / fadeInDuration), 1.0 - clamp01((time - fadeOutStartTime) / fadeOutDuration))
    }

    return clamp01((time - fadeInStartTime) / fadeInDuration)
  }

  /** `OsuDifficultyHitObject.CalculateDoubleTapFeasibility`。 */
  calculateDoubleTapFeasibility(nextObj: OsuDifficultyHitObject | null): number {
    if (nextObj === null) return 0

    const currDeltaTime = Math.max(1, this.deltaTime)
    const nextDeltaTime = Math.max(1, nextObj.deltaTime)
    const deltaDifference = Math.abs(nextDeltaTime - currDeltaTime)

    const speedRatio = currDeltaTime / Math.max(currDeltaTime, deltaDifference)
    const windowRatio = pow(Math.min(1, currDeltaTime / this.hitWindowGreat), 5)

    const distanceFactor = pow(reverseLerp(this.lazyJumpDistance, NORMALISED_DIAMETER, NORMALISED_RADIUS), 2)

    return 1.0 - pow(speedRatio, distanceFactor * (1 - windowRatio))
  }

  private setDistances(clockRate: number): void {
    const currentSlider = this.baseObject
    if (isSlider(currentSlider)) {
      this.travelDistance = currentSlider.lazyTravelDistance * Math.max(1, pow(currentSlider.repeatCount, 0.3))
      this.travelTime = Math.max(currentSlider.lazyTravelTime / clockRate, MIN_DELTA_TIME)
    }

    this.minimumJumpTime = this.adjustedDeltaTime

    if (this.baseObject.kind === 'spinner' || this.lastObject.kind === 'spinner') return

    // `float scalingFactor = NORMALISED_RADIUS / (float)BaseObject.Radius`：本仓库 Radius 恒为
    // 谱面级常量、已在 `difficultyRanges.csToRadius` 里 fround 过，这里只需再包一层除法的 fround。
    const scalingFactor = Math.fround(NORMALISED_RADIUS / this.radius)

    const lastDifficultyObject = this.previous(0)
    const lastLastDifficultyObject = this.previous(1)

    let lastCursorPosition = lastDifficultyObject !== null ? endCursorPositionOf(lastDifficultyObject) : this.lastObject.stackedPosition

    this.jumpDistance = Math.fround(lengthF(subF(this.lastObject.stackedPosition, this.baseObject.stackedPosition)) * scalingFactor)
    this.lazyJumpDistance = Math.fround(lengthF(subF(this.baseObject.stackedPosition, lastCursorPosition)) * scalingFactor)
    this.minimumJumpDistance = this.lazyJumpDistance

    const lastSlider = this.lastObject
    if (isSlider(lastSlider) && lastDifficultyObject !== null) {
      // `lastDifficultyObject.baseObject === this.lastObject`（相邻 DifficultyHitObject 按构造
      // 必然如此），上面的 `isSlider(lastSlider)` 已经保证了这里是滑条，直接读 lazy 轨迹即可。
      const lastTravelTime = Math.max(lastSlider.lazyTravelTime / clockRate, MIN_DELTA_TIME)
      this.minimumJumpTime = Math.max(this.adjustedDeltaTime - lastTravelTime, MIN_DELTA_TIME)

      const tailJumpDistance = Math.fround(lengthF(subF(lastSlider.tailStackedPosition, this.baseObject.stackedPosition)) * scalingFactor)
      this.minimumJumpDistance = Math.max(0, Math.min(this.lazyJumpDistance - (MAXIMUM_SLIDER_RADIUS - ASSUMED_SLIDER_RADIUS), tailJumpDistance - MAXIMUM_SLIDER_RADIUS))
    }

    if (lastLastDifficultyObject !== null && lastLastDifficultyObject.baseObject.kind !== 'spinner') {
      if (lastDifficultyObject !== null) {
        const lastBase = lastDifficultyObject.baseObject
        if (isSlider(lastBase) && lastDifficultyObject.travelDistance > 0) {
          lastCursorPosition = lastBase.nested[0].stackedPosition // HeadCircle.StackedPosition
        }
      }

      let lastLastCursorPosition = endCursorPositionOf(lastLastDifficultyObject)

      const angle = calculateAngle(this.baseObject.stackedPosition, lastCursorPosition, lastLastCursorPosition)
      const sliderAngle = this.calculateSliderAngle(lastDifficultyObject!, lastLastCursorPosition)

      const v = subF(this.baseObject.stackedPosition, lastCursorPosition)
      this.normalisedVectorAngle = Math.atan2(Math.abs(v.y), Math.abs(v.x))

      this.angle = Math.min(angle, sliderAngle)
    }
  }

  private calculateSliderAngle(lastDifficultyObject: OsuDifficultyHitObject, lastLastCursorPositionIn: Vec2f): number {
    const lastCursorPosition = endCursorPositionOf(lastDifficultyObject)
    let lastLastCursorPosition = lastLastCursorPositionIn

    const lastBase = lastDifficultyObject.baseObject
    if (isSlider(lastBase) && lastDifficultyObject.travelDistance > 0) {
      const nested = lastBase.nested
      const secondLastNestedObject = nested[nested.length - 2]
      lastLastCursorPosition = secondLastNestedObject.stackedPosition
    }

    return calculateAngle(this.baseObject.stackedPosition, lastCursorPosition, lastLastCursorPosition)
  }
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
}

/**
 * 构建整条 `OsuDifficultyHitObject` 链——对应官方 `OsuDifficultyCalculator.CreateDifficultyHitObjects`：
 * 从第二个物件开始，每个物件与它的前一个物件组成一次跳跃。
 */
export function buildOsuDifficultyHitObjects(
  objects: readonly OsuObject[],
  clockRate: number,
  rawGreatHitWindow: number,
  rawPreempt: number,
  rawTimeFadeIn: number,
  radius: number,
): OsuDifficultyHitObject[] {
  const result: OsuDifficultyHitObject[] = []
  for (let i = 1; i < objects.length; i++) {
    result.push(new OsuDifficultyHitObject(objects[i], objects[i - 1], clockRate, result, result.length, rawGreatHitWindow, rawPreempt, rawTimeFadeIn, radius))
  }
  return result
}
