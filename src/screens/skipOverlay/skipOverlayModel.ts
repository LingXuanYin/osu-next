// 16c 号票 S4a：官方 `SkipOverlay`（`pinned-b11b274d:osu.Game/Screens/Play/SkipOverlay.cs`）一个跳过按钮实例的
// 全部状态。纯模块：不 import DOM / Svelte / pixi / 渲染器 / ruleset；不调用任何外部函数。
// 组件（S4b）每帧调 `step`，把 DOM 指针事件转成 `pointer*` / `click`，把键盘转成 `requestSkip`，渲染只读 `snapshot()`。
// 跳过本身由宿主做：`click` / `requestSkip` 返回 true 时，宿主用 `skipIntroTarget.ts` 的 `skipIntroTargetMs`
// 算落点、调 `requestSeek`。
//
// ── 两条时间轴 ──────────────────────────────────────────────────────────────────────────────
// · 谱面时间 `currentTimeMs`（`gameplayClock.CurrentTime`）：只用于进度与可用期（`SkipOverlay.cs:190-195`）。暂停时冻结。
// · 实时 `nowMs`（宿主传 `performance.now()`）：淡入淡出、自动隐藏、剩余时间条的阻尼、按钮动效。`SkipOverlay` 没有给
//   自己设 `Clock`，`Time.Current` / `Time.Elapsed` 是屏幕的实时钟，暂停时照走（票面 16c 裁定 D）。
// 变换起点读的是调用时传入的 `nowMs`，所以每个事件方法都要传自己的 `nowMs`，不要传上一帧的。
//
// ── 官方的层次与事件先后（逐条 file:line）──────────────────────────────────────────────────
// 树：SkipOverlay(root，`ReceivePositionalInputAt => true` :64) → ButtonContainer(VisibilityContainer :307) →
//     FadeContainer(:228，`IsPresent => true` :236) → [Button(:314，`RelativeSizeAxes = Both` :327), RemainingTimeBox(Circle :95)]。
//     Button 的子节点还有 HoverClickSounds（只出声，`OnHover` / `OnClick` 都返回 false：`HoverSampleDebounceComponent.cs:44`、
//     `HoverClickSounds.cs:55`），不进模型。
// 输入队列是「最上层在前、父在子后」（`InputManager.cs:644-647` 建队列后 `Reverse()`）：Button、FadeContainer、root。
//
// · 鼠标移动 `MouseMove`：沿队列传到有人返回 true 为止；Button、FadeContainer 都不覆写（`Drawable.cs:2135` 默认 false），
//   最后到 root 的 `OnMouseMove`（:198-204）：`inSkipPeriod && !HasAnyButtonPressed` → `FadingContent.TriggerShow()`，
//   返回 `base`（false，不拦）。root 在整屏接收，所以**屏幕上任何位置的移动**都会触发（不限于带子）。
//   同一次位置变化里先发 `MouseMove` 再更新悬停（`InputManager.cs:970-975`）。
// · 悬停 `Hover`：队列里第一个返回 true 的停下，**它后面的（父）不会被设成 `IsHovered`**（`InputManager.cs:671-696`）。
//   Button 的 `OnHover` 恒返回 true（:395-401），所以按钮在队列里时 FadeContainer 的 `IsHovered` 恒为 false；
//   按钮不在队列里（容器隐藏）时 FadeContainer 也不在。结论：`FadeContainer.TriggerShow` 里的
//   `!IsHovered && !IsDragged`（:242）**实际恒为真**（`IsDragged` 同理：Button、FadeContainer 都不处理 `DragStart`），
//   每次 `TriggerShow` 都排 1000 ms 后隐藏，鼠标停在按钮上也一样。本模型因此**不用悬停去抑制自动隐藏**；
//   悬停只驱动 Button 的动效。悬停每帧重算，不依赖鼠标有没有动（`InputManager.cs:501-504`）。
//   `HoverLost` 保证在 `Hover` 之后触发（`Drawable.cs:2148`）：按钮离开队列（容器隐藏）同样触发。
// · 按下 `MouseDown`：队列顺序 HoverClickSounds（false）→ Button `OnMouseDown`（:411-415：`aspect.ScaleTo(0.75, 2000, OutQuint)`，
//   `return base.OnMouseDown(e)`，基类没有覆写 → false）→ FadeContainer `OnMouseDown`（:290-295：`Show()`、
//   `nextHideTime = null`、返回 **true**，到此为止，root 收不到）。按下被处理才会有「按下队列」，只有队列里的
//   drawable 才会收到后续的抬起与点击（`ButtonEventManager.cs:71-78`、`Drawable.cs:2173-2175`）。
// · 抬起 `MouseUp`：发给整条按下队列且**不拦**（`Drawable.cs:2036-2038` 恒 false）：先 Button（:417-421：
//   `aspect.ScaleTo(1, 1000, OutElastic)`），再 FadeContainer（:297-300：只 `Show()`，**不排隐藏**）。
//   没按下就没有抬起事件（`ButtonEventManager.cs:102`）。
// · 点击 `Click`（抬起之后，`MouseButtonEventManager.cs:123-137`）：只发给还在队列里、仍在场且仍命中的那些：Button `OnClick`
//   （:423-434）：`!Enabled` → 返回 false（什么动效都没有）；否则 `sampleConfirm.Play()`（模型不碰音频：宿主在拿到 true 之后播，44 段 D）、
//   `box.FlashColour(White, 500, OutQuint)`、`aspect.ScaleTo(1.2, 2000, OutQuint)`，返回 `base.OnClick`
//   （`ClickableContainer.cs:28-33`：`Enabled` 则调 `Action`，返回 true）。`Action`（:149-153）= `SkipCount++` 再 `RequestSkip`。
//   官方的 `ClickableContainer.OnClick` 不看是哪个鼠标键；转发哪些键由宿主定。
// · 键盘 `OnPressed(SkipCutscene)`（:206-226）：`Repeat` → false（宿主过滤，不在模型里）；`!Enabled` → false；
//   否则 `button.TriggerClick()`（`Drawable.cs:2126`：只发 `ClickEvent`，**没有**按下/抬起，所以没有 0.75 缩放，
//   也不看队列）→ 与鼠标点击完全同一个 `OnClick`，返回 true。
// · `Enabled` = `inSkipPeriod`（:116 绑定）。`button.Action = …`（:149）会把 `Enabled` 置 true（`ClickableContainer.cs:22`），
//   经绑定把 `inSkipPeriod` 置 true：所以非过期实例在**第一次 `step` 之前** `inSkipPeriod` 已经是 true（同一帧里
//   `Update` 马上会按进度重算）。
//
// ── 按钮不可用时（`inSkipPeriod == false`）哪些动效还在、哪些不在 ───────────────────────────
// 同一次 `Update` 里 `ButtonContainer.State = Hidden`（:195）：
// · 还在：容器自己的 300 ms 线性淡出（root 的子节点，`UpdateTransforms` 在 `IsPresent` 判断之前跑，`Drawable.cs:484-487`）；
//   剩余时间条继续向 0 阻尼（root 的 `Update` 直接写 `Width`）；容器 alpha > 0.0001 的这 300 ms 里，容器的子树
//   （FadeContainer、Button）照常更新：在飞的悬停 / 缩放 / 闪白 / 淡出变换继续走，自动隐藏的计时器照常判。
// · 不在：`alpha ≤ 0.0001`（`Drawable.cs:1336,1342`）之后 `CompositeDrawable.UpdateSubTree` 不再更新子节点
//   （`CompositeDrawable.cs:918`）：子树的变换与计时器冻结（已写出的值停在最后一次更新，直到容器重新显示才追上）；
//   `State == Hidden` 的那一刻起 Button / FadeContainer 就不在输入队列里（`VisibilityContainer.cs:63`）：没有新的悬停、
//   按下、点击；已在悬停的按钮收到 `HoverLost`（动效回到常态）；root 的鼠标移动因 `inSkipPeriod` 为假不触发显示；
//   键盘返回 false。按下发生在隐藏之前的，抬起仍然送达（`MouseUp` 走按下队列，不看当前队列）。
//
// ── 变换接替与 `FlashColour`（框架语义）────────────────────────────────────────────────────
// · 同一属性上新开一段变换：新变换的起点 = 旧变换在新变换 `StartTime` 的值，旧变换作废
//   （`TargetGroupingTransformTracker.cs:128-151`：新变换首次应用时先 `u.Apply(t.StartTime)` 再移除旧的；随后
//   `ReadIntoStartValue`（`:153-157`）读到的就是那个值）。`StartTime` = 调用时的 `Clock.CurrentTime`
//   （`Transformable.cs:35`）。新变换的时长总是从头算满，不按剩余比例缩。
// · 取值（`TransformCustom.cs:174-180` + `Interpolation.cs:334-349`）：`time < Start → 起点`；`time ≥ End → 终点`
//   （OutElastic 因此恰好落在 1）；否则 `起点 + ease((time−Start)/Duration) × (终点−起点)`，缓动输入**不夹**。
// · `FlashColour(c, d, e)`（`TransformableExtensions.cs:573-579`）= `FadeColour(c)`（时长 0，立即写入 `c`）接
//   `FadeColour(终点, d, e)`；终点 = 同属性最后一段尚未结束的变换的 `EndValue`，没有就是当前值。盒子的颜色变换只有悬停
//   进出两种，终点恒为「悬停中 ? 悬停色 : 常态色」，所以点击闪白 = 立即变白、500 ms OutQuint 回到该终点；
//   闪白途中悬停进出会用新变换接替它（起点是当时的混合色）。
// · 颜色在**线性 RGB** 里插值，缓动因子夹到 [0, 1]（`Interpolation.cs:258-279`）。三个固定色（常态、悬停、白）的任意时刻
//   混合色都是它们线性光的加权和，模型用两个权重表示，组件按下式还原（线性光里做，再转回 sRGB）：
//     线性色 = ((1 − hoverMix) × 线性(常态) + hoverMix × 线性(悬停)) × (1 − flashMix) + flashMix × 线性(白)
//   `flashMix == 1`（刚点击那一刻）时 `hoverMix` 无意义，取「悬停中 ? 1 : 0」。
//
// ── 读数 ─────────────────────────────────────────────────────────────────────────────────
// 读数是**最近一次 `step` 或事件之后**的值（官方也是每帧写属性）。整块按钮的最终不透明度 = `buttonAlpha × fadeAlpha`
// （ButtonContainer 套 FadeContainer）；背景（黑，整条带子）、剩余时间条、方块、chevron、文字都在 FadeContainer 里。
// `barWidth` 是剩余时间条占带子宽度的比例，官方不夹（`SkipOverlay.cs:192`），宿主要画就自己夹。
// `scale` 只作用于方块（`aspect`）。`chevronSpacing` 是水平间距（官方 `Spacing` 是 Vector2，横向 flow 只有 X 起作用）。
//
// 每帧零分配：`snapshot()` 恒返回同一个对象，字段原地更新；调用方要留历史就自己复制。

