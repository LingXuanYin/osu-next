// 绿线 SV → 音符screen位置的换算。**只影响画在哪、何时出现，绝不参与判定时刻**（20 号票正文
// 硬性要求，`ManiaRuleset.ts` 的判定路径完全不 import 本文件——判定只读谱面时间，不读任何
// scroll 位置）。逐字对照官方三处源码（`git show pinned-b11b274d:<path>` 只读核对）：
//   - `osu.Game/Rulesets/UI/Scrolling/Algorithms/SequentialScrollAlgorithm.cs`（本仓库位置换算
//     用的算法——官方 mania 默认的 `ScrollVisualisationMethod`；`ConstantScrollAlgorithm`/
//     `OverlappingScrollAlgorithm` 是玩家可选的另外两种，不在本票范围）
//   - `osu.Game/Rulesets/Timing/MultiplierControlPoint.cs`（`Multiplier = Velocity *
//     EffectPoint.ScrollSpeed * BaseBeatLength / TimingPoint.BeatLength`）
//   - `osu.Game/Rulesets/UI/Scrolling/DrawableScrollingRuleset.cs` 的 `load()`（怎么从谱面的
//     timing/effect 控制点合并出一串 `MultiplierControlPoint`，`RelativeScaleBeatLengths` 为真时
//     `BaseBeatLength = GetMostCommonBeatLength() / SliderMultiplier`——`DrawableManiaRuleset`
//     覆写 `RelativeScaleBeatLengths => true`，本模块因此必须做这一步，不能假设 `BaseBeatLength`
//     恒为 1000）。
//
// `EffectControlPoint.scrollSpeed` 就是 `.osu` 格式里绿线那个 "SV" 数值给 mania/taiko 的解释
// （`DifficultyControlPoint.sliderVelocity` 是同一个原始字段给 osu!/catch 滑条的解释——两者读的
// 是同一份 legacy 数据但属于不同 ControlPoint 种类，`src/beatmap/controlPoints.ts` 已经分开存，
// 本模块只读 `effectPoints`，不读 `difficultyPoints`）。
//
// **范围缩减**：`Velocity` 官方还会被诸如 Mirror 之类的 mod 调整——本票没有接 mod，`Velocity`
// 恒等于 `beatmap.difficulty.sliderMultiplier`（官方 `DrawableScrollingRuleset.load()` 本身就是
// 这么设的，不是简化，是官方在无 mod 时的实际取值）。
//
// **时间跨度（`TimeRange`）不在本文件里定**（20b B 段）：它由设置里的滚动速度、倍速与判定线位置换算，
// 公式在 `scrollSpeed.ts`（`actualTimeRangeMs`，官方 `DrawableManiaRuleset.cs:168-176`）。渲染器每帧算出来，
// 变了就调 `setTimeRange`——官方的 `TimeRange` 也是每帧读当前值的可变量，不是构造时定死的。

import type { Beatmap } from '../../beatmap/types.ts'
import { getLastObjectTime } from '../../beatmap/parser.ts'
import { DEFAULT_BEAT_LENGTH } from '../../beatmap/controlPoints.ts'

/** 兜底值：滚动规则集基类的缺省 `time_span_default = 1500`（`DrawableScrollingRuleset.cs:37`）。**不是 mania 的默认**：
 *  mania 的初值是 `ComputeScrollTime(8.0) = 11485 / 8 = 1435.625`（`DrawableManiaRuleset.cs:115`、`:183`，见 `scrollSpeed.ts`）。
 *  只在调用方没给时间跨度时用。 */
export const DEFAULT_TIME_RANGE_MS = 1500

interface MultiplierControlPoint {
  readonly time: number
  readonly multiplier: number
}

/**
 * 官方 `Beatmap.GetMostCommonBeatLength()`：按"这个 beatLength 在谱面里生效了多久"加权，取
 * 生效时长最长的那个。`RelativeScaleBeatLengths`（mania 恒为 true）用它当基准拍长，让不同 BPM
 * 的谱面在默认滚动速度下手感接近。
 */
