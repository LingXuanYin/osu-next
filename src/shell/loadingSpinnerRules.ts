// 16b S1：加载指示（`LoadingSpinner`）的纯规则：盒子边长、持续自转、按拍分段旋转、出现与消失。
// 只算数，不碰 DOM、不碰音频；拍的来源（beatSync / 点唱机）与提前量的接线归 S2。
//
// 官方出处（`pinned-b11b274d`）：
//   - `osu.Game/Graphics/UserInterface/LoadingSpinner.cs`
//       :26 `TRANSITION_DURATION = 500`；:42 `spin_duration = 3150`；
//       :151 `spinner.Spin(3150, Clockwise)`，框架 `osu.Framework/Graphics/TransformSequenceExtensions.cs:37-39`
//            是 `RotateTo(start).RotateTo(start + 360, duration)` 循环，缺省 easing = None，即**线性**、顺时针 +360°/圈；
//       :164 盒子圆角 `DrawWidth / 4`；:165 盒内三角形反向补偿主体旋转；
//       :174-190 PopIn：:176-181 当前 alpha < 0.5 时目标旋转清零（并立即 `RotateTo(0)`）；
//                :183 缩放 500 ms OutQuint 到 1；:187-189 `FadeTo(0.01, 50).Then().FadeIn(500, OutQuint)`；
//       :192-196 PopOut：:194 缩放 500 ms OutQuint 到 0.6；:195 `FadeOut(TRANSITION_DURATION/2 = 250, OutQuint)`；
//       :198-202 onBeat：`targetRotation += 90`，`RotateTo(target, beatLength, InOutQuart)`；
//       :215-236 OnNewBeat：:219 拍长；:223 `while (beatLength < 600)`，:224-226 拍长与 `beatsPerStep` 同步翻倍；
//                :229 `EarlyActivationMilliseconds = beatLength / 3`；:232-233 不对齐的拍直接跳过。
//   - `osu.Game/Graphics/UserInterface/LoadingLayer.cs:87`：`MainContents.Size = clamp(min(w,h) × 0.25, 20, 80)`。
//   - `osu.Game/Graphics/Containers/BeatSyncedContainer.cs:36,101,110,119`：提前量加在音轨时间上，拍事件提前触发；
//     没有音轨时用本容器自己的时间加提前量（`:119`）。S2 在接线时要保留这一点。
//   - 拍长缺省 `DEFAULT_BEAT_LENGTH = 1000`：`src/beatmap/controlPoints.ts:53`（官方 `TimingControlPoint.DEFAULT`）。
//
// 不做：`ripple` 与 `pulse` 来自 `OsuLogo`，不是 `LoadingSpinner`；`prefers-reduced-motion` 不做（决策地图）；
// 盒内 `TrianglesV2` 碎块（S2 决定）。

import { applyEasing } from '../storyboard/easing.ts'
import { EASING_OUT_QUINT } from '../engine/backdrop/dimTransition.ts'
import { DEFAULT_BEAT_LENGTH } from '../beatmap/controlPoints.ts'

/** `Easing.None`（线性）。 */
const EASING_NONE = 0
/** `Easing.InOutQuart`（`Easing.cs` 第 11 项）。 */
const EASING_IN_OUT_QUART = 11

/** `LoadingSpinner.cs:42`。 */
export const SPIN_DURATION_MS = 3150
/** `LoadingSpinner.cs:26`。 */
export const TRANSITION_DURATION_MS = 500
/** `LoadingLayer.cs:87`。 */
export const BOX_MIN = 20
export const BOX_MAX = 80
export const BOX_SIZE_FACTOR = 0.25
/** `LoadingSpinner.cs:223`：拍长低于它就翻倍。 */
export const MIN_STEP_BEAT_MS = 600
/** `LoadingSpinner.cs:200`：每触发一次分段旋转加的角度。 */
export const STEP_ROTATION_DEG = 90

/** `LoadingSpinner.cs:187`：PopIn 先压到的 alpha。 */
const POP_IN_PAUSE_ALPHA = 0.01
/** `LoadingSpinner.cs:187`：PopIn 的停顿时长（避免小加载时闪一下）。 */
const POP_IN_PAUSE_MS = 50
/** `LoadingSpinner.cs:194`：PopOut 的目标缩放。 */
const POP_OUT_SCALE = 0.6

/** 从 `from` 到 `to`，`elapsedMs` 从过渡开始算。与 `loaderTimeline.ts` 的同名函数语义一致（起点在前、终点精确）。 */
function tween(from: number, to: number, elapsedMs: number, durationMs: number, easing: number): number {
  if (elapsedMs <= 0) return from
  if (durationMs <= 0 || elapsedMs >= durationMs) return to
  const progress = elapsedMs / durationMs
  const eased = applyEasing(easing, progress > 1 ? 1 : progress)
  return from + (to - from) * eased
}

/**
 * `LoadingLayer.cs:87`：盒子边长 `clamp(min(width, height) × 0.25, 20, 80)`。
 * 宽高里有 NaN 时取下限，不让 NaN 流进样式。
 */
export function boxSize(width: number, height: number): number {
  const shorter = Math.min(width, height) * BOX_SIZE_FACTOR
  if (Number.isNaN(shorter)) return BOX_MIN
  return Math.min(BOX_MAX, Math.max(BOX_MIN, shorter))
}