import { dampContinuously } from '../../engine/clockInterpolation.ts'
import { applyEasing } from '../../storyboard/easing.ts'
import { MINIMUM_SKIP_TIME_MS } from './skipIntroTarget.ts'

// `osu.Framework/Graphics/Easing.cs:11-47` 的枚举序号（`storyboard/easing.ts` 的数组下标）。
const EASING_NONE = 0
const EASING_OUT_QUINT = 13
const EASING_OUT_EXPO = 19
const EASING_OUT_ELASTIC = 25

/** `SkipOverlay.cs:119` `fade_time`：ButtonContainer 的 PopIn / PopOut，`Easing.None`（线性）。 */
export const SKIP_BUTTON_FADE_MS = 300
/** `:272` FadeContainer `Visible` → `FadeIn(500, OutExpo)`。 */
export const SKIP_FADE_IN_MS = 500
/** `:276` FadeContainer `Hidden` → `FadeOut(1000, OutExpo)`。 */
export const SKIP_FADE_OUT_MS = 1000
/** `:243` `TriggerShow` 之后多久自动隐藏。 */
export const SKIP_IDLE_HIDE_MS = 1000
/** `:192` 剩余时间条 `DampContinuously` 的半衰期。 */
export const SKIP_DAMP_HALF_TIME_MS = 40
/** `:397-399, :405-407` 悬停进出：chevron 间距、方块颜色、背景 alpha，各 500 ms OutQuint。 */
export const SKIP_HOVER_MS = 500
export const SKIP_CHEVRON_SPACING_HOVER = 5
export const SKIP_BACKGROUND_ALPHA_IDLE = 0.2
export const SKIP_BACKGROUND_ALPHA_HOVER = 0.4
/** `:413` 按下：方块缩到 0.75，2000 ms OutQuint。 */
export const SKIP_PRESS_SCALE = 0.75
export const SKIP_PRESS_MS = 2000
/** `:419` 松开：方块回到 1，1000 ms OutElastic。 */
export const SKIP_RELEASE_MS = 1000
/** `:430-431` 点击：闪白 500 ms OutQuint；方块放大到 1.2，2000 ms OutQuint。 */
export const SKIP_FLASH_MS = 500
export const SKIP_CLICK_SCALE = 1.2
export const SKIP_CLICK_MS = 2000

