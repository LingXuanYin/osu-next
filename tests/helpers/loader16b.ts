// 16b S2 端到端共用件：过渡屏（`PlayerLoader`）的夹具、可注入时钟、探针与导航。
//
// 时钟：产品读 `window.__owLoaderClock?.now()`（`src/screens/loader/loaderClock.ts`），缺省 `performance.now()`。
// 专门的 16b spec 装**手动时钟**（冻结在 0，用例自己推进），所以 1799 / 1800 ms 这类边界是确定的，不靠真等；
// 「真实时钟」的用例（扫频读数、音轨数）不装它。装在 `page.goto` 之前（`addInitScript`）。
//
// 探针都是**测试侧**的：包 `HTMLMediaElement.play/pause` 与 `AudioBufferSourceNode.start/stop`（数在响的音轨）、
// 包 `AudioContext.createBiquadFilter`（读滤镜的 `frequency.value`）。产品代码一个字节都不为它们改。

import { expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { buildSolidColorPng, toneWav } from './menu05b'
import { gotoSongSelect, reloadToSongSelect } from './navigation'
import { clickUnlessSelected } from './songSelect43o'
import { parseBeatmap } from '../../src/beatmap/parser.ts'
import { formatStarRating } from '../../src/screens/songSelectStarRating.ts'
import { calculateDifficulty } from '../../src/difficulty/workerClient.ts'

// ---------------------------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------------------------

export interface LoaderFixture {
  setId: number
  title: string
  artist: string
  version: string
  creator: string
  source: string
  /** `[General] EpilepsyWarning`。 */
  epilepsy: boolean
  cs: number
  ar: number
  od: number
  hp: number
  /** 唯一一条计时线的拍长（毫秒）：600 ⇒ 100 BPM。 */
  beatLengthMs: number
  /** 音频秒数。过渡屏等待 + 放行后观察都要在它之内；唯一的圆圈放在 `objectMs`。 */
  audioSeconds: number
  objectMs: number
  /** 从 `objectMs` 起每 250 ms 一个圆圈。1 个物件的星级恒为 0，分辨不出 mod 有没有改星级，所以默认放一串。 */
  objectCount: number
  /** 相邻两个圆圈的间隔（毫秒）。缺省 250；越小星级越高（视觉循环要低星与高星各一份，见 `STAR_FIXTURES`）。 */
  objectGapMs?: number
  /** 带一张纯色背景图（缩略图与背景压暗要有东西可看）。 */
  background: boolean
}

export const DEFAULT_FIXTURE: LoaderFixture = {
  setId: 916001,
  title: '16b Loader Fixture',
  artist: 'S2 Agent',
  version: 'Insane',
  creator: 'Mapper S2',
  source: 'Fixture Source',
  epilepsy: false,
  cs: 4,
  ar: 7,
  od: 5,
  hp: 5,
  beatLengthMs: 600,
  audioSeconds: 40,
  objectMs: 20_000,
  objectCount: 40,
  background: true,
}

function hitObjects(f: LoaderFixture): string {
  const lines: string[] = []
  for (let i = 0; i < f.objectCount; i++) {
    const x = i % 2 === 0 ? 128 : 384
    lines.push(`${x},192,${f.objectMs + i * (f.objectGapMs ?? 250)},1,0,0:0:0:0:`)
  }
  return lines.join(String.fromCharCode(10))
}

export function loaderOsuText(f: LoaderFixture): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: 0
EpilepsyWarning: ${f.epilepsy ? 1 : 0}

[Events]
${f.background ? '0,0,"bg.png",0,0' : '// no background'}

[Metadata]
Title:${f.title}
TitleUnicode:${f.title}
Artist:${f.artist}
ArtistUnicode:${f.artist}
Creator:${f.creator}
Version:${f.version}
Source:${f.source}
Tags:
BeatmapID:0
BeatmapSetID:${f.setId}

[Difficulty]
HPDrainRate:${f.hp}
CircleSize:${f.cs}
OverallDifficulty:${f.od}
ApproachRate:${f.ar}
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,${f.beatLengthMs},4,2,0,50,1,0

[HitObjects]
${hitObjects(f)}
`
}

export interface OszFile {
  name: string
  mimeType: string
  buffer: Buffer
}

export function loaderOsz(f: LoaderFixture): OszFile {
  const files: Record<string, Uint8Array> = {
    'audio.wav': toneWav(f.audioSeconds),
    'fixture.osu': new TextEncoder().encode(loaderOsuText(f)),
  }
  if (f.background) files['bg.png'] = buildSolidColorPng(640, 360, [60, 110, 190])
  return { name: `16b-${f.setId}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

// ---------------------------------------------------------------------------------------------
// 可注入时钟
// ---------------------------------------------------------------------------------------------

interface ManualClockState {
  t: number
}

/** `page.addInitScript`：把 `window.__owLoaderClock` 换成冻结在 `startMs` 的手动时钟（`__owLoaderClockState.t` 就是它的读数）。 */
export async function installLoaderClock(page: Page, startMs = 0): Promise<void> {
  await page.addInitScript((start: number) => {
    const state = { t: start }
    ;(window as unknown as { __owLoaderClockState: ManualClockState }).__owLoaderClockState = state
    ;(window as unknown as { __owLoaderClock: { now(): number } }).__owLoaderClock = { now: () => state.t }
  }, startMs)
}

/** 等 `frames` 个 rAF（至少这么多帧已经真的跑完）。 */
export async function nextFrames(page: Page, frames = 3): Promise<void> {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n
        const tick = (): void => {
          left -= 1
          if (left <= 0) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    frames,
  )
}

export function loaderRoot(page: Page): Locator {
  return page.getByTestId('player-loader')
}

/** 过渡屏自己报的「进场后毫秒」（`data-loader-t`，每帧写一次）。 */
export async function loaderElapsed(page: Page): Promise<number> {
  return Number(await loaderRoot(page).getAttribute('data-loader-t'))
}

/** 把手动时钟推到「进场后 `ms`」。进场时刻 = 当前时钟读数 - 过渡屏报的已过毫秒（时钟冻结时它恒定）。 */
export async function setLoaderElapsed(page: Page, ms: number): Promise<void> {
  const elapsedBefore = await loaderElapsed(page)
  await page.evaluate(
    ({ target, before }) => {
      const state = (window as unknown as { __owLoaderClockState: ManualClockState }).__owLoaderClockState
      const enteredAt = state.t - before
      state.t = enteredAt + target
    },
    { target: ms, before: elapsedBefore },
  )
  await nextFrames(page, 3)
}

/** 把手动时钟推进 `deltaMs`（相对此刻，不依赖进场时刻——用在放行之后、过渡屏已经不关心进场的阶段）。 */
export async function advanceLoaderClock(page: Page, deltaMs: number): Promise<void> {
  await page.evaluate((d) => {
    const state = (window as unknown as { __owLoaderClockState: ManualClockState }).__owLoaderClockState
    state.t += d
  }, deltaMs)
  await nextFrames(page, 3)
}

export async function loaderPhase(page: Page): Promise<string | null> {
  return loaderRoot(page).getAttribute('data-loader-phase')
}

/**
 * 真实时钟下 `released` 只持续约 300 ms（放行到过渡屏卸载），Playwright 的 `toHaveAttribute` 轮询间隔（100/250/500/1000 ms）
 * 会漏掉它（16b2 最终复跑实测一次漏过）。这里在页内用 MutationObserver 把出现过的相位记下来，之后等卸载、再读「见过哪些相位」。
 */
export async function watchLoaderPhases(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __owPhasesSeen?: string[] }
    w.__owPhasesSeen = []
    const scan = (): void => {
      const phase = document.querySelector('[data-testid="player-loader"]')?.getAttribute('data-loader-phase')
      if (phase && !w.__owPhasesSeen!.includes(phase)) w.__owPhasesSeen!.push(phase)
    }
    scan()
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-loader-phase'] })
  })
}

