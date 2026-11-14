// 小节分隔线，逐字对照官方 `BarLineGenerator<TBarLine>`
// （`git show pinned-b11b274d:osu.Game/Rulesets/Objects/BarLineGenerator.cs` 只读核对）。
// taiko（`DrawableTaikoRuleset.cs:59`，对转换后的 taiko 谱面）与 mania 共用这一份（51 R1 / P1-39）。
// 纯数据生成，不认识渲染/滚动——渲染层拿到 `{ time, major }` 列表后自己换算屏幕位置，两者故意不耦合
// （判定/生成时刻与屏幕位置是两件独立的事，同一份 20 号票不变量）。

import type { TimingControlPoint } from '../../beatmap/controlPoints.ts'

export interface BarLine {
  readonly time: number
  /** 每个 timing point 的第一条小节线（`currentBeat % timeSignature === 0`）。 */
  readonly major: boolean
}

/** 54：生成器里的量都是 double，走 `Precision` 的 double 重载，缺省容差 `DOUBLE_EPSILON` = 1e-7
 *  （osu-framework pinned-framework-2026.629.0 `Precision.cs:23`）。mania 原移植用的 1e-3 是 float 重载的 `FLOAT_EPSILON`（`:18`）。 */
const DOUBLE_EPSILON = 1e-7

/** `Precision.AlmostEquals(double, double)`（`Precision.cs:86`）：|a − b| ≤ ε，含等号。 */
function almostEquals(a: number, b: number): boolean {
  return Math.abs(a - b) <= DOUBLE_EPSILON
}

/** `Precision.AlmostBigger(double, double)`（`Precision.cs:59`）：a > b − ε。 */
function almostBigger(a: number, b: number): boolean {
  return a > b - DOUBLE_EPSILON
}

/** `Math.Round(t, MidpointRounding.AwayFromZero)`（`BarLineGenerator.cs:75`）。吸整阈值只有 1e-7，半值永远不会被吸，
 *  所以取整方式在输出上看不出来；照抄是为了逐字对应。 */
function roundAwayFromZero(t: number): number {
  return Math.sign(t) * Math.round(Math.abs(t))
}

/**
 * 生成整份谱面的小节线。`firstHitTime` 是第一个物件的开始时刻，`lastObjectTime` 是官方 `GetLastObjectTime()`
 * （所有物件结束时刻的最大值）。没有物件的谱面官方直接不生成（`:26-27`），由调用方给空表。
 */
export function generateBarLines(timingPoints: readonly TimingControlPoint[], firstHitTime: number, lastObjectTime: number): BarLine[] {
  const lastHitTime = 1 + lastObjectTime
  if (timingPoints.length === 0) return []

  const barLines: BarLine[] = []

  for (let i = 0; i < timingPoints.length; i++) {
    const current = timingPoints[i]!
    // 官方 `TimingControlPoint.BeatLengthBindable` 夹在 [6, 60000]（`TimingControlPoint.cs:65-69`），生成器读到的是夹过的值；
    // 本仓解析器不夹，拍长 ≤ 0 的红线会让下面的循环停不下来，所以在这里按官方的范围夹。
    const beatLength = Math.min(60000, Math.max(6, current.beatLength))
    const generationStartTime = Math.min(0, firstHitTime)
    const endTime = i < timingPoints.length - 1 ? timingPoints[i + 1]!.time : lastHitTime + beatLength * current.timeSignature
    const barLength = beatLength * current.timeSignature

    let startTime: number
    if (current.time > generationStartTime) {
      startTime = current.time
    } else {
      const barCount = Math.ceil((generationStartTime - current.time) / barLength)
      startTime = current.time + barCount * barLength
    }

    if (current.omitFirstBarLine) startTime += barLength

    let currentBeat = 0
    for (let t = startTime; almostBigger(endTime, t); t += barLength, currentBeat++) {
      const roundedTime = roundAwayFromZero(t)
      if (almostEquals(t, roundedTime)) t = roundedTime

      barLines.push({ time: t, major: currentBeat % current.timeSignature === 0 })
    }
  }

  return barLines
}
