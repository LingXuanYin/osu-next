// 49f：同一游玩会话里重开，复用解码后的音轨与时间伸缩后的音轨。
//
// 官方的重开不重做这两件事：音轨是全局 `WorkingBeatmap` 的 `Track`，变速是 BASS 上实时的 `AdjustableProperty.Tempo`（`RateAdjustModHelper.cs:45-46`），
// `Player.Restart` 只是出栈、退回 `PlayerLoader`、新建一局（`Player.cs:769-784`）。本仓每局新建 `Gameplay`（见 `App.svelte` 的挂载条件），解码
// （`decodeAudioData`，3–5 分钟的音轨 0.4–1.1 s）与伸缩（worker，0.5–1.4 s）曾经每局重做一遍，DT / HT 重开到起播因此比无 mod 慢将近一秒（c-meas 取证）。
//
// 缓存只留**当前这一首**，键是（音轨字节的身份，`AudioContext`，tempo）：
//   · 字节身份 = 传进来的那个 `ArrayBuffer` 对象本身（App 在一次游玩会话里把同一份交给每一局；换谱面或重新取材料会给一份新的，必然不命中）；
//   · `AudioContext` 一并比较：解码会按它的采样率重采样；
//   · 伸缩结果另按 tempo 记（DT 换 HT 不会拿到旧的那份）；解码结果与 tempo 无关，同一首可以继续用。
// 换了谱面（别的字节）、换了 tempo、`release()` 之后都不会命中旧的。`release()` 由两处调：游玩屏卸载时（不是重开的移交）与 `App` 离开游玩回选歌页 / 主菜单时。
//
// 失败不缓存（下一次调用重新做）；`release()` 时还在做的那一次，晚到的结果落在已被丢弃的条目上，不会回填。

import { stretchTrack } from './stretchTrack.ts'

export interface PlayTrackCacheDeps {
  readonly decode: (context: BaseAudioContext, bytes: ArrayBuffer) => Promise<AudioBuffer>
  readonly stretch: (context: BaseAudioContext, track: AudioBuffer, tempo: number) => Promise<AudioBuffer>
}

interface Entry {
  readonly context: BaseAudioContext
  readonly bytes: ArrayBuffer
  readonly decoded: Promise<AudioBuffer>
  stretched: { readonly tempo: number; readonly result: Promise<AudioBuffer> } | null
}

export class PlayTrackCache {
  readonly #deps: PlayTrackCacheDeps
  #entry: Entry | null = null

  constructor(deps: PlayTrackCacheDeps) {
    this.#deps = deps
  }

  /** 这首音轨解码后的 `AudioBuffer`（命中缓存就不再解码）。 */
  decoded(context: BaseAudioContext, bytes: ArrayBuffer): Promise<AudioBuffer> {
    return this.#entryFor(context, bytes).decoded
  }

  /** 这首音轨按 `tempo` 伸缩后的 `AudioBuffer`（输入是缓存里的解码结果）。 */
  stretched(context: BaseAudioContext, bytes: ArrayBuffer, tempo: number): Promise<AudioBuffer> {
    const entry = this.#entryFor(context, bytes)
    if (entry.stretched?.tempo === tempo) return entry.stretched.result
    const result = entry.decoded.then((track) => this.#deps.stretch(context, track, tempo))
    const slot = { tempo, result }
    entry.stretched = slot
    result.catch(() => {
      if (entry.stretched === slot) entry.stretched = null
    })
    return result
  }

  /** 丢掉缓存的解码与伸缩结果。 */
  release(): void {
    this.#entry = null
  }

  #entryFor(context: BaseAudioContext, bytes: ArrayBuffer): Entry {
    const current = this.#entry
    if (current && current.context === context && current.bytes === bytes) return current
    const decoded = this.#deps.decode(context, bytes)
    const entry: Entry = { context, bytes, decoded, stretched: null }
    this.#entry = entry
    decoded.catch(() => {
      if (this.#entry === entry) this.#entry = null
    })
    return entry
  }
}

/**
 * 解码一首游玩用的音轨。传一份拷贝：`decodeAudioData` 会让传入的 `ArrayBuffer` 失效（detached），而重开（缓存换掉之后的下一局、结算页重试）还要用同一份原始字节
 * （16d：重开经过过渡屏、每次新建 `Gameplay`，App 把同一份 `audioBytes` 再交进来）。
 */
export function decodeForPlay(context: BaseAudioContext, bytes: ArrayBuffer): Promise<AudioBuffer> {
  return context.decodeAudioData(bytes.slice(0))
}

/** 游玩屏用的那一份（全站同一时刻只有一局在玩）。 */
export const playTrackCache = new PlayTrackCache({ decode: decodeForPlay, stretch: stretchTrack })