export async function seenLoaderPhases(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __owPhasesSeen?: string[] }).__owPhasesSeen ?? [])
}

/** 等 `Gameplay` 装配完成（过渡屏上的 `data-loader-assembled`）。装配是真实耗时，不受手动时钟影响。 */
export async function waitForAssembled(page: Page, timeoutMs = 30_000): Promise<void> {
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-assembled', 'true', { timeout: timeoutMs })
}

/** 手动时钟下：推到 700 ms（进场缩放走完 ⇒ 挂 `Gameplay`），等它装配完成。返回时过渡屏还在 `waiting`，时钟停在 700 ms。 */
export async function advanceToAssembled(page: Page): Promise<void> {
  await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
  await setLoaderElapsed(page, 700)
  await waitForAssembled(page)
}

/**
 * 手动时钟下走一遍正常放行：先推到首次就绪检查（`pushDelayMs`，无卡 1800），进入去抖；再推 500 ms 放行。
 * 不能从 700 直接跳到 2300：状态机在第一次看到「已就绪」的那一帧才记下去抖起点，直接跳只会进入去抖、还没放行（官方 `:702-734`）。
 * 前置：`advanceToAssembled` 之后。返回时相位是 `released`。
 */
export async function advanceToRelease(page: Page, pushDelayMs = 1800): Promise<void> {
  await setLoaderElapsed(page, pushDelayMs)
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'debouncing')
  await setLoaderElapsed(page, pushDelayMs + 500)
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'released')
}

// ---------------------------------------------------------------------------------------------
// 窗口焦点桩（沿用 32b 的做法：真实 OS 焦点在无头环境里不可靠，桩 `document.hasFocus`，仍走产品真实的读取与事件路径）
// ---------------------------------------------------------------------------------------------

