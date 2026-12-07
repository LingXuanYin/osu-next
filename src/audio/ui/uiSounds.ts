// 44 段 A：界面音效层的单例与浏览器输出端。
//
// 全部界面音效经这里播放：合成样本（`uiSamples.ts`，原创，无二进制资源）→ `AudioBufferSourceNode`（播放速率 = 音高）→ 增益（音量）→
// `StereoPannerNode`（声像，为 0 时省掉）→ `audioManager.effectGain`。effect 总线受现有设置 `volumeEffect` 控制（`audioSettingsBridge.ts`），
// 不新增设置项；`volumeEffect` 为 0 时 `canPlay()` 为假，不创建任何音源。
//
// 样本在第一次用到时才合成并直接造成 `AudioBuffer`（不经 `decodeAudioData`，同步、没有首次播放的解码延迟）。
//
// 自动播放策略：音频上下文没在运行时界面音效不播（否则悬停音会在第一次手势之后成串地补响）。上下文本身由第一次手势的捕获监听拉起
// （`audioManager.resume()` 会创建并恢复），所以第一下点击之后的界面音效就有声。
//
// 端到端的测试钩子（同 `window.__owGameplayRuleset` / `__owMenuCursor` 的惯例，只在 `__OW_TEST_HOOKS__` 为真的构建里暴露，见 issue #4）：
//   `window.__owUiSounds()`       → `{ events, startedCount, hoverStampMs }`，触发日志见 `UiSoundEvent`；
//   `window.__owUiSoundsClear()`  → 清空日志与 started 计数。
// 读它的 helper 在 `tests/helpers/uiSounds44.ts`。
//   `window.__owStableUiSounds()` → #198：用皮肤音效播放的记录（样本、来源、皮肤文件名与 URL；按静音播的带 `silent: true`），`window.__owStableUiSoundsSettled()` 等皮肤音效解码完。
//
// #198「对齐 stable」：导入的 `.osk` 且设置为 stable 时，一次性音效先问 `stableUiSampleBank`：映射到的皮肤文件已解码好就播它；
// 皮肤里有这个文件但是空的或解码不了，就静音（播一个一帧长的静音缓冲，调用方照常拿到声部）；皮肤里没有这个文件才照常播合成音。循环音（暂停层底噪）不在这里换。

import { audioManager } from '../AudioManager.ts'
import { UNLOCK_GESTURE_EVENTS } from '../gestureUnlock.ts'
import { SYNTH_SAMPLE_RATE } from '../../skin/audio/wavSynth.ts'
import { uiSampleSamples, type UiSampleId } from './uiSamples.ts'
import { uiSoundsAudible } from './uiSoundRules.ts'
import { stableUiSampleBank } from './stableUiSamples.ts'
import { withSkinSamples } from '../uiSkinOutput.ts'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiOneShotVoice, type UiSoundEvent, type UiSoundOutput } from './uiSoundHub.ts'

/** #198：一次用皮肤音效的播放（测试钩子读）。 */
export interface StableUiSoundPlay {
  readonly sample: UiSampleId
  readonly tag: string
  readonly name: string
  readonly url: string
  readonly silent: boolean
}
const MAX_STABLE_PLAYS = 200
const stablePlays: StableUiSoundPlay[] = []

class WebAudioUiOutput implements UiSoundOutput {
  readonly #buffers = new Map<UiSampleId, AudioBuffer>()
  #silence: AudioBuffer | null = null

  canPlay(): boolean {
    const v = audioManager.volumes
    return uiSoundsAudible({ effect: v.effect, master: v.master, contextRunning: audioManager.isRunning })
  }

