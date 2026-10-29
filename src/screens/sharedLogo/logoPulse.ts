// logo 自身的两条小规则（纯函数）：Impact 与 ripple。接线在段 B。
//
// 出处（pinned-b11b274d）：
//   - Impact 的触发：ButtonSystem.cs:488-505（lastState 为 Initial 时进入 TopLevel/Play 分支；缩放 > 0.6 才标记 impact；
//     200 ms 的延迟里调用 logo.Impact()）。
//   - Impact 的动画：OsuLogo.cs:429-434（FadeOutFromOne(250, In)；ScaleTo(SCALE_ADJUST = 0.94，:42)；ScaleTo(1.12, 250)，
//     缩放用默认的线性缓动）。FadeOutFromOne = FadeTo(1).FadeOut(…)（TransformableExtensions.cs:546-549）。
//   - ripple 只在拍上发：OsuLogo.cs:291-329（OnNewBeat 里 ripple.ClearTransforms 后重新开始，振幅 amplitudeAdjust = min(1, 0.4 + 最大振幅)，:299）。

import { applyEasing } from '../../storyboard/easing.ts'
import { EASING_OUT_QUINT } from '../../engine/backdrop/dimTransition.ts'
import { EASING_IN } from '../../audio/musicDuck.ts'

/** 官方 ButtonSystem 的状态名（ButtonSystem.cs:528-537）。 */
export type ButtonStateName = 'Exit' | 'Initial' | 'TopLevel' | 'Play' | 'Multi' | 'Edit' | 'EnteringMode'

/** ButtonSystem.cs:505：Impact 在状态切换之后 200 ms 才调用。 */
export const IMPACT_DELAY_MS = 200
/** ButtonSystem.cs:491：`logo.Scale.X > 0.6f` 才标记 impact。 */
const IMPACT_MIN_SCALE = 0.6
/** OsuLogo.cs:431：FadeOutFromOne(250, In)；:433 ScaleTo(1.12f, 250)。 */
const IMPACT_DURATION_MS = 250
/** OsuLogo.cs:432：ScaleTo(SCALE_ADJUST)，SCALE_ADJUST = 0.94（OsuLogo.cs:42）。 */
const IMPACT_SCALE_FROM = 0.94
/** OsuLogo.cs:433。 */
const IMPACT_SCALE_TO = 1.12

/**
 * Impact 的触发：状态从 Initial 切到 TopLevel 或 Play（同一个 case 分支），且切换瞬间 logo 缩放严格大于 0.6，
 * 则返回 Impact 开始的时刻（切换时刻 + 200 ms）；否则返回 null。
 */
export function impactTriggerAt(
  changeMs: number,
  lastState: ButtonStateName,
  nextState: ButtonStateName,
  logoScale: number,
): number | null {
  const inLogoBranch = nextState === 'TopLevel' || nextState === 'Play'
  if (!inLogoBranch || lastState !== 'Initial') return null
  if (!(logoScale > IMPACT_MIN_SCALE)) return null
  return changeMs + IMPACT_DELAY_MS
}

/**
 * 环的值。startMs 为 null（未触发）或未到开始时刻：不可见（alpha 0）。
 * 之后 alpha = 1 - In(p)，scale = 0.94 + (1.12 - 0.94)·p，p 为 250 ms 内的进度，超出后保持终值。
 */
export function impactFrameAt(startMs: number | null, tMs: number): { alpha: number; scale: number } {
  if (startMs === null || tMs < startMs) return { alpha: 0, scale: 1 }
  const p = Math.min(1, (tMs - startMs) / IMPACT_DURATION_MS)
  return {
    alpha: 1 - applyEasing(EASING_IN, p),
    scale: IMPACT_SCALE_FROM + (IMPACT_SCALE_TO - IMPACT_SCALE_FROM) * p,
  }
}

/** OsuLogo.cs:299：振幅调整 = min(1, 0.4 + 最大振幅)。 */
export function amplitudeAdjust(maxAmplitude: number): number {
  return Math.min(1, 0.4 + maxAmplitude)
}

/** 一拍的 ripple 参数。amplitude 是已经过 amplitudeAdjust 的值。 */
export interface RippleBeat {
  readonly atMs: number
  readonly beatLengthMs: number
  readonly amplitude: number
}

/** 发生在输入事件上的 ripple 事件：拍（OnNewBeat）或普通帧。 */
export type RippleEvent = { readonly kind: 'beat'; readonly beat: RippleBeat } | { readonly kind: 'frame'; readonly nowMs: number }

/**
 * ripple 只在拍上发：拍事件替换在飞的 ripple（ClearTransforms 之后重开，OsuLogo.cs:325）；普通帧不创造、也不改动 ripple。
 */
export function nextRipple(current: RippleBeat | null, event: RippleEvent): RippleBeat | null {
  return event.kind === 'beat' ? event.beat : current
}

/**
 * 某一时刻的 ripple 值（OsuLogo.cs:325-329）：缩放 基准 → 基准·(1 + 0.04·amp)，OutQuint，一拍长；
 * 透明度 0.15·amp 瞬时，再 OutQuint 淡出到 0。未发或未到拍：alpha 0、缩放为基准。
 */
export function rippleFrameAt(beat: RippleBeat | null, tMs: number, baseScale: number): { alpha: number; scale: number } {
  if (beat === null || tMs < beat.atMs) return { alpha: 0, scale: baseScale }
  const p = beat.beatLengthMs > 0 ? Math.min(1, (tMs - beat.atMs) / beat.beatLengthMs) : 1
  const k = applyEasing(EASING_OUT_QUINT, p)
  return {
    alpha: 0.15 * beat.amplitude * (1 - k),
    scale: baseScale * (1 + 0.04 * beat.amplitude * k),
  }
}