export async function installFocusStub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let forced = true
    Object.defineProperty(document, 'hasFocus', { value: () => forced, configurable: true })
    ;(window as unknown as { __owSetForcedFocus: (v: boolean) => void }).__owSetForcedFocus = (v: boolean) => {
      forced = v
    }
  })
}

export async function setForcedFocus(page: Page, focused: boolean): Promise<void> {
  await page.evaluate((v) => {
    ;(window as unknown as { __owSetForcedFocus: (v: boolean) => void }).__owSetForcedFocus(v)
    window.dispatchEvent(new Event(v ? 'focus' : 'blur'))
  }, focused)
}

// ---------------------------------------------------------------------------------------------
// 音轨探针：在响的音轨数（API 层的间接证据，不是「听到」）
// ---------------------------------------------------------------------------------------------

export interface TrackProbeEvent {
  /** 页面 `performance.now()`。 */
  at: number
  type: 'media-play' | 'media-pause' | 'media-ended' | 'track-start' | 'track-stop'
  id: string
  /** 该事件发生之后，正在响的音轨数。 */
  soundingAfter: number
}

export interface TrackProbeState {
  max: number
  events: TrackProbeEvent[]
}

/**
 * 装进页面（`page.addInitScript(installTrackProbe)`）：包 `HTMLMediaElement.prototype.play/pause`（只认 `blob:` 元素——点唱机的
 * 元素永远是 blob URL）与 `AudioBufferSourceNode.prototype.start/stop`（只认时长超过 5 秒的 buffer——游玩主音轨；打击音采样都很短）。
 * 在响的集合只在这些事件上变化，所以「每个事件之后的数」的最大值就是整个过程的最大值（不需要靠 rAF 采样去撞）。
 * 会被序列化进浏览器，**不能引用外部标识符**。
 */
export function installTrackProbe(): void {
  const sounding = new Set<string>()
  const state: { max: number; events: Array<{ at: number; type: string; id: string; soundingAfter: number }> } = { max: 0, events: [] }
  ;(window as unknown as { __owTrackProbe: typeof state }).__owTrackProbe = state
  const ids = new WeakMap<object, string>()
  let counter = 0
  const idOf = (prefix: string, target: object): string => {
    let id = ids.get(target)
    if (!id) {
      counter += 1
      id = `${prefix}${counter}`
      ids.set(target, id)
    }
    return id
  }
  const note = (type: string, id: string): void => {
    state.max = Math.max(state.max, sounding.size)
    state.events.push({ at: performance.now(), type, id, soundingAfter: sounding.size })
  }

  const originalPlay = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement): Promise<void> {
    const result = originalPlay.call(this)
    if (this.currentSrc.startsWith('blob:') || this.src.startsWith('blob:')) {
      const id = idOf('media', this)
      sounding.add(id)
      note('media-play', id)
      this.addEventListener(
        'ended',
        () => {
          sounding.delete(id)
          note('media-ended', id)
        },
        { once: true },
      )
      // `play()` 被浏览器拒绝（自动播放策略）时并没有真的在响：从集合里摘掉，免得把「没响」当成「在响」。
      result.catch(() => {
        if (sounding.delete(id)) note('media-pause', id)
      })
    }
    return result
  }
  const originalPause = HTMLMediaElement.prototype.pause
  HTMLMediaElement.prototype.pause = function (this: HTMLMediaElement): void {
    originalPause.call(this)
    const id = ids.get(this)
    if (id && sounding.delete(id)) note('media-pause', id)
  }

  const originalStart = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['start']>): void {
    originalStart.apply(this, args)
    if (this.buffer && this.buffer.duration > 5) {
      const id = idOf('track', this)
      sounding.add(id)
      note('track-start', id)
    }
  }
  const originalStop = AudioBufferSourceNode.prototype.stop
  AudioBufferSourceNode.prototype.stop = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['stop']>): void {
    originalStop.apply(this, args)
    const id = ids.get(this)
    if (id && sounding.delete(id)) note('track-stop', id)
  }
}

export async function readTrackProbe(page: Page): Promise<TrackProbeState> {
  return page.evaluate(() => {
    const state = (window as unknown as { __owTrackProbe?: { max: number; events: unknown[] } }).__owTrackProbe
    if (!state) throw new Error('没装 installTrackProbe：要在 page.goto 之前 page.addInitScript(installTrackProbe)')
    return JSON.parse(JSON.stringify(state)) as TrackProbeState
  })
}

// ---------------------------------------------------------------------------------------------
// 滤镜探针：读两个扫频滤镜的 `frequency.value`
// ---------------------------------------------------------------------------------------------

