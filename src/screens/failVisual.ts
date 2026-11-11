// 21e 第一阶段 1b-A1：实况失败演出的画面一层的数值（纯函数，不碰 Pixi、不碰 DOM）。
// 逐项对照官方 `osu.Game/Screens/Play/FailAnimationContainer.cs`（pinned-b11b274d）；出处写在每个常量旁边。
//
// 墙钟：这里的 `elapsedMs` 是失败开始之后的墙钟毫秒（`performance.now()` 之差）。画面（内容层、背景、红闪）都按墙钟走，
// 不随 21d 的时钟减速变化（官方根时钟是实时的，见票面「第一阶段审查」裁定 1）。
// 物件层（掉落、淡出）挂在游戏时钟上，不在这个文件里，那是 1b-A2 的事。

import { applyEasing } from '../storyboard/easing.ts'
import { FAIL_ANIMATION_DURATION_MS } from './gameplayFailSequence.ts'

/** 官方 `const float duration = 2500`（`FailAnimationContainer.cs:50`）。与 `gameplayFailSequence.ts` 的同名常量是同一个值，这里复用它，不另起一份。 */
export const FAIL_VISUAL_DURATION_MS = FAIL_ANIMATION_DURATION_MS
/** 官方 `Content.ScaleTo(0.85f, duration, Easing.OutQuart)`（`:147`）。 */
export const FAIL_CONTENT_END_SCALE = 0.85
/** 官方 `Content.RotateTo(1, duration, Easing.OutQuart)`（`:148`），单位是度，顺时针。 */
export const FAIL_CONTENT_END_ROTATION_DEG = 1
/** 官方 `Content.FadeColour(Color4.Gray, duration)`（`:149`），线性；`Color4.Gray` 是 (128, 128, 128)
 *  （上游 `ppy/osuTK` master `af742f1a` 的 `src/osuTK/Graphics/Color4.cs:440`，见票面「第一阶段审查」）。 */
export const FAIL_CONTENT_END_GREY = 128 / 255
/** 官方 `Background?.FadeColour(OsuColour.Gray(0.3f), 60)`（`:152`），线性；与 dim 相乘，不是替换 dim。 */
export const FAIL_BACKDROP_END_FACTOR = 0.3
/** 同上：背景变灰的时长。 */
export const FAIL_BACKDROP_DURATION_MS = 60
/** 官方红闪 `redFlashLayer.FadeOutFromOne(1000)`（`:135-136`，开着 `FadePlayfieldWhenHealthLow` 时），线性。 */
export const FAIL_RED_FLASH_DURATION_MS = 1000

/** `applyEasing` 的序号：`Easing.OutQuart`（`src/storyboard/easing.ts` 的表里第 10 项）。 */
const EASING_OUT_QUART = 10

/** 夹到 [0, duration] 的归一化进度。 */
function progressOf(elapsedMs: number, durationMs: number): number {
  const e = Math.min(Math.max(elapsedMs, 0), durationMs)
  return e / durationMs
}

export interface FailContentValue {
  /** 内容层的缩放（等比，1 → 0.85）。 */
  scale: number
  /** 内容层的旋转，单位度（顺时针，0 → 1）。 */
  rotationDeg: number
  /** 内容层的乘色灰度（0..1，1 → 128/255），三个通道相同。 */
  colour: number
}

/**
 * 内容层在失败后 `elapsedMs` 时的变换与颜色。`elapsedMs` 夹到 [0, 2500]：超出 2500 之后恒为终态。
 * 缩放、旋转走 OutQuart，颜色线性。
 */
export function failContentAt(elapsedMs: number): FailContentValue {
  const t = progressOf(elapsedMs, FAIL_VISUAL_DURATION_MS)
  const eased = applyEasing(EASING_OUT_QUART, t)
  return {
    scale: 1 + (FAIL_CONTENT_END_SCALE - 1) * eased,
    rotationDeg: FAIL_CONTENT_END_ROTATION_DEG * eased,
    colour: 1 - (1 - FAIL_CONTENT_END_GREY) * t,
  }
}

/**
 * 背景乘子（与 dim 相乘）：1 → 0.3，60 ms 线性，之后恒为 0.3。
 */
export function failBackdropFactorAt(elapsedMs: number): number {
  const t = progressOf(elapsedMs, FAIL_BACKDROP_DURATION_MS)
  return 1 + (FAIL_BACKDROP_END_FACTOR - 1) * t
}

/**
 * 红闪透明度：1 → 0，1000 ms 线性，之后恒为 0。红闪本身是 `rgb(255 0 0 / 0.6)` 加法混合（`--fail-red-flash`），
 * 这里只给它的整体不透明度。
 */
export function failRedFlashAlphaAt(elapsedMs: number): number {
  const t = progressOf(elapsedMs, FAIL_RED_FLASH_DURATION_MS)
  return 1 - t
}

/** 红闪只在开着 `FadePlayfieldWhenHealthLow`（37b 的设置键 `fadePlayfieldWhenHealthLow`）时出现：`if (fadePlayfieldWhenHealthLow.Value) redFlashLayer.FadeOutFromOne(1000)`（`:135-136`）。
 *  官方在失败演出开始时读一次这个开关，调用方照做（演出开始时取值，之后不随设置变）。 */
export function failRedFlashAlphaWhen(enabled: boolean, elapsedMs: number): number {
  return enabled ? failRedFlashAlphaAt(elapsedMs) : 0
}
