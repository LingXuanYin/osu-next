// 37b 段 B：故事板视频实体——一个 `<video>` 经 Pixi `VideoSource` 画成精灵，挂在 `StoryboardStage` 的视频槽下。
// 规则表（每条带官方 file:line）：`37b-evidence/segB/rules.txt`。
//
// 官方（pinned-b11b274d）：`DrawableStoryboardVideo.cs`。视频的位置、尺寸、不透明度是 `storyboardVideo.ts` 里的纯函数；
// 这里管剩下的：元素的创建与撤销、播放位置与速率（D1-D7）、失败回退（E1-E5）。
//
// 契约：
//   - 视频应在的时刻 = 音轨时刻 − 视频起点（夹在 [0, 时长]，`videoTimeSecondsFor`）；元素与它的偏差超过 0.3 s 才 seek（`videoNeedsResync`，
//     本仓的选择，不来自官方——官方 `Video.cs:75` 是 2500 ms，帧总是跟着播放位置走；浏览器的元素用自己的时钟，所以要门槛）。
//   - 起点之前、放完之后、暂停时都不播（`videoShouldPlay`）；不循环；静音；播放速率 = 调用方给的游玩速率。
//   - 失败（`error` 事件、`play()` 被拒）：撤销，不再尝试，不 `console.error`，静态背景照常。
//   - 撤销顺序与 `src/shell/jukebox.ts:440-480` 相同：`pause()` → `removeAttribute('src')` → `load()` → `revokeObjectURL()`，URL 撤销在最后
//     （撤销 URL 时还有排队中的取流会报 `net::ERR_FILE_NOT_FOUND`，见那里的注释）。
//
// 不碰 `document` / `URL`：创建 `<video>`、blob URL、纹理都经可注入的 `StoryboardVideoHost`，缺省实现（`defaultVideoHost`）才用它们，
// 所以 node 单测可以用假 `<video>`、假纹理驱动。

import { Sprite, Texture, VideoSource, type Container } from 'pixi.js'
import { compileCommandGroup, createElementStateBuffer, evaluateElementInto, type CompiledCommandGroup } from '../../storyboard/evaluate.ts'
import type { StoryboardVideo } from '../../storyboard/types.ts'
import { videoNeedsResync, videoShouldPlay, videoTimeSecondsFor } from '../../screens/background/backgroundVisuals.ts'
import { colourToTint, VISIBILITY_CUTOFF, type MaskRect } from './math.ts'
import { createVideoAlphaPlan, placeVideo, videoAlphaAt, type VideoAlphaPlan } from './storyboardVideo.ts'

/** 实体用到的 `HTMLVideoElement` 的子集（假 `<video>` 只需实现这些）。 */
export interface VideoElementLike {
  muted: boolean
  playsInline: boolean
  preload: string
  loop: boolean
  src: string
  currentTime: number
  playbackRate: number
  readonly paused: boolean
  readonly ended: boolean
  readonly readyState: number
  readonly duration: number
  readonly videoWidth: number
  readonly videoHeight: number
  play(): Promise<void>
  pause(): void
  load(): void
  removeAttribute(name: string): void
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export interface StoryboardVideoHost {
  createVideo(): VideoElementLike
  createObjectUrl(blob: Blob): string
  revokeObjectUrl(url: string): void
  /** 把 `<video>` 变成可画的纹理。缺省实现是 Pixi 的 `VideoSource`。销毁纹理即销毁它的 source。 */
  createTexture(video: VideoElementLike): Texture
}

const noop = (): void => {}

/** 缺省宿主：浏览器的 `document`、`URL` 与 Pixi `VideoSource`。只在浏览器里用。 */
export function defaultVideoHost(): StoryboardVideoHost {
  return {
    createVideo: () => document.createElement('video'),
    createObjectUrl: (blob) => URL.createObjectURL(blob),
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
    createTexture: (video) => {
      // autoPlay 关掉：播放由我们控制（`VideoSource` 缺省会在就绪后自己 `play()`）。
      // autoLoad 关掉：构造函数里的 `void this.load()` 在出错时会产生没人接的 promise 拒绝；我们自己调用并接住。
      const source = new VideoSource({ resource: video as HTMLVideoElement, autoPlay: false, autoLoad: false })
      source.load().catch(noop)
      return new Texture({ source })
    },
  }
}

export interface StoryboardVideoOptions {
  /** 视频文件的字节或 `Blob`。 */
  source: Uint8Array | Blob
  mime: string
  /** 缺省 `defaultVideoHost()`。 */
  host?: StoryboardVideoHost
}

/** 调用方每帧给的播放状态：`playing` 是音轨有没有在走（暂停时为假），`rate` 是游玩速率。 */
export interface StoryboardPlayback {
  playing: boolean
  rate: number
}

export const DEFAULT_PLAYBACK: StoryboardPlayback = { playing: true, rate: 1 }

export interface StoryboardVideoState {
  path: string
  /** 这条 Video 事件的起点（毫秒，原始整数偏移）：同一份谱面可以有多条，状态读数靠它区分。 */
  startMs: number
  /** `play()` 是否至少调用过一次。 */
  started: boolean
  /** 重新对齐（seek）的累计次数：偏差超过 0.3 s 才算一次。播放速率不对时它会随时间一直涨。 */
  seekCount: number
  /** 元素的 `currentTime`（秒）。 */
  currentS: number
  /** 视频这一帧应在的时刻（秒）。 */
  targetS: number
  /** 元素读回来的 `playbackRate`。 */
  playbackRate: number
  /** 这一帧的不透明度（淡入淡出 + Alpha 命令）。 */
  alpha: number
  readyState: number
  ended: boolean
  errored: boolean
  /** blob URL 是否已撤销。 */
  revoked: boolean
}

const ZERO = { x: 0, y: 0 } as const
/** `HTMLMediaElement.HAVE_METADATA` / `HAVE_CURRENT_DATA`。 */
const HAVE_METADATA = 1
const HAVE_CURRENT_DATA = 2

export class StoryboardVideoEntity {
  readonly #host: StoryboardVideoHost
  readonly #path: string
  readonly #startMs: number
  readonly #compiled: CompiledCommandGroup
  readonly #hasScale: boolean
  readonly #buf = createElementStateBuffer()
  readonly #onError = (): void => this.#fail()
  #video: VideoElementLike | null = null
  #url: string | null = null
  #texture: Texture | null = null
  #sprite: Sprite | null = null
  #slot: Container | null
  #plan: VideoAlphaPlan | null = null
  #planDurationMs = Number.NaN
  #started = false
  #seekCount = 0
  #errored = false
  #revoked = false
  #released = false
  #targetS = 0
  #alpha = 0
  #shown = false