export interface SweepReading {
  /** `frequency.value`（读的那一刻）。 */
  hz: number
  /** 创建之后、紧随其后的微任务里读到的 `frequency.value`。渲染线程此时可能已经按排程走了一两个量子，所以只能说明「不是缺省的 350」，不能当作直通值本身。 */
  initialHz: number
  /** 产品第一次给这个 `frequency.value` 赋的值（包 `AudioParam.prototype.value` 的 setter 记下来）：挂接时显式设的直通值，22049 / 1，而不是 `BiquadFilterNode` 缺省的 350。 */
  assignedHz: number
  /** 读的那一刻的 `ctx.currentTime`（秒）。 */
  ctxSec: number
  /** 创建这个节点那一刻的 `ctx.currentTime`（秒）——与 `scheduleEntry(ctx.currentTime)` 在同一个同步段里，所以就是进场曲线的起点。 */
  createdSec: number
}

export interface SweepSample {
  /** 页面 `performance.now()`。 */
  at: number
  low: SweepReading | null
  high: SweepReading | null
}

/**
 * `page.addInitScript(installBiquadProbe)`：记下每个被创建的 `BiquadFilterNode`，并提供 `window.__owReadSweep()`（读两个扫频滤镜）与
 * 一个每帧采样器（`__owSweepSamplerStart/Stop`）。过渡屏的两个滤镜靠 `Q ≈ 20·log10(0.7)` 认出（`Gameplay` 自己的失败演出滤镜是缺省 Q）。
 * 会被序列化进浏览器，不能引用外部标识符。
 */
export function installBiquadProbe(): void {
  const nodes: BiquadFilterNode[] = []
  const initial: number[] = []
  const created: number[] = []
  const samples: unknown[] = []
  let samplerHandle = 0
  const assigned = new WeakMap<object, number>()
  const valueDescriptor = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value')!
  Object.defineProperty(AudioParam.prototype, 'value', {
    ...valueDescriptor,
    set(this: AudioParam, v: number) {
      if (!assigned.has(this)) assigned.set(this, v)
      valueDescriptor.set!.call(this, v)
    },
  })
  const w = window as unknown as Record<string, unknown>
  w.__owBiquads = nodes
  w.__owBiquadInitial = initial
  w.__owBiquadCreated = created
  w.__owSweepSamples = samples

  // 可选：`window.__owFreezeAudioClockMs = N` 时，扫频那一对滤镜（`isSweepPairAt`）建好之后的 N 毫秒（页面 `performance.now()`，从开窗口那一刻算）里
  // `ctx.currentTime` 读数停在那个低通建出来时的读数。模拟「刚起的 AudioContext 时钟还没前进」——加载页第一帧的 `detachSettled()` 就是在这种读数下误摘低通的
  // （16b2 实测的缺陷，真实时钟下是否复现取决于时机，所以要能钉住）。只影响 `currentTime` 的读数，不影响渲染线程。
  // 窗口开在扫频那一对上，不开在第一个滤镜上：音乐没在播时进选歌页，压低音乐的低通（`jukebox.ts` 的 `duckForArrival`）先建，窗口若开在它上面，
  // 就结束在进场时，加载页扫频建立时时钟已经不再停住，16b「扫频建立时时钟停 80 ms」的前提就不成立了。
  const timeDescriptor = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime')!
  let frozen: { value: number; until: number } | null = null
  Object.defineProperty(BaseAudioContext.prototype, 'currentTime', {
    ...timeDescriptor,
    get(this: BaseAudioContext) {
      if (frozen !== null && performance.now() < frozen.until) return frozen.value
      return timeDescriptor.get!.call(this) as number
    },
  })

  // 只认扫频链的一对：低通紧跟一个高通，两者都是扫频 Q（`trackFilters.ts` 的 `attach()` 先建低通、紧接着建高通）。
  // 音乐 duck 的低通也是这个 Q，但它后面不跟高通；音乐没在播时进选歌页就会建它（`jukebox.ts` 的 `duckForArrival`），
  // 所以只按类型取第一个会拿到它。`read()`（认滤镜）与冻结窗口的开启都用这一个判断，不各写一份。
  const sweepQ = 20 * Math.log10(0.7)
  const isSweepPairAt = (i: number): boolean => {
    const isSweep = (node: BiquadFilterNode, type: string): boolean => node.type === type && Math.abs(node.Q.value - sweepQ) < 1e-3
    return i >= 0 && i + 1 < nodes.length && isSweep(nodes[i]!, 'lowpass') && isSweep(nodes[i + 1]!, 'highpass')
  }

  const original = BaseAudioContext.prototype.createBiquadFilter
  BaseAudioContext.prototype.createBiquadFilter = function (this: BaseAudioContext): BiquadFilterNode {
    const node = original.call(this)
    const index = nodes.length
    nodes.push(node)
    initial.push(Number.NaN)
    created.push(this.currentTime)
    // 创建它的那一段同步代码（挂接、设直通值、排程、设类型与 Q）跑完之后再读：此时渲染线程还没有处理过排程，
    // `value` 读到的就是代码显式设下的值。类型与 Q 也是在这段同步代码里才设的，所以扫频那一对的判断放在微任务里。
    queueMicrotask(() => {
      initial[index] = node.frequency.value
      const freezeMs = (window as unknown as { __owFreezeAudioClockMs?: number }).__owFreezeAudioClockMs ?? 0
      // 只开一次（`frozen === null`）。冻结值取那个低通建出来时记下的读数，截止时刻从开窗口那一刻算。
      if (frozen === null && freezeMs > 0 && isSweepPairAt(index - 1)) {
        frozen = { value: created[index - 1]!, until: performance.now() + freezeMs }
        // 28b-2 E10：窗口跟着哪个节点开的（低通的创建序号 `lowIndex`、开窗口那一刻页面里已建的滤镜个数 `nodesAtOpen`）与开窗口的页面时刻 `openedAtMs`（只用来挑采样）。
        // 测试按序号与事件先后判断它开在扫频那一对上、不开在更早建出来的 duck 低通上，不比较墙钟间隔。
        ;(window as unknown as Record<string, unknown>).__owFreezeWindow = { openedAtMs: performance.now(), lowIndex: index - 1, nodesAtOpen: nodes.length, value: frozen.value, ms: freezeMs }
      }
    })
    return node
  }

  // 读的是最近创建的那一对：挂接时先建低通、再建高通（`trackFilters.ts` 的 attach），所以从后往前找到的第一对属于最近一条链。
  // 同一页面里重开一次（D389-a 的重试）时，旧链的节点还在数组里，从前往后找会读到旧的那一对；扫频那一对的判断仍用 `isSweepPairAt`（28b-2）。
  const read = (): { low: unknown; high: unknown } => {
    const pick = (type: string): unknown => {
      for (let i = nodes.length - 2; i >= 0; i--) {
        if (!isSweepPairAt(i)) continue
        const index = type === 'lowpass' ? i : i + 1
        const node = nodes[index]!
        return { hz: node.frequency.value, initialHz: initial[index]!, assignedHz: assigned.get(node.frequency) ?? Number.NaN, ctxSec: node.context.currentTime, createdSec: created[index]! }
      }
      return null
    }
    return { low: pick('lowpass'), high: pick('highpass') }
  }
  w.__owReadSweep = read
  w.__owSweepSamplerStart = (): void => {
    samples.length = 0
    const tick = (): void => {
      samples.push({ at: performance.now(), ...read() })
      samplerHandle = requestAnimationFrame(tick)
    }
    samplerHandle = requestAnimationFrame(tick)
  }
  w.__owSweepSamplerStop = (): void => cancelAnimationFrame(samplerHandle)
}

