// 18g（D246）：鼓卷 tick 的尺寸与命中变换。纯函数，单测直接调；渲染器（`TaikoPlayfieldRenderer.ts` 的 `renderDrumRoll`）只读这里的结果。
//
// 出处（`pinned-b11b274d`）：
//   - tick 的边长：`DrawableDrumRollTick.cs:51`（强鼓卷 `DEFAULT_STRONG_SIZE`，普通 `DEFAULT_SIZE`）；
//   - Argon 图形：`ArgonTickPiece.cs:23` `tick_size = 1 / DEFAULT_SIZE * ICON_SIZE`（相对 tick 的比例），`:28-30` 铺满并 `FillMode.Fit`；
//     `ICON_SIZE = 20 / 70f`（`ArgonCirclePiece.cs:20`）；
//   - 命中变换：`DrawableDrumRollTick.cs:81-83` `ScaleTo(1.4f, 200, OutQuint)` + `FadeOut(200, OutQuint)`，只在 `ArmedState.Hit` 时有（`:77-86`），`Miss` 没有分支；
//     变换以 `HitStateUpdateTime` 为起点（`DrawableHitObject.cs:482-483`）。

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { ARGON_ICON_SIZE } from '../../skin/svg/taikoTextures.ts'

// `ARGON_ICON_SIZE`（`ArgonCirclePiece.cs:20`）的定义在皮肤层（与烘进音符贴图的图标共用一处），这里再导出给鼓卷 tick 用。
export { ARGON_ICON_SIZE }
/** `DrawableDrumRollTick.cs:82` 的放大倍率与 `:82-83` 的时长（缓动 OutQuint）。 */
export const TICK_HIT_SCALE = 1.4
export const TICK_HIT_DURATION_MS = 200

/**
 * Argon tick 图形的直径（px），由 tick 的直径（普通 `DEFAULT_SIZE` / 强 `DEFAULT_STRONG_SIZE` × playfield 高）算出：
 * `ArgonTickPiece.cs:23` 的相对比例是 `ICON_SIZE / DEFAULT_SIZE`，与 tick 的直径相乘即得。`defaultSize` 传 `TAIKO_DEFAULT_SIZE`（`DEFAULT_SIZE`）。
 */
export function argonTickPieceDiameter(tickDiameterPx: number, defaultSize: number): number {
  return (tickDiameterPx * ARGON_ICON_SIZE) / defaultSize
}

/**
 * 命中后的 tick 变换（`DrawableDrumRollTick.cs:81-83`），`elapsedMs` = 当前游玩时刻 − 判定时刻（`HitStateUpdateTime`）。
 * 200 ms 内以 OutQuint 放大到 1.4 并淡出，之后恒为终值。
 */
export function tickHitTransform(elapsedMs: number): { readonly scale: number; readonly alpha: number } {
  const p = Math.min(1, Math.max(0, elapsedMs / TICK_HIT_DURATION_MS))
  const eased = applyEasing(Easing.OutQuint, p)
  return { scale: 1 + (TICK_HIT_SCALE - 1) * eased, alpha: 1 - eased }
}
