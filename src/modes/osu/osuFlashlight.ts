// 22h-2：osu! FL 的两件专属的事（纯逻辑，不 import pixi）：滑条跟踪时的变暗，与光斑跟随光标。
//
// 出处（`pinned-b11b274d`，`git show` 回源核过）：
//   - 变暗：`OsuModFlashlight.cs:68-72`，`FlashlightDim = Time.Current >= StartTime && Tracking ? 0.8f : 0.0f`，
//     由每条滑条的 `OnUpdate`（`:51-52`）调用。多条滑条同时存活时，后更新的覆盖先更新的——本实现按滑条顺序取最后一条存活者的值；
//     没有存活的滑条时取 0（官方没有存活滑条就没有调用，值停在上一次，推断为无意义的残留，不照搬）。
//   - 跟随：`:74-83`，每次鼠标移动 `pos += (dest − pos)·Out(min(|ElapsedFrameTime|, delay)/delay)`；步进函数是 `visibility.ts` 的
//     `osuFlashlightFollowStep`，本文件只管状态：第一次直接落在目标上（官方初始位置是 (0,0)，本仓取光标；没有任何指针事件时取 playfield 中心，推断）。

import { osuFlashlightFollowStep } from '../../mods/visibility.ts'

/** `OsuModFlashlight.cs:71` 的 `0.8f`。 */
export const OSU_FLASHLIGHT_TRACKING_DIM = 0.8

/** 一条滑条给 FL 的 dim 值。 */
export function osuFlashlightSliderDim(trackTimeMs: number, sliderStartMs: number, tracking: boolean): number {
  return trackTimeMs >= sliderStartMs && tracking ? OSU_FLASHLIGHT_TRACKING_DIM : 0
}

/** osu! playfield 中心（osu!pixel，512×384 的一半）：还没有光标位置时 FL 的位置。 */
export const OSU_PLAYFIELD_CENTRE = { x: 256, y: 192 } as const

/** FL 光斑中心的跟随状态（osu!pixel）。 */
export class OsuFlashlightFollower {
  x: number = OSU_PLAYFIELD_CENTRE.x
  y: number = OSU_PLAYFIELD_CENTRE.y
  private initialised = false

  /**
   * 每帧一次。`destX/destY` 是光标此刻的位置（`OsuRuleset.cursorPositionAt`），没有时传 null；`elapsedFrameMs` 是调用方注入的帧间隔
   * （墙钟，报告 §3.5：为了测试确定，墙钟由调用方读，不在公式里读）。
   */
  step(destX: number | null, destY: number | null, elapsedFrameMs: number, followDelayMs: number): void {
    if (destX === null || destY === null) return
    if (!this.initialised) {
      this.x = destX
      this.y = destY
      this.initialised = true
      return
    }
    this.x = osuFlashlightFollowStep(this.x, destX, elapsedFrameMs, followDelayMs)
    this.y = osuFlashlightFollowStep(this.y, destY, elapsedFrameMs, followDelayMs)
  }
}
