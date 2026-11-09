// 官方 `Beatmap.GetMostCommonBeatLength()`（`osu.Game/Beatmaps/Beatmap.cs:80-121`，`pinned-b11b274d`）：按「这个拍长在谱面里生效了多久」
// 加权，取生效时长最长的那个。
//
// 从 `modes/mania/scrollAlgorithm.ts` 搬出来（22k）：mania 的 Hold Off 要在转谱之后、用**换出来的物件**再算一遍它
// （`ManiaModHoldOff.cs:36、:53`），而判定核心（`ManiaRuleset.ts`）不得 import 滚动算法（`ManiaRuleset.test.mts` 守这一条），
// 所以这个纯数据函数放在谱面这一层，两边共用。逻辑没有改动，只是最后物件时刻改成由调用方给。

import { DEFAULT_BEAT_LENGTH, type TimingControlPoint } from './controlPoints.ts'

/**
 * @param lastObjectTime 官方 `GetLastObjectTime()`（`HitObjects.Max(h => h.GetEndTime())`）；没有物件时传 `null`，
 *   官方此时取最后一个时间点的时刻（`Beatmap.cs:86-87`），没有时间点则为 0。
 */
export function mostCommonBeatLengthOf(timingPoints: readonly TimingControlPoint[], lastObjectTime: number | null): number {
  if (timingPoints.length === 0) return DEFAULT_BEAT_LENGTH

  const lastTime = lastObjectTime ?? timingPoints[timingPoints.length - 1]!.time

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
