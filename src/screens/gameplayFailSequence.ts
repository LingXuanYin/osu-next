// 21 号票：失败演出的**可听**三层叠加——频率补间 + 低通/高通对 + 音量砍半。逐字对照官方
// `osu.Game/Screens/Play/FailAnimationContainer.cs`（pinned-b11b274d）的 `Start()`：
//   - `track.AddAdjustment(AdjustableProperty.Frequency, trackFreq)` + `TransformBindableTo(trackFreq, 0, duration)`
//     → `AudioClock.rampFrequencyTo(0, FAIL_ANIMATION_DURATION_MS)`（09 号票已经建好，专门标注
//     "刻意不碰 `this.rate`……任何音频专属效果都不应该悄悄改变判定时钟的速率"，本模块只是第一个
//     真正调用它的地方）。
//   - `track.AddAdjustment(AdjustableProperty.Volume, volumeAdjustment(0.5))` → `clock.setVolume(clock.volume * 0.5)`。
//   - `failHighPassFilter.CutoffTo(300)`（无 duration 参数＝瞬时跳变）→ `highpassFrequency.setValueAtTime(300, now)`。
//   - `failLowPassFilter.CutoffTo(300, duration, Easing.OutCubic)` → `lowpassFrequency.setValueCurveAtTime(...)`，
//     曲线在本模块里离散采样 `Easing.OutCubic` 后交给 Web Audio 的 `setValueCurveAtTime`
//     （osu-framework 没有原生的"缓动补间到某个 AudioParam"概念，这是移植到 Web Audio API 必须做的换算，
//     不是官方行为的一部分）。
//
// **判定时钟速率不受影响**：本模块唯一触达"时钟"的方法是 `rampFrequencyTo`，它是 09 号票专门为此
// 场景开的口子、明确排除对 `getCurrentTimeMs()`/`currentRate` 的影响（见 `AudioClock.ts` 头注释）。
// 本模块自己不読不写 `AudioClock` 的 `rate`/`play`/`pause`/`resume` 任何一个方法。
//
// **不碰 `src/engine/AudioClock.ts`**：低通/高通两个 `BiquadFilterNode` 由 `Gameplay.svelte`
// 在构造 `AudioClock` 时以 `destination` 选项串联进音频图（`AudioClock` 的公开构造选项本来就接受
// 任意 `AudioNode`），本模块只操作调用方已经建好的两个 `AudioParam`，不需要改 `AudioClock` 的
// 公开接口——这是本票在"文件所有权不覆盖 `src/engine/`"约束下的解法，细节见最终报告。

/** 与官方 `duration = 2500`（`FailAnimationContainer.cs`）逐字相同。 */
export const FAIL_ANIMATION_DURATION_MS = 2500
/** 官方 `failHighPassFilter.CutoffTo(300)` / `failLowPassFilter.CutoffTo(300, ...)` 的共同终点。 */
export const FAIL_FILTER_CUTOFF_HZ = 300
/** 官方 `volumeAdjustment = new BindableDouble(0.5)`。 */
export const FAIL_VOLUME_MULTIPLIER = 0.5
/** 采样点数：Web Audio `setValueCurveAtTime` 要求离散数组，越多越贴近连续的 `Easing.OutCubic`
 *  曲线；64 点在 2.5 秒上相当于每 ~39ms 一个采样点，肉耳/滤波器听感差异可忽略。 */
const LOWPASS_CURVE_SAMPLES = 64

/** 复刻 osu-framework `Easing.OutCubic`：`f(t) = 1 - (1-t)^3`。 */
export function outCubic(t: number): number {
  const u = 1 - t
  return 1 - u * u * u
}

/** 按 `Easing.OutCubic` 从 `startHz` 补间到 `endHz` 的离散曲线，供 `AudioParam.setValueCurveAtTime`
 *  使用。`startHz` 应该是调用方算出的"这个采样率下低通滤波器的空档位"（nyquist-1），不是写死的
 *  官方 `MAX_LOWPASS_CUTOFF=22049`——那个常量本身也只是官方在 44.1kHz 输出下的 nyquist-1。 */
export function buildLowpassCutoffCurve(startHz: number, endHz: number, samples = LOWPASS_CURVE_SAMPLES): Float32Array {
  const curve = new Float32Array(samples)
  for (let i = 0; i < samples; i++) {
    const t = samples === 1 ? 1 : i / (samples - 1)
    curve[i] = startHz + (endHz - startHz) * outCubic(t)
  }
  return curve
}

/** `AudioClock` 暴露的、本模块需要的最小子集——不要求整个类，方便用一个假实现单测。 */
export interface FailAudioClock {
  rampFrequencyTo(targetRate: number, durationMs: number): void
  setVolume(volume: number): void
  readonly volume: number
}

/** 一个可调度的音频参数——`AudioParam` 的最小子集，同样只为了能用假实现单测。 */
export interface FailAudioParam {
  setValueAtTime(value: number, startTime: number): void
  setValueCurveAtTime(values: Float32Array, startTime: number, duration: number): void
  cancelScheduledValues(startTime: number): void
}

export interface FailAudioFilters {
  readonly lowpassFrequency: FailAudioParam
  readonly highpassFrequency: FailAudioParam
}

/**
 * 触发一次完整的三重叠加失败演出（副作用：真的去调度这些参数）。`nowSec` 必须是与两个
 * `FailAudioParam` 同一个时间基准的 `AudioContext.currentTime`（调用方传入，本模块不持有 context）。
 * `lowpassStartHz` 是调用时刻低通滤波器的"空档位"（nyquist-1），由调用方按当前采样率算好传入。
 */
export function startFailAudioSequence(clock: FailAudioClock, filters: FailAudioFilters, nowSec: number, lowpassStartHz: number): void {
  // 频率补间：只影响可听播放速率，见文件头注释——判定时钟的 rate 字段完全不经过这条调用。
  clock.rampFrequencyTo(0, FAIL_ANIMATION_DURATION_MS)

  // 音量砍半：官方是叠加一个恒 0.5 的乘法调整层，这里用"当前音量 × 0.5"近似同一件事
  // （本站没有官方那套分层 Bindable 音量聚合，`AudioClock.volume` 已经是最终值）。
  clock.setVolume(clock.volume * FAIL_VOLUME_MULTIPLIER)

  // 高通：瞬时跳变到 300Hz，无补间（官方 `CutoffTo(300)` 不传 duration）。
  filters.highpassFrequency.cancelScheduledValues(nowSec)
  filters.highpassFrequency.setValueAtTime(FAIL_FILTER_CUTOFF_HZ, nowSec)

  // 低通：OutCubic 补间到 300Hz，历时 2500ms。
  filters.lowpassFrequency.cancelScheduledValues(nowSec)
  const curve = buildLowpassCutoffCurve(lowpassStartHz, FAIL_FILTER_CUTOFF_HZ)
  filters.lowpassFrequency.setValueCurveAtTime(curve, nowSec, FAIL_ANIMATION_DURATION_MS / 1000)
}
