// catch 专属的 CS → 捕获器宽度换算，对照 ppy/osu 的
// `osu.Game.Rulesets.Catch.UI.Catcher.{calculateScale,CalculateCatchWidth}`
// （`git show pinned-b11b274d:<path>` 只读核对）。CS → scale 本身走 `../difficultyRanges.ts` 的 `csToScale`
// （官方 `CalculateScaleFromCircleSize`），catch 不乘 osu! 专属的 `BROKEN_GAMEFIELD_ROUNDING_FUDGE`：
// `Catcher.calculateScale` 与 `CatchHitObject.ApplyDefaultsToSelf` 都不传 `applyFudge`，走官方缺省 false。

import { csToScale, fround32 } from '../difficultyRanges.ts'

/** `Catcher.BASE_SIZE`。 */
export const BASE_SIZE = 106.75
/** `Catcher.ALLOWED_CATCH_RANGE`。 */
export const ALLOWED_CATCH_RANGE = Math.fround(0.8)

/** `Catcher.calculateScale(difficulty) => new Vector2(CalculateScaleFromCircleSize(cs) * 2)`：接盘缩放 = 果实缩放的两倍。 */
export function catcherScale(circleSize: number): number {
  return fround32(csToScale(circleSize, false) * 2)
}

/** `Catcher.CalculateCatchWidth(IBeatmapDifficultyInfo)`：`BASE_SIZE * |scale.X| * ALLOWED_CATCH_RANGE`，
 *  两次乘法各自 fround（C# 里都是 float32 乘法）。 */
export function calculateCatchWidth(circleSize: number): number {
  const scaleX = catcherScale(circleSize)
  const step1 = fround32(BASE_SIZE * Math.abs(scaleX))
  return fround32(step1 * ALLOWED_CATCH_RANGE)
}