  constructor(args: { video: StoryboardVideo; options: StoryboardVideoOptions; slot: Container }) {
    this.#host = args.options.host ?? defaultVideoHost()
    this.#path = args.video.path
    this.#startMs = args.video.startTime
    this.#compiled = compileCommandGroup(args.video.commands, args.video.loops)
    this.#hasScale = args.video.commands.scale.length > 0
    this.#slot = args.slot
    try {
      const { source, mime } = args.options
      const blob = source instanceof Blob ? (source.type === mime ? source : source.slice(0, source.size, mime)) : new Blob([source as BlobPart], { type: mime })
      this.#url = this.#host.createObjectUrl(blob)
      const video = this.#host.createVideo()
      this.#video = video
      video.muted = true
      video.playsInline = true
      video.preload = 'auto'
      video.loop = false
      video.addEventListener('error', this.#onError)
      video.src = this.#url
      this.#texture = this.#host.createTexture(video)
      const sprite = new Sprite(this.#texture)
      sprite.label = 'sb-video'
      sprite.anchor.set(0.5)
      sprite.visible = false
      this.#sprite = sprite
      args.slot.addChild(sprite)
    } catch {
      // 环境起不了视频（没有 `<video>`、纹理创建失败）：同解码失败，静态背景照常。
      this.#fail()
    }
  }

  getState(): StoryboardVideoState {
    const v = this.#video
    return {
      path: this.#path,
      startMs: this.#startMs,
      started: this.#started,
      seekCount: this.#seekCount,
      currentS: v?.currentTime ?? 0,
      targetS: this.#targetS,
      playbackRate: v?.playbackRate ?? 1,
      alpha: this.#alpha,
      readyState: v?.readyState ?? 0,
      ended: v?.ended ?? false,
      errored: this.#errored,
      revoked: this.#revoked,
    }
  }

  /**
   * 每帧一次。`canvas` 为故事板画布矩形（视口坐标），视口为空时 `null`。
   * 返回这一帧画面相对上一帧有没有变化（视频在播且可见、可见性或不透明度变了）。
   */
  update(trackMs: number, playback: StoryboardPlayback, canvas: MaskRect | null): boolean {
    const v = this.#video
    const sprite = this.#sprite
    if (this.#released || !v || !sprite) return false

    // 元数据读到之前：时长未知，不显示，也不控制元素（设 currentTime、play 都要等元数据）。
    const durationS = v.duration
    const hasMetadata = v.readyState >= HAVE_METADATA && Number.isFinite(durationS) && durationS >= 0
    let alpha = 0
    if (hasMetadata) {
      const durationMs = durationS * 1000
      if (this.#plan === null || durationMs !== this.#planDurationMs) {
        this.#plan = createVideoAlphaPlan(this.#startMs, durationMs, this.#compiled.alpha)
        this.#planDurationMs = durationMs
      }
      alpha = videoAlphaAt(this.#plan, trackMs)
      this.#drivePlayback(v, trackMs, playback, durationS)
    }

    const previouslyShown = this.#shown
    const previousAlpha = this.#alpha
    this.#alpha = alpha
    this.#shown = this.#place(v, sprite, trackMs, alpha, canvas)
    return (this.#shown && !v.paused) || this.#shown !== previouslyShown || (this.#shown && alpha !== previousAlpha)
  }

  /** 撤销元素、blob URL、纹理与精灵。幂等。 */
  dispose(): void {
    this.#release()
  }

  #drivePlayback(v: VideoElementLike, trackMs: number, playback: StoryboardPlayback, durationS: number): void {
    const rawS = videoTimeSecondsFor(trackMs, this.#startMs)
    const targetS = Math.min(rawS, durationS)
    this.#targetS = targetS
    const rate = playback.rate
    if (Number.isFinite(rate) && rate > 0 && v.playbackRate !== rate) v.playbackRate = rate
    const seeking = videoNeedsResync(v.currentTime, targetS)
    if (seeking) {
      v.currentTime = targetS
      this.#seekCount++
    }
    // 元素自己播完（`ended`）要算：此时再 `play()` 会跳回 0 重播（见 `videoShouldPlay` 的注释）。刚 seek 过的这一帧元素的 `ended` 还是旧的，不算。
    const ended = rawS >= durationS || (!seeking && v.ended)
    if (videoShouldPlay(playback.playing, trackMs, this.#startMs, ended)) {
      if (v.paused) this.#play(v)
    } else if (!v.paused) {
      v.pause()
    }
  }

  #play(v: VideoElementLike): void {
    this.#started = true
    let pending: Promise<void> | undefined
    try {
      pending = v.play()
    } catch {
      this.#fail()
      return
    }
    // 我们自己的 `pause()` 打断未完成的 `play()` 会以 AbortError 拒绝，不是失败；其余（NotAllowedError、NotSupportedError…）是。
    pending?.catch((error: unknown) => {
      if (this.#released) return
      if ((error as { name?: string } | null)?.name === 'AbortError') return
      this.#fail()
    })
  }

  /** 摆放与显隐；返回精灵这一帧是否显示。 */
  #place(v: VideoElementLike, sprite: Sprite, trackMs: number, alpha: number, canvas: MaskRect | null): boolean {
    const texture = this.#texture
    // 纹理的尺寸要已经跟上视频（`VideoSource` 在就绪事件里才 resize，之前是占位尺寸，拉伸会闪出一块色）。
    if (
      canvas === null ||
      texture === null ||
      !(alpha > VISIBILITY_CUTOFF) ||
      v.readyState < HAVE_CURRENT_DATA ||
      !(v.videoWidth > 0) ||
      !(v.videoHeight > 0) ||
      texture.source.width !== v.videoWidth ||
      texture.source.height !== v.videoHeight
    ) {
      sprite.visible = false
      return false
    }
    const buf = this.#buf
    evaluateElementInto(buf, this.#compiled, trackMs, ZERO)
    const placement = placeVideo({ canvas, videoWidth: v.videoWidth, videoHeight: v.videoHeight, hasScaleCommand: this.#hasScale, state: buf })
    if (!placement || texture.width <= 0 || texture.height <= 0) {
      sprite.visible = false
      return false
    }
    sprite.position.set(placement.centerX, placement.centerY)
    sprite.scale.set((placement.flipX ? -1 : 1) * (placement.width / texture.width), (placement.flipY ? -1 : 1) * (placement.height / texture.height))
    sprite.angle = placement.rotation
    sprite.alpha = alpha
    sprite.tint = colourToTint(buf.colour.r, buf.colour.g, buf.colour.b)
    sprite.blendMode = buf.additive ? 'add' : 'normal'
    sprite.visible = true
    return true
  }

  #fail(): void {
    this.#errored = true
    this.#release()
  }

  #release(): void {
    if (this.#released) return
    this.#released = true
    const video = this.#video
    if (video) {
      // 先摘监听：下面的 `load()`、纹理销毁里 `VideoSource` 的 `src = ''` 都可能再触发 `error`，那不是新的失败。
      video.removeEventListener('error', this.#onError)
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
    if (this.#url !== null) {
      this.#host.revokeObjectUrl(this.#url)
      this.#url = null
      this.#revoked = true
    }
    const sprite = this.#sprite
    if (sprite) {
      this.#slot?.removeChild(sprite)
      sprite.destroy({ texture: false })
      this.#sprite = null
    }
    if (this.#texture) {
      this.#texture.destroy(true)
      this.#texture = null
    }
    this.#video = null
    this.#slot = null
    this.#shown = false
    this.#alpha = 0
  }
}