/** `Drawable.cs:1336` `visibility_cutoff`：alpha 不超过它就不在场（不更新子树、不进输入队列）。 */
const VISIBILITY_CUTOFF = 0.0001

export type SkipFadeState = 'visible' | 'hidden'
export type SkipButtonState = 'visible' | 'hidden'

export interface SkipOverlayInit {
  /** 官方构造参数 `startTime`：前奏的尽头（前缀用法 = `GameplayStartTime`；尾声用法 = 故事板最晚事件）。 */
  startTimeMs: number
  /** 官方 `displayTime`：创建那一刻 `gameplayClock.CurrentTime`（前缀用法 = 本局起播值，可为负）。 */
  displayTimeMs: number
  /** 创建时刻的实时（`performance.now()`）。自动隐藏的 1000 ms 从这里起算（`LoadComplete` 里的 `TriggerShow`，:155）。 */
  nowMs: number
}

export interface SkipOverlayStepInput {
  /** 谱面时间（`trackTimeMs`）。 */
  currentTimeMs: number
  /** 实时（`performance.now()`）。 */
  nowMs: number
}

export interface SkipOverlaySnapshot {
  /** 创建时 `fadeOutBeginTimeMs <= displayTimeMs`：官方 `Expire()`（:143-147）。过期的实例此后什么都不做、什么都不画，
   *  下面除 `expired` / `startTimeMs` / `fadeOutBeginTimeMs` / `displayTimeMs` 之外的读数都是「不显示」的惰性值。 */
  readonly expired: boolean
  readonly startTimeMs: number
  /** `startTimeMs − 1000`（:121）：从这一刻起按钮不可用。 */
  readonly fadeOutBeginTimeMs: number
  readonly displayTimeMs: number
  /** `max(0, 1 − (currentTimeMs − displayTimeMs) / (fadeOutBeginTimeMs − displayTimeMs))`（:190），不夹上界。 */
  readonly progress: number
  /** `progress > 0`（:194）；同时是 Button 的 `Enabled`。 */
  readonly inSkipPeriod: boolean
  /** FadeContainer 的 `State`（自动隐藏 / 显示）。 */
  readonly fadeState: SkipFadeState
  /** FadeContainer 的 alpha（0..1）。 */
  readonly fadeAlpha: number
  /** ButtonContainer 的 `State`（`inSkipPeriod` 决定，:195）。 */
  readonly buttonState: SkipButtonState
  /** ButtonContainer 的 alpha（0..1，300 ms 线性）。 */
  readonly buttonAlpha: number
  /** 剩余时间条宽度占带子宽度的比例（阻尼后；官方不夹）。 */
  readonly barWidth: number
  /** 方块（`aspect`）缩放。 */
  readonly scale: number
  /** 方块颜色向悬停色的混合量（见头注释的还原公式）。 */
  readonly hoverMix: number
  /** 方块颜色向白色的混合量（点击闪白，1 → 0）。 */
  readonly flashMix: number
  /** 带子背景（黑色）的 alpha：0.2 ↔ 0.4。 */
  readonly backgroundAlpha: number
  /** chevron 水平间距：0 ↔ 5。 */
  readonly chevronSpacing: number
  /** `SkipCount`（:38）：成功触发的次数。 */
  readonly skipCount: number
  /** Button 当前是否处于悬停（`IsHovered`）：指针在带子里 && 按钮在输入队列里。 */
  readonly buttonHovered: boolean
  /** 是否有一次被处理了的按下还没抬起（官方的「按下队列」存在）。 */
  readonly buttonPressed: boolean
}

