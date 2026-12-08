// 50h：视差容器的逐帧数值（纯函数，不碰 DOM 与时钟）。官方 `osu.Game/Graphics/Containers/ParallaxContainer.cs`（pinned-b11b274d）逐行对应：
//
//   - 内容（`content`，Anchor / Origin = Centre）的位置每帧追随目标偏移：`ValueAt(clamp(elapsed, 0, 100), 当前, 目标, 0, 100, OutQuint)`（`:91-93`）。
//   - 目标偏移 = r' × 半尺寸 × amount（`:79-88`）。r = 光标在容器本地空间里相对中心的偏移，**按官方单位计**；每个分量
//     r' = sign(r) · Damp(0, 1, 0.999, |r|) = sign(r) · (1 − 0.999^|r|)（framework `Interpolation.cs:27-33`），在 ±1 里软饱和。
//     官方单位：容器所在的缩放层是保持 1024×768 的 `DrawSizePreservingFillContainer`（`ScalingContainer.cs:86-126`，目标尺寸 `OsuGame.cs:940`），
//     本仓每个挂点的容器都铺满所在的屏幕区域，所以 1 单位 = min(宽 / 1024, 高 / 768) 像素——全视口的容器就是 `--s1`（`design/screenUnits.ts`）。
//     公式在 `screenUnits.ts` 的 `containerUnit`（#159：手机视口换成按长边 1024 单位的目标，桌面即上式）。
//     半尺寸 × amount 换回像素后与单位无关，单位只进 Damp 的指数。
//   - 缩放每帧追随 1 + |amount|：`ValueAt(elapsed, 当前, 1 + |amount|, 0, 1000, OutQuint)`（`:94`），起点 1（`Drawable.Scale` 缺省）。
//   - #10 A12（3f3504e，ppy/osu PR 38443，tag `latest-20261126` 的 `ParallaxContainer.cs:60-95`）：开关 `MenuParallax` 换成滑条 `MenuParallaxScale`（0–2，缺省 1）。
//     每帧 `amount = ParallaxAmount × scale`，缩放目标 `1 + |amount|`；`amount == 0` 且内容已在 (0, 0)、缩放 1 时整帧跳过；
//     位置与缩放距目标不足 `Precision.AlmostEquals` 的 1e-3 时直接落在目标，否则照旧 `ValueAt(…, OutQuint)`。
//     原来的「关闭」补间（`MoveTo(0, 1000)` 与缩放直接设值）随这次提交一起删了：视差量调到 0 时，位置与缩放就是追随新目标 0 / 1。
//   - 关着（amount 为 0）时什么都不追随。没有光标位置时目标偏移为 0（`:75-77`；浏览器在第一次指针事件之前不知道指针在哪）。
//
// 设置的变化在下一帧读到（官方也是 `Update()` 里每帧读 `parallaxScale.Value`）。

import { outQuint } from '../../design/officialEasing.ts'
import { containerUnit } from '../../design/screenUnits.ts'

/** `ParallaxContainer.DEFAULT_PARALLAX_AMOUNT`（`:20`）。 */
export const DEFAULT_PARALLAX_AMOUNT = 0.02
/** `parallax_duration`（`:29`）：位置追随的时长，也是帧时间的上限（`:91`）。 */
export const PARALLAX_DURATION_MS = 100
/** 缩放追随的时长（`:94`）。 */
export const PARALLAX_SCALE_DURATION_MS = 1000
/** `Precision.FLOAT_EPSILON`（framework `Precision.cs:18`）：位置、缩放距目标小于它即落在目标（官方 `Precision.AlmostEquals`）。 */
export const PARALLAX_SNAP_EPSILON = 1e-3
/** `base_factor`（`:83`）。 */
export const PARALLAX_DAMP_BASE = 0.999

/** 内容这一帧的偏移（像素）与缩放（等比，绕内容中心）。 */
export interface ParallaxFrame {
  readonly x: number
  readonly y: number
  readonly scale: number
}

export type ParallaxState = ParallaxFrame

export interface ParallaxInput {
  /** 距上一帧的时长（官方 `Clock.ElapsedFrameTime`）。 */
  readonly elapsedMs: number
  /** 设置 `menuParallaxScale`（官方 `OsuSetting.MenuParallaxScale`，0–2）。 */
  readonly scale: number
  /** 官方 `ParallaxAmount`；负值反向。 */
  readonly amount: number
  /** 光标在容器里的位置（像素，相对容器左上角）；还不知道时为 null。 */
  readonly pointer: { readonly x: number; readonly y: number } | null
  /** 容器尺寸（像素）。 */
  readonly width: number
  readonly height: number
  /** #159：此刻的视口尺寸（像素），决定缩放层的目标尺寸（`screenUnits.ts` 的 `containerUnit`；桌面视口与容器无关地是 1024 × 768）。
   *  不给时按容器尺寸当视口（全视口的容器就是这样）。 */
  readonly viewportWidth?: number
  readonly viewportHeight?: number
}

