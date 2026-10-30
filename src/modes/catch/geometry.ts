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
import { applyEasing } from '../../storyboard/easing.ts'

/** `Catcher.BASE_SIZE`——39c 修复轮 2：导出给 `CatchPlayfieldRenderer.ts` 用（接盘贴图原生尺寸
 *  换算，见该文件 `renderCatcher` 头注释）,原本只是模块内部常量。 */
export const BASE_SIZE = 106.75

/** `LegacyCatcher.cs:22`：`Scale = new Vector2(0.5f * 0.7f)`——stable 接盘贴图固定叠的两层缩放
 *  （0.5x 取自 lazer playfield 尺寸换算、0.7x 是接盘贴图构造时的固定常量，注释原文见该文件）。
 *  39c 修复轮 2：导出给 `CatchPlayfieldRenderer.ts` 用——接盘贴图的最终显示尺寸 = 原生像素尺寸 ×
 *  这个常量 × `catcherScale(circleSize)`（下方），不是拉伸到判定用的盘宽。 */
export const CATCHER_NATIVE_SCALE = 0.5 * 0.7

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
 *  内部私有的 `csToScaleNoFudge` 是同一条公式，那边没有导出，这里为渲染/接盘盘子宽度重新拼一份。
 *  39c 修复轮 3：改名导出（原名 `fruitScaleNoFudge`，曾经只给 `catcherScale` 内部用）——官方
 *  `CatchHitObject.cs:155` 的 `Scale = CalculateScaleFromCircleSize(CS)` 是 fruit/droplet/
 *  tinyDroplet/banana **共用**的同一条公式（`Banana.cs`/`Droplet.cs`/`TinyDroplet.cs`/`Fruit.cs`
 *  都没有覆写 `ApplyDefaultsToSelf`），不是"果实专属"，旧名字会让人误以为接盘缩放绕开了它、
 *  实际上接盘缩放正是靠这同一个值 ×2（见下方 `catcherScale`）。`CatchPlayfieldRenderer.ts` 的
 *  `kindRadius` 用它换算四种物件的显示半径。 */
export function csScaleNoFudge(circleSize: number): number {
  const cs = fround32(circleSize)
  const ratio = (cs - 5) / 5
  // 19i 段 A：`0.7f` 是 Math.fround(0.7)（LegacyRulesetExtensions.cs:58），与 `difficulty/catch/scale.ts` 与
  // `difficulty/difficultyRanges.ts` 的 `csToScale` 逐行一致。
  const innerFloat = fround32(1.0 - Math.fround(0.7) * ratio)
  return fround32(innerFloat / 2)
}

/** `Catcher.calculateScale`：接盘盘子缩放 = 果实缩放的两倍。 */
export function catcherScale(circleSize: number): number {
  return fround32(csScaleNoFudge(circleSize) * 2)
}

/** 渲染用：整个接盘盘子的半宽（比判定用的可捕获半宽更宽——`ALLOWED_CATCH_RANGE` 之前那一层）。
 *  `computeHyperDashTargets` 用的正是这个"除以 ALLOWED_CATCH_RANGE 换回满宽"的值
 *  （`CatchBeatmapProcessor.initialiseHyperDash` 官方注释里承认这是刻意对齐 stable 的"错误"）。 */
export function catcherPlateHalfWidth(circleSize: number): number {
  return calculateCatchWidth(circleSize) / 2 / ALLOWED_CATCH_RANGE
}

/** 判定用：可捕获宽度的一半（`calculateCatchWidth` 已经乘过 `ALLOWED_CATCH_RANGE`）。
 *  官方 `Catcher.cs:200` 的 `halfCatchWidth = CatchWidth * 0.5f` 是 float，这里同样舍入；
 *  `calculateCatchWidth` 每一步已经是 float32，所以这一步不改数值（D370）。 */
export function catchHalfWidth(circleSize: number): number {
  return Math.fround(calculateCatchWidth(circleSize) / 2)
}

export function clampCatcherX(x: number): number {
  return Math.min(PLAYFIELD_WIDTH, Math.max(0, x))
}

/** 39c 修复轮 7（核实报告第 6 轮复核第 3 节第①条判定"连锁 hyperdash 每一节都闪全白"是生产缺陷）：
 *  官方 `Catcher.cs:333-335` 的 `FadeColour` 走 framework `TransformCustom<T>`——已有同名渐变正在
 *  进行时，新的渐变从"当前实际显示的值"起步（`TransformCustom.cs:186` `ReadIntoStartValue`），
 *  不是恒从端点色起步。修复轮 6 的简化（"180ms 内又反向切换是极罕见边缘情形"）不成立：越界吸附
 *  关闭 hyperdash 后同一帧/下一帧又因为下一个目标重新打开是常见链式场景，恒从端点色起步会在每一节
 *  之间闪一次纯白/纯色。
 *
 *  这里把"渐变进度"抽成一个与皮肤颜色无关的 [0,1] 分数——0=纯白，1=hyperColour——而不是直接存
 *  RGB：`CatchRuleset.ts`（判定核心，不该依赖皮肤配置，见本文件头注释的模块边界）只需要维护这个
 *  分数本身（`hyperDashTransitionStartFraction`），不需要知道皮肤的 hyperColour 是什么；渲染器
 *  （`CatchPlayfieldRenderer.hyperDashCatcherTint`）再用这个分数在白色与 hyperColour 之间做
 *  **线性空间**插值（见该函数头注释）。这与官方"在 Color4 上直接渐变"数学等价——线性插值是仿射
 *  变换，`ToSRGB(lerp(lerp(white,hyper,f0), targetColour, eased))` 与
 *  `ToSRGB(lerp(white,hyper, f0+(targetFraction-f0)*eased))` 对两个方向（targetFraction=0 或 1）
 *  都恒等，而且避免了官方 `Color4`（float 0..1）与本仓字节色（0..255）之间多一次取整。
 *
 *  `startMs`/`trackTimeMs` 相等或倒退（`trackTimeMs<=startMs`）时原样返回 `startFraction`——对应
 *  官方 `current==0` 时直接返回 `startColour` 的短路（`Interpolation.cs:262-263`），也覆盖
 *  "同一帧内先关后开"的边缘情形：`hyperDashFractionAt(f,0,T,T)===f`，分数原样保留，画面无变化，
 *  与官方"同一帧内的渐变根本来不及显现任何差异"一致。
 *
 *  `easing=13` 见 `storyboard/easing.ts` 的 `EASING_FUNCTIONS` 数组下标注释：对应官方 `Easing.cs`
 *  枚举序号，OutQuint。*/
export function hyperDashFractionAt(startFraction: number, targetFraction: number, startMs: number, trackTimeMs: number, durationMs: number = HYPER_DASH_TRANSITION_DURATION_MS): number {
  if (trackTimeMs <= startMs) return startFraction
  const t = Math.max(0, Math.min(1, (trackTimeMs - startMs) / durationMs))
  const eased = applyEasing(13, t)
  return startFraction + (targetFraction - startFraction) * eased
}
