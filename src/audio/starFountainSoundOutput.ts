// 05c：星幕喷泉发射音的输出端：原创合成的两段音源 + 接进应用的音效总线。逻辑（何时播发射音、何时起循环音、淡出）在 `starFountainSounds.ts`。
//
// 音源版权：官方的发射音与循环音是两个指向 `ppy.osu.Game.Resources` 的资源名（`StarFountainSounds.cs:31-32`），名字与样本都永不可抄；
// 这里的两段是用 `wavSynth` 逐样本算出来的原创音色，不含任何二进制资源。
//
// 音量：两路都接 `audioManager.effectGain`——应用的「音效」总线，现有的音效音量设置（`SETTINGS_SCHEMA.volumeEffect`）驱动它，本票不新增音量设置。

import { audioManager } from './AudioManager.ts'
import type { AudioBus } from './SamplePlayer.ts'
import { pcmToWavBytes, SYNTH_SAMPLE_RATE, synthSoundSamples, type SoundSpec } from '../skin/audio/wavSynth.ts'
import type { StarFountainSoundOutput } from './starFountainSounds.ts'

/**
 * 发射音：一声上扬的气流「嗖」，带一点高处的闪光。设计依据：
 * - 噪声层（`noiseFilter` 0.8，偏闷的气声）是主体，像水柱冲出；
 * - 三角波从 260 Hz 滑到 700 Hz 作「上扬」的方向感，1320 Hz 的正弦轻轻叠一层闪光；
 * - 12 ms 起音（比打击音的 3 ms 软，这不是一次「击打」）、指数衰减 3.5：700 ms 里降到峰值的约 3%，是「散开」，不是「切断」。
 */
export function shootSoundSpec(): SoundSpec {
  return {
    durationMs: 700,
    attackMs: 12,
    decayRate: 3.5,
    volume: 0.5,
    layers: [
      { waveform: 'noise', weight: 0.5, noiseFilter: 0.8 },
      { waveform: 'triangle', freqHz: 260, sweepToHz: 700, weight: 0.35 },
      { waveform: 'sine', freqHz: 1320, weight: 0.12 },
    ],
  }
}

/**
 * 循环音：持续喷涌的水声底噪。包络是平的（衰减速率 0），首尾响度一致，才能首尾相接地循环；
 * 噪声低通得很闷（0.92）并叠一层 180 Hz 的低频，稳定、不刺耳；峰值 0.22，比发射音轻——它只是连续发射时垫在下面的一层。
 */
export function loopSoundSpec(): SoundSpec {
  return {
    durationMs: 1200,
    attackMs: 1,
    decayRate: 0,
    volume: 0.22,
    layers: [
      { waveform: 'noise', weight: 0.8, noiseFilter: 0.92 },
      { waveform: 'triangle', freqHz: 180, weight: 0.1 },
    ],
  }
}

type SoundKind = 'shoot' | 'loop'

/**
 * 两段音源的解码结果，全应用共用、按 `AudioContext` 区分（343）。原先每局的喷泉各建一个输出端，每个输出端各自合成、解码一次，
 * 每局第一次进 kiai 都要在主线程上付一次（约 40–73 ms）。现在整个应用只合成、解码一次，加载页先预热（`prewarmStarFountainSounds`）。
 * 解码失败的条目不留在缓存里：下一次要用时重新解码，否则一次失败就整个会话没有发射音。
 */
const decodedByContext = new WeakMap<AudioContext, Map<SoundKind, Promise<AudioBuffer | null>>>()

function decodedSound(ctx: AudioContext, kind: SoundKind): Promise<AudioBuffer | null> {
  let byKind = decodedByContext.get(ctx)
  if (byKind === undefined) {
    byKind = new Map()
    decodedByContext.set(ctx, byKind)
  }
  const table = byKind
  const cached = table.get(kind)
  if (cached !== undefined) return cached
  const spec = kind === 'shoot' ? shootSoundSpec() : loopSoundSpec()
  // 合成的 WAV 恒可解码；这里只兜浏览器拒绝解码的极端情况（失败时静默没有声音，不抛未处理的拒绝）。
  // `pcmToWavBytes` 的字节就是一个恰好装下它的 ArrayBuffer。
  const promise = ctx.decodeAudioData(pcmToWavBytes(synthSoundSamples(spec), SYNTH_SAMPLE_RATE).buffer as ArrayBuffer).catch(() => {
    if (table.get(kind) === promise) table.delete(kind)
    return null
  })
  table.set(kind, promise)
  return promise
}

