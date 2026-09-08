// 对照 osu-framework 的 `osu.Framework.Utils.Precision`
// （`git show pinned-framework-2026.629.0:osu.Framework/Utils/Precision.cs` 只读核对）。
// 只搬运难度计算实际用到的几个函数——`Precision` 本体还有大量渲染/输入专属的重载，不在本文件范围。
//
// 本文件不含任何模式专属逻辑，与 `mathUtils.ts` 同级，供 mania/catch/taiko 共用（本票，13 号，是
// 第一个消费者；`osu.Framework.Utils.Precision.DOUBLE_EPSILON` 本身也是 CLAUDE.md 里"纯乘除倍率"
// 那档验收容差的官方来源）。

/** `Precision.DOUBLE_EPSILON`。 */
export const DOUBLE_EPSILON = 1e-7

/** `Precision.DefinitelyBigger(double, double, double)`：`value1 - acceptableDifference > value2`，
 *  代数上等价于 `value1 - value2 > acceptableDifference`。 */
export function definitelyBigger(value1: number, value2: number, acceptableDifference: number = DOUBLE_EPSILON): boolean {
  return value1 - acceptableDifference > value2
}

/** `Precision.AlmostBigger(double, double, double)`：`value1 > value2 - acceptableDifference`。 */
export function almostBigger(value1: number, value2: number, acceptableDifference: number = DOUBLE_EPSILON): boolean {
  return value1 > value2 - acceptableDifference
}

/** `Precision.AlmostEquals(double, double, double)`。 */
export function almostEquals(value1: number, value2: number, acceptableDifference: number = DOUBLE_EPSILON): boolean {
  return Math.abs(value1 - value2) <= acceptableDifference
}
