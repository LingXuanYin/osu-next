// mania 的小节线：生成算法是 taiko 与 mania 共用的官方 `BarLineGenerator` 移植（`../shared/barLines.ts`），
// 这里只把谱面换成它要的输入，外加 mania 默认小节线的外观。

import type { Beatmap } from '../../beatmap/types.ts'
import { getLastObjectTime } from '../../beatmap/parser.ts'
import { generateBarLines as generateBarLinesFromTiming, type BarLine } from '../shared/barLines.ts'

export type { BarLine }

/** 生成整份谱面的小节线。空谱面（无物件）返回空数组——官方同一处提前 return。 */
export function generateBarLines(beatmap: Beatmap): BarLine[] {
  if (beatmap.hitObjects.length === 0) return []
  return generateBarLinesFromTiming(beatmap.controlPoints.timingPoints, beatmap.hitObjects[0]!.time, getLastObjectTime(beatmap))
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
