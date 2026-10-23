// 27-1：回放失败指示器的状态。纯函数：输入当前谱面时刻与 `T_fail`（`null` = 还没失败），输出这一刻
// 指示器的全部可见 / 可听状态。照官方 `osu.Game/Screens/Play/ReplayFailIndicator.cs` 的绝对 transform
// 序列，以 `T_fail` 为零点（`Display()`，`:126-141`，`BeginAbsoluteSequence(failTime)`）：
//   - 文字容器 `FadeInFromZero(200, OutQuint)`（`:135`）；
//   - 整体 `ScaleTo(1.1, 1000, OutElasticHalf)`（`:136`）；
//   - 音轨频率乘数 1 → 0，1000 ms，线性（`:137`；`TransformBindableTo` 缺省不缓动，
//     `osu.Framework/Graphics/TransformableExtensions.cs:507`）；
//   - 音量乘数瞬时到 0.5（`:138`，无时长）；
//   - 高通瞬时到 300 Hz（`:139`，无时长）；
//   - 低通到 300 Hz，1000 ms，OutCubic（`:140`）。
//
// 「`T_fail` 之前（含倒放回去）」：每个 transform 在 `startTime` 之前取它的起点值
// （`osu.Framework/Graphics/Transforms/TransformBindable.cs:26`，频率与音量；`TransformCustom.cs:176`，
// 淡入、缩放与滤波截止：`FadeTo`/`ScaleTo` 与 `CutoffTo` 都走属性名版本，`TransformableExtensions.cs:558`、`:606`、`:111`），
// 即官方 `load()` 与 `AudioFilter` 的初值。`RemoveCompletedTransforms => false`（`ReplayFailIndicator.cs:44`）
// 是这件事成立的前提，那行注释原文即「relied on to make arbitrary seeks / rewinding work」。
//
// 不靠任何闩锁：本模块的输出只由「当前时刻」与「T_fail」决定，倒放与再前进得到同一结果。
// 音效的播放 / 停止不能用可倒带的 transform 表达，照 `Update()`（`:146-163`）单独做成一步判定。

import { applyEasing } from '../storyboard/easing.ts'

/** 绝对序列的时长与终值（`ReplayFailIndicator.cs:133-140`）。 */
export const FAIL_INDICATOR_SWEEP_MS = 1000
export const FAIL_INDICATOR_TEXT_FADE_MS = 200
export const FAIL_INDICATOR_SCALE_TARGET = 1.1
export const FAIL_INDICATOR_VOLUME_MULTIPLIER = 0.5
export const FAIL_INDICATOR_FILTER_HZ = 300
/** 高通初值：`AudioFilter.cs:73`，`HighPass` 的 `getInitialCutoff` 返回 1（≤1 时整个滤波器不挂载，`:98-103`）。 */
export const FAIL_INDICATOR_HIGHPASS_REST_HZ = 1

/** 缓动序号（`osu.Framework/Graphics/Easing.cs`：OutCubic `:18` = 7，OutQuint `:24` = 13，OutElasticHalf `:37` = 26），
 *  取值复用 `src/storyboard/easing.ts` 的 `applyEasing`（逐字对应 `DefaultEasingFunction.cs`）。 */
const EASING_OUT_CUBIC = 7
const EASING_OUT_QUINT = 13
const EASING_OUT_ELASTIC_HALF = 26

export interface FailIndicatorState {
  /** 指示器是否已在演出：`T_fail` 已设，且当前时刻 ≥ `T_fail`。 */
  readonly visible: boolean
  /** 文字容器的不透明度（`content.Alpha`：`:74` 初值 0，`FadeInFromZero` 淡到 1）。 */
  readonly textAlpha: number
  /** 指示器整体缩放（`this.Scale`：`Drawable.cs:986` 初值 `Vector2.One`）。 */
  readonly scale: number
  /** 音轨频率乘数（`trackFreq`：`:32` 初值 1）。最终播放速率 = 基准速率 × 此值。 */
  readonly trackFrequencyMultiplier: number
  /** 音量乘数（`volumeAdjustment`：`:33` 初值 1）。 */
  readonly volumeMultiplier: number
  /** 高通截止（Hz）（`failHighPassFilter`：初值见 `FAIL_INDICATOR_HIGHPASS_REST_HZ`）。 */
  readonly highpassHz: number
  /** 低通截止（Hz）（`failLowPassFilter`：官方初值 `AudioFilter.cs:76` = `MAX_LOWPASS_CUTOFF` 22049，
   *  本仓由调用方按采样率传入空档位 `lowpassStartHz`，与 `startFailAudioSequence` 同一口径）。 */
  readonly lowpassHz: number
}

