// 向导一次运行的状态（09b 乙段）。纯函数：给拍表、到目前为止的敲击、此刻的时钟读数、当前偏移，
// 返回「还在采样（已计入几次、最近一次敲得怎样）」「完成（结果）」或「失败（有效敲击太少）」。
// 敲击分析本身（预热、丢弃、封顶 16 次、中位数、取整）是 `analyzeWizardTaps`（`offsetWizard.ts`，甲段）；这里只加「什么时候停」：
//   · 有效敲击满 16 次：马上结束（票面裁定 3：采 16 次）；
//   · 或时钟读数越过末拍 + 半拍：轨放完了，之后再敲也没有可对的拍。有效敲击够 6 次就给结果，不够就失败。

import { analyzeWizardTaps, nearestBeatIndex, WIZARD_MAX_ABS_ERROR_MS, WIZARD_TARGET_TAPS, type WizardOutcome } from './offsetWizard.ts'

export interface WizardLastTap {
  /** 这一次敲击相对最近一拍的误差（毫秒，晚为正），不管有没有计入。 */
  readonly errorMs: number
  /** 这一次有没有计入（预热拍、偏离超过半拍、已满 16 次的不计入）。 */
  readonly counted: boolean
}

export type WizardRunState =
  | { readonly phase: 'running'; readonly validTapCount: number; readonly lastTap: WizardLastTap | null }
  | {
      readonly phase: 'done'
      readonly validTapCount: number
      /** 计入的敲击误差的中位数（晚为正）。 */
      readonly medianErrorMs: number
      /** 结果 o′ = o − 中位数，取整并夹到设置范围。 */
      readonly suggestedOffsetMs: number
      /** 计入的每次误差，按敲击顺序。 */
      readonly errorsMs: readonly number[]
    }
  | { readonly phase: 'failed'; readonly validTapCount: number }

function validCountOf(outcome: WizardOutcome): number {
  return outcome.ok ? outcome.errorsMs.length : outcome.validTapCount
}

export function wizardRunState(params: {
  readonly beatTimesMs: readonly number[]
  readonly tapTimesMs: readonly number[]
  /** 此刻的时钟读数（与敲击时刻、拍表同一个时间轴）。 */
  readonly readingMs: number
  /** 向导开始时的全局偏移（官方符号）；时钟就是按它配的，所以敲击误差里已含它。 */
  readonly currentOffsetMs: number
}): WizardRunState {
  const { beatTimesMs, tapTimesMs, readingMs, currentOffsetMs } = params
  const outcome = analyzeWizardTaps({ beatTimesMs, tapTimesMs, currentOffsetMs })
  const validTapCount = validCountOf(outcome)

  const lastBeatMs = beatTimesMs.length > 0 ? Math.max(...beatTimesMs) : -Infinity
  const trackOver = readingMs > lastBeatMs + WIZARD_MAX_ABS_ERROR_MS
  if (validTapCount >= WIZARD_TARGET_TAPS || trackOver) {
    if (!outcome.ok) return { phase: 'failed', validTapCount }
    return { phase: 'done', validTapCount, medianErrorMs: outcome.medianErrorMs, suggestedOffsetMs: outcome.suggestedOffsetMs, errorsMs: outcome.errorsMs }
  }

  const taps = [...tapTimesMs].sort((a, b) => a - b)
  const last = taps[taps.length - 1]
  if (last === undefined) return { phase: 'running', validTapCount, lastTap: null }
  const beats = [...beatTimesMs].sort((a, b) => a - b)
  const index = nearestBeatIndex(beats, last)
  const errorMs = last - beats[index]!
  const withoutLast = validCountOf(analyzeWizardTaps({ beatTimesMs, tapTimesMs: taps.slice(0, -1), currentOffsetMs }))
  return { phase: 'running', validTapCount, lastTap: { errorMs, counted: validTapCount > withoutLast } }
}
