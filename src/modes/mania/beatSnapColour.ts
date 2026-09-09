// 时值染色（"Timing-based Note Colouring"）：按物件相对当前生效计时点的节拍分数查色，
// 逐字对照官方 `ControlPointInfo.GetClosestBeatDivisor`
// （`git show pinned-b11b274d:osu.Game/Beatmaps/ControlPoints/ControlPointInfo.cs` 只读核对）。
//
// ⚠️ **色板缺口，临时方案，需要 leader 复核**：20 号票正文要求"与 Synesthesia mod 共用同一套
// 色板，来自 03 号票"，但检索 `design/_tokens.css` 与 `.scratch/rebuild/issues/03-design-tokens.md`
// 均未发现任何"节拍分数 → 颜色"的色板交付物——03 号票没有交付这套色板，也没有任何模块（包括
// 假设中的 Synesthesia mod 本身）实现过它。本模块因此**只能自建一份临时色板**（`DIVISOR_COLOUR`），
// 放在 mania 自己的文件所有权范围内、不碰 `design/`——一旦真正的共享色板落地（Synesthesia mod
// 或设计系统补票），这份色板应该被那一份取代，本模块的"查表"接口（`closestBeatDivisor` +
// `divisorTint`）不需要跟着变。色相分组沿用官方 `BindableBeatDivisor.GetColourFor` 的"哪些除数
// 共用一色"分组结构（1 独立、2 独立、3 独立、4 独立、6/12 同组、8 独立、16 独立、5/7/9 同组），
// 具体色值不抄官方 hex（CLAUDE.md 素材版权边界：色值是我们自己选的）。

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
  [6, 0xe8c34d], // 黄（暗）：六分/十二分同组
  [12, 0xe8c34d],
  [8, 0xf2e34d], // 黄（亮）：八分
  [16, 0x8c4dbf], // 暗紫：十六分
])
/** 5/7/9 同组，官方 `GreenLight`。 */
const DIVISOR_TINT_FALLBACK = 0x5cd68c

export function divisorTint(divisor: number): number {
  return DIVISOR_TINT.get(divisor) ?? DIVISOR_TINT_FALLBACK
}