/** 过渡屏的两个扫频滤镜此刻的读数；还没创建时对应项为 null。 */
export async function readSweepFilters(page: Page): Promise<{ low: SweepReading | null; high: SweepReading | null }> {
  return page.evaluate(() => {
    const read = (window as unknown as { __owReadSweep?: () => { low: SweepReading | null; high: SweepReading | null } }).__owReadSweep
    if (!read) throw new Error('没装 installBiquadProbe')
    return read()
  })
}

/** 开始每帧采样（`rAF`）。`stopSweepSampler` 之前一直写进 `window.__owSweepSamples`。 */
export async function startSweepSampler(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owSweepSamplerStart: () => void }).__owSweepSamplerStart())
}

export async function stopSweepSampler(page: Page): Promise<SweepSample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __owSweepSamplerStop: () => void; __owSweepSamples: SweepSample[] }
    w.__owSweepSamplerStop()
    return JSON.parse(JSON.stringify(w.__owSweepSamples)) as SweepSample[]
  })
}

export async function sweepAttached(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __owLoaderFilterAttached?: () => boolean }).__owLoaderFilterAttached?.() === true)
}

// ---------------------------------------------------------------------------------------------
// 导航
// ---------------------------------------------------------------------------------------------

/** 进选歌页、导入夹具；返回时难度行可见（导入后唯一的一首被自动选中）。 */
export async function openLibraryWith(page: Page, osz: OszFile): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(osz)
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
}

/** 点选中的难度行开局。不等游玩屏——调用方等 `player-loader`。 */
export async function startFromSelect(page: Page): Promise<void> {
  await page.getByTestId('start-difficulty').first().click()
}

/**
 * 往本地成绩库写一条成绩与它的回放（形状与 `src/scores/scoreStore.ts` 一致，做法照 `tests/43i-songselect-mod-star-rating.spec.ts`
 * 的 `seedModScores`：跳过「真的打一局」这个与过渡屏无关的前置条件）。回放是空帧——过渡屏不读帧，`Gameplay` 照常装配。
 */
