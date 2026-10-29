// 36c 2a：渲染器单测共用的夹具（只被 `*.test.mts` 引用，产品代码不引用）。
// 全部是内存里手搭的最小数据，不读文件、不碰浏览器。

import { BufferImageSource, Texture } from 'pixi.js'
import type { Command, CommandGroup, Storyboard, StoryboardElement, StoryboardLayer, StoryboardOrigin, StoryboardSprite, StoryboardVideo, Vec2, Colour } from '../../storyboard/types.ts'
import type { StoryboardVideoHost, VideoElementLike } from './storyboardVideoEntity.ts'

export function cmd<T>(startTime: number, endTime: number, startValue: T, endValue: T, easing = 0): Command<T> {
  return { easing, startTime, endTime, startValue, endValue }
}

export function emptyGroup(): CommandGroup {
  return { x: [], y: [], scale: [], vectorScale: [], rotation: [], colour: [], alpha: [], additive: [], flipH: [], flipV: [] }
}

export interface SpriteSpec {
  layer?: string
  kind?: 'sprite' | 'animation'
  origin?: StoryboardOrigin
  path?: string
  at?: Vec2
  commands?: Partial<CommandGroup>
  frameCount?: number
  frameDelayMs?: number
  loopType?: 'LoopForever' | 'LoopOnce'
}

export function makeSprite(spec: SpriteSpec = {}): StoryboardSprite {
  return {
    kind: spec.kind ?? 'sprite',
    layer: spec.layer ?? 'Foreground',
    origin: spec.origin ?? 'Centre',
    path: spec.path ?? 'sb/a.png',
    initialPosition: spec.at ?? { x: 320, y: 240 },
    commands: { ...emptyGroup(), ...(spec.commands ?? {}) },
    loops: [],
    frameCount: spec.frameCount ?? 1,
    frameDelayMs: spec.frameDelayMs ?? 0,
    loopType: spec.loopType ?? 'LoopForever',
  }
}

/** 官方 `Storyboard()` 构造函数里写死的深度（`Storyboard.cs:66-72`）。 */
export const DEFAULT_DEPTHS: Readonly<Record<string, number>> = {
  Video: 4,
  Background: 3,
  Fail: 2,
  Pass: 1,
  Foreground: 0,
  Overlay: -1_000_000,
}

export function makeLayer(name: string, elements: StoryboardElement[], extra: Partial<Pick<StoryboardLayer, 'depth' | 'visibleWhenPassing' | 'visibleWhenFailing'>> = {}): StoryboardLayer {
  return {
    name,
    depth: extra.depth ?? DEFAULT_DEPTHS[name] ?? 0,
    visibleWhenPassing: extra.visibleWhenPassing ?? name !== 'Fail',
    visibleWhenFailing: extra.visibleWhenFailing ?? name !== 'Pass',
    elements,
  }
}

export function makeStoryboard(layers: StoryboardLayer[], widescreen = false): Storyboard {
  const primaryVideo = layers.find((l) => l.name === 'Video')?.elements.find((e): e is StoryboardVideo => e.kind === 'video') ?? null
  return { layers, useSkinSprites: false, widescreenStoryboard: widescreen, latestEventTime: null, earliestEventTime: null, primaryVideo }
}

/** 一个不依赖任何 GPU / DOM 的纹理（RGBA 缓冲）。 */
export function makeTexture(width = 64, height = 32): Texture {
  const source = new BufferImageSource({ resource: new Uint8Array(width * height * 4), width, height, format: 'rgba8unorm' })
  return new Texture({ source })
}

export const WHITE: Colour = { r: 255, g: 255, b: 255 }

// ---------------------------------------------------------------------------
// 37b 段 B：视频夹具。`<video>`、blob URL、纹理都是假的（node 里没有媒体元素），按 `StoryboardVideoHost` 注入。
// ---------------------------------------------------------------------------

export interface VideoSpec {
  startTime?: number
  path?: string
  commands?: Partial<CommandGroup>
}

export function makeVideoElement(spec: VideoSpec = {}): StoryboardVideo {
  return { kind: 'video', startTime: spec.startTime ?? 0, path: spec.path ?? 'bg/video.mp4', commands: { ...emptyGroup(), ...(spec.commands ?? {}) }, loops: [] }
}

