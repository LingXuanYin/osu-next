// 103：失败演出的高低通（官方 `FailAnimationContainer.cs:88-89` 的 `failLowPassFilter` / `failHighPassFilter`，回放的 `ReplayFailIndicator.cs:65` 同理）的装配与静息值。
//
// 官方的两个 `AudioFilter` 构造时是高通 1、低通 `MAX_LOWPASS_CUTOFF` 22049（`AudioFilter.cs:68-81`），随后 `updateFilter` 在「低通 `Cutoff >= 22049`、高通 `Cutoff <= 1`」时把它从混音器上摘掉
// （`:87-103`），失败演出开始、截止离开这两个值时才挂上（`:125-126`）。所以官方的音乐在失败之前完全不过滤波器。
// 本仓两个 `BiquadFilterNode` 整局串在音乐通路上，不生效时要「严格恒等」：22049 在 44.1 kHz 下并不恒等（c-audio 63 的离线逐样本探针，与输入最大差 0.0053），
// 断开重接本身又会产生瞬态，所以不生效时停在 Chromium 把系数设成恒等的截止上：低通 sampleRate / 2、高通 0（`trackFilters.ts` 的 `lowpassIdentityHz` / `HIGHPASS_IDENTITY_HZ`，63 对 duck 与载入屏扫频同做法）。
// 扫频中写进低通参数的值夹到 0.45 × sampleRate（`lowpassSweepCapHz`，贴近奈奎斯特的扫频会留下要约 0.2 s 才衰减的振荡）；模型（官方的 22049 起点、直通判据）不变，
// 所以这里同时给出「模型起点」`modelLowpassStartHz` 与「参数静息值」`restLowpassHz`，两个口径不要混用。

import { HIGHPASS_IDENTITY_HZ, lowpassIdentityHz, lowpassSweepCapHz } from '../audio/trackFilters.ts'

export interface FailFilterContext {
  readonly sampleRate: number
  createBiquadFilter(): BiquadFilterNode
}

export interface FailFilters {
  readonly lowpass: BiquadFilterNode
  readonly highpass: BiquadFilterNode
  /** 低通不生效时参数停的值：sampleRate / 2（恒等）。创建时、复位时、失败前的基准都用它。 */
  readonly restLowpassHz: number
  /** 高通不生效时参数停的值：0（恒等）。 */
  readonly restHighpassHz: number
  /** 扫频中写进低通参数的上限：0.45 × sampleRate。 */
  readonly sweepCapHz: number
  /** 模型的低通起点（`failIndicatorStateAt` 的 `lowpassStartHz`、扫频曲线的起点）：sampleRate / 2 − 1，44.1 kHz 下即官方的 22049。 */
  readonly modelLowpassStartHz: number
}

/** 建两个滤波节点并设好静息值（节点之间与下游的连线由调用方接）。 */
export function createFailFilters(ctx: FailFilterContext): FailFilters {
  const restLowpassHz = lowpassIdentityHz(ctx.sampleRate)
  const lowpass = ctx.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.value = restLowpassHz
  const highpass = ctx.createBiquadFilter()
  highpass.type = 'highpass'
  highpass.frequency.value = HIGHPASS_IDENTITY_HZ
  return {
    lowpass,
    highpass,
    restLowpassHz,
    restHighpassHz: HIGHPASS_IDENTITY_HZ,
    sweepCapHz: lowpassSweepCapHz(ctx.sampleRate),
    modelLowpassStartHz: ctx.sampleRate / 2 - 1,
  }
}
