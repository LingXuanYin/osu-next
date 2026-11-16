// logo 在拍上与点击上的演出：闪光层、可视化器透明度、ripple、Impact（纯逻辑，时钟与节拍来源由调用方传入）。
//
// 官方 OsuLogo（pinned-b11b274d，osu.Game/Screens/Menu/OsuLogo.cs）是全局唯一的一个，所以这些演出在主菜单、选歌页、
// 过渡屏上一样有（BeatSyncedContainer 的子类，early_activation 60 ms，:103、:111）：
//   - OnNewBeat（:291-348）：ripple 每拍重发（:325-329）；effectPoint.KiaiMode 且 flashLayer.Alpha < 0.4 时，
//     flashLayer.FadeTo(0.2·amp, 60, Out).Then().FadeOut(beatLength)，visualizer.FadeTo(0.5·1.8·amp, 60, Out).Then().FadeTo(0.5, beatLength)（:331-342）。
//   - OnClick（:400-404）：flashLayer.ClearTransforms，Alpha 同帧置 0.4，FadeOut(1500, OutExpo)。
//   - Impact（:429-434）由 ButtonSystem 在展开时安排，规则在 logoPulse.ts。
// 缺省的拍点判定、amplitudeAdjust、ripple 与 Impact 的帧都复用已有的纯函数，本文件只放闪光层与状态拼装。

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { latestTriggeredBeat, type BeatSyncSource } from '../../shell/beatSync.ts'
import { computeBeatIndex, LOGO_VISUALISER_DEFAULT_ALPHA, logoVisualiserAlphaPulse, logoVisualiserAlphaPulseTarget } from '../menu/menuKiai.ts'
import { amplitudeAdjust, impactFrameAt, nextRipple, rippleFrameAt, type RippleBeat } from './logoPulse.ts'

/** OsuLogo.cs:103、:111：early_activation / EarlyActivationMilliseconds。 */
export const LOGO_EARLY_ACTIVATION_MS = 60
/** OsuLogo.cs:331：flashLayer.Alpha 不到 0.4 才触发 kiai 闪光。 */
const KIAI_FLASH_GATE = 0.4
/** OsuLogo.cs:335：kiai 闪光的峰值系数（乘 amplitudeAdjust）。 */
const KIAI_FLASH_PEAK = 0.2
/** OsuLogo.cs:335：升到峰值用 early_activation（60 ms）。 */
const KIAI_FLASH_ATTACK_MS = 60
/** OsuLogo.cs:402-404：点击时闪光层同帧置 0.4，再 1500 ms OutExpo 淡出。 */
const CLICK_FLASH_ALPHA = 0.4
const CLICK_FLASH_MS = 1500
/** 没有曲目时官方 BeatSyncedContainer 退回的 TimingControlPoint.DEFAULT（1000 ms 一拍）。 */
const IDLE_BEAT_LENGTH_MS = 1000
/** 同一个默认计时点的拍号（`TimingControlPoint.DEFAULT` 是 4/4）。 */
const IDLE_TIME_SIGNATURE = 4

/** kiai 闪光：从触发那一刻的 alpha 起，60 ms Out 升到 0.2·amp，再用一拍（线性）淡出到 0。 */
export function kiaiFlashAlpha(startAlpha: number, amplitude: number, elapsedMs: number, beatLengthMs: number): number {
  const peak = KIAI_FLASH_PEAK * amplitude
  if (elapsedMs <= 0) return startAlpha
  if (elapsedMs <= KIAI_FLASH_ATTACK_MS) {
    return startAlpha + (peak - startAlpha) * applyEasing(Easing.Out, elapsedMs / KIAI_FLASH_ATTACK_MS)
  }
  const decay = elapsedMs - KIAI_FLASH_ATTACK_MS
  if (!(beatLengthMs > 0) || decay >= beatLengthMs) return 0
  return peak * (1 - decay / beatLengthMs)
}

/** 点击闪光：t=0 就是 0.4，随后 1500 ms OutExpo 淡出。 */
export function clickFlashAlpha(elapsedMs: number): number {
  if (elapsedMs <= 0) return CLICK_FLASH_ALPHA
  const p = Math.min(1, elapsedMs / CLICK_FLASH_MS)
  return CLICK_FLASH_ALPHA * (1 - applyEasing(Easing.OutExpo, p))
}

interface FlashSegment {
  readonly kind: 'kiai' | 'click'
  readonly startMs: number
  readonly startAlpha: number
  readonly amplitude: number
  readonly beatLengthMs: number
}

interface VisualiserPulse {
  readonly startMs: number
  readonly startAlpha: number
  readonly peak: number
  readonly beatLengthMs: number
}

export interface LogoBeatValues {
  /** 白色加法闪光层的 alpha（flashLayer）。 */
  readonly flashAlpha: number
  /** 频谱环（visualizer）的透明度，基准 0.5。 */
  readonly visualiserAlpha: number
  readonly ripple: { readonly alpha: number; readonly scale: number }
  readonly impact: { readonly alpha: number; readonly scale: number }
}

