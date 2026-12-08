// 玩家皮肤的界面音效输出端（#198）：包在界面音效 hub 的输出端外面。样本有皮肤文件就等它解码完再起播，没有（或解不出）就原样交给被包的输出端（内置合成）。
// 查找名与解码缓存见 `uiSkinSamples.ts`；这里只管「起播的时机」：官方 `LoadComponentAsync` 之后才播，解码期间被停掉就不播，循环的音量在解码期间先记下、解完按最新值起播。

import { audioManager } from './AudioManager.ts'
import { currentSkin, onSkinChanged } from '../skin/currentSkin.ts'
import type { ResolvedUiSound, UiLoopVoice, UiOneShotVoice, UiSoundOutput } from './ui/uiSoundHub.ts'
import type { UiSampleId } from './ui/uiSamples.ts'
import { UiSkinSampleSource, dataUriToBytes } from './uiSkinSamples.ts'

export interface SkinVoiceBackend<B> {
  playBuffer(request: ResolvedUiSound, buffer: B): UiOneShotVoice
  loopBuffer(buffer: B, volume: number): UiLoopVoice
}

export class SkinAwareUiOutput<B> implements UiSoundOutput {
  readonly #inner: UiSoundOutput
  readonly #source: Pick<UiSkinSampleSource<B>, 'bufferFor'>
  readonly #backend: SkinVoiceBackend<B>

  constructor(inner: UiSoundOutput, source: Pick<UiSkinSampleSource<B>, 'bufferFor'>, backend: SkinVoiceBackend<B>) {
    this.#inner = inner
    this.#source = source
    this.#backend = backend
  }

  canPlay(): boolean {
    return this.#inner.canPlay()
  }

  play(request: ResolvedUiSound, tag: string): UiOneShotVoice | void {
    const pending = this.#source.bufferFor(request.sample)
    if (pending === null) return this.#inner.play(request, tag)
    let voice: UiOneShotVoice | void = undefined
    let stopped = false
    void pending.then((buffer) => {
      if (stopped) return
      voice = buffer === null ? this.#inner.play(request, tag) : this.#backend.playBuffer(request, buffer)
    })
    return {
      stop: () => {
        stopped = true
        voice?.stop()
      },
    }
  }

  startLoop(sample: UiSampleId, volume: number): UiLoopVoice {
    const pending = this.#source.bufferFor(sample)
    if (pending === null) return this.#inner.startLoop(sample, volume)
    let latest = volume
    let stopped = false
    let voice: UiLoopVoice | null = null
    void pending.then((buffer) => {
      if (stopped) return
      voice = buffer === null ? this.#inner.startLoop(sample, latest) : this.#backend.loopBuffer(buffer, latest)
    })
    return {
      setVolume: (v) => {
        latest = v
        voice?.setVolume(v)
      },
      stop: () => {
        stopped = true
        voice?.stop()
      },
    }
  }
}

/** 浏览器里的起播：缓冲 → 增益 → 音效总线（与被包的输出端同一条路，只是缓冲来自皮肤）。这两处样本声像恒为 0，不做声像。 */
const webAudioBackend: SkinVoiceBackend<AudioBuffer> = {
  playBuffer(request, buffer) {
    const ctx = audioManager.context
    const source = ctx.createBufferSource()
    source.buffer = buffer
    if (request.pitch !== 1 && Number.isFinite(request.pitch) && request.pitch > 0) source.playbackRate.value = request.pitch
    const gain = ctx.createGain()
    gain.gain.value = request.volume
    source.connect(gain)
    gain.connect(audioManager.effectGain)
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
    }
    source.start(request.delayMs > 0 ? ctx.currentTime + request.delayMs / 1000 : 0)
    let stopped = false
    return {
      stop: () => {
        if (stopped) return
        stopped = true
        source.stop()
        source.disconnect()
        gain.disconnect()
      },
    }
  },
  loopBuffer(buffer, volume) {
    const ctx = audioManager.context
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gain = ctx.createGain()
    gain.gain.value = volume
    source.connect(gain)
    gain.connect(audioManager.effectGain)
    source.start()
    let stopped = false
    return {
      setVolume: (v) => {
        if (!stopped) gain.gain.value = v
      },
      stop: () => {
        if (stopped) return
        stopped = true
        source.stop()
        source.disconnect()
        gain.disconnect()
      },
    }
  },
}

const skinSamples = new UiSkinSampleSource<AudioBuffer>({
  getSkin: () => currentSkin,
  decode: async (url) => {
    try {
      return await audioManager.context.decodeAudioData(dataUriToBytes(url).buffer)
    } catch (error) {
      console.error('UI sound from the imported skin threw while decoding', error)
      return null
    }
  },
  onSkinChanged,
  reportError: (message) => console.error(message),
})

/** 给界面音效输出端套上玩家皮肤的覆盖（暂停底噪、B 及以上的结算掌声）。 */
export function withSkinSamples(inner: UiSoundOutput): UiSoundOutput {
  return new SkinAwareUiOutput(inner, skinSamples, webAudioBackend)
}