export function mostCommonBeatLength(beatmap: Beatmap): number {
  const timingPoints = beatmap.controlPoints.timingPoints
  if (timingPoints.length === 0) return DEFAULT_BEAT_LENGTH

  const lastTime = beatmap.hitObjects.length > 0 ? getLastObjectTime(beatmap) : timingPoints[timingPoints.length - 1]!.time

  const durationByBeatLength = new Map<number, number>()
  for (let i = 0; i < timingPoints.length; i++) {
    const point = timingPoints[i]!
    if (point.time > lastTime) continue
    const currentTime = i === 0 ? 0 : point.time
    const nextTime = i === timingPoints.length - 1 ? lastTime : timingPoints[i + 1]!.time
    const duration = nextTime - currentTime
    // 四舍五入到 1e-3 毫秒，中和浮点误差（官方同一处注释）。
    const key = Math.round(point.beatLength * 1000) / 1000
    durationByBeatLength.set(key, (durationByBeatLength.get(key) ?? 0) + duration)
  }

  let bestBeatLength = 0
  let bestDuration = -Infinity
  for (const [beatLength, duration] of durationByBeatLength) {
    if (duration > bestDuration) {
      bestDuration = duration
      bestBeatLength = beatLength
    }
  }
  if (bestBeatLength === 0) return DEFAULT_BEAT_LENGTH

  const min = Math.min(...timingPoints.map((p) => p.beatLength))
  const max = Math.max(...timingPoints.map((p) => p.beatLength))
  return Math.min(Math.max(bestBeatLength, min), max)
}

/**
 * 构造 `MultiplierControlPoint` 序列——timing 与 effect 控制点的时间点取并集去重，每个时间点算一次
 * 聚合倍率。裁掉最后一个物件结束时间之后的分段（官方同一处 `Where(s => s.Time <= lastObjectTime)`）。
 */
export function buildMultiplierControlPoints(beatmap: Beatmap): readonly MultiplierControlPoint[] {
  const baseBeatLength = mostCommonBeatLength(beatmap) / beatmap.difficulty.sliderMultiplier
  const velocity = beatmap.difficulty.sliderMultiplier

  const lastObjectTime = beatmap.hitObjects.length > 0 ? getLastObjectTime(beatmap) : Number.POSITIVE_INFINITY

  const times = new Set<number>()
  for (const p of beatmap.controlPoints.timingPoints) times.add(p.time)
  for (const p of beatmap.controlPoints.effectPoints) times.add(p.time)
  const sortedTimes = [...times].sort((a, b) => a - b).filter((t) => t <= lastObjectTime)

  if (sortedTimes.length === 0) {
    return [{ time: 0, multiplier: velocity }]
  }

  return sortedTimes.map((time) => {
    const timing = beatmap.controlPoints.timingPointAt(time)
    const effect = beatmap.controlPoints.effectPointAt(time)
    const multiplier = (velocity * effect.scrollSpeed * baseBeatLength) / timing.beatLength
    return { time, multiplier }
  })
}

/**
 * 逐字对照官方 `SequentialScrollAlgorithm`：把 [0, time) 按分段倍率积分成"相对位置"，
 * 单位是"个 `timeRange`"（无量纲，乘 `scrollLength` 才是像素）。
 */
function relativePositionAt(points: readonly MultiplierControlPoint[], time: number, timeRange: number): number {
  if (points.length === 0) return time / timeRange

  // 找到 <= time 的最后一个控制点（官方用二分，这里谱面控制点数量级很小，线性扫描足够，
  // 且更容易审查正确性）。
  let index = 0
  for (let i = 0; i < points.length; i++) {
    if (points[i]!.time <= time) index = i
    else break
  }

  let position = 0
  for (let i = 0; i < index; i++) {
    const current = points[i]!
    const next = points[i + 1]!
    position += ((next.time - current.time) / timeRange) * current.multiplier
  }
  const active = points[index]!
  position += ((time - active.time) / timeRange) * active.multiplier
  return position
}

export interface ScrollPositioner {
  /** 给定物件时间与当前谱面时间，算出物件相对判定线的"相对位置"（正值=还没到判定线，单位是
   *  "占多少个 `scrollLength`"——乘以舞台像素长度才是像素偏移）。同一段剩余真实时间内，SV 更高
   *  的区段这个值更大——物件要在同样的时间里滚过更长的视觉距离，此刻自然摆得离判定线更远。 */
  positionAt(objectTimeMs: number, currentTimeMs: number): number
  /** 改"一屏能看到多少毫秒"（官方 `TimeRange.Value`，每帧可变）。之后的 `positionAt` 立即按新值算。 */
  setTimeRange(timeRangeMs: number): void
}

/** 从谱面构造一份定位器——`timeRangeMs` 是"一屏能看到多少毫秒"（滚动速度设置的换算结果，
 *  见文件头），之后可用 `setTimeRange` 改。 */
export function createScrollPositioner(beatmap: Beatmap, timeRangeMs: number = DEFAULT_TIME_RANGE_MS): ScrollPositioner {
  const points = buildMultiplierControlPoints(beatmap)
  let timeRange = timeRangeMs
  return {
    positionAt(objectTimeMs, currentTimeMs) {
      return relativePositionAt(points, objectTimeMs, timeRange) - relativePositionAt(points, currentTimeMs, timeRange)
    },
    setTimeRange(next) {
      timeRange = next
    },
  }
}