/** 容器创建时的状态：位置 0、缩放 1。 */
export function initialParallaxState(): ParallaxState {
  return { x: 0, y: 0, scale: 1 }
}

/** framework `Interpolation.ValueAt(time, val1, val2, 0, duration, OutQuint)`（`Interpolation.cs:351-361`）。 */
function valueAt(time: number, from: number, to: number, durationMs: number): number {
  if (durationMs === 0 || time === 0) return from
  return from + outQuint(time / durationMs) * (to - from)
}

/** 一个分量的软饱和：sign(r) · Damp(0, 1, 0.999, |r|)（`:85-86`）。 */
function damped(units: number): number {
  return Math.sign(units) * (1 - Math.pow(PARALLAX_DAMP_BASE, Math.abs(units)))
}

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= PARALLAX_SNAP_EPSILON
}

/** 走一帧（官方 `ParallaxContainer.Update`）。 */
export function stepParallax(state: ParallaxState, input: ParallaxInput): ParallaxState {
  const amount = input.amount * input.scale
  // `:65-66`：视差量为 0 且内容已静止在原位，什么都不做。
  if (amount === 0 && state.x === 0 && state.y === 0 && state.scale === 1) return state

  let targetX = 0
  let targetY = 0
  if (input.pointer) {
    const halfW = input.width / 2
    const halfH = input.height / 2
    const unitPx = containerUnit(input.width, input.height, input.viewportWidth ?? input.width, input.viewportHeight ?? input.height)
    if (unitPx > 0) {
      targetX = damped((input.pointer.x - halfW) / unitPx) * halfW * amount
      targetY = damped((input.pointer.y - halfH) / unitPx) * halfH * amount
    }
  }
  const targetScale = 1 + Math.abs(amount)

  const elapsed = Math.min(PARALLAX_DURATION_MS, Math.max(0, input.elapsedMs))
  const snapPosition = almostEqual(state.x, targetX) && almostEqual(state.y, targetY)
  const x = snapPosition ? targetX : valueAt(elapsed, state.x, targetX, PARALLAX_DURATION_MS)
  const y = snapPosition ? targetY : valueAt(elapsed, state.y, targetY, PARALLAX_DURATION_MS)
  const scale = almostEqual(state.scale, targetScale) ? targetScale : valueAt(elapsed, state.scale, targetScale, PARALLAX_SCALE_DURATION_MS)
  return { x, y, scale }
}

/** 主菜单按钮容器的 `ParallaxAmount`（`MainMenu.cs:145-147`）。 */
export const MENU_BUTTONS_PARALLAX_AMOUNT = 0.01

/** `Player.BackgroundParallaxAmount`（`Player.cs:69`）。 */
export const PLAYER_BACKGROUND_PARALLAX = 0.1

/**
 * 背景栈的 amount（`OsuScreenStack.cs:66-67`）：`DEFAULT_PARALLAX_AMOUNT × 当前屏的 BackgroundParallaxAmount`，屏幕入栈 / 出栈时改。
 * 各屏的系数：缺省 1（`OsuScreen.cs:97`，主菜单、选歌、结算、Intro 都没覆盖）；游玩 0.1（`Player.cs:69`）；过渡屏快速重开 0、否则 1（`PlayerLoader.cs:68`）。
 * 本仓的「游玩」是 `play` 屏的两个相位：过渡屏在前（`loader`）对应官方 `PlayerLoader` 是当前屏，放行之后（`playing`）对应 `Player` 入栈。
 */
export function screenBackgroundParallax(screen: { readonly name: string; readonly phase?: string }, quickRestart: boolean): number {
  let factor = 1
  if (screen.name === 'play') factor = screen.phase === 'playing' ? PLAYER_BACKGROUND_PARALLAX : quickRestart ? 0 : 1
  return DEFAULT_PARALLAX_AMOUNT * factor
}

/** 写到内容元素上的 CSS 变换（`transform-origin` 取缺省的中心，对应官方 Anchor / Origin = Centre）。 */
export function parallaxTransformCss(frame: ParallaxFrame): string {
  return `translate(${frame.x.toFixed(3)}px, ${frame.y.toFixed(3)}px) scale(${frame.scale.toFixed(6)})`
}