/**
 * 持续自转的圈内进度，`[0, 1)`，顺时针（`LoadingSpinner.cs:151`；线性，见文件头）。
 * 负的 `tMs` 也归到 `[0, 1)`——自转是周期的。乘 360 得到角度。
 */
export function spinnerTurnAt(tMs: number): number {
  const period = SPIN_DURATION_MS
  const wrapped = ((tMs % period) + period) % period
  return wrapped / period
}

/** 按拍分段旋转的步长规则（`LoadingSpinner.cs:219-229`）。 */
export interface StepPlan {
  /** 翻倍后的拍长（ms）。同时也是这一步旋转的时长（`:201` 用的就是它）。 */
  stepLengthMs: number
  /** 每隔几拍触发一次。 */
  beatsPerStep: number
  /** 提前量（ms），`:229`。S2 要把它加在音轨时间上（`BeatSyncedContainer.cs:101`）。 */
  earlyActivationMs: number
}

/**
 * `while (beatLength < 600) { beatLength *= 2; beatsPerStep *= 2 }`（`:223-227`），可能翻倍不止一次
 * （250 → 500 → 1000，`beatsPerStep = 4`）。
 *
 * 非正或非有限的拍长会让翻倍循环永不结束（0 × 2 仍是 0），这里退回 `DEFAULT_BEAT_LENGTH`（1000，
 * `TimingControlPoint.DEFAULT`）。官方的拍长来自解析后的计时点，正常不会走到这一支。
 */
export function stepPlan(beatLengthMs: number): StepPlan {
  const base = Number.isFinite(beatLengthMs) && beatLengthMs > 0 ? beatLengthMs : DEFAULT_BEAT_LENGTH
  let stepLengthMs = base
  let beatsPerStep = 1
  while (stepLengthMs < MIN_STEP_BEAT_MS) {
    stepLengthMs *= 2
    beatsPerStep *= 2
  }
  return { stepLengthMs, beatsPerStep, earlyActivationMs: stepLengthMs / 3 }
}

/** `:232`：`if (beatIndex % beatsPerStep != 0) return;`。 */
export function shouldStepOnBeat(beatIndex: number, beatsPerStep: number): boolean {
  return beatIndex % beatsPerStep === 0
}

/** `:200`：`targetRotation += 90`。 */
export function nextStepTarget(currentTargetDeg: number): number {
  return currentTargetDeg + STEP_ROTATION_DEG
}

/**
 * 一次分段旋转在 `elapsedSinceStepMs` 这一刻的角度：`RotateTo(to, stepLength, InOutQuart)`（`:201`）。
 * 从 `fromDeg` 起步，即上一次的目标角度。
 */
export function stepRotationAt(elapsedSinceStepMs: number, stepLengthMs: number, fromDeg: number, toDeg: number): number {
  return tween(fromDeg, toDeg, elapsedSinceStepMs, stepLengthMs, EASING_IN_OUT_QUART)
}

/**
 * PopIn 那一刻的累计旋转目标（`:176-181`）：当前 alpha 低于 0.5（用户看不见）时清零，否则保留。
 * 清零的同时官方还会 `MainContents.RotateTo(0)`，那是 S2 的事（视觉上瞬间归零）。
 */
export function targetRotationOnPopIn(currentTargetDeg: number, alphaAtPopIn: number): number {
  return alphaAtPopIn < 0.5 ? 0 : currentTargetDeg
}

/** 一帧的出现 / 消失量。 */
export interface PopValues {
  alpha: number
  scale: number
}

/**
 * PopIn（`:174-190`）。`fromAlpha`、`fromScale` 是出现那一刻的当前值。
 *  - alpha：先 50 ms 线性压到 0.01（`FadeTo(0.01, 50)`，`:187`），再 500 ms OutQuint 淡到 1（`.Then().FadeIn(500, OutQuint)`，`:188-189`）。
 *    50 ms 那段是官方注释里说的「避免小加载时闪一下」（`:185-186`）。
 *  - scale：500 ms OutQuint 到 1（`:183`），与 alpha 同时开始。
 */
export function popInAt(tMs: number, fromAlpha: number, fromScale: number): PopValues {
  const alpha = tMs < POP_IN_PAUSE_MS
    ? tween(fromAlpha, POP_IN_PAUSE_ALPHA, tMs, POP_IN_PAUSE_MS, EASING_NONE)
    : tween(POP_IN_PAUSE_ALPHA, 1, tMs - POP_IN_PAUSE_MS, TRANSITION_DURATION_MS, EASING_OUT_QUINT)
  const scale = tween(fromScale, 1, tMs, TRANSITION_DURATION_MS, EASING_OUT_QUINT)
  return { alpha, scale }
}

/**
 * PopOut（`:192-196`）。缩放 500 ms OutQuint 到 0.6；alpha **250 ms** OutQuint 到 0（`TRANSITION_DURATION / 2`）。
 * 两个量的时长不同，所以中途 alpha 可能已经是 0 而缩放还没到 0.6。
 */
export function popOutAt(tMs: number, fromAlpha: number, fromScale: number): PopValues {
  const scale = tween(fromScale, POP_OUT_SCALE, tMs, TRANSITION_DURATION_MS, EASING_OUT_QUINT)
  const alpha = tween(fromAlpha, 0, tMs, TRANSITION_DURATION_MS / 2, EASING_OUT_QUINT)
  return { alpha, scale }
}
