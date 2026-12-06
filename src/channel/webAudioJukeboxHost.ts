// 小红书小工具版的点唱机音源：容器不允许 `<audio>` 播 `blob:` / `data:` 媒体，所以菜单音乐改用 Web Audio 播。
// 形状照 `JukeboxAudioHost`（点唱机只用到 HTMLMediaElement 的一小部分）：`createObjectUrl` 不建 blob URL，只把字节登记在表里、
// 返回一个本地记号；`createElement` 解码这份字节，用 `AudioBufferSourceNode` 播到元素的 `output` 节点，点唱机再把它接进音乐总线与分析器。
// 变速时不保持音高（`preservesPitch` 只记下不生效）：菜单试听的变速很少用到，游玩曲目的变速仍走 `AudioClock` 自己的处理。
import type { JukeboxAudioHost } from '../shell/jukebox.ts'
import { audioManager } from '../audio/AudioManager.ts'

type JukeboxElement = ReturnType<JukeboxAudioHost['createElement']>

const pending = new Map<string, Uint8Array>()
let nextId = 0

class WebAudioTrackElement implements JukeboxElement {
  loop = false
  preservesPitch = true
  #rate = 1
  #buffer: AudioBuffer | null = null
  #decoding: Promise<AudioBuffer | null>
  #source: AudioBufferSourceNode | null = null
  /** 播放中：上下文时刻 `#startedAt` 时位于曲目 `#offset` 秒处。暂停中：`#offset` 就是当前位置。 */
  #offset = 0
  #startedAt = 0
  #playing = false
  #released = false
  readonly #ended = new Set<() => void>()
  /** 输出节点：点唱机把它当 `MediaElementAudioSourceNode` 用，接到自己的增益、频谱分析器与左右声道分析器上。 */
  readonly output: GainNode

  constructor(bytes: Uint8Array | undefined) {
    const context = audioManager.context
    this.output = context.createGain()
    this.#decoding = bytes
      ? context.decodeAudioData(bytes.slice().buffer).then(
          (b) => (this.#buffer = b),
          (err: unknown) => {
            console.warn('[channel] jukebox track decode failed:', err)
            return null
          },
        )
      : Promise.resolve(null)
  }

  get duration(): number {
    return this.#buffer ? this.#buffer.duration : NaN
  }

  get currentTime(): number {
    if (!this.#playing) return this.#offset
    const t = this.#offset + (audioManager.context.currentTime - this.#startedAt) * this.#rate
    return this.#buffer ? Math.min(t, this.#buffer.duration) : t
  }

  set currentTime(value: number) {
    const wasPlaying = this.#playing
    this.#stopSource()
    this.#offset = Math.max(0, value)
    if (wasPlaying) this.#startSource()
  }

  get playbackRate(): number {
    return this.#rate
  }

  set playbackRate(value: number) {
    const position = this.currentTime
    this.#rate = value
    if (this.#playing) {
      this.#offset = position
      this.#startedAt = audioManager.context.currentTime
      if (this.#source) this.#source.playbackRate.value = value
    }
  }

  async play(): Promise<void> {
    const buffer = await this.#decoding
    if (!buffer || this.#released) throw new Error('jukebox track is not playable')
    if (this.#playing) return
    this.#startSource()
  }

  pause(): void {
    if (!this.#playing) return
    this.#offset = this.currentTime
    this.#stopSource()
  }

  addEventListener(_type: 'ended', listener: () => void): void {
    this.#ended.add(listener)
  }

  removeAttribute(_name: 'src'): void {
    this.#released = true
    this.#stopSource()
    this.#buffer = null
  }

  load(): void {
    // 摘掉音源之后的复位：已在 removeAttribute 里做完。
  }

  #startSource(): void {
    const buffer = this.#buffer
    if (!buffer) return
    const context = audioManager.context
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = this.loop
    source.playbackRate.value = this.#rate
    source.connect(this.output)
    source.onended = () => {
      if (this.#source !== source) return
      this.#source = null
      this.#playing = false
      this.#offset = buffer.duration
      for (const listener of [...this.#ended]) listener()
    }
    const offset = Math.min(this.#offset, buffer.duration)
    source.start(0, offset)
    this.#source = source
    this.#startedAt = context.currentTime
    this.#offset = offset
    this.#playing = true
  }

  #stopSource(): void {
    const source = this.#source
    this.#source = null
    this.#playing = false
    if (!source) return
    source.onended = null
    try {
      source.stop()
    } catch {
      // 还没开始或已经停了。
    }
    source.disconnect()
  }
}

export function webAudioJukeboxHost(): JukeboxAudioHost {
  return {
    createElement: (url) => {
      const bytes = pending.get(url)
      return new WebAudioTrackElement(bytes)
    },
    createObjectUrl: (bytes) => {
      const url = `channel-track:${nextId++}`
      pending.set(url, bytes)
      return url
    },
    revokeObjectUrl: (url) => {
      pending.delete(url)
    },
  }
}