export async function seedReplayScore(page: Page, mods: readonly string[]): Promise<void> {
  const meta = await page.evaluate(async () => {
    return new Promise<{ title: string; artist: string; version: string; beatmapMd5: string } | null>((resolve) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => {
        const tx = req.result.transaction('meta', 'readonly')
        tx.objectStore('meta').getAll().onsuccess = (event) => {
          const sets = (event.target as IDBRequest).result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string }> }>
          resolve(sets[0]?.sets[0] ?? null)
        }
      }
      req.onerror = () => resolve(null)
    })
  })
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, mods }) => {
      function openWithStore(dbName: string, storeName: string): Promise<IDBDatabase> {
        return new Promise((resolve, reject) => {
          const req = indexedDB.open(dbName, 1)
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName)
          }
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      }
      function putKv(db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> {
        return new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      }
      const recordsDb = await openWithStore('osu-web-scores', 'records')
      const replaysDb = await openWithStore('osu-web-scores-replays', 'replays')
      const record = { id: 'seed-replay', beatmapMd5: meta.beatmapMd5, mode: 'osu', title: meta.title, artist: meta.artist, version: meta.version, accuracy: 0.95, highestCombo: 100, rank: 3, mods: [...mods], totalScore: 900_000, playedAt: Date.parse('2026-02-01') }
      await putKv(recordsDb, 'records', record.id, record)
      await putKv(replaysDb, 'replays', record.id, { formatVersion: 1, mode: 'osu', mods: [...mods], frames: [] })
    },
    { meta, mods },
  )
}

/** 选歌页上点排行榜里的那条成绩（重看入口）。前置：`seedReplayScore` 之后已刷新回选歌页并选中了那首。 */
export async function startReplayFromRanking(page: Page): Promise<void> {
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20_000 })
  await page.getByTestId('score-row').first().click()
  // 30 号票：点卡片先进成绩详情页（官方 `PresentScore`），回放从详情页的「回放」进。
  await page.getByTestId('results-replay').click()
}

/** 刷新回选歌页并选中唯一一首（刷新后唯一的一行已被恢复为选中，再点它 = 开局，所以用 `clickUnlessSelected`）。 */
export async function reloadAndSelectFirst(page: Page): Promise<void> {
  await reloadToSongSelect(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
}

// ---------------------------------------------------------------------------------------------
// 期望值（Node 侧用同一夹具独立算，绝对值）
// ---------------------------------------------------------------------------------------------

export interface ExpectedDisplay {
  /** 星级的显示文字（`formatStarRating`，不带 ★）。 */
  stars: string
  /** 星级的原始数值（取色用）。 */
  starValue: number
}

/**
 * 夹具在 `mods` 下过渡屏该显示的星级：走难度计算器（Node 里就地算，与浏览器里 worker 同一份代码）。
 */
export async function expectedDisplay(f: LoaderFixture, mods: readonly string[]): Promise<ExpectedDisplay> {
  const beatmap = parseBeatmap(loaderOsuText(f), { onWarning: () => {} })
  const attributes = await calculateDifficulty(beatmap, 'osu', [...mods])
  return {
    // 16b 修复轮：星级改成官方的胶囊（`StarRatingDisplay`），星形是图标，数字单独一个元素（`loader-stars-value`），所以期望值只剩数字。
    stars: formatStarRating(attributes.starRating),
    starValue: attributes.starRating,
  }
}

// ---------------------------------------------------------------------------------------------
// 16b 修复轮 A1：全局页脚返回钮——与选歌页的 `.ss-footer-back` 逐像素对齐
// ---------------------------------------------------------------------------------------------

/** 元素在某次点击之前的包围盒（CSS px）。 */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('包围盒为空（元素不可见）')
  return box
}

/**
 * 在选歌页读页脚返回钮的包围盒，再点「开始」读过渡屏上那个返回钮的包围盒，两者逐项比较（容差 `tolerancePx`）。
 * 官方从选歌页进过渡屏时页脚不动（`SoloSongSelect.cs:181-189` 的 `ShowFooter => !QuickRestart`），所以两个位置必须相同。
 * 返回两个盒子，失败时把差值与两边盒子一起写进断言消息。
 */
export async function expectFooterBackAligned(page: Page, tolerancePx = 1): Promise<{ songSelect: Box; loader: Box }> {
  // 120 / B-03：选歌页进场时页脚 500 ms OutQuint 上移 75 单位（官方 `ScreenFooter.cs:169-175` PopIn）。先等返回钮自己与祖先上的有限动画走完再读，
  // 否则读到的是滑入尾段（远端 c-ux-select-aff2-0：差 0.22 px）。
  await page.getByTestId('footer-back').evaluate(async (el) => {
    const finite: Animation[] = []
    for (let e: Element | null = el; e; e = e.parentElement) {
      for (const a of e.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) finite.push(a)
    }
    await Promise.all(finite.map((a) => a.finished.catch(() => undefined)))
  })
  const select = await boxOf(page.getByTestId('footer-back'))
  await startFromSelect(page)
  const loader = await boxOf(page.getByTestId('loader-back'))
  const diffs = {
    x: Math.abs(select.x - loader.x),
    y: Math.abs(select.y - loader.y),
    width: Math.abs(select.width - loader.width),
    height: Math.abs(select.height - loader.height),
  }
  for (const [key, value] of Object.entries(diffs)) {
    expect(value, `返回钮的 ${key} 与选歌页不一致（选歌页 ${JSON.stringify(select)}，过渡屏 ${JSON.stringify(loader)}）`).toBeLessThanOrEqual(tolerancePx)
  }
  return { songSelect: select, loader }
}

