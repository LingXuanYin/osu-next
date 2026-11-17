// 27-2：回放失败指示器的逐帧排程（纯函数，不碰时钟与音频）。`Gameplay.svelte` 每帧把时钟读数、`T_fail`
// （`scoreState.failTimeMs`）、时钟是否在播、基准速率、音量与「时钟代数」交给这里，拿回一串动作再逐个执行。
//
// 为什么要做成纯函数：回退越过 T_fail、暂停中越过、倒回再前进，这些路径都只靠「当前时刻与 T_fail」与一个
// 小状态决定，做成纯函数后可以在 node 里逐条穷举（`failSequencer.test.mts`），不需要真的起 AudioContext。
//
// 语义照官方 `ReplayFailIndicator`：
//   - 视觉（文字淡入、缩放）与扫频的乘数都是「当前时刻 − T_fail」的绝对函数（`failIndicatorStateAt`），
//     没有闩锁，本模块不管视觉；
//   - 音效的播放与停止照 `Update()`（`ReplayFailIndicator.cs:146-163`），即 `stepFailSamplePlayback`；
//   - 音量与高通是瞬时的，在越过 T_fail 的那一刻挂上（`engage`），回退越过 T_fail 时复位（`reset`）；
//   - 扫频斜坡挂在游戏时钟上（`rampFrequency` → `AudioClock.rampFrequencyByGameTime`）。`AudioClock` 在
//     暂停、`seek`、`play` 时作废斜坡，所以每次时钟代数变化（播放、恢复、seek）之后，只要越过了 T_fail 且
//     正在播放，就按此刻的游戏时间重新排一次（`rampFrequency`，`fromRate = 基准 × m(g)`，见 27 票面裁定第 1 条）；
//   - 低通与音高斜坡同一个锚点一次排好（`startReplaySweep` / `onGameRampReanchor`，`Gameplay.svelte`），不在序列器里排；
//     序列器在播放中每帧照发 `lowpassFollow`，但执行端只在扫频已走完（乘数 ≤ 0）时把低通落在 300 Hz（72）；暂停时发 `lowpassHold` 定格。

import { failIndicatorStateAt, stepFailSamplePlayback } from './failIndicator.ts'

/** 本模块跨帧保留的状态。`engagedFailTimeMs` 非空即「已越过 T_fail、音量与高通已挂上、尚未被回退」。 */
export interface ReplayFailTrack {
  readonly engagedFailTimeMs: number | null
  /** 失败音效已经起播且尚未被回退（官方 `failSamplePlaybackInitiated`，`ReplayFailIndicator.cs:144`）。 */
  readonly soundInitiated: boolean
  /** 上一次排扫频斜坡时的时钟代数；暂停、被复位、或还没排过时为 null（恢复播放后必然重排）。 */
  readonly rampGeneration: number | null
  /** 挂上时记下的失败前音量，复位与音量减半都以它为准（幂等，不累乘）。 */
  readonly baseVolume: number
}

export const NO_REPLAY_FAIL_TRACK: ReplayFailTrack = {
  engagedFailTimeMs: null,
  soundInitiated: false,
  rampGeneration: null,
  baseVolume: 1,
}

export interface ReplayFailStepInput {
  /** 游戏时钟读数（ms），即 `AudioClock.getCurrentTimeMs()`。 */
  readonly nowMs: number
  /** 当前 `scoreState.failTimeMs`；null 表示这份回放此刻没有失败（含回退到失败之前）。 */
  readonly failTimeMs: number | null
  /** 时钟是否在播（`AudioClock.isPlaying`）。 */
  readonly playing: boolean
  /** 基准速率（`AudioClock.currentRate`，mod 速率、用户倍速）。 */
  readonly baseRate: number
  /** 当前音量（`AudioClock.volume`），只在挂上的那一刻被读取。 */
  readonly volume: number
  /** 时钟代数：每次 `play` / `resume` / `seek` 之后调用方递增。`AudioClock` 在这些操作上作废斜坡。 */
  readonly clockGeneration: number
}