export interface SkipOverlayModel {
  /** 每帧调一次（暂停中也要）。顺序照官方一帧：先悬停重算（输入先于更新），再 `SkipOverlay.Update`，再子树更新。
   *  传入对象宿主可以复用。 */
  step(input: SkipOverlayStepInput): void
  /** 屏幕上**任何位置**的指针移动（root 整屏接收，:64）。`anyButtonPressed` = 有任何鼠标键按着（:200）。 */
  pointerMove(anyButtonPressed: boolean, nowMs: number): void
  /** 指针进入 / 离开带子（Button 铺满整条带子，:327，所以带子与按钮的悬停区域相同）。悬停是否生效还要看按钮在不在输入队列里。 */
  pointerEnter(nowMs: number): void
  pointerLeave(nowMs: number): void
  /** 带子上按下。返回「这次按下被处理了」（FadeContainer 返回 true）；按钮不在输入队列里时返回 false 且什么都不发生。 */
  pointerDown(nowMs: number): boolean
  /** 抬起。只有此前被处理过的按下才有效。 */
  pointerUp(nowMs: number): void
  /** 鼠标点击（抬起之后）。返回是否触发了跳过。要求按钮此刻在输入队列里，且可用。 */
  click(nowMs: number): boolean
  /** 键盘（`SkipCutscene`，重复键由宿主过滤）。可用时与点击同一条路径，返回 true；不可用返回 false。 */
  requestSkip(nowMs: number): boolean
  /** 只读快照；恒为同一个对象，字段原地更新。 */
  snapshot(): Readonly<SkipOverlaySnapshot>
}

