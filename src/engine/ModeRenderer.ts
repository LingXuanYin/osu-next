// `ModeRenderer` 接缝：`ModeRuleset`（src/modes/types.ts）在渲染侧的对称接口。游玩屏
// （`src/screens/Gameplay.svelte`）只认识这两个接口，不 import 任何具体模式的渲染器/判定器——
// `src/modes/registry.ts` 的 `createModeRuleset`/`createModeRenderer` 是唯一构造点。
//
// 坐标变换契约（16 号票正文第 1/2 条）落在这里的 `toModelInput`：画布像素 + 已经过墙钟延迟
// 回推的谱面时间 → 该模式判定需要的不透明输入形状，直接原样转发给 `ModeRuleset.applyInput()`，
// 游玩屏不需要认识具体形状（osu! 是 `{x,y,timeMs,kind}`，taiko/mania 是完全不同的形状）。
// 每个模式的渲染器内部持有自己的 `PlayfieldTransform`（或姊妹换算器），`resize()` 时重新构造——
// 这保证"渲染用的换算"与"输入用的换算"永远是同一份参数算出来的同一个函数，不会各自漂移。
//
// 25b 号票：`toModelInput` 加了第 4 个 `kind` 参数（`InputCapture.ts` 现在产出完整的
// 'down'/'move'/'up' 生命周期，不再只有按下），且**允许返回 `null`**——意思是"这个模式对这一类
// 输入没有兴趣，忽略它"。`Gameplay.svelte` 见到 `null` 直接 return，不转发给
// `ModeRuleset.applyInput()`。三个模式的语义：
//   - osu!：`kind` 原样带上，三种都消费（滑条跟随/转盘旋转需要 'move'/'up'）。
//   - mania：非 'down' 返回 `null`——真实判定输入走 `attachModeSpecificInput` 通道
//     （`registry.ts`），这里只是鼠标点击的降级后备，且降级后备天生没有"松开"语义。mania 默认键位
//     不含鼠标按键，这条后备与 `attachManiaInput` 不会对同一次输入各判一次。
//   - taiko/catch：恒返回 `null`——真实输入完全由各自的 `attachModeSpecificInput` 通道驱动
//     （taiko 是 `TaikoPlayfieldRenderer.attachInput`，catch 是 `modes/catch/input.ts`）。两者的
//     默认键位都绑了鼠标按键（taiko `mouseleft`/`mouseright`、catch dash 的 `mouseleft`），若这里
//     还猜一次会与真管线对同一次物理点击各判一次——`toModelInput` 这条通道对它们而言从"安全网"
//     变成"会和真管线赛跑的 bug 源"，见各自渲染器文件头注释。

import type { ModeRuleset } from '../modes/types.ts'

export interface ModeRenderer {
  /** 画布像素坐标 + 已修正的谱面时间 + 输入生命周期阶段 → 判定输入（不透明，见文件头）；
   *  返回 `null` 表示这个模式对这一类输入没有兴趣，调用方不应转发。 */
  toModelInput(canvasX: number, canvasY: number, timeMs: number, kind: 'down' | 'move' | 'up'): unknown
  /** 画布尺寸变化时调用，内部据此重新构造坐标变换。 */
  resize(width: number, height: number): void
  /** 画一帧。`ruleset` 必须是与本渲染器同一次 `registry.ts` 调用配对构造出来的那个实例——
   *  渲染器内部会把它转型成自己认识的具体子类型来读取需要的只读快照字段。 */
  render(ruleset: ModeRuleset, trackTimeMs: number): void
  /** 可选：告诉渲染器"此刻允不允许玩"。**只有自己挂了输入监听的渲染器才需要实现**——
   *  taiko 的键盘监听挂在自己的构造函数里、整局只挂一次，游玩屏那条 `attachInputCapture`
   *  管不到它；判定本身已经由 `replay/patch.ts` 的闸门统一挡住（那是四条输入管线唯一的汇合点），
   *  这个钩子解决的是它管不到的另一半：**暂停/重看期间按键不该把鼓面点亮**。
   *  不实现就是"永远允许"，对只走 `toModelInput` 的渲染器是正确默认。 */
  setInputEnabled?(enabled: boolean): void
  dispose(): void
}