/** `step` 报给调用方的新拍（官方 `OnNewBeat` 的 `beatIndex` 与 `timingPoint.TimeSignature.Numerator`，悬停心跳要用，`OsuLogo.cs:303-310`）。 */
export interface LogoNewBeat {
  readonly beatIndex: number
  readonly timeSignature: number
  /** 117：这一拍的拍长、amplitudeAdjust（`OsuLogo.cs:297-299`）与是否 kiai，logo 的节拍缩放与三角纹提速用（`logoMotion.ts`）。 */
  readonly beatLengthMs: number
  readonly amplitude: number
  readonly kiai: boolean
}

export interface LogoBeat {
  /** 每帧调用：读节拍来源（null = 没有曲目，退回 60 BPM 静息拍）判断是否有新拍；readMaxAmplitude 只在新拍上才调用，返回左右声道的最大振幅。这一帧触发了新拍就把它返回，否则 null。 */
  step(nowMs: number, source: BeatSyncSource | null, readMaxAmplitude: () => number): LogoNewBeat | null
  /** 点击：在输入处理里同步调用，闪光层同帧置 0.4。 */
  click(nowMs: number): void
  /** 安排一次 Impact（开始时刻，时钟 ms）；同一个开始时刻重复安排不会重播。 */
  scheduleImpact(startMs: number): void
  values(nowMs: number): LogoBeatValues
  /** 117：最近一拍的 ripple 参数（SharedLogo 按振幅层的当前缩放求它的帧，官方 `ripple.ScaleTo(logoAmplitudeContainer.Scale)`，`OsuLogo.cs:326-328`）。 */
  rippleBeat(): RippleBeat | null
}

export function createLogoBeat(): LogoBeat {
  let lastBeatIndex: number | null = null
  let flash: FlashSegment | null = null
  let visualiser: VisualiserPulse | null = null
  let ripple: RippleBeat | null = null
  let impactStart: number | null = null

  function flashAt(nowMs: number): number {
    if (flash === null) return 0
    const elapsed = nowMs - flash.startMs
    return flash.kind === 'click'
      ? clickFlashAlpha(elapsed)
      : kiaiFlashAlpha(flash.startAlpha, flash.amplitude, elapsed, flash.beatLengthMs)
  }

  function visualiserAt(nowMs: number): number {
    if (visualiser === null) return LOGO_VISUALISER_DEFAULT_ALPHA
    return logoVisualiserAlphaPulse(visualiser.startAlpha, visualiser.peak, nowMs - visualiser.startMs, visualiser.beatLengthMs)
  }

  function onNewBeat(nowMs: number, beatLengthMs: number, kiai: boolean, amplitude: number): void {
    ripple = nextRipple(ripple, { kind: 'beat', beat: { atMs: nowMs, beatLengthMs, amplitude } })
    const current = flashAt(nowMs)
    if (kiai && current < KIAI_FLASH_GATE) {
      flash = { kind: 'kiai', startMs: nowMs, startAlpha: current, amplitude, beatLengthMs }
      visualiser = {
        startMs: nowMs,
        startAlpha: visualiserAt(nowMs),
        peak: logoVisualiserAlphaPulseTarget(amplitude),
        beatLengthMs,
      }
    }
  }

  return {
    step(nowMs, source, readMaxAmplitude) {
      let beatIndex: number
      let beatLengthMs: number
      let kiai: boolean
      let timeSignature: number
      if (source !== null) {
        const beat = latestTriggeredBeat(source.controlPoints, source.trackTimeMs, LOGO_EARLY_ACTIVATION_MS)
        beatIndex = beat.beatIndex
        beatLengthMs = beat.beatLengthMs
        kiai = beat.kiai
        // 与 `latestTriggeredBeat` 同一处查计时点（时钟 + early，`BeatSyncedContainer.cs:110,112`）。
        timeSignature = source.controlPoints.timingPointAt(source.trackTimeMs + LOGO_EARLY_ACTIVATION_MS).timeSignature
      } else {
        beatIndex = computeBeatIndex(nowMs + LOGO_EARLY_ACTIVATION_MS, 0, IDLE_BEAT_LENGTH_MS)
        beatLengthMs = IDLE_BEAT_LENGTH_MS
        kiai = false
        timeSignature = IDLE_TIME_SIGNATURE
      }
      const previous = lastBeatIndex
      lastBeatIndex = beatIndex
      if (previous === null || previous === beatIndex) return null
      const amplitude = amplitudeAdjust(readMaxAmplitude())
      onNewBeat(nowMs, beatLengthMs, kiai, amplitude)
      return { beatIndex, timeSignature, beatLengthMs, amplitude, kiai }
    },
    click(nowMs) {
      flash = { kind: 'click', startMs: nowMs, startAlpha: CLICK_FLASH_ALPHA, amplitude: 1, beatLengthMs: 0 }
    },
    scheduleImpact(startMs) {
      if (startMs !== impactStart) impactStart = startMs
    },
    rippleBeat() {
      return ripple
    },
    values(nowMs) {
      return {
        flashAlpha: flashAt(nowMs),
        visualiserAlpha: visualiserAt(nowMs),
        ripple: rippleFrameAt(ripple, nowMs, 1),
        impact: impactFrameAt(impactStart, nowMs),
      }
    },
  }
}
