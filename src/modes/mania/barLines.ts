// 小节分隔线，逐字对照官方 `BarLineGenerator<TBarLine>`
// （`git show pinned-b11b274d:osu.Game/Rulesets/Objects/BarLineGenerator.cs` 只读核对）。
// 纯数据生成，不认识渲染/滚动——渲染层拿到 `{ time, major }` 列表后自己喂给 `scrollAlgorithm.ts`
// 换算成屏幕位置，两者故意不耦合（判定/生成时刻与屏幕位置是两件独立的事，同一份 20 号票不变量）。

import type { Beatmap } from '../../beatmap/types.ts'
import { getLastObjectTime } from '../../beatmap/parser.ts'

export interface BarLine {
  readonly time: number
  /** 每个 timing point 的第一条小节线（`currentBeat % timeSignature === 0`）。 */
  readonly major: boolean
}

const EPSILON = 1e-3

function almostEquals(a: number, b: number): boolean {
  return Math.abs(a - b) < EPSILON
}

/** 对照官方 `Precision.AlmostBigger(a, b)`：`a` 大于等于 `b`（容许一点浮点误差）。 */
function almostBiggerOrEqual(a: number, b: number): boolean {
  return a - b > -EPSILON
}

/** 生成整份谱面的小节线。空谱面（无物件）返回空数组——官方同一处提前 return。 */
export function generateBarLines(beatmap: Beatmap): BarLine[] {
  if (beatmap.hitObjects.length === 0) return []

  const firstHitTime = beatmap.hitObjects[0]!.time
  const lastHitTime = 1 + getLastObjectTime(beatmap)
  const timingPoints = beatmap.controlPoints.timingPoints
  if (timingPoints.length === 0) return []

  const barLines: BarLine[] = []

  for (let i = 0; i < timingPoints.length; i++) {
    const current = timingPoints[i]!
    const generationStartTime = Math.min(0, firstHitTime)
    const endTime = i < timingPoints.length - 1 ? timingPoints[i + 1]!.time : lastHitTime + current.beatLength * current.timeSignature
    const barLength = current.beatLength * current.timeSignature

    let startTime: number
    if (current.time > generationStartTime) {
      startTime = current.time
    } else {
      const barCount = Math.ceil((generationStartTime - current.time) / barLength)
      startTime = current.time + barCount * barLength
    }

    if (current.omitFirstBarLine) startTime += barLength

    let currentBeat = 0
    for (let t = startTime; almostBiggerOrEqual(endTime, t); t += barLength, currentBeat++) {
      const roundedTime = Math.round(t)
      if (almostEquals(t, roundedTime)) t = roundedTime

      barLines.push({ time: t, major: currentBeat % current.timeSignature === 0 })
    }
  }

  return barLines
}
