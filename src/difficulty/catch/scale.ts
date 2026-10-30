// catch 专属的 CS → 捕获器宽度换算，对照 ppy/osu 的
// `osu.Game.Rulesets.Objects.Legacy.LegacyRulesetExtensions.CalculateScaleFromCircleSize`
// （`applyFudge: false` 分支）+ `osu.Game.Rulesets.Catch.UI.Catcher.{calculateScale,CalculateCatchWidth}`
// （`git show pinned-b11b274d:<path>` 只读核对）。
//
// **为什么不能直接复用 `../difficultyRanges.ts` 的 `csToScale`**：那个函数无条件乘了
// `BROKEN_GAMEFIELD_ROUNDING_FUDGE`——该文件自己的头注释写明这是"osu!专属"的历史舍入补偿
// （`CalculateScaleFromCircleSize(cs, applyFudge)` 的 `applyFudge` 参数默认 `false`，
// 只有 osu! ruleset 的 `HitObject.ApplyDefaultsToSelf` 显式传 `true`）。catch 的
// `CatchHitObject.ApplyDefaultsToSelf` 调用时不传第二个参数，走的是 `false` 默认值——两个模式的
// Scale 在这一个乘数上就已经分叉，不能共用同一个实现。

import { fround32 } from '../difficultyRanges.ts'

/** `Catcher.BASE_SIZE`。 */
const BASE_SIZE = 106.75
/** `Catcher.ALLOWED_CATCH_RANGE`。 */
export const ALLOWED_CATCH_RANGE = Math.fround(0.8)

/** `LegacyRulesetExtensions.CalculateScaleFromCircleSize(cs, applyFudge: false)`：单参数
 *  `DifficultyRange(cs) = (cs - 5) / 5` 用 double 精度算，外层显式 `(float)` 转型才 fround。
 *  19i 段 A：`0.7f` 与 double 的 ratio 相乘时是 Math.fround(0.7)（LegacyRulesetExtensions.cs:58），不是字面量 0.7。
 *  与 `difficultyRanges.ts` 的 `csToScale` 逐行一致，差别只在 applyFudge（那边乘 1.00041f）。 */
function csToScaleNoFudge(circleSize: number): number {
  const cs = fround32(circleSize)
  const ratio = (cs - 5) / 5
  const innerFloat = fround32(1.0 - Math.fround(0.7) * ratio)
  return fround32(innerFloat / 2)
}

/** `Catcher.calculateScale(difficulty) => new Vector2(CalculateScaleFromCircleSize(cs, false) * 2)`。 */
function catcherScaleX(circleSize: number): number {
  return fround32(csToScaleNoFudge(circleSize) * 2)
}

/** `Catcher.CalculateCatchWidth(IBeatmapDifficultyInfo)`：`BASE_SIZE * |scale.X| * ALLOWED_CATCH_RANGE`，
 *  两次乘法各自 fround（C# 里都是 float32 乘法）。 */
export function calculateCatchWidth(circleSize: number): number {
  const scaleX = catcherScaleX(circleSize)
  const step1 = fround32(BASE_SIZE * Math.abs(scaleX))
  return fround32(step1 * ALLOWED_CATCH_RANGE)
}