// ── 最小变换：{ from, to, startMs, durationMs, easing } ─────────────────────────────────────

interface Tween {
  from: number
  to: number
  startMs: number
  durationMs: number
  easing: number
  /** 颜色变换的缓动因子夹到 [0, 1]（`Interpolation.cs:272`）；其余不夹（`:347`）。 */
  clamp: boolean
}

function makeTween(value: number, clamp: boolean): Tween {
  return { from: value, to: value, startMs: 0, durationMs: 0, easing: EASING_NONE, clamp }
}

/** `TransformCustom.valueAt`（:174-180）+ `Interpolation.ValueAt`（:334-349）。 */
function tweenAt(tw: Tween, nowMs: number): number {
  if (nowMs < tw.startMs) return tw.from
  if (nowMs >= tw.startMs + tw.durationMs) return tw.to
  if (tw.from === tw.to) return tw.from
  const current = nowMs - tw.startMs
  if (current === 0) return tw.from
  let t = applyEasing(tw.easing, current / tw.durationMs)
  if (tw.clamp) t = Math.max(0, Math.min(1, t))
  return tw.from + t * (tw.to - tw.from)
}

/** 新开一段：起点 = 旧变换此刻的值，旧变换作废（`TargetGroupingTransformTracker.cs:128-157`）。 */
function startTween(tw: Tween, nowMs: number, to: number, durationMs: number, easing: number): void {
  tw.from = tweenAt(tw, nowMs)
  tw.to = to
  tw.startMs = nowMs
  tw.durationMs = durationMs
  tw.easing = easing
}

/** 起点显式给定的一段（`FlashColour` 的第二段从白色起）。 */
function startTweenFrom(tw: Tween, nowMs: number, from: number, to: number, durationMs: number, easing: number): void {
  tw.from = from
  tw.to = to
  tw.startMs = nowMs
  tw.durationMs = durationMs
  tw.easing = easing
}

