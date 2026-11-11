// 节拍分数与它的色板：mania 的「时值染色」（Timing-based Note Colouring）与 osu!、catch 的 Synesthesia（SY）共用，
// 官方也是同一个函数：`BindableBeatDivisor.GetColourFor`（mania `DrawableNote.cs:132`、`OsuModSynesthesia.cs:44`、
// `CatchModSynesthesia.cs:42` 都调它）。按物件相对当前生效计时点的节拍分数查色，
// 逐字对照官方 `ControlPointInfo.GetClosestBeatDivisor`
// （`git show pinned-b11b274d:osu.Game/Beatmaps/ControlPoints/ControlPointInfo.cs` 只读核对）。
//
// 色板（20b 第一阶段审查裁定 6，票面 `.scratch/rebuild/issues/20b-mania-scroll-settings.md`；22l 第一阶段审查裁定 2 确认 SY 沿用这一份）：
// 分组照官方 `BindableBeatDivisor.GetColourFor`（osu.Game/Screens/Edit/BindableBeatDivisor.cs:104-140）：
// 1 白、2 红、3 紫、4 蓝、6 与 12 各自一组（YellowDark 与 YellowDarker 不同组）、8 黄、16 暗紫、5/7/9 同组绿。
// 色值按 SPEC §0 的设计规则自选；设计系统将来交付节拍色板时，只改这一个文件里的表，三个模式一起换。
//
// 这里只有节拍分数与色板，没有任何物件形状：mania 的「部件用哪个时刻查色」在 `../mania/beatSnapPart.ts`，
// SY 的物件规则（滑条尾取结束时刻、水滴固定色、香蕉不染）在 `./synesthesia.ts`。

import type { ControlPointInfo, TimingControlPoint } from '../../beatmap/controlPoints.ts'

/** 官方 `BindableBeatDivisor.PREDEFINED_DIVISORS`。 */
export const PREDEFINED_DIVISORS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 16]

/** 官方 `ControlPointInfo.getClosestPositiveSnappedTime`。 */
function closestPositiveSnappedTime(timingPoint: TimingControlPoint, time: number, beatDivisor: number): number {
  const beatLength = timingPoint.beatLength / beatDivisor
  const beats = (Math.max(time, 0) - timingPoint.time) / beatLength
  const roundedBeats = Math.sign(beats) * Math.round(Math.abs(beats)) // MidpointRounding.AwayFromZero
  const snappedTime = timingPoint.time + roundedBeats * beatLength
  if (snappedTime >= 0) return snappedTime
  return snappedTime + beatLength
}

/**
 * 距离比较的容差（毫秒）。官方 `Precision.DOUBLE_EPSILON`（framework `osu.Framework/Utils/Precision.cs:23`），
 * 经同文件 :41 的 `Precision.DefinitelyBigger` 用于 `ControlPointInfo.GetClosestBeatDivisor`。
 */
const DOUBLE_EPSILON = 1e-7

/**
 * 官方 `ControlPointInfo.GetClosestBeatDivisor(time)`：在 `PREDEFINED_DIVISORS` 里找一个跟 `time`
 * 最近的节拍网格点所属的除数，两个一样近取更小的那个（遍历顺序 1..16）。
 *
 * 更新条件必须带 `DOUBLE_EPSILON` 容差，不能写成裸的 `>`：同一个网格点常同时属于多个除数（1/3 拍的整数倍同时属于
 * 3、6、9、12），它们的距离只差浮点噪声。裸比较会让噪声更小的后来者（如 9）覆盖先遍历到的较小除数（3）：
 * 拍长 500、时刻 10670 处官方给 3，裸比较给 9。
 */
export function closestBeatDivisor(timingPoint: TimingControlPoint, time: number): number {
  let adjustedTime = time
  if (adjustedTime < 0) {
    const offsetBeats = Math.ceil(-adjustedTime / timingPoint.beatLength)
    adjustedTime += offsetBeats * timingPoint.beatLength
  }

  let closestDivisor = 0
  let closestDistance = Number.MAX_VALUE // 官方 double.MaxValue（不用 Infinity：两者结果相同，这里为与官方逐行对应）
  for (const divisor of PREDEFINED_DIVISORS) {
    const distance = Math.abs(adjustedTime - closestPositiveSnappedTime(timingPoint, adjustedTime, divisor))
    if (closestDistance - DOUBLE_EPSILON > distance) { // 官方 Precision.DefinitelyBigger(closestTime, distanceFromSnap)
      closestDivisor = divisor
      closestDistance = distance
    }
  }
  return closestDivisor
}

/** 除数分组 → tint（0xRRGGBB，Pixi `Sprite.tint` 直接消费）。分组结构照官方
 *  `BindableBeatDivisor.GetColourFor`，具体色值自选（见文件头）。 */
const DIVISOR_TINT: ReadonlyMap<number, number> = new Map([
  [1, 0xffffff], // 白：主拍
  [2, 0xe0435c], // 红：二分
  [3, 0xb864e8], // 紫：三连
  [4, 0x4d8cff], // 蓝：四分
  [6, 0xe8c34d], // 黄（官方 YellowDark）：六分
  [12, 0xb8922e], // 暗黄（官方 YellowDarker）：十二分，比 6 暗、单独一组
  [8, 0xf2e34d], // 亮黄（官方 Yellow）：八分
  [16, 0x8c4dbf], // 暗紫：十六分
])
/** 5/7/9 同组，官方 `GreenLight`。 */
const DIVISOR_TINT_FALLBACK = 0x5cd68c

export function divisorTint(divisor: number): number {
  return DIVISOR_TINT.get(divisor) ?? DIVISOR_TINT_FALLBACK
}

/**
 * 一个时刻的节拍分数色：取谱面在这个时刻生效的计时点（官方 `TimingPointAt`，早于第一个计时点时取第一个，一个都没有时取默认 1000 ms），
 * 再按 `closestBeatDivisor` 查 `divisorTint`。mania、osu!、catch 三处都从这里取色。
 */
export function beatDivisorTintAt(controlPoints: ControlPointInfo, time: number): number {
  return divisorTint(closestBeatDivisor(controlPoints.timingPointAt(time), time))
}