/**
 * 加载页预热（343）：把两段音源在全应用的缓存里解码好。之后游玩里第一次发射与第一次循环都不再合成、解码。
 * 只解码，不起音、不建节点；解码失败时静默（同 `decodedSound`）。
 */
export function prewarmStarFountainSounds(audio: AudioBus = audioManager): void {
  void decodedSound(audio.context, 'shoot')
  void decodedSound(audio.context, 'loop')
}

class StarFountainAudioOutput implements StarFountainSoundOutput {
  readonly #audio: AudioBus
  #loopRequested = false
  #paused = false
  #volume = 1
  #loop: { source: AudioBufferSourceNode; gain: GainNode } | null = null
  /** 循环音的解码（首次）或排队正在进行：避免连续调用时重复起。落地时按「此刻是否还想要它」再决定。 */
  #loopPending = false
  /** 所属的 `StarFountainSounds` 已释放（49v）：此后没开始的音都不再开始。 */
  #disposed = false

  constructor(audio: AudioBus) {
    this.#audio = audio
  }

  #decode(kind: SoundKind): Promise<AudioBuffer | null> {
    return decodedSound(this.#audio.context, kind)
  }

  playShoot(): void {
    if (this.#disposed) return
    void this.#decode('shoot').then((buffer) => {
      // 49v：首次异步解码慢，落地时宿主可能已经释放（离开了主菜单）：以此刻为准，不再起。
      if (!buffer || this.#disposed) return
      const ctx = this.#audio.context
      const source = ctx.createBufferSource()
      source.buffer = buffer
      const gain = ctx.createGain()
      gain.gain.value = 1
      source.connect(gain)
      gain.connect(this.#audio.effectGain)
      source.start()
    })
  }

  startLoop(): void {
    if (this.#disposed) return
    this.#loopRequested = true
    this.#sync()
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#loopRequested = false
    this.#stopLoopSource()
  }

  stopLoop(): void {
    this.#loopRequested = false
    this.#sync()
  }

  setLoopVolume(volume: number): void {
    this.#volume = volume
    if (this.#loop) this.#loop.gain.gain.value = volume
  }

  setLoopPaused(paused: boolean): void {
    this.#paused = paused
    this.#sync()
  }

  /** 想要的状态 = 被要求播放且没暂停；与实际的音源对齐。 */
  #sync(): void {
    const want = this.#loopRequested && !this.#paused
    if (!want) {
      this.#stopLoopSource()
      return
    }
    if (this.#loop !== null || this.#loopPending) return
    this.#loopPending = true
    void this.#decode('loop').then((buffer) => {
      this.#loopPending = false
      // 解码期间状态又变了（停了、暂停了、已经有一路）：以此刻为准。
      if (!buffer || this.#disposed || !this.#loopRequested || this.#paused || this.#loop !== null) return
      const ctx = this.#audio.context
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      const gain = ctx.createGain()
      gain.gain.value = this.#volume
      source.connect(gain)
      gain.connect(this.#audio.effectGain)
      source.start()
      this.#loop = { source, gain }
    })
  }

  #stopLoopSource(): void {
    const loop = this.#loop
    if (!loop) return
    this.#loop = null
    loop.source.stop()
    loop.source.disconnect()
    loop.gain.disconnect()
  }
}

/** 接应用的音效总线的真实输出端；缺省取全局 `audioManager`。每个喷泉实例各建一份（官方每个 `KiaiXxxFountains` 各有一个 `StarFountainSounds`）。 */
export function createStarFountainSoundOutput(audio: AudioBus = audioManager): StarFountainSoundOutput {
  return new StarFountainAudioOutput(audio)
}