/** 过渡屏上返回钮的可见文字（与选歌页同一文案「返回」；箭头是图标，不进文字）。 */
export async function loaderBackLabel(page: Page): Promise<string> {
  return (await page.getByTestId('loader-back').textContent())?.trim() ?? ''
}

// ---------------------------------------------------------------------------------------------
// 16b 修复轮 A2：星级胶囊的底色与字色（与选歌页 `.ss-star-pill` 同一套取色）
// ---------------------------------------------------------------------------------------------

export interface PillStyle {
  /** 计算后的背景色原文（`color-mix(in srgb-linear, …)` 会序列化成 `color(srgb-linear …)`）。 */
  raw: string
  /** sRGB 0–255 通道。 */
  rgb: [number, number, number]
  /** 计算后的文字色。 */
  color: string
  /** `data-star-band`（`starTextBand` 的结果）。 */
  band: string | null
  /** `loader-stars-value` 的文字。 */
  text: string
  /** 胶囊与数字的几何（px）。 */
  box: Box
  valueBox: Box
  /** 计算后的不透明度。 */
  opacity: number
}

/** 读过渡屏星级胶囊的计算后颜色与几何。 */
export async function readStarPill(page: Page): Promise<PillStyle> {
  const pill = page.getByTestId('loader-stars')
  await expect(pill).toBeVisible({ timeout: 30_000 })
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-testid="loader-stars"]')!
    const value = document.querySelector<HTMLElement>('[data-testid="loader-stars-value"]')!
    const cs = getComputedStyle(el)
    const raw = cs.backgroundColor
    const nums = (raw.match(/-?[0-9.]+(?:e-?[0-9]+)?/g) ?? []).map(Number)
    const enc = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
    let m: number[]
    if (raw.startsWith('color(srgb-linear')) m = nums.slice(0, 3).map((c) => enc(c) * 255)
    else if (raw.startsWith('color(srgb')) m = nums.slice(0, 3).map((c) => c * 255)
    else m = nums.slice(0, 3)
    const rect = (e: Element) => {
      const r = e.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    return {
      raw,
      rgb: [m[0]!, m[1]!, m[2]!] as [number, number, number],
      color: cs.color,
      band: el.dataset.starBand ?? null,
      text: value.textContent?.trim() ?? '',
      box: rect(el),
      valueBox: rect(value),
      opacity: Number(cs.opacity),
    }
  })
}

/** `app.css` 的 13 个 `--star-i` 令牌在浏览器里解析出的 sRGB 通道（与 43o 的取法一致）。 */
export async function starTokens(page: Page): Promise<[number, number, number][]> {
  return page.evaluate(() => {
    const probe = document.createElement('span')
    document.body.appendChild(probe)
    const out: [number, number, number][] = []
    for (let i = 0; i < 13; i++) {
      probe.style.color = `var(--star-${i})`
      const m = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number)
      out.push([m[0]!, m[1]!, m[2]!])
    }
    probe.remove()
    return out
  })
}

// ---------------------------------------------------------------------------------------------
// 16b 修复轮 A3：视觉循环第 4 轮——截图前把通知清掉（通知条在 z-index 60，盖住过渡屏的页脚与卡片）
// ---------------------------------------------------------------------------------------------

/**
 * 把通知区清空：逐张点关闭钮（`notification-dismiss`），直到 `notification-item` 归零。
 * 通知条的 z-index 是 60、过渡屏是 20（`PlayerLoader.svelte` 根元素注释），所以只要有一条通知落在返回钮或卡片上，截图就看不见它们——
 * 16b2 前三轮视觉循环里返回钮一直被右上那条「导入完成」盖着，正是这个原因。导入产生的那条可能在过渡屏期间出现，所以这里等它出现再点。
 *
 * 每一轮在**点击之前**读数量 n（47h）：点击之后再读，卡片可能已经移除，读到的就是减过的数，再减 1 当期望值就比实际少 1（清空时是 −1），于是等满 5 s 才抛错。
 * 点击后等到数量 < n。点的是进行中的进度卡时，× 是请求取消（官方 `ProgressNotification.Close`，`ProgressNotification.cs:266-281`），卡转入取消态而不移除
 * （`NotificationTray.svelte` 的 `data-state`：`ongoing` → `cancelled`），这一步同样算完成，下一轮再点（取消态再点 × 才移出）。总时限 15 s，超时报错里带当前数量。
 */
