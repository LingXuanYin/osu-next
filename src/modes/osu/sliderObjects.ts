// 滑条嵌套物件（头/tick/折返/尾）生成：逐字对照 osu.Game/Rulesets/Objects/SliderEventGenerator.cs
// 的 `Generate`/`generateTicks`（只产出 Head/Tick/Repeat/Tail 四类，`LegacyLastTick` 只服务于
// osu!catch 的转换与旧版判定，本模式不消费，省略）与 osu.Game.Rulesets.Osu/Objects/Slider.cs 的
// `ApplyDefaultsToSelf`（Velocity/TickDistance 换算，含 `LegacyRulesetExtensions.
// GetPrecisionAdjustedBeatLength` 那处刻意保留的历史浮点误差）（`git show pinned-b11b274d:<path>`
// 只读核对）。
//
// **不复用 `src/difficulty/osu/objectModel.ts` 的 `buildOsuBeatmapModel`**：那份模型是难度计算
// 专属的 lazy-travel 近似（`computeLazyTravel`），本文件只需要"嵌套物件在哪、什么时候到"这一份
// 更基础的事实，两者共同的上游是这里独立重新实现的 `generateSliderEvents`（与官方
// `SliderEventGenerator.Generate` 逐字对应，非从 objectModel.ts 抄）。17 号票的测试用
// `buildOsuBeatmapModel` 的 nested 数组作交叉校验 oracle（见 OsuRuleset.test.mts），但生产代码路径
// 不依赖 src/difficulty/（17 号票不拥有该目录，不能改，也不应该把判定运行时耦合到难度计算模块）。

import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { computeSliderGeometry, positionAtProgress, type Vec2 } from '../../beatmap/sliderPath.ts'

export type SliderNestedKind = 'head' | 'tick' | 'repeat' | 'tail'

export interface SliderNestedEvent {
  readonly kind: SliderNestedKind
  /** 谱面时间（毫秒）。 */
  readonly time: number
  /** 路径进度 0..1（沿 calculatedPath 的比例，不是 span 内的时间进度）。 */
  readonly pathProgress: number
  /** 第几个 span（0 起）——尾/折返用它判断奇偶（正向/反向）。 */
  readonly spanIndex: number
}

export interface SliderModel {
  readonly startTime: number
  readonly endTime: number
  readonly duration: number
  readonly spanCount: number
  readonly spanDuration: number
  readonly pathDistance: number
  readonly geometry: ReturnType<typeof computeSliderGeometry>
  /** head, tick*, repeat, tick*, ..., tail —— 按时间升序。 */
  readonly nested: readonly SliderNestedEvent[]
}

/** 官方 `LegacyRulesetExtensions.GetPrecisionAdjustedBeatLength`：故意引入的历史浮点误差，
 *  对齐 osu!stable 的绿线速度换算——`src/difficulty/osu/objectModel.ts` 同名函数的独立复刻
 *  （不导入,该文件是 12/13 号票所有，不应该把判定运行时耦合过去，见文件头注释）。 */
function precisionAdjustedBeatLength(sliderVelocityMultiplier: number, beatLength: number): number {
  const sliderVelocityAsBeatLength = -100 / sliderVelocityMultiplier
  const bpmMultiplier = sliderVelocityAsBeatLength < 0 ? Math.min(1000, Math.max(10, Math.fround(-sliderVelocityAsBeatLength))) / 100.0 : 1
  return beatLength * bpmMultiplier
}

const BASE_SCORING_DISTANCE = 100

/** 逐字对应 `SliderEventGenerator.Generate` 的 Head/Tick/Repeat/Tail 四类事件（跳过 LegacyLastTick，
 *  见文件头注释）。 */
function generateSliderEvents(startTime: number, spanDuration: number, velocity: number, tickDistanceRaw: number, pathDistance: number, spanCount: number): SliderNestedEvent[] {
  const maxLength = 100000
  const length = Math.min(maxLength, pathDistance)
  const tickDistance = Math.min(length, Math.max(0, tickDistanceRaw))
  const minDistanceFromEnd = velocity * 10

  const events: SliderNestedEvent[] = [{ kind: 'head', time: startTime, pathProgress: 0, spanIndex: 0 }]

  for (let span = 0; span < spanCount; span++) {
    const spanStartTime = startTime + span * spanDuration
    const reversed = span % 2 === 1

    if (tickDistance !== 0 && Number.isFinite(tickDistance)) {
      const ticks: SliderNestedEvent[] = []
      for (let d = tickDistance; d <= length; d += tickDistance) {
        if (d >= length - minDistanceFromEnd) break
        const pathProgress = d / length
        const timeProgress = reversed ? 1 - pathProgress : pathProgress
        ticks.push({ kind: 'tick', time: spanStartTime + timeProgress * spanDuration, pathProgress, spanIndex: span })
      }
      if (reversed) ticks.reverse()
      events.push(...ticks)
    }

    if (span < spanCount - 1) {
      events.push({ kind: 'repeat', time: spanStartTime + spanDuration, pathProgress: (span + 1) % 2, spanIndex: span })
    }
  }

  const finalSpanIndex = spanCount - 1
  events.push({ kind: 'tail', time: startTime + spanCount * spanDuration, pathProgress: spanCount % 2, spanIndex: finalSpanIndex })
  return events
}

/**
 * 构建一个滑条的完整判定/渲染模型：时长、span 切分、嵌套物件（含各自的路径坐标，未加堆叠偏移，
 * 调用方按 `OsuCircleState` 同款的 `STACK_OFFSET_MULTIPLIER` 规则自己叠加，与圆圈共享同一套
 * 堆叠系数来源）。
 */
export function buildSliderModel(beatmap: Beatmap, slider: Extract<HitObject, { kind: 'slider' }>): SliderModel {
  const geometry = computeSliderGeometry(slider.controlPoints, slider.expectedDistance, { optimiseCatmull: true })
  const pathDistance = geometry.distance

  const isZeroLength = Math.abs(pathDistance) < 1e-7
  const repeatCount = isZeroLength ? 0 : Math.max(0, slider.slides - 1)
  const spanCount = repeatCount + 1

  const timingPoint = beatmap.controlPoints.timingPointAt(slider.time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(slider.time)

  const velocity = (BASE_SCORING_DISTANCE * beatmap.difficulty.sliderMultiplier) / precisionAdjustedBeatLength(difficultyPoint.sliderVelocity, timingPoint.beatLength)
  const scoringDistance = velocity * timingPoint.beatLength
  const tickDistance = difficultyPoint.generateTicks ? scoringDistance / beatmap.difficulty.sliderTickRate : Number.POSITIVE_INFINITY

  const duration = velocity > 0 && Number.isFinite(velocity) ? (spanCount * pathDistance) / velocity : 0
  const spanDuration = duration / spanCount

  const nested = generateSliderEvents(slider.time, spanDuration, velocity, tickDistance, pathDistance, spanCount)

  return {
    startTime: slider.time,
    endTime: slider.time + duration,
    duration,
    spanCount,
    spanDuration,
    pathDistance,
    geometry,
    nested,
  }
}

/** 路径进度 → 未加堆叠偏移的相对位置（相对滑条头 `(slider.x, slider.y)`）。 */
export function sliderNestedRelativePosition(model: SliderModel, pathProgress: number): Vec2 {
  return positionAtProgress(model.geometry, pathProgress)
}
