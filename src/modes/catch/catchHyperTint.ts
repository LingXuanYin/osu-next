// hyperdash 染色（19f-a，从 `CatchPlayfieldRenderer.ts:312-369` **逐字抽出**，不 import pixi）。
//
// 官方 `Catcher.cs:333-336`：`runHyperDashStateTransition` 对**整个 `Catcher`** 做
// `this.FadeColour(hyperdashing ? hyperDashColour : Color4.White, HYPER_DASH_TRANSITION_DURATION, Easing.OutQuint)`。
// `Catcher` 的子节点是 `caughtObjectContainer`（盘上物件）、`body`（接盘）、`hitExplosionContainer`（打击爆炸）
// （`Catcher.cs:147-165`），所以这三者**一起**被染色——`Drawable.Colour` 与祖先的 `Colour` 逐通道相乘。
// 本仓此前只染接盘本身。19f 裁定 6：盘上物件与打击爆炸一并染，两条路径（Argon / legacy）都做。
// 掉落物件容器 `DroppedObjectContainer` 不是 `Catcher` 的子节点（`CatchPlayfield.cs:59-73`），**不染**。
//
// 下面 `srgbToLinear` … `hyperDashCatcherTint` 与渲染器里的旧定义逐字相同；渲染器现在 import 并 re-export 它。
// 「子节点颜色 × 接盘颜色」不另写函数：渲染器把接盘本帧的颜色设成盘上层与爆炸层这两个 Pixi 容器的 `tint`，由 Pixi 沿祖先链逐通道相乘
// （与官方 `Drawable.Colour` 同一个语义）；乘得对不对由 `tests/19f-hyper-tint.spec.ts` 在像素上直接验证。

import { HYPER_DASH_TRANSITION_DURATION_MS, hyperDashFractionAt } from './geometry.ts'

/** 官方 `Color4Extensions.cs:12-47`（`GAMMA=2.4`）的 sRGB↔线性空间转换——`Interpolation.cs:
 *  253-278` 的颜色渐变在**线性（gamma-correct）空间**插值，不是直接对 sRGB 字节插值（核实报告
 *  第 6 轮复核第 3 节第②条实测：真机截图量出的中间色与"直接插 sRGB 字节"的公式对不上，与这里
 *  的线性空间公式吻合）。输入/输出都是 [0,1] 归一化——调用方负责 ×255/÷255。 */
export function srgbToLinear(c: number): number {
  if (c === 1) return 1
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
export function linearToSrgb(c: number): number {
  if (c === 1) return 1
  return c < 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
}

/** 39c 修复轮 7：在两个 0xRRGGBB 颜色之间按 `fraction`（[0,1]，0=`fromColour`，1=`toColour`）做
 *  线性空间插值——`fraction<=0`/`>=1` 直接原样返回端点颜色（不经过 sRGB→线性→sRGB 往返），镜像
 *  官方 `Interpolation.cs:262-263` 的 `current==0` 短路：既避免浮点往返带来的字节级误差（单测
 *  `:229/:232` 要求端点字节精确），也是"同一帧内先关后开、渐变分数原样保留"这条边缘情形（见
 *  `geometry.ts` `hyperDashFractionAt` 头注释）的正确画面——分数不变，颜色也不该因为多算一次
 *  往返而抖动。 */
export function lerpColourLinear(fromColour: number, toColour: number, fraction: number): number {
  if (fraction <= 0) return fromColour
  if (fraction >= 1) return toColour
  const fromR = srgbToLinear(((fromColour >> 16) & 0xff) / 255)
  const fromG = srgbToLinear(((fromColour >> 8) & 0xff) / 255)
  const fromB = srgbToLinear((fromColour & 0xff) / 255)
  const toR = srgbToLinear(((toColour >> 16) & 0xff) / 255)
  const toG = srgbToLinear(((toColour >> 8) & 0xff) / 255)
  const toB = srgbToLinear((toColour & 0xff) / 255)
  const r = Math.round(linearToSrgb(fromR + (toR - fromR) * fraction) * 255)
  const g = Math.round(linearToSrgb(fromG + (toG - fromG) * fraction) * 255)
  const b = Math.round(linearToSrgb(fromB + (toB - fromB) * fraction) * 255)
  return (r << 16) | (g << 8) | b
}

/** 39c 修复轮 6/7（核实报告第 5 轮复核第 4 项第 2 条、第 6 轮复核第 3 节）：官方 `Catcher.cs:
 *  333-335` `runHyperDashStateTransition`——`HyperDashing` 状态切换的那一刻起播一次
 *  `FadeColour(目标色, 180ms, Easing.OutQuint)`，不是瞬切，且在**线性空间**插值（见
 *  `lerpColourLinear` 头注释）。`transitionStartMs`/`transitionStartFraction`
 *  （`CatchRuleset.hyperDashTransitionStartMs`/`hyperDashTransitionStartFraction`）是这次切换
 *  发生的 `trackTimeMs` 与切换那一刻的渐变起点分数（0=白，1=hyperColour，皮肤无关——见
 *  `geometry.ts` `hyperDashFractionAt` 头注释，链式 hyperdash 靠它才不会每一节都闪回端点色）；
 *  `transitionStartMs===null` 表示从未切换过（游戏刚开始，恒为目标色——`isHyperDashing` 此刻
 *  必然是 `false`，目标色就是白，和"从未变化过"视觉上没有区别）。
 *
 *  修复轮 6 曾经把"渐变恒从端点色起步"写成"180ms 内反向切换的极罕见边缘情形"——核实报告第 6 轮
 *  复核用只读探针实测推翻：越界吸附关闭 hyperdash 后同一帧/下一帧又因为下一个目标重新打开是常见
 *  链式场景（`moveCatcher:600` 的越界吸附 → `judge()` 紧接着又因为下一个目标重新打开），旧写法
 *  在这种链路里每一节都会闪一次纯白/纯色，官方不会。
 *
 *  `easing=13` 对应 `storyboard/easing.ts` 的 `OutQuint`（该文件 `EASING_FUNCTIONS` 数组下标注释：
 *  官方 `Easing.cs` 枚举序号，不要凭记忆换成别的数字）——实际缓动在 `hyperDashFractionAt` 里调用，
 *  这里只消费它算出的分数。 */
export function hyperDashCatcherTint(isHyperDashing: boolean, transitionStartMs: number | null, transitionStartFraction: number, trackTimeMs: number, hyperColour: number, durationMs: number = HYPER_DASH_TRANSITION_DURATION_MS): number {
  if (transitionStartMs === null) return isHyperDashing ? hyperColour : 0xffffff
  const targetFraction = isHyperDashing ? 1 : 0
  const fraction = hyperDashFractionAt(transitionStartFraction, targetFraction, transitionStartMs, trackTimeMs, durationMs)
  return lerpColourLinear(0xffffff, hyperColour, fraction)
}