/**
 * 官方 transform 的取值（`TransformBindable.cs:26-29`、`TransformCustom.cs:176-179`）：
 *   - `elapsed < 0`（`time < StartTime`）：起点值；
 *   - `elapsed >= duration`（`time >= EndTime`）：终点值，包括瞬时 transform（`duration = 0`）；
 *   - 其余：`from + (to - from) × easing(elapsed / duration)`，`easing === null` 为线性。
 */
function transformAt(elapsedMs: number, from: number, to: number, durationMs: number, easing: number | null): number {
  if (elapsedMs < 0) return from
  if (elapsedMs >= durationMs) return to
  const progress = elapsedMs / durationMs
  const eased = easing === null ? progress : applyEasing(easing, progress)
  return from + (to - from) * eased
}

/**
 * 指示器在 `nowMs` 这一刻的全部状态。`failTimeMs` 为 `null` 时（还没失败）所有值都是起点值，`visible` 为 false。
 * 照 `Display()`（`ReplayFailIndicator.cs:126-141`）的绝对序列，以 `T_fail` 为零点。
 */
export function failIndicatorStateAt(input: {
  readonly nowMs: number
  readonly failTimeMs: number | null
  readonly lowpassStartHz: number
}): FailIndicatorState {
  // 没有 T_fail：把 elapsed 当成负无穷，所有 transform 都停在起点（与「T_fail 之前」同一条路径）。
  const elapsed = input.failTimeMs === null ? Number.NEGATIVE_INFINITY : input.nowMs - input.failTimeMs
  return {
    visible: elapsed >= 0,
    textAlpha: transformAt(elapsed, 0, 1, FAIL_INDICATOR_TEXT_FADE_MS, EASING_OUT_QUINT),
    scale: transformAt(elapsed, 1, FAIL_INDICATOR_SCALE_TARGET, FAIL_INDICATOR_SWEEP_MS, EASING_OUT_ELASTIC_HALF),
    trackFrequencyMultiplier: transformAt(elapsed, 1, 0, FAIL_INDICATOR_SWEEP_MS, null),
    volumeMultiplier: transformAt(elapsed, 1, FAIL_INDICATOR_VOLUME_MULTIPLIER, 0, null),
    highpassHz: transformAt(elapsed, FAIL_INDICATOR_HIGHPASS_REST_HZ, FAIL_INDICATOR_FILTER_HZ, 0, null),
    lowpassHz: transformAt(elapsed, input.lowpassStartHz, FAIL_INDICATOR_FILTER_HZ, FAIL_INDICATOR_SWEEP_MS, EASING_OUT_CUBIC),
  }
}

/**
 * `GetTrueGameplayRate()`（`osu.Game/Screens/Play/GameplayClockExtensions.cs:14-22`）：
 * 方向（时钟速率的符号，`:17`：速率为 0 时按 +1）乘以 mod 速率（频率 × 节奏）。**不含用户倍速**：
 * 用户倍速不是这个函数的参数，所以它不可能混进来。
 */
export function trueGameplayRate(clockRate: number, modRate: number): number {
  const direction = clockRate === 0 ? 1 : Math.sign(clockRate)
  return direction * modRate
}

export interface FailSampleStep {
  /** 步进之后「已经播放过、尚未回退」的标志（即官方的 `failSamplePlaybackInitiated`，`:144`）。 */
  readonly initiated: boolean
  /** 这一步要对音效做的事。 */
  readonly action: 'play' | 'stop' | 'none'
}

/**
 * 失败音效的播放 / 停止判定，逐字照 `Update()`（`ReplayFailIndicator.cs:146-163`）：
 *   1) `trueRate > 0 && now >= T_fail && !initiated`：置位并播放一次（`:152-156`）；
 *   2) `now < T_fail && initiated`：复位并停止（`:158-162`）。
 * 速率为 0 或负（方向反了）时不播；往回越过 `T_fail` 时停止与速率无关。`T_fail` 为 `null` 时两条都不成立
 * （C# 里 `double >= double?` 在 null 上为 false）。
 */
export function stepFailSamplePlayback(
  initiated: boolean,
  input: { readonly nowMs: number; readonly failTimeMs: number | null; readonly trueRate: number },
): FailSampleStep {
  let next = initiated
  let action: FailSampleStep['action'] = 'none'
  if (input.failTimeMs !== null && input.trueRate > 0 && input.nowMs >= input.failTimeMs && !next) {
    next = true
    action = 'play'
  }
  if (input.failTimeMs !== null && input.nowMs < input.failTimeMs && next) {
    next = false
    action = 'stop'
  }
  return { initiated: next, action }
}
