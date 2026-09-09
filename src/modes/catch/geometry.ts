// catch 专属的纯几何/速度常量与换算——不 import pixi/DOM，供判定核心（`CatchRuleset.ts`）、
// 转换模块（`convert.ts`）与渲染器共同引用（draft `03-catch.md` §3 的模块边界要求：数值/算法可以
// 照搬，但承载它们的模块不能拖进渲染库依赖）。逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Catch.UI.Catcher`（`git show pinned-b11b274d:<path>` 只读核对）。
//
// CS→捕获宽度已经在 `src/difficulty/catch/scale.ts` 建过一次（`calculateCatchWidth`/
// `ALLOWED_CATCH_RANGE`，13 号票已用官方 golden 验过），这里直接复用那两个导出，不重推一遍公式。
// 该文件没有导出"整个接盘盘子的半宽"（渲染需要，判定不需要），所以下面 `catcherPlateHalfWidth`
// 用同一套 `BASE_SIZE`/`ALLOWED_CATCH_RANGE`/无 fudge 缩放本地重新拼出——两处常量必须保持一致，
// 改动 `scale.ts` 的这几个数字时要记得回来同步这里。

import { calculateCatchWidth, ALLOWED_CATCH_RANGE } from '../../difficulty/catch/scale.ts'
import { fround32 } from '../../difficulty/difficultyRanges.ts'

/** `Catcher.BASE_SIZE`。 */
const BASE_SIZE = 106.75

/** `CatchPlayfield.WIDTH`。 */
export const PLAYFIELD_WIDTH = 512

/** `Catcher.BASE_WALK_SPEED`（osu!px/ms，非冲刺时的接盘速度，`hyperDashModifier=1` 下）。 */
export const BASE_WALK_SPEED = 0.5
/** `Catcher.BASE_DASH_SPEED`（osu!px/ms，冲刺/hyperdash 时的接盘速度基数）。 */
export const BASE_DASH_SPEED = 1.0
/** `Catcher.HYPER_DASH_TRANSITION_DURATION`（ms）——渲染专用，判定不读这个值。 */
export const HYPER_DASH_TRANSITION_DURATION_MS = 180

export { calculateCatchWidth, ALLOWED_CATCH_RANGE }

/** `LegacyRulesetExtensions.CalculateScaleFromCircleSize(cs, applyFudge:false)`——与 `scale.ts`
 *  内部私有的 `csToScaleNoFudge` 是同一条公式，那边没有导出，这里为渲染/接盘盘子宽度重新拼一份。 */
function fruitScaleNoFudge(circleSize: number): number {
  const cs = fround32(circleSize)
  const ratio = (cs - 5) / 5
  const innerFloat = fround32(1.0 - 0.7 * ratio)
  return fround32(innerFloat / 2)
}

/** `Catcher.calculateScale`：接盘盘子缩放 = 果实缩放的两倍。 */
export function catcherScale(circleSize: number): number {
  return fround32(fruitScaleNoFudge(circleSize) * 2)
}

/** 渲染用：整个接盘盘子的半宽（比判定用的可捕获半宽更宽——`ALLOWED_CATCH_RANGE` 之前那一层）。
 *  `computeHyperDashTargets` 用的正是这个"除以 ALLOWED_CATCH_RANGE 换回满宽"的值
 *  （`CatchBeatmapProcessor.initialiseHyperDash` 官方注释里承认这是刻意对齐 stable 的"错误"）。 */
export function catcherPlateHalfWidth(circleSize: number): number {
  return calculateCatchWidth(circleSize) / 2 / ALLOWED_CATCH_RANGE
}

/** 判定用：可捕获宽度的一半（`calculateCatchWidth` 已经乘过 `ALLOWED_CATCH_RANGE`）。 */
export function catchHalfWidth(circleSize: number): number {
  return calculateCatchWidth(circleSize) / 2
}

export function clampCatcherX(x: number): number {
  return Math.min(PLAYFIELD_WIDTH, Math.max(0, x))
}
