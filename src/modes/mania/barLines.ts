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

/** 默认小节线的外观（官方 `Skinning/Default/DefaultBarLine.cs`，内置外观走它：Argon 没有小节线分支，`ManiaArgonSkinTransformer.cs` 里没有 BarLine）。 */
export interface DefaultBarLineSpec {
  /** 线高（逻辑单位）：大节线 1.7、小节线 1.2（`:76-81` 的 `Height = major ? 1.7f : 1.2f`）。 */
  readonly height: number
  /** 主线透明度：大节线 0.5、小节线 0.2（`:80`）。 */
  readonly mainAlpha: number
  /** 两端锚条的透明度：大节线为主线的 0.3，小节线 0（`:81`）。 */
  readonly anchorAlpha: number
  /** 锚条宽（逻辑单位，`:43` 的 `major_extension = 10`）；一端透明、一端白的横向渐变，加色混合（`:47-64`）。 */
  readonly anchorWidth: number
  /** 线心离物件时刻位置的距离（逻辑单位）：`DrawableBarLine` 高 1（`DrawableBarLine.cs:27-28`），默认小节线以 Anchor.Centre 放在里面（`:40-44`）。 */
  readonly centreOffset: number
}

export function defaultBarLineSpec(major: boolean): DefaultBarLineSpec {
  const mainAlpha = major ? 0.5 : 0.2
  return { height: major ? 1.7 : 1.2, mainAlpha, anchorAlpha: major ? mainAlpha * 0.3 : 0, anchorWidth: 10, centreOffset: 0.5 }
}
