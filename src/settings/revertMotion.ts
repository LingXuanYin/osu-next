// 32f：恢复默认按钮的运动模型。`revertToDefault.ts` 的帧函数都从「这段动画开始那一刻的值」起算（官方变换被打断时从当前值接着走，
// framework `TargetGroupingTransformTracker.cs:153-157`）；这里把它们接成状态机：外部状态一变就记下当时的值与时刻，之后任意时刻都能读出
// 这一帧。不碰 DOM、不读时钟（时刻由调用方传入）；组件（`RevertToDefaultButton.svelte`）把读数取样成 Web Animations 的关键帧写进 DOM。
//
// 两种样式照官方两套按钮：
//   settings —— SettingsRevertToDefaultButton.cs:82-90（Show / Hide）；状态只有「显示 / 隐藏」。
//   player   —— RevertToDefaultButton.cs:114-153（updateState / updateHover）；状态是 { 等于缺省、禁用、悬停 }。
// 首次出现不做动画（官方 LoadComplete 里 FinishTransforms(true)，SettingsItemV2.cs:56-58 与 RevertToDefaultButton.cs:95-96），所以初始模型是已经走完的。

import {
  hoverColourProgress,
  playerHoverTransform,
  playerRevertAlpha,
  playerRevertIcon,
  revertButtonState,
  settingsRevertFrame,
  type SettingsRevertTarget,
} from './revertToDefault.ts'

/** 「很久以前开始的」动画：任何时刻读都已经走完。 */
const SETTLED = Number.NEGATIVE_INFINITY

// ---- 设置页按钮 ----------------------------------------------------------------------------------------------

export interface SettingsMotion {
  readonly target: SettingsRevertTarget
  readonly startMs: number
  readonly fromX: number
}

/** 显示时静止在 X = 18（SettingsRevertToDefaultButton.cs:84），隐藏时在 0（:89）。 */
export function initialSettingsMotion(shown: boolean): SettingsMotion {
  return { target: shown ? 'shown' : 'hidden', startMs: SETTLED, fromX: shown ? 18 : 0 }
}

export function settingsMotionAt(m: SettingsMotion, nowMs: number): { x: number; opacity: number } {
  return settingsRevertFrame(m.target, nowMs - m.startMs, m.fromX)
}

/** 目标变了就从当时的 X 重新起算；没变原样返回。 */
export function retargetSettings(m: SettingsMotion, shown: boolean, nowMs: number): SettingsMotion {
  const target = shown ? 'shown' : 'hidden'
  if (m.target === target) return m
  return { target, startMs: nowMs, fromX: settingsMotionAt(m, nowMs).x }
}

/** 设置页按钮的悬停换色（`updateDisplay`，SettingsRevertToDefaultButton.cs:92-96）：只有颜色，进入与离开都 300 ms OutQuint。 */
export interface SettingsHover {
  readonly hovered: boolean
  readonly fromProgress: number
  readonly startMs: number
}

export function initialSettingsHover(): SettingsHover {
  return { hovered: false, fromProgress: 0, startMs: SETTLED }
}

/** 换色进度 p ∈ [0, 1]：1 = 悬停色，0 = 静止色。 */
export function settingsHoverAt(m: SettingsHover, nowMs: number): number {
  return hoverColourProgress('settings', m.hovered, false, m.fromProgress, nowMs - m.startMs)
}

export function retargetSettingsHover(m: SettingsHover, hovered: boolean, nowMs: number): SettingsHover {
  if (m.hovered === hovered) return m
  return { hovered, fromProgress: settingsHoverAt(m, nowMs), startMs: nowMs }
}

// ---- 右栏按钮 ------------------------------------------------------------------------------------------------

export interface PlayerInput {
  readonly atDefault: boolean
  readonly disabled: boolean
  readonly hovered: boolean
}

export interface PlayerMotion {
  /** 上一次同步的外部状态（判断变没变）。 */
  readonly input: PlayerInput
  /** 按钮的淡入淡出（RevertToDefaultButton.cs:129、:131、:137）。 */
  readonly alpha: { readonly from: number; readonly to: number; readonly startMs: number }
  /** 悬停那一组变换（updateHover，:139-153）：按钮缩放、图标旋转、换色。from 是起算时的当前值；hovered / disabled 是起算时的状态。 */
  readonly hover: {
    readonly fromRotation: number
    readonly fromScale: number
    readonly fromProgress: number
    readonly hovered: boolean
    readonly disabled: boolean
    readonly startMs: number
  }
  /** 图标脉冲（:134-135）开始的时刻，没有为 null。 */
  readonly pulseStartMs: number | null
  /** 图标旋转归谁：同一属性上后排的变换截断先排的（framework TargetGroupingTransformTracker.cs:133-146）。 */
  readonly rotationOwner: 'hover' | 'pulse'
}