export async function dismissNotifications(page: Page): Promise<void> {
  const deadline = Date.now() + 15_000
  // 数量与第一张卡的状态在同一次页内读取里取，两者之间不会夹进别的更新。
  const snapshot = (): Promise<{ count: number; firstState: string | null }> =>
    page.evaluate(() => {
      const items = [...document.querySelectorAll('[data-testid="notification-item"]')]
      return { count: items.length, firstState: items[0]?.getAttribute('data-state') ?? null }
    })
  for (;;) {
    const before = await snapshot()
    if (before.count === 0) return
    if (Date.now() > deadline) throw new Error(`通知点不完：还剩 ${before.count} 条`)
    await page.getByTestId('notification-dismiss').first().click()
    for (;;) {
      const now = await snapshot()
      if (now.count < before.count) break
      if (before.firstState === 'ongoing' && now.firstState !== 'ongoing') break
      if (Date.now() > deadline) throw new Error(`通知点不完：点击前 ${before.count} 条，现在还剩 ${now.count} 条（第一张的状态：${before.firstState ?? '无'} → ${now.firstState ?? '无'}）`)
      await page.waitForTimeout(25)
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 16b 修复轮 A2：把难度 worker 的请求拖慢，证明胶囊先用谱面库里存下的无 mod 星级当初值（官方 `GetBindableDifficulty` 的近似初值）
// ---------------------------------------------------------------------------------------------

/**
 * 装一个页内钩子：`sessionStorage.__owDifficultyDelayMs` 大于 0 时，发给难度 worker 的**每一条**消息晚这么多毫秒再发。缺省 0（不拖）。
 * 要在导入完成之后、点「开始」之前再设值，否则导入时的星级计算也会被拖住；存在 sessionStorage，跨刷新保持。
 *
 * 256：走产品里的测试拖慢点（`workerClient.ts` 的 `postToDifficultyWorker` 问 `window.__owWorkerPostHooks.difficulty`），不再猴补丁
 * `Worker.prototype.postMessage` 按消息形状挑——协议换了形状也不会漏。拖慢点每拖一条消息记一次数（`__owDifficultyDelayHits`），
 * 断言「这一段确实被拖过」用 `expectDifficultyDelayEngaged`；设拖慢时钩子没装则 `setDifficultyDelay` 直接抛错。
 */
export async function installDifficultyDelayHook(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __owWorkerPostHooks?: { difficulty?: (message: unknown, send: () => void) => void } }
    // 消息保持原来的先后：中途把拖慢改小 / 改回 0 时，后发的消息不会越过还在拖的先发消息（`forget` 越过它前面的归档直算会让解析结果被错误地留下）。
    let lastDue = 0
    w.__owWorkerPostHooks = {
      ...w.__owWorkerPostHooks,
      difficulty: (_message, send) => {
        const delay = Number(sessionStorage.getItem('__owDifficultyDelayMs') ?? '0')
        const now = performance.now()
        const due = Math.max(now + (delay > 0 ? delay : 0), lastDue)
        lastDue = due
        if (delay > 0) sessionStorage.setItem('__owDifficultyDelayHits', String(Number(sessionStorage.getItem('__owDifficultyDelayHits') ?? '0') + 1))
        if (due <= now) send()
        else window.setTimeout(send, due - now)
      },
    }
  })
}

export async function setDifficultyDelay(page: Page, ms: number): Promise<void> {
  const installed = await page.evaluate((v) => {
    const hook = (window as unknown as { __owWorkerPostHooks?: { difficulty?: unknown } }).__owWorkerPostHooks?.difficulty
    if (typeof hook !== 'function') return false
    sessionStorage.setItem('__owDifficultyDelayMs', String(v))
    return true
  }, ms)
  if (!installed) throw new Error('难度 worker 的拖慢点没装：先调 installDifficultyDelayHook(page)（它在 addInitScript 里注入 window.__owWorkerPostHooks.difficulty）')
}

/** 到目前为止被拖慢点拖过的难度 worker 消息条数（跨刷新累计）。 */
export async function difficultyDelayHits(page: Page): Promise<number> {
  return page.evaluate(() => Number(sessionStorage.getItem('__owDifficultyDelayHits') ?? '0'))
}

/**
 * 断言「拖慢真的生效过」：设了拖慢却一条消息都没经过拖慢点，说明客户端没有走到拖慢点（接线断了、或这一段根本没发请求），
 * 此时依赖拖慢的时序断言没有意义——抛错，而不是让它静默变绿或变红。`since` 是调用方先读好的 `difficultyDelayHits`，要求在它之后又拖过至少一条。
 */
export async function expectDifficultyDelayEngaged(page: Page, since = 0): Promise<void> {
  const hits = await difficultyDelayHits(page)
  if (hits <= since) throw new Error(`难度 worker 的拖慢点没有拖过任何消息（累计 ${hits} 条，起点 ${since}）：客户端没走 __owWorkerPostHooks.difficulty，或这一段没有发出难度请求`)
}
