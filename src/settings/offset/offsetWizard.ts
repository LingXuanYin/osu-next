// 节拍器敲击向导的敲击分析（09b 甲段，票面裁定 3）。纯函数，不 import Svelte、Pixi。
//
// 官方没有这个向导（票面更正 1）：`LatencyCertifierScreen.cs` 是帧率感知的 A/B 测试，与音频偏移无关。
// 所以下面的规则出处是 spec 故事 341、369、520（要有向导、要跟着节拍器敲击、要独立屏），数字照票面裁定 3 / D11。
// 误差的符号与官方一致：晚为正（`HitEvent.cs:17-20`、`DrawableHitObject.cs:762`），结果 o' = o − 中位数（同建议值的口径）。

import { medianOf, settleOffsetMs } from './offsetMath.ts'

/**
 * 节拍速度 120 BPM。来源：官方 `LatencyCertifierScreen.cs:50` 的默认 SampleBPM（那是官方测延迟工具的默认值，不是向导的值；
 * 官方没有向导）。票面裁定 3。
 */
export const WIZARD_BPM = 120
/** 一拍的周期（毫秒）：60000 / 120 = 500。 */
export const WIZARD_BEAT_PERIOD_MS = 60000 / WIZARD_BPM
/** 预热拍：前 4 拍的按键不计。来源：票面裁定 3（归档 OffsetWizard.svelte:44 的 WARMUP_BEATS，不是官方）。 */
export const WIZARD_WARMUP_BEATS = 4
/** 采满这么多次有效敲击就停。票面裁定 3（归档 :46 的 TARGET_TAPS）。 */
export const WIZARD_TARGET_TAPS = 16
/** 有效敲击少于这么多次不给结果。票面裁定 3（归档 :125）。 */
export const WIZARD_MIN_VALID_TAPS = 6
/** 误差超过这个值（半拍）的按键丢掉。票面裁定 3（归档 :48 的 MAX_ABS_MS = PERIOD / 2）。 */
export const WIZARD_MAX_ABS_ERROR_MS = WIZARD_BEAT_PERIOD_MS / 2

/** 从 startMs 起、按 120 BPM 排的 count 个拍的时刻（毫秒）。 */
export function wizardBeatTimesMs(count: number, startMs = 0): number[] {
  const n = Math.max(0, Math.floor(count))
  return Array.from({ length: n }, (_, i) => startMs + i * WIZARD_BEAT_PERIOD_MS)
}

/** 敲击分析的结果：给出结果，或不给并写明原因。 */
export type WizardOutcome =
  | {
      readonly ok: true
      /** 结果 o' = o − 中位数，中点取偶取整，夹到 [-500, 500]（`settleOffsetMs`）。 */
      readonly suggestedOffsetMs: number
      /** 有效误差的中位数（晚为正）。 */
      readonly medianErrorMs: number
      /** 计入的每次误差（晚为正），按按键的时间顺序。 */
      readonly errorsMs: readonly number[]
    }
  | {
      readonly ok: false
      readonly reason: 'too-few-valid-taps'
      readonly validTapCount: number
    }

/** 最近的一拍的下标（拍按时间升序）；没有拍就是 -1。距离相等时取较早的那一拍。 */
export function nearestBeatIndex(beats: readonly number[], tapMs: number): number {
  let best = -1
  let bestDistance = Infinity
  for (let i = 0; i < beats.length; i++) {
    const distance = Math.abs(tapMs - beats[i])
    if (distance < bestDistance) {
      best = i
      bestDistance = distance
    }
  }
  return best
}

/**
 * 敲击分析。输入：拍的时刻、按键时刻（同一时间单位，毫秒）、这一刻的全局偏移 o。
 * 规则（按顺序）：
 *  1. 按键按时间排序；每次按键对最近的一拍算误差 e = 按键 − 拍。
 *  2. |e| 超过半拍（250 ms）的丢掉。恰好 250 不丢（「超过」）。
 *  3. 拍的下标不足预热拍数（前 4 拍）的不计。
 *  4. 计入的达到 16 次就停，之后的按键不看。
 *  5. 计入的少于 6 次不给结果。
 *  6. 结果 o' = settleOffsetMs(o − 中位数)。
 * 注意：以「最近的一拍」算误差时，规则 2 只在拍的头尾（按键落在最后一拍之后、或第一拍之前超过半拍）才会触发
 * （推断：拍是等距的时候任何按键离最近的拍都不超过半拍）。
 */
export function analyzeWizardTaps(params: {
  readonly beatTimesMs: readonly number[]
  readonly tapTimesMs: readonly number[]
  readonly currentOffsetMs: number
}): WizardOutcome {
  const beats = [...params.beatTimesMs].sort((a, b) => a - b)
  const taps = [...params.tapTimesMs].sort((a, b) => a - b)

  const errorsMs: number[] = []
  for (const tap of taps) {
    if (errorsMs.length >= WIZARD_TARGET_TAPS) break
    const beatIndex = nearestBeatIndex(beats, tap)
    if (beatIndex < 0) continue
    const error = tap - beats[beatIndex]
    if (Math.abs(error) > WIZARD_MAX_ABS_ERROR_MS) continue
    if (beatIndex < WIZARD_WARMUP_BEATS) continue
    errorsMs.push(error)
  }

  if (errorsMs.length < WIZARD_MIN_VALID_TAPS) {
    return { ok: false, reason: 'too-few-valid-taps', validTapCount: errorsMs.length }
  }
  const median = medianOf(errorsMs)
  if (median === null) return { ok: false, reason: 'too-few-valid-taps', validTapCount: errorsMs.length }
  return {
    ok: true,
    suggestedOffsetMs: settleOffsetMs(params.currentOffsetMs - median),
    medianErrorMs: median,
    errorsMs,
  }
}