export function createSkipOverlayModel(init: SkipOverlayInit): SkipOverlayModel {
  const startTimeMs = init.startTimeMs
  const displayTimeMs = init.displayTimeMs
  const fadeOutBeginTimeMs = startTimeMs - MINIMUM_SKIP_TIME_MS
  // :143-147。
  const expired = fadeOutBeginTimeMs <= displayTimeMs

  // ── root ──
  let lastStepNowMs = init.nowMs
  let progress = expired ? 0 : 1
  // `Action` 的赋值把 `Enabled` 置 true，经绑定带上 `inSkipPeriod`（见头注释）；过期的没有 `Action`。
  let inSkipPeriod = !expired
  // `Circle` 没写 `Width`，设 `RelativeSizeAxes = X` 时宽度 0 自动变成 1（`Drawable.cs:816`）。
  let barWidth = expired ? 0 : 1
  let skipCount = 0

  // ── ButtonContainer（VisibilityContainer）：`State` 默认 Hidden，`StartHidden` → 初始 alpha 0（`VisibilityContainer.cs:25-38`）──
  let buttonState: SkipButtonState = 'hidden'
  let buttonAlpha = 0
  const buttonAlphaTween = makeTween(0, false)

  // ── FadeContainer：`LoadComplete` 里的 `TriggerShow`（:155）= Visible + 1000 ms 后隐藏；过期的没有走到那一步 ──
  let fadeState: SkipFadeState = expired ? 'hidden' : 'visible'
  let fadeAlpha = expired ? 0 : 1
  const fadeAlphaTween = makeTween(fadeAlpha, false)
  let nextHideMs: number | null = expired ? null : init.nowMs + SKIP_IDLE_HIDE_MS

  // ── Button ──
  let scale = 1
  const scaleTween = makeTween(1, false)
  // 方块颜色 = 常态 / 悬停 / 白 三个固定色的线性加权，权重 (1 − hoverW − whiteW, hoverW, whiteW)。
  let hoverW = 0
  let whiteW = 0
  const hoverWTween = makeTween(0, true)
  const whiteWTween = makeTween(0, true)
  let backgroundAlpha = SKIP_BACKGROUND_ALPHA_IDLE
  const backgroundAlphaTween = makeTween(SKIP_BACKGROUND_ALPHA_IDLE, false)
  let chevronSpacing = 0
  const chevronSpacingTween = makeTween(0, false)

  // ── 指针 ──
  let pointerInBand = false
  let buttonHovered = false
  let pressTracked = false

  const snap: SkipOverlaySnapshot = {
    expired,
    startTimeMs,
    fadeOutBeginTimeMs,
    displayTimeMs,
    progress,
    inSkipPeriod,
    fadeState,
    fadeAlpha,
    buttonState,
    buttonAlpha,
    barWidth,
    scale,
    hoverMix: 0,
    flashMix: 0,
    backgroundAlpha,
    chevronSpacing,
    skipCount,
    buttonHovered,
    buttonPressed: pressTracked,
  }
  // 快照字段对外只读，内部原地写。
  const out = snap as { -readonly [K in keyof SkipOverlaySnapshot]: SkipOverlaySnapshot[K] }

  function restHover(): number {
    return buttonHovered ? 1 : 0
  }

  function publish(): void {
    out.progress = progress
    out.inSkipPeriod = inSkipPeriod
    out.fadeState = fadeState
    out.fadeAlpha = fadeAlpha
    out.buttonState = buttonState
    out.buttonAlpha = buttonAlpha
    out.barWidth = barWidth
    out.scale = scale
    const rest = 1 - whiteW
    out.hoverMix = rest > 1e-9 ? Math.max(0, Math.min(1, hoverW / rest)) : restHover()
    out.flashMix = whiteW
    out.backgroundAlpha = backgroundAlpha
    out.chevronSpacing = chevronSpacing
    out.skipCount = skipCount
    out.buttonHovered = buttonHovered
    out.buttonPressed = pressTracked
  }

  /** `FadeContainer.Show()` / `State = Visible`（:304, :259-282）；已经是 Visible 就什么都不做。 */
  function fadeShow(nowMs: number): void {
    if (fadeState === 'visible') return
    fadeState = 'visible'
    startTween(fadeAlphaTween, nowMs, 1, SKIP_FADE_IN_MS, EASING_OUT_EXPO)
  }

  /** `FadeContainer.Hide()`（:302）；已经是 Hidden 就什么都不做。 */
  function fadeHide(nowMs: number): void {
    if (fadeState === 'hidden') return
    fadeState = 'hidden'
    startTween(fadeAlphaTween, nowMs, 0, SKIP_FADE_OUT_MS, EASING_OUT_EXPO)
  }

  /** `FadeContainer.TriggerShow()`（:238-246）。`IsHovered` / `IsDragged` 恒为 false（见头注释），所以恒排隐藏。 */
  function triggerShow(nowMs: number): void {
    fadeShow(nowMs)
    nextHideMs = nowMs + SKIP_IDLE_HIDE_MS
  }

  /** Button 在输入队列里：ButtonContainer `State == Visible`（`VisibilityContainer.cs:63`）且在场（alpha > 0.0001）。 */
  function buttonInInputQueue(): boolean {
    return buttonState === 'visible' && buttonAlpha > VISIBILITY_CUTOFF
  }

  /** 悬停重算（`InputManager.updateHoverEvents`，每帧一次，指针事件也触发一次）。 */
  function reconcileHover(nowMs: number): void {
    const hovered = pointerInBand && buttonInInputQueue()
    if (hovered === buttonHovered) return
    buttonHovered = hovered
    // `OnHover`（:395-401）/ `OnHoverLost`（:403-409）：三条 500 ms OutQuint。
    startTween(chevronSpacingTween, nowMs, hovered ? SKIP_CHEVRON_SPACING_HOVER : 0, SKIP_HOVER_MS, EASING_OUT_QUINT)
    startTween(hoverWTween, nowMs, hovered ? 1 : 0, SKIP_HOVER_MS, EASING_OUT_QUINT)
    startTween(whiteWTween, nowMs, 0, SKIP_HOVER_MS, EASING_OUT_QUINT)
    startTween(backgroundAlphaTween, nowMs, hovered ? SKIP_BACKGROUND_ALPHA_HOVER : SKIP_BACKGROUND_ALPHA_IDLE, SKIP_HOVER_MS, EASING_OUT_QUINT)
  }

  /** 子树（FadeContainer + Button）的一次更新：把各变换在 `nowMs` 的值写出来（`UpdateTransforms`）。 */
  function applyChildren(nowMs: number): void {
    fadeAlpha = tweenAt(fadeAlphaTween, nowMs)
    scale = tweenAt(scaleTween, nowMs)
    hoverW = tweenAt(hoverWTween, nowMs)
    whiteW = tweenAt(whiteWTween, nowMs)
    backgroundAlpha = tweenAt(backgroundAlphaTween, nowMs)
    chevronSpacing = tweenAt(chevronSpacingTween, nowMs)
  }

  /** `Button.OnClick` 在 `Enabled` 时的全部动作 + `Action`（:423-434, :149-153）。调用方已确认可用。 */
  function performClick(nowMs: number): void {
    // :428 `sampleConfirm.Play()`：模型不碰音频，宿主（`SkipOverlay.svelte` 的 `playConfirm`）在 `click` / `requestSkip` 返回 true 之后播（44 段 D，原 DEBTS D228）。
    // :430 `box.FlashColour(White, 500, OutQuint)`：立即变白，再 500 ms 回到「悬停中 ? 悬停色 : 常态色」。
    hoverW = 0
    whiteW = 1
    startTweenFrom(hoverWTween, nowMs, 0, restHover(), SKIP_FLASH_MS, EASING_OUT_QUINT)
    startTweenFrom(whiteWTween, nowMs, 1, 0, SKIP_FLASH_MS, EASING_OUT_QUINT)
    // :431 `aspect.ScaleTo(1.2, 2000, OutQuint)`。
    startTween(scaleTween, nowMs, SKIP_CLICK_SCALE, SKIP_CLICK_MS, EASING_OUT_QUINT)
    // :151 `SkipCount++`；`RequestSkip` 由宿主在拿到 true 之后做。
    skipCount++
  }

  return {
    step(input) {
      if (expired) return
      const { currentTimeMs, nowMs } = input
      // :192 `Math.Abs(Time.Elapsed)`。
      const elapsedMs = Math.abs(nowMs - lastStepNowMs)
      lastStepNowMs = nowMs

      // 输入先于更新：用上一帧写出的容器状态重算悬停。
      reconcileHover(nowMs)

      // SkipOverlay.Update（:181-196）。
      progress = Math.max(0, 1 - (currentTimeMs - displayTimeMs) / (fadeOutBeginTimeMs - displayTimeMs))
      barWidth = dampContinuously(barWidth, progress, SKIP_DAMP_HALF_TIME_MS, elapsedMs)
      inSkipPeriod = progress > 0
      const wanted: SkipButtonState = inSkipPeriod ? 'visible' : 'hidden'
      if (buttonState !== wanted) {
        buttonState = wanted
        // `PopIn` / `PopOut`（:309-311）：`FadeIn(300)` / `FadeOut(300)`，线性。
        startTween(buttonAlphaTween, nowMs, inSkipPeriod ? 1 : 0, SKIP_BUTTON_FADE_MS, EASING_NONE)
      }

      // ButtonContainer 自己的变换总会更新；它在场，子树才更新。
      buttonAlpha = tweenAt(buttonAlphaTween, nowMs)
      if (buttonAlpha > VISIBILITY_CUTOFF) {
        applyChildren(nowMs)
        // FadeContainer.Update（:248-257）。
        if (nextHideMs !== null && nextHideMs <= nowMs) {
          fadeHide(nowMs)
          nextHideMs = null
        }
      }
      publish()
    },

    pointerMove(anyButtonPressed, nowMs) {
      if (expired) return
      // :198-204
      if (inSkipPeriod && !anyButtonPressed) triggerShow(nowMs)
      publish()
    },

    pointerEnter(nowMs) {
      if (expired) return
      pointerInBand = true
      reconcileHover(nowMs)
      publish()
    },

    pointerLeave(nowMs) {
      if (expired) return
      pointerInBand = false
      reconcileHover(nowMs)
      publish()
    },

    pointerDown(nowMs) {
      if (expired) return false
      if (!buttonInInputQueue()) return false
      // Button.OnMouseDown（:411-415）先，返回 false；FadeContainer.OnMouseDown（:290-295）后，返回 true。
      startTween(scaleTween, nowMs, SKIP_PRESS_SCALE, SKIP_PRESS_MS, EASING_OUT_QUINT)
      fadeShow(nowMs)
      nextHideMs = null
      pressTracked = true
      publish()
      return true
    },

    pointerUp(nowMs) {
      if (expired) return
      if (!pressTracked) return
      pressTracked = false
      // 先 Button（:417-421），后 FadeContainer（:297-300，只 Show，不排隐藏）。
      startTween(scaleTween, nowMs, 1, SKIP_RELEASE_MS, EASING_OUT_ELASTIC)
      fadeShow(nowMs)
      publish()
    },

    click(nowMs) {
      if (expired) return false
      // 鼠标点击只发给仍在输入队列里的（`MouseButtonEventManager.cs:155-156`）。
      if (!buttonInInputQueue()) return false
      // Button.OnClick（:425）`!Enabled → return false`。
      if (!inSkipPeriod) return false
      performClick(nowMs)
      publish()
      return true
    },

    requestSkip(nowMs) {
      if (expired) return false
      // OnPressed（:214）`!button.Enabled.Value → return false`；`TriggerClick` 不看输入队列。
      if (!inSkipPeriod) return false
      performClick(nowMs)
      publish()
      return true
    },

    snapshot() {
      return snap
    },
  }
}