export type ReplayFailAction =
  /** 越过 T_fail：音量乘 0.5（以 `baseVolume` 为准），高通瞬时到 300 Hz。 */
  | { readonly kind: 'engage'; readonly baseVolume: number }
  /** 回退越过 T_fail（或 T_fail 消失）：撤掉扫频斜坡与曲线，频率、音量、高通、低通回到失败前的值。 */
  | { readonly kind: 'reset'; readonly baseVolume: number }
  /**
   * 在 `fromRate`（= 基准 × m(g)，按 `nowMs` 估计的起点）上排游戏时钟的扫频斜坡，时长 1000 ms（`AudioClock.rampFrequencyByGameTime`）。
   * `failTimeMs` 是零点。调用方在真正排斜坡的那一刻（音频时钟的当前时刻）按那一刻的音频源谱面时间重算起点，`fromRate` 只是估计。
   */
  | { readonly kind: 'rampFrequency'; readonly fromRate: number; readonly failTimeMs: number }
  /**
   * 播放中每帧都发（`failTimeMs` 为零点）。72 之后执行端不再逐帧重排曲线：低通与音高斜坡由 `startReplaySweep` 从同一个锚点一次排好，
   * 这个动作只在扫频已走完（乘数 ≤ 0）时把低通落在 300 Hz，扫频进行中不动它。
   */
  | { readonly kind: 'lowpassFollow'; readonly failTimeMs: number }
  /** 暂停中：低通定格在当前游戏时间的值（`AudioContext` 仍在走，不定格的话曲线会在无声时继续演）。 */
  | { readonly kind: 'lowpassHold'; readonly failTimeMs: number }
  /** 起播失败音效一次（`SamplePlayer.playFailSound()`，句柄由调用方保存）。 */
  | { readonly kind: 'playSound' }
  /** 停止失败音效（回退越过 T_fail）。 */
  | { readonly kind: 'stopSound' }

export interface ReplayFailStepResult {
  readonly next: ReplayFailTrack
  readonly actions: readonly ReplayFailAction[]
}

/**
 * 推进一帧。`actions` 的顺序即建议的执行顺序：先复位 / 挂上，再音效，最后扫频与低通。
 *
 * 不变量（测试逐条锁住）：
 *   - 同一个 T_fail 只挂上一次，直到被回退；挂上不会因为再次经过而重复（音量不累乘、音效不重播）；
 *   - 回退越过 T_fail 之后再前进，得到的动作与第一次越过时完全相同（同样的 T_fail → 同样的挂上与排程）；
 *   - 暂停中越过 T_fail：挂上与音效判定照常，扫频斜坡不排（`AudioClock` 在不播放时不做事），低通定格；
 *     恢复播放的那一帧，因为 `rampGeneration` 已经是 null，斜坡按那一刻的游戏时间重排。
 */
export function stepReplayFailSequence(prev: ReplayFailTrack, input: ReplayFailStepInput): ReplayFailStepResult {
  const actions: ReplayFailAction[] = []
  const failTimeMs = input.failTimeMs
  const crossed = failTimeMs !== null && input.nowMs >= failTimeMs

  let engagedFailTimeMs = prev.engagedFailTimeMs
  let soundInitiated = prev.soundInitiated
  let rampGeneration = prev.rampGeneration
  let baseVolume = prev.baseVolume

  // 1) 没有越过（回退到失败之前，或 T_fail 消失），或者 T_fail 换了一个值：撤掉挂上的一切。
  if (engagedFailTimeMs !== null && (!crossed || engagedFailTimeMs !== failTimeMs)) {
    actions.push({ kind: 'reset', baseVolume })
    if (soundInitiated) actions.push({ kind: 'stopSound' })
    engagedFailTimeMs = null
    soundInitiated = false
    rampGeneration = null
  }

  if (!crossed || failTimeMs === null) {
    return { next: { engagedFailTimeMs: null, soundInitiated: false, rampGeneration: null, baseVolume }, actions }
  }

  // 2) 越过 T_fail：挂上，只做一次（直到被回退）。
  if (engagedFailTimeMs === null) {
    engagedFailTimeMs = failTimeMs
    baseVolume = input.volume
    actions.push({ kind: 'engage', baseVolume })
    rampGeneration = null
  }

  // 3) 失败音效：照 `Update()` 的判定。速率为 0（暂停）时不起播，但已经起播的不因此停。
  const sound = stepFailSamplePlayback(soundInitiated, {
    nowMs: input.nowMs,
    failTimeMs,
    trueRate: input.playing ? input.baseRate : 0,
  })
  if (sound.action === 'play') actions.push({ kind: 'playSound' })
  soundInitiated = sound.initiated

  // 4) 扫频斜坡与低通。
  if (input.playing) {
    if (rampGeneration !== input.clockGeneration) {
      const multiplier = failIndicatorStateAt({ nowMs: input.nowMs, failTimeMs, lowpassStartHz: 0 }).trackFrequencyMultiplier
      if (multiplier > 0) actions.push({ kind: 'rampFrequency', fromRate: input.baseRate * multiplier, failTimeMs })
      rampGeneration = input.clockGeneration
    }
    actions.push({ kind: 'lowpassFollow', failTimeMs })
  } else {
    // 暂停：`AudioClock.pause()` 已经作废斜坡，这里把代数记成 null，恢复播放的那一帧必然重排。
    rampGeneration = null
    actions.push({ kind: 'lowpassHold', failTimeMs })
  }

  return {
    next: { engagedFailTimeMs, soundInitiated, rampGeneration, baseVolume },
    actions,
  }
}
