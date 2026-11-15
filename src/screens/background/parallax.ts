// 50h：视差容器的逐帧数值（纯函数，不碰 DOM 与时钟）。官方 `osu.Game/Graphics/Containers/ParallaxContainer.cs`（pinned-b11b274d）逐行对应：
//
//   - 内容（`content`，Anchor / Origin = Centre）的位置每帧追随目标偏移：`ValueAt(clamp(elapsed, 0, 100), 当前, 目标, 0, 100, OutQuint)`（`:91-93`）。
//   - 目标偏移 = r' × 半尺寸 × amount（`:79-88`）。r = 光标在容器本地空间里相对中心的偏移，**按官方单位计**；每个分量
//     r' = sign(r) · Damp(0, 1, 0.999, |r|) = sign(r) · (1 − 0.999^|r|)（framework `Interpolation.cs:27-33`），在 ±1 里软饱和。
//     官方单位：容器所在的缩放层是保持 1024×768 的 `DrawSizePreservingFillContainer`（`ScalingContainer.cs:86-126`，目标尺寸 `OsuGame.cs:940`），
//     本仓每个挂点的容器都铺满所在的屏幕区域，所以 1 单位 = min(宽 / 1024, 高 / 768) 像素——全视口的容器就是 `--s1`（`design/screenUnits.ts`）。
//     半尺寸 × amount 换回像素后与单位无关，单位只进 Damp 的指数。
//   - 缩放每帧追随 1 + |amount|：`ValueAt(elapsed, 当前, 1 + |amount|, 0, 1000, OutQuint)`（`:94`），起点 1（`Drawable.Scale` 缺省）。
//   - 关闭（设置 `MenuParallax` 变为假，`:53-60`）：缩放**直接**设为 1 + |amount|；位置 `MoveTo(0, firstUpdate ? 0 : 1000, OutQuint)`。
//     这是一个补间变换，框架在容器的 `Update()` 之后才应用子节点的变换，所以补间走完之前它盖住位置——中途重新打开也一样（`:69-98` 与
//     framework `Drawable.UpdateSubTree` 的顺序）。开机时就是关的：`ValueChanged +=` 不在绑定时回调，缩放留在 1、位置 0。
//   - 关着时什么都不追随（`:73`）。没有光标位置时目标偏移为 0（`:75-77`；浏览器在第一次指针事件之前不知道指针在哪）。
//
// 设置的变化在下一帧读到（`enabled` 与上一帧不同即视为官方的 `ValueChanged`），补间的起点取这一帧的时刻——与官方相差不到一帧。

import { outQuint } from '../../design/officialEasing.ts'
import { TARGET_DRAW_HEIGHT, TARGET_DRAW_WIDTH } from '../../design/screenUnits.ts'

/** `ParallaxContainer.DEFAULT_PARALLAX_AMOUNT`（`:20`）。 */
export const DEFAULT_PARALLAX_AMOUNT = 0.02
/** `parallax_duration`（`:29`）：位置追随的时长，也是帧时间的上限（`:91`）。 */
export const PARALLAX_DURATION_MS = 100
/** 缩放追随的时长（`:94`）。 */
export const PARALLAX_SCALE_DURATION_MS = 1000
/** 关闭时位置回零的时长（`:57`）。 */
export const PARALLAX_RETURN_DURATION_MS = 1000
/** `base_factor`（`:83`）。 */
export const PARALLAX_DAMP_BASE = 0.999

/** 内容这一帧的偏移（像素）与缩放（等比，绕内容中心）。 */
export interface ParallaxFrame {
  readonly x: number
  readonly y: number
  readonly scale: number
}

/** 关闭时的回零补间（官方 `content.MoveTo(Vector2.Zero, …, OutQuint)`）。 */
interface ParallaxReturn {
  readonly fromX: number
  readonly fromY: number
  readonly startMs: number
  readonly durationMs: number
}

export interface ParallaxState extends ParallaxFrame {
  /** 上一帧读到的设置值；与这一帧不同即官方的 `ValueChanged`。 */
  readonly enabled: boolean
  /** 走过至少一帧（官方 `firstUpdate` 的反面）。 */
  readonly updated: boolean
  readonly returning: ParallaxReturn | null
}

export interface ParallaxInput {
  /** 这一帧的时刻（毫秒，任意原点，单调）。回零补间按它量。 */
  readonly nowMs: number
  /** 距上一帧的时长（官方 `Clock.ElapsedFrameTime`）。 */
  readonly elapsedMs: number
  /** 设置 `menuParallax`（官方 `OsuSetting.MenuParallax`）。 */
  readonly enabled: boolean
  /** 官方 `ParallaxAmount`；负值反向。 */
  readonly amount: number
  /** 光标在容器里的位置（像素，相对容器左上角）；还不知道时为 null。 */
  readonly pointer: { readonly x: number; readonly y: number } | null
  /** 容器尺寸（像素）。 */
  readonly width: number
  readonly height: number
}

/** 容器创建时的状态：位置 0、缩放 1；`enabled` 是那一刻的设置值。 */
export function initialParallaxState(enabled: boolean): ParallaxState {
  return { x: 0, y: 0, scale: 1, enabled, updated: false, returning: null }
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

/** 走一帧。 */
export function stepParallax(state: ParallaxState, input: ParallaxInput): ParallaxState {
  let { x, y, scale, returning } = state

  if (input.enabled !== state.enabled && !input.enabled) {
    // `:55-59`：关闭。缩放直接设，位置开一段回零补间（还没走过一帧时 0 ms）。
    returning = { fromX: x, fromY: y, startMs: input.nowMs, durationMs: state.updated ? PARALLAX_RETURN_DURATION_MS : 0 }
    scale = 1 + Math.abs(input.amount)
  }

  if (input.enabled) {
    let targetX = 0
    let targetY = 0
    if (input.pointer) {
      const halfW = input.width / 2
      const halfH = input.height / 2
      const unitPx = Math.min(input.width / TARGET_DRAW_WIDTH, input.height / TARGET_DRAW_HEIGHT)
      if (unitPx > 0) {
        targetX = damped((input.pointer.x - halfW) / unitPx) * halfW * input.amount
        targetY = damped((input.pointer.y - halfH) / unitPx) * halfH * input.amount
      }
    }
    const elapsed = Math.min(PARALLAX_DURATION_MS, Math.max(0, input.elapsedMs))
    x = valueAt(elapsed, x, targetX, PARALLAX_DURATION_MS)
    y = valueAt(elapsed, y, targetY, PARALLAX_DURATION_MS)
    scale = valueAt(elapsed, scale, 1 + Math.abs(input.amount), PARALLAX_SCALE_DURATION_MS)
  }

  if (returning) {
    // 补间在容器的 `Update()` 之后应用，盖住位置；走完的那一帧落在终值 0，之后不再有补间。
    const t = input.nowMs - returning.startMs
    if (returning.durationMs === 0 || t >= returning.durationMs) {
      x = 0
      y = 0
      returning = null
    } else {
      x = valueAt(Math.max(0, t), returning.fromX, 0, returning.durationMs)
      y = valueAt(Math.max(0, t), returning.fromY, 0, returning.durationMs)
    }
  }

  return { x, y, scale, enabled: input.enabled, updated: true, returning }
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
