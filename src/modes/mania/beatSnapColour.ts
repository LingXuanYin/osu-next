// 时值染色（"Timing-based Note Colouring"）：按物件相对当前生效计时点的节拍分数查色，
// 逐字对照官方 `ControlPointInfo.GetClosestBeatDivisor`
// （`git show pinned-b11b274d:osu.Game/Beatmaps/ControlPoints/ControlPointInfo.cs` 只读核对）。
//
// 色板（20b 第一阶段审查裁定 6，票面 `.scratch/rebuild/issues/20b-mania-scroll-settings.md`）：
// 分组照官方 `BindableBeatDivisor.GetColourFor`（osu.Game/Screens/Edit/BindableBeatDivisor.cs:104-136）：
// 1 白、2 红、3 紫、4 蓝、6 与 12 各自一组（YellowDark 与 YellowDarker 不同组）、8 黄、16 暗紫、5/7/9 同组绿。
// 色值按 SPEC §0 的设计规则自选。
//
// 作用对象（裁定 6、票面更正 4，`DrawableNote.cs:130`、`HoldNote.cs:37`、`:52`）：单键、长条头、长条尾，
// 长条身不上色。`beatSnapTimeFor` 给出每个部件用哪个时刻查色。

import type { TimingControlPoint } from '../../beatmap/controlPoints.ts'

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
 * 官方 `ControlPointInfo.GetClosestBeatDivisor(time)`：在 `PREDEFINED_DIVISORS` 里找一个跟 `time`
 * 最近的节拍网格点所属的除数，两个一样近取更小的那个（遍历顺序 1..16，`>` 才更新，天然满足）。
 */
export function closestBeatDivisor(timingPoint: TimingControlPoint, time: number): number {
  let adjustedTime = time
  if (adjustedTime < 0) {
    const offsetBeats = Math.ceil(-adjustedTime / timingPoint.beatLength)
    adjustedTime += offsetBeats * timingPoint.beatLength
  }

  let closestDivisor = 0
  let closestDistance = Number.POSITIVE_INFINITY
  for (const divisor of PREDEFINED_DIVISORS) {
    const distance = Math.abs(adjustedTime - closestPositiveSnappedTime(timingPoint, adjustedTime, divisor))
    if (closestDistance > distance) {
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

/** 单键或长条的一个部件。长条身（`holdBody`）不上色。 */
export type NotePart = 'tap' | 'holdHead' | 'holdBody' | 'holdTail'

/** 查色所需的物件时刻：单键只有 `time`；长条有头、尾两个时刻。 */
export type TimedNote =
  | { readonly kind: 'tap'; readonly time: number }
  | { readonly kind: 'hold'; readonly headTime: number; readonly tailTime: number }

/**
 * 部件用哪个时刻查色；`null` 表示不上色。部件与物件类型须一致（单键配 tap，长条的三个部件配 hold）。
 *
 * - tap、holdHead：物件自己的 StartTime（DrawableNote.cs:130；长条头即 headTime）。
 * - holdTail：长条尾的 StartTime 被设为结束时刻（HoldNote.cs:37、:52），所以用 tailTime。
 * - holdBody：DrawableHoldNoteBody 没有染色代码（DrawableHoldNoteBody.cs:8 起），返回 null。
 */
export function beatSnapTimeFor(part: NotePart, note: TimedNote): number | null {
  switch (part) {
    case 'tap':
      return note.kind === 'tap' ? note.time : null
    case 'holdHead':
      return note.kind === 'hold' ? note.headTime : null
    case 'holdTail':
      return note.kind === 'hold' ? note.tailTime : null
    case 'holdBody':
      return null
  }
}
