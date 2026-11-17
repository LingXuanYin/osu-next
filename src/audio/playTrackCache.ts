// 49f：同一游玩会话里重开，复用解码后的音轨与时间伸缩后的音轨。
//
// 官方的重开不重做这两件事：音轨是全局 `WorkingBeatmap` 的 `Track`，变速是 BASS 上实时的 `AdjustableProperty.Tempo`（`RateAdjustModHelper.cs:45-46`），
// `Player.Restart` 只是出栈、退回 `PlayerLoader`、新建一局（`Player.cs:769-784`）。本仓每局新建 `Gameplay`（见 `App.svelte` 的挂载条件），解码
// （`decodeAudioData`，3–5 分钟的音轨 0.4–1.1 s）与伸缩（worker，0.5–1.4 s）曾经每局重做一遍，DT / HT 重开到起播因此比无 mod 慢将近一秒（c-meas 取证）。
//
// 缓存只留**当前这一首**，键是（音轨的来源，`AudioContext`，tempo）：
//   · 音轨的来源 = 调用方给的稳定键（105：归档对象 + 音频文件名，`PlayTrackKey`）；不给时退回传进来的那个 `ArrayBuffer` 对象本身。
//     结算页「重试」每次从归档重新切一份字节（对象身份必变），所以游玩屏传归档键，而不是按字节对象认（官方 `Player.Restart` 不重新解码，`ResultsScreen.cs:211-227`）；
//     换谱面、换归档、同归档换音频文件，必然不命中；
//   · `AudioContext` 一并比较：解码会按它的采样率重采样；
//   · 伸缩结果另按 tempo 记（DT 换 HT 不会拿到旧的那份）；解码结果与 tempo 无关，同一首可以继续用。
// 换了谱面（别的键）、换了 tempo、`release()` 之后都不会命中旧的。`release()` 由两处调：游玩屏卸载时（不是重开的移交、也不是通关进结算页——结算页「重试」还要用，105）
// 与 `App` 离开游玩 / 结算回选歌页 / 主菜单时（`App` 是离开这条「游玩 → 结算 → 重试」链的唯一出口）。
// 内存：缓存持有的是已解码的 `AudioBuffer`（3 分钟立体声约 60 MB，加伸缩的一份），只持有当前这一首，离开链路即释放。
//
// 失败不缓存（下一次调用重新做）；`release()` 时还在做的那一次，晚到的结果落在已被丢弃的条目上，不会回填。

import { stretchTrack } from './stretchTrack.ts'

export interface PlayTrackCacheDeps {
  readonly decode: (context: BaseAudioContext, bytes: ArrayBuffer) => Promise<AudioBuffer>
  readonly stretch: (context: BaseAudioContext, track: AudioBuffer, tempo: number) => Promise<AudioBuffer>
}

/** 缓存认「这是同一首」的稳定键：同一个来源对象（归档）+ 同一个音频文件名。 */
export interface PlayTrackKey {
  readonly source: object
  readonly name: string
}

interface Entry {
  readonly context: BaseAudioContext
  readonly key: PlayTrackKey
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
  decoded(context: BaseAudioContext, bytes: ArrayBuffer, key?: PlayTrackKey): Promise<AudioBuffer> {
    return this.#entryFor(context, bytes, key).decoded
  }

  /** 这首音轨按 `tempo` 伸缩后的 `AudioBuffer`（输入是缓存里的解码结果）。 */
  stretched(context: BaseAudioContext, bytes: ArrayBuffer, tempo: number, key?: PlayTrackKey): Promise<AudioBuffer> {
    const entry = this.#entryFor(context, bytes, key)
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

  #entryFor(context: BaseAudioContext, bytes: ArrayBuffer, key: PlayTrackKey = { source: bytes, name: '' }): Entry {
    const current = this.#entry
    if (current && current.context === context && current.key.source === key.source && current.key.name === key.name) return current
    const decoded = this.#deps.decode(context, bytes)
    const entry: Entry = { context, key, decoded, stretched: null }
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