// ── 自动跳过（官方 `SkipOverlay.SkipWhenReady`，`SkipOverlay.cs:161-179`；16d 段 2）─────────────
// 游玩前的前奏在 `AutomaticallySkipIntro` 打开时（快速重开一律打开，`PlayerLoader.cs:555`），`Player.StartGameplay`
// 调一次 `SkipWhenReady()`（`Player.cs:1176-1177`）。它不是一次性的：每 200 ms 尝试一次，直到按钮不可用。
//   · 排队：`if (skipQueued) return`（`:163`）；`skipQueued = true`，第一次尝试在 200 ms 后（`:165-166`）。
//   · 到点：按钮不可用 → `skipQueued = false`，作废（`:170-173`）；可用 → `TriggerClick()`，并按这一刻再排 200 ms（`:176-177`）。
// 按钮的可用 = `button.Enabled` = `inSkipPeriod`（`:116`）。这里是纯函数：宿主每帧调 `autoSkipStep`，`fire` 为真时调 `requestSkip(nowMs)`
//（键盘路径同一个 `TriggerClick`，见上面的 `requestSkip` 注释），`enabled` 传 `snapshot().inSkipPeriod`。

/** `:178`：每次尝试之间的间隔（实时毫秒）。 */
export const AUTO_SKIP_INTERVAL_MS = 200