  #buffer(ctx: AudioContext, sample: UiSampleId): AudioBuffer {
    const cached = this.#buffers.get(sample)
    if (cached) return cached
    const pcm = uiSampleSamples(sample)
    const buffer = ctx.createBuffer(1, pcm.length, SYNTH_SAMPLE_RATE)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i]! / 0x8000
    this.#buffers.set(sample, buffer)
    return buffer
  }

  play(request: ResolvedUiSound, tag: string): UiOneShotVoice {
    const ctx = audioManager.context
    const source = ctx.createBufferSource()
    const skin = stableUiSampleBank.lookup(request.sample, tag)
    if (skin === null) source.buffer = this.#buffer(ctx, request.sample)
    else if (skin.kind === 'skin') source.buffer = skin.buffer
    else source.buffer = this.#silence ??= ctx.createBuffer(1, 1, ctx.sampleRate)
    if (__OW_TEST_HOOKS__ && skin !== null) {
      stablePlays.push({ sample: request.sample, tag, name: skin.name, url: skin.url, silent: skin.kind === 'silent' })
      if (stablePlays.length > MAX_STABLE_PLAYS) stablePlays.splice(0, stablePlays.length - MAX_STABLE_PLAYS)
    }
    if (request.pitch !== 1 && Number.isFinite(request.pitch) && request.pitch > 0) source.playbackRate.value = request.pitch
    const gain = ctx.createGain()
    gain.gain.value = request.volume
    source.connect(gain)
    let panner: StereoPannerNode | null = null
    let tail: AudioNode = gain
    if (request.pan !== 0) {
      panner = ctx.createStereoPanner()
      panner.pan.value = Math.max(-1, Math.min(1, request.pan))
      gain.connect(panner)
      tail = panner
    }
    tail.connect(audioManager.effectGain)
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
      panner?.disconnect()
    }
    source.start(request.delayMs > 0 ? ctx.currentTime + request.delayMs / 1000 : 0)
    let stopped = false
    return {
      // 立即停（`stop()` 不带时刻）；还没到起播时刻的延迟音也一并取消。已经自然播完的音再停是空操作（`onended` 已经断开了节点）。
      stop: () => {
        if (stopped) return
        stopped = true
        source.stop()
        source.disconnect()
        gain.disconnect()
        panner?.disconnect()
      },
    }
  }

  startLoop(sample: UiSampleId, volume: number): UiLoopVoice {
    const ctx = audioManager.context
    const source = ctx.createBufferSource()
    source.buffer = this.#buffer(ctx, sample)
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
  }
}

/** 全站唯一的界面音效 hub。 */
export const uiSounds = new UiSoundHub(withSkinSamples(new WebAudioUiOutput()), () => performance.now())

export interface UiSoundsReading {
  readonly events: readonly UiSoundEvent[]
  /** 真正交给输出端播放的次数（`audible` 为真的触发）。 */
  readonly startedCount: number
  /** 全局悬停时间戳（毫秒，`performance.now()` 时基）；没有为 `null`。 */
  readonly hoverStampMs: number | null
}

type UiSoundsWindow = {
  __owUiSounds?: () => UiSoundsReading
  __owUiSoundsClear?: () => void
  __owStableUiSounds?: () => StableUiSoundPlay[]
  __owStableUiSoundsSettled?: () => Promise<void>
}

if (typeof window !== 'undefined') {
  const w = window as unknown as UiSoundsWindow
  if (__OW_TEST_HOOKS__) {
    w.__owUiSounds = () => ({ events: [...uiSounds.events()], startedCount: uiSounds.startedCount(), hoverStampMs: uiSounds.hoverStamp.last })
    w.__owUiSoundsClear = () => {
      uiSounds.clearEvents()
      stablePlays.length = 0
    }
    w.__owStableUiSounds = () => [...stablePlays]
    w.__owStableUiSoundsSettled = () => {
      stableUiSampleBank.sync()
      return stableUiSampleBank.settled()
    }
  }

  // 第一次手势拉起音频上下文（之后摘掉监听）。捕获阶段，不吞事件。#159：手势事件表与 `AudioManager` 的解锁同一份（触屏上 `pointerdown` 不算激活手势，见 `gestureUnlock.ts`）。
  const unlock = (): void => {
    void audioManager.resume().then(() => {
      if (audioManager.isRunning) for (const type of UNLOCK_GESTURE_EVENTS) window.removeEventListener(type, unlock, true)
    })
  }
  for (const type of UNLOCK_GESTURE_EVENTS) window.addEventListener(type, unlock, true)
}