/** 假的 `<video>`：只记录调用与顺序，状态由测试直接改。`log` 与宿主共用，所以能断言跨对象的调用顺序。 */
export class FakeVideo implements VideoElementLike {
  muted = false
  playsInline = false
  preload = ''
  loop = false
  playbackRate = 1
  paused = true
  ended = false
  readyState = 0
  duration = Number.NaN
  videoWidth = 0
  videoHeight = 0
  playCalls = 0
  pauseCalls = 0
  /** `play()` 的结果：'resolve'，或以哪个名字的错误拒绝。 */
  playResult: 'resolve' | 'NotAllowedError' | 'AbortError' = 'resolve'
  /** 每次对 `currentTime` 的赋值（seek）。 */
  readonly seeks: number[] = []
  readonly listeners = new Map<string, Set<() => void>>()
  /** 宿主挂上：元数据到了，把纹理 resize 成视频的像素尺寸（真 VideoSource 在就绪事件里做同一件事）。 */
  onResize: ((width: number, height: number) => void) | null = null
  #src = ''
  #currentTime = 0

  readonly log: string[]

  constructor(log: string[]) {
    this.log = log
  }

  get src(): string {
    return this.#src
  }
  set src(value: string) {
    this.#src = value
    this.log.push(`src=${value}`)
  }
  get currentTime(): number {
    return this.#currentTime
  }
  set currentTime(value: number) {
    this.#currentTime = value
    this.seeks.push(value)
  }

  play(): Promise<void> {
    this.playCalls++
    this.paused = false
    this.log.push('play')
    return this.playResult === 'resolve' ? Promise.resolve() : Promise.reject(Object.assign(new Error(this.playResult), { name: this.playResult }))
  }
  pause(): void {
    this.pauseCalls++
    this.paused = true
    this.log.push('pause')
  }
  load(): void {
    this.log.push('load')
  }
  removeAttribute(name: string): void {
    this.log.push(`removeAttribute:${name}`)
    if (name === 'src') this.#src = ''
  }
  addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type)
    if (!set) this.listeners.set(type, (set = new Set()))
    set.add(listener)
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener)
  }
  /** 触发事件：只调用此刻还挂着的监听。 */
  fire(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener()
  }
  /** 元数据读到：时长（秒）、像素尺寸，`readyState` 缺省 4（HAVE_ENOUGH_DATA）。 */
  loadMetadata(duration: number, width: number, height: number, readyState = 4): void {
    this.duration = duration
    this.videoWidth = width
    this.videoHeight = height
    this.readyState = readyState
    this.onResize?.(width, height)
  }
}

export interface FakeVideoHost extends StoryboardVideoHost {
  /** 按发生顺序记录的调用：`<video>` 的 play、pause、removeAttribute:src、load、src=…，宿主的 createObjectUrl、revoke:…、texture.destroy。 */
  readonly log: string[]
  readonly videos: FakeVideo[]
  readonly urls: string[]
  readonly revoked: string[]
  readonly blobs: Blob[]
  readonly textures: Texture[]
}

/** 造一个假宿主。纹理大小在 `createTexture` 时按 `<video>` 的像素尺寸造（元数据没到时是 1×1），与真 `VideoSource` 的「就绪后才 resize」同序。 */
export function makeVideoHost(): FakeVideoHost {
  const log: string[] = []
  const videos: FakeVideo[] = []
  const urls: string[] = []
  const revoked: string[] = []
  const blobs: Blob[] = []
  const textures: Texture[] = []
  return {
    log,
    videos,
    urls,
    revoked,
    blobs,
    textures,
    createVideo() {
      const video = new FakeVideo(log)
      videos.push(video)
      return video
    },
    createObjectUrl(blob) {
      const url = `blob:fake-${urls.length + 1}`
      urls.push(url)
      blobs.push(blob)
      log.push(`createObjectUrl:${url}`)
      return url
    },
    revokeObjectUrl(url) {
      revoked.push(url)
      log.push(`revoke:${url}`)
    },
    createTexture(video) {
      const texture = makeTexture(Math.max(1, video.videoWidth), Math.max(1, video.videoHeight))
      const destroy = texture.destroy.bind(texture)
      texture.destroy = (...args: Parameters<Texture['destroy']>) => {
        log.push('texture.destroy')
        destroy(...args)
      }
      ;(video as FakeVideo).onResize = (w, h) => {
        texture.source.resize(w, h)
      }
      textures.push(texture)
      return texture
    },
  }
}