export interface PlayerFrame {
  readonly alpha: number
  readonly buttonScale: number
  readonly iconRotation: number
  readonly iconScale: number
  /** 换色进度：1 = 悬停色，0 = 静止色。 */
  readonly hoverProgress: number
}

export function initialPlayerMotion(input: PlayerInput): PlayerMotion {
  const alpha = revertButtonState('player', input.atDefault, input.disabled).opacity
  const hovering = input.hovered && !input.disabled
  return {
    input,
    alpha: { from: alpha, to: alpha, startMs: SETTLED },
    hover: {
      fromRotation: hovering ? -40 : 0,
      fromScale: hovering ? 1.2 : 1,
      fromProgress: hovering ? 1 : 0,
      hovered: input.hovered,
      disabled: input.disabled,
      startMs: SETTLED,
    },
    pulseStartMs: null,
    rotationOwner: 'hover',
  }
}

export function playerMotionAt(m: PlayerMotion, nowMs: number): PlayerFrame {
  const sinceHover = nowMs - m.hover.startMs
  const hover = playerHoverTransform({ rotation: m.hover.fromRotation, scale: m.hover.fromScale }, m.hover.hovered, m.hover.disabled, sinceHover)
  const pulse = m.pulseStartMs === null ? null : playerRevertIcon(nowMs - m.pulseStartMs)
  return {
    alpha: playerRevertAlpha(m.alpha.from, m.alpha.to, nowMs - m.alpha.startMs),
    buttonScale: hover.scale,
    iconRotation: m.rotationOwner === 'pulse' && pulse ? pulse.rotation : hover.rotation,
    iconScale: pulse ? pulse.scale : 1,
    hoverProgress: hoverColourProgress('player', m.hover.hovered, m.hover.disabled, m.hover.fromProgress, sinceHover),
  }
}

/** 外部状态到了：照官方的顺序处理。updateState 只在「等于缺省」或「禁用」变了时重做（:107-108），里面先 updateHover（:111）、后淡入淡出与脉冲（:113-123）；
 *  悬停变了只重做 updateHover（OnHover / OnHoverLost）。同一次里悬停先排、脉冲后排，所以脉冲赢旋转。 */
export function playerSync(m: PlayerMotion, input: PlayerInput, nowMs: number): PlayerMotion {
  const stateChanged = input.atDefault !== m.input.atDefault || input.disabled !== m.input.disabled
  const hoverChanged = input.hovered !== m.input.hovered
  if (!stateChanged && !hoverChanged) return m
  const current = playerMotionAt(m, nowMs)
  const hover = {
    fromRotation: current.iconRotation,
    fromScale: current.buttonScale,
    fromProgress: current.hoverProgress,
    hovered: input.hovered,
    disabled: input.disabled,
    startMs: nowMs,
  }
  if (!stateChanged) return { ...m, input, hover, rotationOwner: 'hover' }
  const target = revertButtonState('player', input.atDefault, input.disabled)
  const pulses = target.shown && !input.disabled
  return {
    input,
    alpha: { from: current.alpha, to: target.opacity, startMs: nowMs },
    hover,
    pulseStartMs: pulses ? nowMs : m.pulseStartMs,
    rotationOwner: pulses ? 'pulse' : 'hover',
  }
}

// ---- 取样 ----------------------------------------------------------------------------------------------------

/** 关键帧取样步长。运动曲线来自 `revertToDefault.ts` 的帧函数（唯一出处），这里按固定步长取样交给 Web Animations 线性插值；
 *  4 ms 比任何一帧都细，最陡的 OutElasticQuarter 在相邻两样之间的走样远小于一个像素。 */
export const SAMPLE_STEP_MS = 4

/** 把一段 durationMs 的运动取成 [0, 1] 偏移上的帧；首帧 0、末帧 1 精确，中间每 stepMs 一帧。 */
export function sampleFrames<T>(durationMs: number, frameAt: (elapsedMs: number) => T, stepMs: number = SAMPLE_STEP_MS): Array<{ offset: number; frame: T }> {
  const count = Math.max(1, Math.ceil(durationMs / stepMs - 1e-9))
  const out: Array<{ offset: number; frame: T }> = []
  for (let i = 0; i < count; i++) {
    const elapsed = i * stepMs
    out.push({ offset: elapsed / durationMs, frame: frameAt(elapsed) })
  }
  out.push({ offset: 1, frame: frameAt(durationMs) })
  return out
}
