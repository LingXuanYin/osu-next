// 预览播放——34 号票验收面 3。官方等价物是 `osu.Game/Beatmaps/WorkingBeatmap.PrepareTrackForPreview`
// （`git show pinned-b11b274d:osu.Game/Beatmaps/WorkingBeatmap.cs`）：从 `previewTime` 开始播放、
// 播到曲目末尾后跳回 `previewTime` 循环，而不是跳回曲目开头循环。
//
// 「与主菜单播放队列不打架」：主菜单点唱机（`design/screen-*.html` 提到的曲目队列）在本票落地时
// **还没有对应的 `src/` 实现**（`src/screens/` 下没有 MainMenu 组件，`git status`/`grep` 均确认），
// 所以"不打架"目前无法验证运行时互斥，只能保证机制上不会自己跟自己打架，并且接的是同一条总线
// （`audioManager.musicGain`，其文档字符串明确写着"音乐总线：AudioClock（游玩曲目）与点唱机的目标
// 节点"——本模块正是那句注释里说的"点唱机"）：未来接入主菜单点唱机时，只要它也遵守"一次只有一个
// 播放源接在 musicGain 上"这条约定（本模块的 `stop()` 就是它），两者天然不会叠音；这条约定本身
// 无法在本票验收范围内被验证，因为没有第二个消费者存在。
//
// 单例（`previewPlayer`）而不是每个卡片各自持有一份状态：选歌页任意时刻只应该有一路预览在响，
// `play()` 内部先 `stop()` 上一路再开始新的一路，调用方（`SongSelect.svelte`）不需要自己管这层互斥。

import { audioManager } from '../audio/AudioManager.ts'

/** 官方 `MusicController.DELAY_BEFORE_FADE`（`osu.Game/Overlays/MusicController.cs`）：预览起点比
 *  `previewTime` 提前 30ms 开始播放，让淡入曲线在到达真正的预览点之前就已经启动。 */
export const PREVIEW_START_OFFSET_MS = -30

/**
 * 算出真正开始播放的毫秒偏移——`WorkingBeatmap.PrepareTrackForPreview` 的纯函数移植：
 * `previewTime` 落在 [0, lengthMs] 之外（未设置的谱面默认是 -1）时退回 `0.4 * lengthMs`
 * （官方注释未解释这个 0.4 的来源，是历史遗留的经验值，原样照抄常量），再叠加 30ms 的提前量，
 * 最终结果夹到 [0, lengthMs] 内（避免负偏移或超过曲目长度）。
 */
export function previewStartMs(previewTime: number, lengthMs: number): number {
  if (lengthMs <= 0) return 0
  const base = previewTime < 0 || previewTime > lengthMs ? 0.4 * lengthMs : previewTime
  return Math.max(0, Math.min(lengthMs, base + PREVIEW_START_OFFSET_MS))
}

export interface PreviewHandle {
  /** 停止这一路预览。已经被更新的一路取代后调用是安全的空操作。 */
  stop(): void
}

/**
 * 预览播放器——只维护"当前唯一一路在播的预览"这一份状态。`play()` 是唯一入口：解码 + 播放 +
 * 循环点全在这一个函数里，调用方不需要感知 `AudioBufferSourceNode` 这一层。
 *
 * 循环用 Web Audio 原生的 `loop`/`loopStart`/`loopEnd`（而不是监听 `ended` 事件手动重启）：
 * `loopEnd` 缺省是 buffer 末尾，`loopStart` 设成预览起点——播到结尾后原生跳回 `loopStart`，
 * 与官方"Looping=true, RestartPoint=previewTime"语义一致，且没有原生循环与手动重启之间那一帧的
 * 静音缝隙。
 */
export class PreviewPlayer {
  #currentSource: AudioBufferSourceNode | null = null
  /** 每次 `play()` 递增一次——`decodeAudioData` 是异步的，选歌页快速切换选中项时（键盘滚动）
   *  会有多个 `play()` 调用同时在飞，解码慢的那个不该在解码完成后覆盖后来者已经开始播放的那个。
   *  解码完成时比较自己持有的 generation 是否还是最新，不是就直接丢弃解出来的 buffer，不播放。 */
  #generation = 0

  /** 播放 `audioBytes` 里的曲目，从 `previewStartMs(previewTime, lengthMs)` 算出的位置开始，
   *  循环到曲目末尾后跳回同一个位置。自动停止上一路在播的预览。解码失败时静默返回
   *  （预览播放失败不该是一个用户可见的错误——跟星级算不出退回 0 同一个"缺省降级"约定，
   *  见 `beatmap/osz.ts` 对 `StarRatingCalculator` 的文档）。 */
  async play(audioBytes: Uint8Array, previewTime: number, lengthMs: number): Promise<void> {
    this.stop()
    const generation = ++this.#generation

    const context = audioManager.context
    void audioManager.resume()

    // `decodeAudioData` 会中和（detach）传入的 `ArrayBuffer`——若 `audioBytes` 是从更大的归档
    // buffer 上切出来的视图，必须先拷贝一份，否则会连带废掉调用方后续可能还要用到的那份底层内存。
    const copy = audioBytes.slice().buffer
    let buffer: AudioBuffer
    try {
      buffer = await context.decodeAudioData(copy)
    } catch {
      return
    }
    if (generation !== this.#generation) return // 已经被更晚的一次 play() 取代，丢弃解码结果

    const startMs = previewStartMs(previewTime, lengthMs || buffer.duration * 1000)
    const startSeconds = startMs / 1000

    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.loopStart = startSeconds
    source.loopEnd = buffer.duration
    source.connect(audioManager.musicGain)
    source.start(0, startSeconds)

    this.#currentSource = source
  }

  /** 停止当前在播的一路预览（如果有）。多次调用/没有在播时都是安全的空操作。
   *
   *  必须让正在飞的 `decodeAudioData()` 失效，不只是掐掉已经连上总线的那个源：`play()` 递增
   *  generation 是在**发起**解码的时候，`stop()` 如果不再递增一次，一次「点开始游玩」→
   *  `previewPlayer.stop()` → 切到 `Gameplay` 卸载 `SongSelect`（`onDestroy` 又调一次 `stop()`）
   *  之后，早先那次选中难度时发起的解码仍然可能在这之后才 resolve——它持有的 generation 仍然
   *  等于"当时的最新值"，`play()` 内部的护栏检查不出"世界已经变了"，于是解码完成后照常
   *  `start()`/`connect(musicGain)`，把预览音源接回一条此刻已经没有任何东西会再调用它的
   *  `stop()` 的总线上，叠在正式游玩音轨上再也停不掉。这里的 `++` 让那次迟到的 `play()`
   *  在 `generation !== this.#generation` 处自己丢弃解码结果，不触达 `start()`。 */
  stop(): void {
    this.#generation++
    const source = this.#currentSource
    this.#currentSource = null
    if (!source) return
    try {
      source.stop()
    } catch {
      // 已经自然播完/被浏览器提前回收时 stop() 可能抛，忽略——目标状态（"没有在播的源"）已达成。
    }
    source.disconnect()
  }
}

/** 全选歌页共享的单例——与 `audioManager` 同一个"全站只应该有一个"的约定。 */
export const previewPlayer = new PreviewPlayer()