/** `skipQueued`（`:163`）与下一次尝试的时刻。`dueAtMs` 只在 `queued` 时有意义。 */
export interface AutoSkipState {
  readonly queued: boolean
  readonly dueAtMs: number
}

/** 没有排队。 */
export const AUTO_SKIP_IDLE: AutoSkipState = { queued: false, dueAtMs: 0 }

/** `SkipWhenReady()`：已排队则原样返回（`:163`）；否则排队，第一次尝试在 `nowMs + 200`（`:165-166`）。 */
export function autoSkipRequest(state: AutoSkipState, nowMs: number): AutoSkipState {
  if (state.queued) return state
  return { queued: true, dueAtMs: nowMs + AUTO_SKIP_INTERVAL_MS }
}

/**
 * 每帧推进一次。没到点、或没有排队：原样返回，`fire` 为 false。
 * 到点：按钮不可用就作废（回到空闲，`:170-173`）；可用就 `fire`，并排下一次在 `nowMs + 200`（`:176-177`，取的是这一刻，不是计划时刻）。
 */
export function autoSkipStep(state: AutoSkipState, nowMs: number, enabled: boolean): { state: AutoSkipState; fire: boolean } {
  if (!state.queued || nowMs < state.dueAtMs) return { state, fire: false }
  if (!enabled) return { state: AUTO_SKIP_IDLE, fire: false }
  return { state: { queued: true, dueAtMs: nowMs + AUTO_SKIP_INTERVAL_MS }, fire: true }
}

