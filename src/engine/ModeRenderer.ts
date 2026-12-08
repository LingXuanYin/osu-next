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
//   - mania：恒返回 `null`（25c 号票起）——真实判定输入只走 `attachModeSpecificInput` 通道
//     （`registry.ts` → `attachManiaInput`），不再保留"鼠标点列"的降级后备。
//   - taiko/catch：恒返回 `null`——真实输入完全由各自的 `attachModeSpecificInput` 通道驱动
//     （taiko 是 `TaikoPlayfieldRenderer.attachInput`，catch 是 `modes/catch/input.ts`）。两者的
//     默认键位都绑了鼠标按键（taiko `mouseleft`/`mouseright`、catch dash 的 `mouseleft`），若这里
//     还猜一次会与真管线对同一次物理点击各判一次——`toModelInput` 这条通道对它们而言从"安全网"
//     变成"会和真管线赛跑的 bug 源"，见各自渲染器文件头注释。

import type { ModeRuleset, RulesetInputEvent } from '../modes/types.ts'
import type { ComposedSkin } from '../skin/import/ComposedSkin.ts'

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
  /** 可选（25e）：ruleset 在 `applyInput` 真正施加了一个按下 / 松开之后的通知（`ModeRuleset.setInputListener`，游玩屏转发）。
   *  真实键盘、回放与自动游玩走同一个入口，所以按键驱动的视觉（taiko 鼓面、mania 键位区的按下态）只在这里响应，不各自直接订阅真实按键。
   *  游玩屏不按 `playState` 过滤（press / release 配对出来的状态不能丢松开）；暂停中的真实输入本来就到不了 `applyInput`。
   *  `event.action` 是该模式自己的动作值（见 `RulesetInputEvent`）。不实现就是该模式没有按键驱动的视觉。 */
  onRulesetInput?(event: RulesetInputEvent): void
  /** 可选（66）：ruleset 的时间线被搬到 `landingMs`（游玩屏唯一的 seek 入口 `requestSeek`，在 `ruleset.seekTo` 之后、同一个同步调用栈里调；回放前跳靠追帧、不搬 ruleset 的那条路径不调）。
   *  `ruleset` 此刻的状态就是落点的状态。靠按键输入驱动视觉的渲染器（osu! 光标层的闪红、涟漪、放大）据此当场重置，**之后**到达的 `onRulesetInput` 按自己的时刻生效，
   *  不必等下一帧比较游玩时间才发现跳变（那样会把 seek 之后、下一帧之前的按下一起清掉）。官方的光标在帧稳定容器里，闪红是游玩时钟上的 transform、seek 不移除它
   *  （`InputBlockingMod.cs:98`）。不实现就是没有这类状态。 */
  onSeek?(ruleset: ModeRuleset, landingMs: number): void
  /** 可选（21e 1b-A2）：实况失败时的物件掉落与物件层淡出（官方 `FailAnimationContainer.cs:133`、`:194-229`，规则与出处见 `modes/shared/failDrop.ts`）。
   *  失败开始时（`startFailSequence`）传 `{ failStartTrackMs: 失败那一刻的游戏时间, terminal: false }`；演出中按返回键时传同一个起点、`terminal: true`
   *  （官方 `FinishTransforms(true)`：掉落直接到终点、物件层透明度直接到 0）；`null` 复原（清掉记下的旋转角与起点、物件层透明度回到 1、容器回恒等）。
   *  之后每次 `render()` 在物件自己的画面更新完之后套一次。osu、catch（1b-A2）、taiko（1b-B1）、mania（1b-B2）都已实现；不实现就是不掉落。 */
  setFailDrop?(state: { failStartTrackMs: number; terminal: boolean } | null): void
  /** 可选（20b）：游玩中热键调滚动速度（官方 `DrawableScrollingRuleset.AdjustScrollSpeed`，`DrawableScrollingRuleset.cs:215-227`）。
   *  只有允许玩家改滚动速度的模式实现（官方只有 mania：`DrawableTaikoRuleset.cs:44`、`DrawableCatchRuleset.cs:26` 关掉了）；不实现就是不响应。
   *  `amount` 为 +1（提高）或 −1（降低）；实现把新值写回设置，是否允许此刻调（`AllowCriticalSettingsAdjustment`）由调用方判。 */
  adjustScrollSpeed?(amount: 1 | -1): void
  /** 可选（39e）：HUD 现在显不显示（游玩屏的 `showHud`）。游玩屏每帧在 `render()` 之前调用，渲染器只在状态变化时有动作。
   *  catch 的接盘区连击数跟着它淡入淡出（官方 `CatchComboDisplay.cs:40-44`：`FadeTo(show ? 1 : 0, HUDOverlay.FADE_DURATION, HUDOverlay.FADE_EASING)`），
   *  淡入淡出的时间走传入的游戏时间 `trackTimeMs`（官方走游玩时钟）。不实现就是不跟。 */
  setHudVisible?(visible: boolean, trackTimeMs: number): void
  /** 可选（17c）：游玩光标现在显不显示（官方 `OsuCursorContainer.PopIn` / `PopOut`：叠层盖住游玩区、回放、触屏时收起）。游玩屏每帧在 `render()` 之前传一次，
   *  渲染器只在状态变化时有动作；不实现就是该模式没有游玩光标层。 */
  setCursorVisible?(visible: boolean): void
  /** 可选（128）：恢复确认门期间游玩光标跟着真实指针走（官方 `OsuResumeOverlay.cs:82-83`：门出现时另起一个游玩光标跟随指针，原光标隐藏）。传舞台内的画布像素坐标；
   *  传 `null` = 门放行，光标留在指针处直到 ruleset 收到下一个真实样本。只改光标画在哪，不向 ruleset 记任何输入、不推进游戏时钟。游玩屏每帧在 `render()` 之前传一次；不实现就是该模式没有游玩光标层。 */
  setLiveCursorPosition?(canvasX: number | null, canvasY?: number): void
  /** 可选（17e）：这个模式的玩法区是不是「用户光标的提供者」（官方 `Playfield.Cursor != null`，`DrawableRuleset.cs:390`）。
   *  osu!（有游玩光标）与 catch（光标是空的，`CatchCursorContainer.cs:13`）为真；taiko、mania 没有光标，不实现（缺省为假）。
   *  为真且不是回放时，指针悬停在玩法区上就由玩法区显示光标、应用级菜单光标收起（`GlobalCursorDisplay.cs:76-91`）。 */
  readonly providesCursor?: boolean
  /** 可选（25d）：回放分析叠层（官方 `ReplayAnalysisOverlay`，只有 osu! 有）。游玩屏在观看（回放 / autoplay）装配好渲染器之后调一次，传整份回放帧；实况不调，叠层对象与它的节点因此根本不存在。
   *  叠层读的是回放帧，与判定核心无耦合；开关与显示长度渲染器自己从设置读。 */
  setReplayAnalysis?(frames: readonly { readonly timeMs: number; readonly action: unknown }[]): void
  /** 可选（17e）：画布坐标 (x, y) 在不在提供者的悬停区里（官方 `ReceivePositionalInputAt`）。osu! 恒真（`DrawableOsuRuleset.cs:62`，不实现即整块舞台）；
   *  catch 只看横向：落在玩法区的宽度内（`CatchPlayfield.cs:37-39`）。只在 `providesCursor` 为真时有意义。 */
  cursorProviderContains?(canvasX: number, canvasY: number): boolean
  /** 可选（48u）：游玩中改「谱面皮肤」「谱面颜色」（官方 `BeatmapSkinProvidingContainer.cs:44-46` 即时 `TriggerSourceChanged`，皮肤化元素重新取图取色）。
   *  按 `skin`（目标开关下的合成皮肤快照，`ComposedSkin.snapshot`）把渲染器开局时按皮肤链装好的部件再装一份，全部解码完才返回；返回的函数由游玩屏在换层提交的同步块里调，
   *  此时 `currentSkin` 与各模式纹理桥已经切到目标开关（`currentSkin.ts` 的 `SkinSwapParticipant`），渲染器把新部件换上，之后的第一帧整体是新开关的画面。
   *  不实现就是渲染器逐帧按 `currentSkin` 与纹理桥现取，换层不需要它做什么（mania：逐列贴图计划按 `skinTextureGeneration()` 失效重算）。 */
  prepareSkinSwap?(skin: ComposedSkin): Promise<() => void>
  /** 可选（#159）：游玩屏挂没挂触屏层。mania 在竖屏单舞台时据此把列宽改成铺满屏宽（`modes/mania/touchLayout.ts`）；taiko 据此挂底部触屏鼓区（`attachInput` 之前调）；不实现就是版式与输入方式无关。 */
  setTouchLayout?(enabled: boolean): void
  dispose(): void
}
