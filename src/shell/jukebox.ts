// 38 号票：点唱机——主菜单/选歌页浏览时的背景预览播放队列，工具栏浮层与两屏内嵌面板共用同一份
// 状态（draft `12-shell-navigation.md` §2.3：「播放/暂停/当前曲目/队列位置只存在一份，不因为切换
// 渲染视图而重新初始化或产生第二条播放」）。
//
// **为什么不直接复用 `src/screens/songSelectPreview.ts` 的 `PreviewPlayer`**：那个类用
// `AudioBufferSourceNode`（一次性解码整段 PCM），原生没有 `pause()`——`AudioBufferSourceNode.stop()`
// 之后节点报废，无法从原位置恢复，只能整段重新 `start()`。点唱机需要真正的暂停/恢复（工具栏浮层的
// 播放/暂停按钮），所以这里改用 `HTMLAudioElement`（流式解码，天然支持 pause/resume/currentTime），
// 是 `00-seams-and-gaps.md` §3.2 与本区域 draft §3 表格里"点唱机核心逻辑——照搬"这条已裁定的搬运
// 判断在技术选型上的落地：归档 `previewPlayer.svelte.ts`（`git show
// archive/2026-09-06/restart-baseline:src/audio/previewPlayer.svelte.ts`）已经用 `HTMLAudioElement`
// + `MediaElementAudioSourceNode` 接进 `audioManager.musicGain` 解决过这个问题，播放/暂停/上一首/
// 下一首/洗牌算法在这里原样复用其思路（`shuffledIndicesFor` → `buildShuffleOrder`）。**不复用的
// 部分**：归档版本用 `.svelte.ts` + `$state` 做响应式，这里改成与 `src/settings/store.ts` 同一套
// 「模块级状态 + 订阅者集合」的朴素单例写法——原因是本仓库的 `.test.mts` 走 `node --test` 直接跑
// 编译后的 `.ts`，不经过 Svelte 编译器，`.svelte.ts` 里的 `$state` 在这条测试路径下无法运行；
// 拆成纯函数（`buildShuffleOrder`/`stepOrderPosition`）+ 薄的命令式外壳，是让洗牌/换曲逻辑仍然可以
// 被 `node --test` 单独验证的必要代价，行为语义与归档版本一致。
//
// **与 `songSelectPreview.previewPlayer` 的互斥**：两者共享同一条 `audioManager.musicGain` 总线，
// 「一次只有一路预览在响」是全站不变量（`songSelectPreview.ts` 头注释）。**现状（38 号票第二修复轮
// 已接线）**：`SongSelect.svelte` 不再自己调 `songSelectPreview.previewPlayer.play()`——它把候选
// 曲目喂给 `jukebox.setQueue()`，选中一行时调 `jukebox.ensurePlaying()`，预览播放完全由本模块统一
// 承载。`#startTrack` 里仍然保留 `songSelectPreviewPlayer.stop()` 这一行防御性调用：不是"接线缺口
// 的权宜之计"，而是"两条通道即便理论上不该同时被驱动，也不假设调用方永远守规矩"的一条兜底——
// 万一未来有第三方代码路径误触发了 `songSelectPreview.previewPlayer.play()`，这里仍然保证它会被
// 点唱机的播放打断而不是叠音。

import { audioManager } from '../audio/AudioManager.ts'
import { SONG_SELECT_ARRIVAL_DUCK } from '../audio/musicDuck.ts'
import { previewPlayer as songSelectPreviewPlayer, previewStartMs } from '../screens/songSelectPreview.ts'
import type { ControlPointInfo } from '../beatmap/controlPoints.ts'
import { ignoreReportedStorageFailure } from '../storage/kvStore.ts'
import { CHANNEL_CAPS } from '../channel/platform.ts'
import { webAudioJukeboxHost } from '../channel/webAudioJukeboxHost.ts'
import type { TrackChangeDirection } from './jukeboxOverlayMotion.ts'

// -----------------------------------------------------------------------------------------------
// 纯函数：洗牌与队列导航——不碰任何 DOM/Audio API，可独立单测。
// -----------------------------------------------------------------------------------------------

/** Fisher-Yates 洗牌，产出 `[0, length)` 的一个随机排列——「一轮内每个下标恰好出现一次」这条性质
 *  是排列的定义本身保证的，不需要额外去重逻辑。`rng` 可注入（测试传固定种子序列）。 */
export function buildShuffleOrder(length: number, rng: () => number = Math.random): number[] {
  const order = Array.from({ length }, (_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = order[i]!
    order[i] = order[j]!
    order[j] = tmp
  }
  return order
}

export function sequentialOrder(length: number): number[] {
  return Array.from({ length }, (_, i) => i)
}

/**
 * 在长度为 `orderLength` 的顺序里前进/后退一步（取模回绕），`-1` 代表空队列，`currentPos < 0`
 * （尚无播放中曲目）时前进/后退统一落到位置 0。
 *
 * **不在这一层判断"一轮是否放完"**：早期版本在这里把"跨过数组下标 0/length-1 边界"当成一轮的
 * 边界，被下面 `JukeboxPlayer` 的测试当场证伪——若播放从 order 数组中间的某个位置开始
 * （`play()` 定位到的位置几乎总不是 0），走 `length-1` 步就会先跨过一次数组边界，而这时只走了
 * `length-1` 步、还没有覆盖完所有曲目，一旦在那个时间点重新洗牌，「洗牌前走过的一截」与
 * 「洗牌后新走的一截」拼在一起必然会有重复/遗漏。真正的"一轮"是**从任意起点开始、连续调用
 * `length` 次 next()/prev()`**（不管中途有没有跨过数组下标 0）——固定的一个排列，从任意起点
 * 沿同一方向走满 `length` 步，逐点各不相同、恰好覆盖全部 `length` 个位置一次，这是排列本身的
 * 性质，不需要与数组的"下标 0"这个人为原点对齐。这个"轮是否走满"因此改为 `JukeboxPlayer` 内部
 * 用一个独立计数器（`#roundSteps`）跟踪，不再是这个纯函数的职责。
 */
export function stepOrderPosition(orderLength: number, currentPos: number, direction: 1 | -1): number {
  if (orderLength === 0) return -1
  if (currentPos < 0) return 0
  return (currentPos + direction + orderLength) % orderLength
}

// -----------------------------------------------------------------------------------------------
// 状态与命令式播放外壳。
// -----------------------------------------------------------------------------------------------

/** `load()` 惰性解出的结果——音频字节 + 这份谱面的权威控制点，一次性一起给，见 `JukeboxTrack.load`
 *  头注释「为什么不拆成两个字段」。 */
export interface JukeboxLoadedTrack {
  readonly audioBytes: Uint8Array
  readonly controlPoints: ControlPointInfo
}

export interface JukeboxTrack {
  readonly id: string
  readonly title: string
  readonly artist?: string
  /** 原文标题 / 艺术家（`TitleUnicode` / `ArtistUnicode`，可缺）。显示时与 `title` / `artist` 一起过 `metadataText()`，由「优先显示原始语言元数据」开关决定取哪一个。 */
  readonly titleUnicode?: string
  readonly artistUnicode?: string
  /** **惰性**——不是 `audioBytes: Uint8Array` + `controlPoints: ControlPointInfo` 两个立即可用的
   *  字段。`setQueue()` 的源列表是"当前谱面库的可见列表"（draft §2.3），可能是几百个谱面集；
   *  `controlPoints` 只能从**完整解析**的 `Beatmap` 拿到（`beatmap/osz.ts` 的
   *  `DifficultyHandle.load()`），若为了给还没播放的曲目也准备好节拍源就对每个都调一次
   *  `load()`，等于打开选歌页那一刻就把整座库的每一份难度都解析一遍——这正是 `osz.ts` 头注释
   *  反复强调要避免的"常驻的是字节，延迟的是解析"设计被本模块自己破坏掉。因此音频字节与
   *  控制点必须合并成同一个惰性 `load()`：只有真正 `play()`/`next()`/`prev()` 轮到某一首时才
   *  触发一次归档访问，两者一起拿到（调用方本来就要打开同一个归档才能各自取出它们，拆成两次
   *  懒加载只会让调用方对同一个归档多做一次等价的查找）。被取代的曲目不持有任何解析结果。 */
  readonly load: () => Promise<JukeboxLoadedTrack>
  /** 官方 `WorkingBeatmap.PrepareTrackForPreview` 语义的预览起点（毫秒），复用
   *  `songSelectPreview.previewStartMs` 的换算规则（本模块不重新实现一遍，直接调用它）。 */
  readonly previewTime: number
  readonly lengthMs: number
  /** **第三修复轮 gap3**：队列按"谱面集"粒度去重（同一个 `id`），但用户选中的是集合下的一个
   *  具体难度——`id` 本身分不出集合内的哪一份。这个字段是调用方（`SongSelect.svelte` 的
   *  `trackForRow()`）塞进来的"具体难度"标识（该项目里是 `difficultyFilename`），本模块自己
   *  从不读它、只在 `getSnapshot()`/`currentTrack` 里原样透传——纯粹是给"点唱机换到了哪一条"
   *  的订阅方（`SongSelect.svelte` 的 `syncSelectedFromJukebox`）用来分辨"集合内具体是哪个难度"，
   *  不参与本模块内部任何播放/导航逻辑（`setQueue`/`#step`/`ensurePlaying` 全部只认 `id`）。
   *  可选——洗牌算法测试用的裸夹具不需要它。 */
  readonly diffKey?: string
  /** 148：这首曲目的谱面背景图（官方 `WorkingBeatmap.GetBackground()`，点唱机浮层的播放器背景用）。**惰性**：只有浮层要显示这首时才调用；没有背景图或取失败返回 `null`。
   *  取法与选歌页的面板背景同一条（从归档里取该难度 `backgroundFile`），见 `screens/jukeboxTrack.ts`。可选——洗牌算法测试用的裸夹具不需要它。 */
  readonly loadBackground?: () => Promise<Blob | null>
  /** #199：漫游电台的曲目（`roam:<在线集合号>`）在谱面库里也有这一集时，同一首歌在库里的身份（库的集合 id、这张难度的 `diffKey` 与加载器，`screens/jukeboxTrack.ts` 建的那一份）。
   *  出电台时留下在响的这首，就按它认回库队列里那一项（选歌页据此把它当全局选中，不换曲）；进电台时点唱机正放着库里这一首，电台直接接过去，不重放。只有电台的曲目带它。 */
  readonly libraryTrack?: JukeboxTrack
}

/** #199：一条音轨的音量线性斜坡（交叉淡化用）：从 `startMs` 起，`durMs` 内从 `from` 走到 `to`；之前是 `from`，之后是 `to`。时间是点唱机时钟的毫秒。 */
export interface JukeboxVolumeRamp {
  readonly from: number
  readonly to: number
  readonly startMs: number
  readonly durMs: number
}

/** #199：斜坡在 `nowMs` 时的音量；没有斜坡为 1（单位增益）。 */
export function rampVolumeAt(ramp: JukeboxVolumeRamp | null, nowMs: number): number {
  if (ramp === null) return 1
  if (ramp.durMs <= 0 || nowMs >= ramp.startMs + ramp.durMs) return ramp.to
  if (nowMs <= ramp.startMs) return ramp.from
  return ramp.from + ((ramp.to - ramp.from) * (nowMs - ramp.startMs)) / ramp.durMs
}

/** #199：此刻在出声（或正要出声）的一条音轨：`current` 是点唱机的当前元素，`retiring` 是交叉淡化中正在淡出的上一首。 */
export interface JukeboxAudioLane {
  readonly role: 'current' | 'retiring'
  readonly trackId: string | null
  /** 元素放到哪了（毫秒）。 */
  readonly timeMs: number
  /** 这条音轨的单位增益：接着真实 Web Audio 链时读 `GainNode.gain.value`，否则按斜坡模型算。 */
  readonly volume: number
  readonly paused: boolean
}

/** #199：切走从漫游带出来的那首（选歌页选了别的谱面、点了下一首）时的交叉淡化时长；与电台的 `RADIO_CROSSFADE_MS` 同值（250–350 ms）。 */
export const CARRIED_TRACK_CROSSFADE_MS = 280

/** #199：交叉淡化的计时（毫秒时钟与淡出走完后的释放）。测试注入假时钟。 */
export interface JukeboxClock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const realClock: JukeboxClock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * #17 PR-1：结算页继续放的游玩音轨（`screens/results/resultsTrack.ts`）。官方里它就是全局的 `MusicController.CurrentTrack`，工具栏音乐按钮、Now Playing、音乐热键都管着它；
 * 本仓里它是游玩屏留下的独立时钟，由壳层经 `setExternalTrack` 挂到点唱机上：
 *   - 暂停 / 继续（`togglePlayPause`）、快照的 `playing`、进度条的位置与长度，读写的是它；
 *   - 下一首 / 上一首 / 点选队列项：先停掉它，再照常切点唱机的曲目（偏离官方：官方结算页锁着选中，这些入口是空操作；这里挂着它时对外显示为没锁）；
 *   - 点唱机自己要出声（任何开播路径）：同样先停掉它（任一时刻只有一条在响）。
 */
export interface JukeboxExternalTrack {
  isPlaying(): boolean
  timeMs(): number
  lengthMs(): number
  pause(): void
  resume(): void
  stop(): void
  /** 自然放完时通知（返回取消订阅）。点唱机据此发状态变化，按钮马上切回「播放」。 */
  onEnded(listener: () => void): () => void
}

export interface JukeboxSnapshot {
  readonly queue: readonly JukeboxTrack[]
  readonly shuffled: boolean
  /** 当前播放/暂停中曲目在 `queue` 里的下标，`-1` 代表没有当前曲目。 */
  readonly currentIndex: number
  /** 官方 `MusicController.IsPlaying`（`:120` `CurrentTrack.IsRunning`）：有元素、且 `play()` 已经兑现。 */
  readonly playing: boolean
  /** 38e（DEBTS D100）「即将开播」：一次播放请求已经发出、还没真的响起，且没被 `pause()`/换曲/失败取消。
   *  两段：① 换首/点选之后 `track.load()` 还在飞、加载完成后会 `play()`；② 元素已建好（或 `resume()`
   *  恢复一个已暂停的元素），`play()` 已发出但还没兑现（含等 `audioManager.resume()` 的那一段）。与
   *  `playing` 互斥。
   *
   *  给只看 `playing` 就会漏掉这两段的消费方用（`OffsetWizard` 的让位、选歌页的「没在播才开播」）：
   *  只看 `playing` 会在这两段里重复开播或另起声音，加载完成后点唱机照常响起、与之叠音。官方没有对应字段（官方这一段只有
   *  一帧，`MusicController.cs:448-453`），这是本仓异步取档带来的状态，细节见 `#pendingLoad` 与 `#confirming`。 */
  readonly startPending: boolean
  /** #73：试听占着音频、且放回时会接着播（`holdForPreview` 的放回意图）。此时 `playing` 为假，但用户按「播放 / 暂停」要看的是意图：热键提示的「暂停」还是「播放」据此决定，
   *  `togglePlayPause()` 也按它来回切。 */
  readonly resumesAfterPreview: boolean
  /** 38g（DEBTS D169）：全局选中被锁——官方 `beatmap.Disabled`（`PlayerLoader.cs:61`、`ResultsScreen.cs:45` 的
   *  `DisallowExternalBeatmapRulesetChanges` 取的租约，`OsuScreenDependencies.cs:32` `BeginLease`）。真 = 上一首、下一首、
   *  点选队列项都不换曲。只有 `App.svelte` 在游玩与结算期间置真，见 `setSelectionLocked()`。 */
  readonly selectionLocked: boolean
  /** 38g（DEBTS D178）：允许用户控制音轨——官方 `MusicController.AllowTrackControl`（`MusicController.cs:51`，屏幕经
   *  `AllowGlobalTrackControl` 设置：`PlayerLoader.cs:63` false、`Player` 不声明沿用 false、`ResultsScreen.cs:47` true）。
   *  假 = 用户发起的播放、暂停、切换，以及上一首、下一首都无效。只有 `App.svelte` 置值，见 `setTrackControlAllowed()`。 */
  readonly trackControlAllowed: boolean
  /** 148：最近一次换曲的方向（官方 `TrackChangeDirection`）。只有「当前曲目换了」那一刻读它才有意义：`next()` / `prev()` 换曲是 `next` / `prev`，点选与 `stop()` 是 `none`。 */
  readonly trackChangeDirection: TrackChangeDirection
  /** #17 PR-1：进度条能不能拖。挂着结算页的音轨时不能（它没有 seek 入口），浮层据此禁用进度条，不让滑块看起来能动、实际没反应。 */
  readonly seekable: boolean
  /** #87：漫游电台模式（`enterRadio` 到 `exitRadio` 之间）。队列只有漫游台在播的那一张，浮层据此标「漫游电台」、不给随机。 */
  readonly radio: boolean
  /** #87：电台在播的那一张还没进漫游缓存：试听在顶着（Q8），浮层与漫游台显示「缓冲中 x%」。不在缓冲为 `null`。 */
  readonly radioBuffering: JukeboxRadioBuffering | null
}

/**
 * #87 漫游电台（`src/roam/radio.ts` 的控制器接这个口）。有意偏离官方，见 #87：官方 `MusicController` 的队列永远是整座库（`MusicController.cs:459-464`），
 * 这里在漫游台上换成「流」里在播的那一张：放完、下一首都交给漫游会话推进，点唱机只负责放与显示。
 */
export interface JukeboxRadioPort {
  /** 电台曲目自然放完（会话按「听过」前进一格）。 */
  onEnded(): void
  /** 用户按了「下一首」（会话跳过在播的那张）。 */
  onNext(): void
  /** 缓冲中（还没有完整曲目，试听在顶着）用户按了播放 / 暂停：试听由控制器管。 */
  onBufferingToggle(): void
}

/** #87：电台缓冲中的显示状态。`progress` 0..1（不知道为 `null`）；`sounding` = 顶着的试听此刻在响（浮层的播放 / 暂停钮按它显示）。 */
export interface JukeboxRadioBuffering {
  readonly progress: number | null
  readonly sounding: boolean
}

/** #87：进电台时收起来的整库队列（#99）。电台期间库那边的同步（`setQueue` / `retainPresent` / `addMissing` / `upsertQueueEntry` / `replaceQueueEntry`）都落在它上面。 */
interface RadioStash {
  queue: JukeboxTrack[]
  order: number[]
  currentPos: number
  shuffled: boolean
  roundSteps: number
  missing: Set<string>
}

type Listener = (snapshot: JukeboxSnapshot) => void

/**
 * 49e：点唱机当前曲目的调整——官方 `MusicController` 打开 `ApplyModTrackAdjustments` 时对当前曲目套的那一份（`MusicController.cs:555-591`）：
 * 速率（DT / HT / NC / DC 的速度、AS 的初始速率）与速率是加在 Frequency（音高随速度变）还是 Tempo（变速不变调）上。
 * 点唱机自己不知道 mod；谁在显示选歌页（`SongSelect.svelte`）谁按已选 mod 求出这一份（`modSettingsConsumers.ts` 的 `previewTrackAdjustmentOf`），
 * 离开屏幕时用 `null` 还原。
 */
export interface JukeboxTrackAdjustment {
  /** 播放速率；1 = 原速。 */
  readonly rate: number
  /** 变速时保持音高：真 = 变速不变调（Tempo），假 = 音高随速率变（Frequency）。 */
  readonly preservePitch: boolean
}

/** 没有调整：原速、保持音高（`HTMLMediaElement.preservesPitch` 的缺省，1 倍时与是否保持无差别）。 */
const NO_ADJUSTMENT: JukeboxTrackAdjustment = { rate: 1, preservePitch: true }

/** `HTMLAudioElement` 播放所需的最小接口，供测试注入假实现——node 环境没有真实 `Audio`/
 *  `URL.createObjectURL`。生产环境用真实全局对象。 */
export interface JukeboxAudioHost {
  createElement(url: string): {
    play(): Promise<void>
    pause(): void
    loop: boolean
    currentTime: number
    /** 132：`HTMLMediaElement.duration`（秒）；元数据未到时是 NaN，进度条的总长据此退回谱面给的长度。 */
    readonly duration: number
    /** 只用得到 `'ended'` 这一种——见 `#startTrack` 头注释：官方 `PrepareTrackForPreview` 循环回的
     *  是 `previewTime`（`Track.RestartPoint`），不是曲目起点 0，`HTMLAudioElement.loop` 原生只会
     *  循环回 0，因此手动监听 `ended` 自己 seek 回预览起点再重新 `play()`。 */
    addEventListener(type: 'ended', listener: () => void): void
    /** 49e：播放速率（1 = 原速）。`HTMLMediaElement.playbackRate`；当前曲目调整（`setTrackAdjustment`）经它生效。 */
    playbackRate: number
    /** 49e：变速时保持音高（真 = 变速不变调；假 = 音高随速率变）。`HTMLMediaElement.preservesPitch`。 */
    preservesPitch: boolean
    /** 38c（DEBTS D88）：`#teardownElement()` 释放元素时摘掉 `src`，见那里的注释。 */
    removeAttribute(name: 'src'): void
    /** 38c（DEBTS D88）：摘掉 `src` 之后调用，中止仍在进行的取流、把元素复位（见 `#teardownElement()`）。 */
    load(): void
  }
  createObjectUrl(bytes: Uint8Array): string
  revokeObjectUrl(url: string): void
}

/** `JukeboxAudioHost.createElement` 返回的元素类型。 */
type JukeboxElement = ReturnType<JukeboxAudioHost['createElement']>

/** #199：交叉淡化中正在淡出的上一首。元素已经不是点唱机的当前元素，只等淡出走完释放（`#releaseRetiring`）。 */
interface RetiringLane {
  readonly element: JukeboxElement
  readonly trackId: string | null
  readonly objectUrl: string | null
  readonly mediaSource: MediaElementAudioSourceNode | null
  /** 它自己的增益（从共用的 `#gain` 上摘下来单独接到音乐总线，淡出不牵动新的那首）。没有真实 Web Audio 链时为 `null`。 */
  readonly gain: GainNode | null
  ramp: JukeboxVolumeRamp | null
  timer: unknown
}

function defaultAudioHost(): JukeboxAudioHost {
  // 渠道容器不允许（或没验证过）`<audio>` 播 blob 媒体时，换成 Web Audio 实现。
  if (!CHANNEL_CAPS.blobMedia) return webAudioJukeboxHost()
  return {
    createElement: (url) => new Audio(url),
    createObjectUrl: (bytes) => URL.createObjectURL(new Blob([new Uint8Array(bytes)])),
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
  }
}

/**
 * 点唱机单例的实现类——`export const jukebox` 是全站共享的那一份，`JukeboxPlayer` 本身允许在测试里
 * `new` 出独立实例（注入假 `JukeboxAudioHost`），避免污染真实单例。
 */
export class JukeboxPlayer {
  /** 见 `prev()` 头注释——官方 `MusicController.restart_cutoff_point`。 */
  static readonly RESTART_CUTOFF_MS = 5000

  #queue: JukeboxTrack[] = []
  /** 300：队列里已经不在库里的曲目 id。不变式：至多是当前曲目。它正在播，音源在内存里，就留着照常播；
   *  离开它（下一首、上一首、点选别的、停止）的那一刻由 `#dropMissing` 从队列里拿掉，所以换曲永远落不到已经没有的谱面上。 */
  #missing = new Set<string>()
  #order: number[] = []
  /** 官方 `MusicController.Shuffle` 默认 `true`（`git show pinned-b11b274d:osu.Game/Overlays/
   *  MusicController.cs` 附近一行 `public readonly BindableBool Shuffle = new BindableBool(true);`）
   *  ——核实方证伪 #6 点名要核对这个默认值，之前这里是 `false`。 */
  #shuffled = true
  #currentPos = -1
  /** 148：最近一次换曲的方向，给浮层的背景滑动用（官方 `TrackChangeDirection`，`NowPlayingOverlay.trackChanged`）。`next()` / `prev()` 换曲时是 `next` / `prev`，
   *  点选（`play(id)` 与 `ensurePlaying(新 id)`）与 `stop()` 是 `none`。浮层只在当前曲目的 id 变了的那一刻读它。 */
  #trackChangeDirection: TrackChangeDirection = 'none'
  /** 洗牌模式下：自本轮 `#order` 建立以来已经走过的 next()/prev() 步数——达到 `#order.length`
   *  时代表这一轮的 `length` 个位置已经全部走遍过一次（不论中途有没有跨过数组下标 0 这个边界，
   *  见 `stepOrderPosition` 头注释），下一步先重新洗牌再走。 */
  #roundSteps = 0
  #playing = false
  #external: JukeboxExternalTrack | null = null
  #offExternalEnded: (() => void) | null = null
  /** 官方 `MusicController.UserPauseRequested`（`git show pinned-b11b274d:osu.Game/Overlays/
   *  MusicController.cs:46`）——只置真、从不由内部调用清空为 `false` 的一半（`Stop(requestedByUser)`
   *  的 `|=`）在 `pause(true)`（`togglePlayPause()` 的暂停分支）；清为 `false` 的一半
   *  （`Play(requestedByUser: true)`）在 `play()`（用户显式点选队列里某一首）与
   *  `resume(true)`（`togglePlayPause()` 的播放分支）。`pause()`/`resume()` 的默认参数
   *  `requestedByUser = false`、以及 `ensurePlaying()` 内部的 `#selectAndStart`/`resume()` 调用，
   *  都**不**触碰这个字段——对应官方 `Play(bool restart, bool requestedByUser = false)` 的默认
   *  参数（`ensurePlayingSelected()` 调 `music.Play(isNewTrack)` 永远不传 `requestedByUser`，
   *  即使触发它的是一次真实的用户点击选歌行）。
   *  **核实方证伪第二轮 #1/#3 修复**：这是"进入游玩让位、回来后要么恢复要么保持暂停"（draft
   *  §2.3，`App.svelte` 的 `handleStart`/`handleWatch` 用默认参数调 `pause()`）与"选中同一集合内
   *  换难度尊重用户暂停"（`ensurePlaying()`）两条缺口共用的同一个状态。 */
  #userPauseRequested = false
  #host: JukeboxAudioHost
  /** 洗牌用的随机源——测试注入固定序列，生产环境用真实 `Math.random`。只影响"具体洗出哪个排列/
   *  重洗时换到哪个位置"，不影响"排列本身合法"（那是 `buildShuffleOrder` 自身的性质）。 */
  #rng: () => number

  #objectUrl: string | null = null
  #element: JukeboxElement | null = null
  #mediaSource: AudioNode | null = null
  #gain: GainNode | null = null
  /** 05b 号票：logo 频谱环（`src/screens/menu/logoVisualiser.ts`）的数据源——挂在点唱机播放链路上
   *  的一个 `AnalyserNode`。`AnalyserNode.connect()`/被连接都允许多个下游，接上它不影响既有的
   *  `#mediaSource → #gain → audioManager.musicGain` 播放链路（见 `#startTrack` 里两条并列的
   *  `connect()`）。惰性创建、跨曲目复用同一个实例（每首新曲目只是把新的 `#mediaSource` 重新接上
   *  同一个分析器，不需要每次都新建）。 */
  #analyser: AnalyserNode | null = null
  /** 主菜单侧翼闪光（`src/screens/menu/MenuSideFlashes`）用的左右声道分析器组——官方
   *  `ChannelAmplitudes.LeftChannel`/`RightChannel` 要的是**两个声道各自**的振幅。这个不能用
   *  `#analyser` 那种整体响度去近似：整体混音把左右相加之后，单边突出（或左右反相）的段落会塌成
   *  同一个数，两侧翼就变成"永远同步闪"，丢掉了官方效果里左右各自跟拍的意义。三个字段是一组
   *  （splitter + left/right），同属挂在点唱机播放链路上的旁路分析支线，与 `#analyser` 一样惰性
   *  创建、跨曲目复用同一个实例（见 `#startTrack` 里并列的 `connect()`）。 */
  #channelSplitter: ChannelSplitterNode | null = null
  #leftAnalyser: AnalyserNode | null = null
  #rightAnalyser: AnalyserNode | null = null
  /** 当前播放元素对应曲目的权威控制点——`load()` 成功后才有值，供 `beatSyncSource()` 使用。
   *  见该方法头注释：不是"有当前曲目"就有值，必须真正加载/播放成功过。 */
  #currentControlPoints: ControlPointInfo | null = null
  /** 当前这次播放的起点（秒）——`previewStartMs(track.previewTime, track.lengthMs) / 1000`。
   *
   *  **第三修复轮修复（票面 item 6："只写、不读的死字段"）**：这个字段一度只在 `#startTrack()`
   *  里写入、在 `#teardownElement()` 里清空，从未被任何逻辑读过——它头顶的旧注释还说
   *  "`prev()` 的 `restart_cutoff_point` 逻辑重播时要 seek 回这个点"，但核实方证伪第二轮 #9 早就
   *  把 `prev()` 改成了字面 `SeekTo(0)`（曲目真正的 0 秒，见 `prev()` 头注释的详细推导），
   *  这条旧注释描述的行为根本不是现在的实现，纯属误导。这里不是简单删掉——`currentStartMs()`
   *  给它一个真实用途：暴露"这次播放到底是从曲目的第几毫秒开始的"，供 e2e 观测"选中的具体难度
   *  是否真的换了预览起点"（票面 gap4 的回归用例：同一谱面集两个难度用不同 `previewTime`，
   *  断言点唱机播的是被点开的那个的起点，不是集合代表难度的）。 */
  #currentStartSeconds: number | null = null
  /** 「上一首」的计时基准（秒）：**本次起播**（或本轮预览循环、或上一次「重播当前」）开始时元素所在的位置。`prev()` 比的是 `当前位置 - 基准`（本次起播后已播的时长），
   *  不是绝对位置——选歌页从预览点（常 60 s 以上）起播，绝对位置一开始就 ≥ 5 s，刚起播按「上一首」会永远只是重播当前。
   *  与 `#currentStartSeconds` 分开：那个是 e2e 观测「这次是从哪起播的」用的，不随循环回绕与重播而变；这个随它们重置。 */
  #elapsedBaseSeconds = 0
  /** 每次真正开始播放一首曲目递增——`songSelectPreview.ts` 同款「迟到的异步回调必须能识别自己已经
   *  过期」护栏。 */
  #generation = 0
  /** 38e（DEBTS D100）：`#startTrack` 的加载窗口（`#teardownElement()` 之后、`track.load()` 完成之前）
   *  里「加载完成后要不要播」的意图。`null` = 没有加载在飞；`'play'` = 加载完成后 `play()`；`'hold'` =
   *  加载完成后建好元素但不 `play()`（窗口里有人按了 `pause()`）。
   *
   *  **官方出处**（`git show pinned-b11b274d:osu.Game/Overlays/MusicController.cs`）：
   *  - `:120` `IsPlaying => CurrentTrack.IsRunning`——「在播」问的是音轨是否真的在走，不是记账旗标。窗口里
   *    没有元素，所以 `#playing` 必为假（`#teardownElement()` 复位它）。
   *    `:212-223` `TogglePause()` 官方按 `CurrentTrack.IsRunning` 分流：没在走就是 `Play(requestedByUser: true)`。
   *    **有意偏离官方（产品裁定）**：官方的这一段只有一帧，本站是异步取档（150 ms–3 s），期间显示成静态「播放」会让用户反复乱点，
   *    所以浮层的播放 / 暂停钮在开播请求在飞时（`startPending`）显示「暂停」，`togglePlayPause()` 同样按这个意图分流：加载窗口里点它 = `pause(true)`，
   *    把 `'play'` 改成 `'hold'`（取消开播意图）；窗口里已经暂停（`'hold'`）时它才是「播放」、走 `resume(true)`。
   *  - 「音轨在、没在走」就是官方的暂停态：`:515-533` `changeTrack()` 无论播不播都建好新音轨并让它成为
   *    `CurrentTrack`（`:528`）；`:198-206` `Stop()` 只停音轨、停在原位；`:174-187` `Play()` 对已建好但没在走的
   *    音轨调 `StartAsync()`（`:185`）。所以 `'hold'` 落成「元素建好、停在预览起点、不 `play()`」，之后 `resume()`
   *    就地播它，不再加载第二次。
   *  - **官方没有规定「窗口里的暂停必须保留」**：它的换轨是同步的，`restartTrack()`（`:448-453`）只晚一帧
   *    （`Schedule(() => CurrentTrack.RestartAsync())`），这一帧里 `Stop(true)` 只置 `UserPauseRequested`
   *    （`:203`）而不停任何东西（轨还没在走），随后的 `RestartAsync()` 照样把它拉起来。这里的窗口是
   *    `track.load()` 的异步取档（38c 实测空闲 157–252 ms、负载下 1.0–3.2 s，比一帧长两到三个数量级），
   *    用户和系统（`App.svelte` 进入游玩）都真的会在窗口里动手，所以保留暂停是我们在官方形状（「建好但不播」）
   *    之上对窗口长度做的取舍，票面 38e 的要求，不是官方行为的逐字移植。
   *
   *  `pause()`（用户的 `pause(true)` 与系统让位的 `pause()` 都算）把 `'play'` 改成 `'hold'`；`resume()` 在窗口里
   *  只把它翻回 `'play'`，**不**重新 `#startTrack`（否则作废正在进行的加载、白白重来一次）。 */
  #pendingLoad: 'play' | 'hold' | null = null
  /** 38e：加载窗口之后的那一段——元素已经存在，`play()` 已发出（或 `resume()` 正在等 `audioManager.resume()`）、
   *  还没兑现，且这期间没人 `pause()`。真 = 「播放意图仍然有效」，`pause()` 立刻把它置假：
   *  - 修 `resume()` 在已有元素时的缝（leader 裁定 2026-10-14 第 2 条）：`audioManager.resume()` 兑现之前按下的暂停
   *    此前不递增 `#generation`、也没有别的记号，随后的 `myElement.play()` 照播不误。现在兑现之后先看这个意图，
   *    被取消就放弃 `play()`。
   *  - 与 `#pendingLoad === 'play'` 一起构成快照的 `startPending`。
   *
   *  同一元素上可以有不止一个 `play()` 请求同时在飞（`pause()` 后马上 `resume()`），而浏览器给旧请求的
   *  `AbortError` 拒绝是异步迟到的——所以兑现与拒绝都只认「自己还是最新一次请求」（`#playEpoch`），否则旧请求的
   *  拒绝会把新请求的意图清掉。 */
  #confirming = false
  /** 播放请求的纪元（38e，leader 复核 1b，2026-10-14）：**请求发出的那一刻就递增**——
   *  `pause()` 调用时（取消）、`resume()` 调用时，而不是等 `#playElement` 真的调 `play()` 才算（`#startTrack` 不用
   *  递增：它入口的 teardown 已经 `#generation++`，旧代的请求由代号挡住）。请求带着自己的纪元走完整条异步链：
   *  等待之后、兑现之后、拒绝之后都先比一次 `纪元 === #playEpoch`，不等就说明之后有人 `pause()` 过或发起了更新的
   *  请求，这条链不再有权改状态。
   *
   *  为什么不能等到 `#playElement` 才递增：context 为 suspended 时 `AudioManager.resume()`（`AudioManager.ts:161-168`）
   *  真的要等 `ctx.resume()` 绕渲染线程一圈；这时 `resume()` 已经把 `#confirming` 置真、`#playElement` 却还没跑，
   *  旧请求迟到的 `AbortError` 会发现自己仍是「最新一次」，把 `#confirming` 清掉，等待兑现后 `resume()` 那条链
   *  看到意图为假就放弃——用户的 resume 丢了。不需要 `pause()` 参与也会这样（旧请求因自动播放被拒，期间有人
   *  `resume()`），所以只在 `pause()` 里递增不够。 */
  #playEpoch = 0
  /** 38g（DEBTS D169）：官方全局选中的租约（`beatmap.Disabled`）。默认假；只有壳层（`App.svelte`）经 `setSelectionLocked()`
   *  置值。**不取消已在飞的开播**：锁只拦新的选中与换曲，38e 的 `#pendingLoad` 语义原样（43s 的次序是先选中、再进 `handleStart`）。 */
  #selectionLocked = false
  /** 38g（DEBTS D178）：官方 `MusicController.AllowTrackControl`。默认真；只有壳层经 `setTrackControlAllowed()` 置值。 */
  #trackControlAllowed = true
  /** #73：谱面列表卡片试听占着音频（官方 `PreviewTrackManager` 的 `muteBindable`，`PreviewTrackManager.cs:51`、`:61`）。真 = 点唱机让位：此期间**任何来源**的开播请求
   *  （`resume()`、`ensurePlaying()`、`play()`、`next()`/`prev()`、加载完成的自动开播）都只记下意图（`#resumeAfterHold`）、不出声。只有试听播放器经 `holdForPreview()` /
   *  `releaseFromPreview()` 置值。官方是把主音轨音量压到 0、音轨照常往前走；这里是暂停并在放回时接着播（偏离，理由与状态表见 `holdForPreview`）。 */
  #previewHeld = false
  /** #73：放回（`releaseFromPreview()`）时要不要接着播。取到占用那一刻的「在播或即将开播」；占用期间有人要播（`resume()`、换曲、`play()`）置真；
   *  系统让位（`pause()`，如进入游玩）与用户暂停（`pause(true)`）置假。放回时清零。 */
  #resumeAfterHold = false
  /** #91：选歌页是否在前台。官方只有选歌页把轨道置为「预览循环」：`SongSelect.cs:512-521` `beginLooping`（`:734` 进屏）设 `Looping = true` + `RestartPoint = previewTime`
   *  （`WorkingBeatmap.cs:123-140` `PrepareTrackForPreview`），`:523-532` `endLooping`（`:765`，由 `OnSuspending` / `OnExiting` 的 `onLeavingScreen` 调）只把 `Looping` 关掉、不 seek。
   *  其它屏幕的轨道是新曲目、`RestartPoint` 缺省 0（`restartTrack()` → `Track.Restart()` 回 0，`MusicController.cs:448-453`），放完走 `onTrackCompleted`（`:544-548`）→ `NextTrack`。
   *  默认假：不知道屏幕时按「整首」处理。由壳层（`App.svelte`，`screen.name === 'select'`）经 `setSongSelectActive()` 置值。 */
  #songSelectActive = false
  /** 49e：当前曲目调整，见 `JukeboxTrackAdjustment`。对正在播 / 暂停中的元素与之后每首新曲目都生效，不随换曲清掉。 */
  #adjustment: JukeboxTrackAdjustment = NO_ADJUSTMENT
  /** #87：电台模式（见 `enterRadio`）。`null` = 普通的整库点唱机。 */
  #radio: { port: JukeboxRadioPort; stash: RadioStash } | null = null
  /** #87：电台缓冲中（见快照的 `radioBuffering`）。 */
  #radioBuffering: JukeboxRadioBuffering | null = null
  /** #87：当前元素（或正在加载的）是哪一首、是不是电台起播的。退出电台时据此决定留下它（Q6，主菜单让它放完）还是拆掉。 */
  #elementTrackId: string | null = null
  #elementFromRadio = false
  /** #87：大于 0 时不发通知（电台期间改收起来的整库队列，显示的电台不变）。 */
  #muted = 0
  /** #199：当前元素是从漫游带出来的（出电台时它在响、留下接着放）。切走它的那次换曲做交叉淡化（`CARRIED_TRACK_CROSSFADE_MS`）。 */
  #elementCarried = false
  /** #199：当前元素单位增益的斜坡模型（`#gain` 上排的那一条；没有真实链时 `audioLanes()` 按它算）。`null` = 1。 */
  #currentRamp: JukeboxVolumeRamp | null = null
  /** #199：交叉淡化中正在淡出的上一首；同一时刻至多一条。 */
  #retiring: RetiringLane | null = null
  #clock: JukeboxClock

  private readonly listeners = new Set<Listener>()

  constructor(host: JukeboxAudioHost = defaultAudioHost(), rng: () => number = Math.random, clock: JukeboxClock = realClock) {
    this.#host = host
    this.#rng = rng
    this.#clock = clock
  }

  #emit(): void {
    if (this.#muted > 0) return
    const snapshot = this.getSnapshot()
    for (const listener of this.listeners) listener(snapshot)
  }

  getSnapshot(): JukeboxSnapshot {
    return {
      queue: this.#queue,
      shuffled: this.#shuffled,
      currentIndex: this.#currentPos < 0 ? -1 : (this.#order[this.#currentPos] ?? -1),
      playing: this.#playing || (this.#external?.isPlaying() ?? false) || (this.#radioBuffering?.sounding ?? false),
      startPending: this.#pendingLoad === 'play' || this.#confirming,
      resumesAfterPreview: this.#previewHeld && this.#resumeAfterHold && this.#radioBuffering === null,
      selectionLocked: this.selectionLocked,
      trackControlAllowed: this.#trackControlAllowed,
      trackChangeDirection: this.#trackChangeDirection,
      seekable: this.#external === null && this.#radioBuffering === null,
      radio: this.#radio !== null,
      radioBuffering: this.#radioBuffering,
    }
  }

  // ---- #87 漫游电台 -------------------------------------------------------------------------------------------------------

  /**
   * 进电台：把整库队列（#99）连同顺序、当前位置、洗牌与「已不在库里」的标记整份收起来，换成空的电台队列。**不动元素与试听占用**：
   * 漫游台的试听此刻可能正压着库里那首（`holdForPreview`），还没放过电台就离开时，放回让它照常接着播。已经在电台里只换端口。
   */
  enterRadio(port: JukeboxRadioPort): void {
    if (this.#radio !== null) {
      this.#radio.port = port
      return
    }
    this.#radio = { port, stash: { queue: this.#queue, order: this.#order, currentPos: this.#currentPos, shuffled: this.#shuffled, roundSteps: this.#roundSteps, missing: this.#missing } }
    this.#queue = []
    this.#order = []
    this.#currentPos = -1
    this.#roundSteps = 0
    this.#missing = new Set()
    this.#shuffled = false
    this.#radioBuffering = null
    this.#emit()
  }

  get radioActive(): boolean {
    return this.#radio !== null
  }

  /** 电台队列换成这一首（只有它）。 */
  #setRadioEntry(track: JukeboxTrack): void {
    this.#queue = [track]
    this.#order = [0]
    this.#currentPos = 0
    this.#roundSteps = 0
    this.#missing = new Set()
    this.#trackChangeDirection = 'none'
  }

  /** 缓冲中：显示这一首（标题、艺术家、长度），不起播（试听在顶着，由控制器管）。同一首只更新缓冲状态。不在电台里是空操作。 */
  showRadio(track: JukeboxTrack, buffering: JukeboxRadioBuffering): void {
    if (this.#radio === null) return
    if (this.currentTrack?.id !== track.id) this.#setRadioEntry(track)
    this.#radioBuffering = buffering
    this.#emit()
  }

  /**
   * 放电台的这一首（完整曲目）。`startAtMs` 在曲目加载完、建元素那一刻才求值（缓冲转正时接上试听此刻的位置）。系统发起的：不看锁，也不改用户暂停的标记。
   * 试听占用中（`#previewHeld`）只建好元素、不出声，放回时接着播：控制器先等它（返回值兑现 = 元素已建好），再停试听，中间没有空档。返回 `false` = 加载失败。
   */
  playRadio(track: JukeboxTrack, startAtMs: number | (() => number) = 0, options: { readonly crossfadeMs?: number } = {}): Promise<boolean> {
    if (this.#radio === null) return Promise.resolve(false)
    this.#setRadioEntry(track)
    this.#radioBuffering = null
    // #199：`crossfadeMs`：此刻在响的那首（库里的、或上一张电台）不马上停，等这一首加载完起播时两边交叉淡化。
    const started = this.#startTrack(track, 0, startAtMs, options.crossfadeMs ?? 0)
    this.#emit()
    return started
  }

  /**
   * #199：电台要放的这一首此刻就在元素里（正在放或停着）：电台直接接过去，接着当前进度放，不从 0 重放。
   * 认法：元素的曲目 id 是这一首（离开漫游时留下在响的电台曲目），或是它在库里的身份（`libraryTrack`，主菜单 / 选歌页正放着库里这一首）。
   * 接过去之后它算电台起播的（放完交给会话）。没在放、也不是用户暂停的，接着放；用户暂停的保持暂停。不在电台里、认不上为 `false`（调用方照常 `playRadio`）。
   */
  adoptRadio(track: JukeboxTrack): boolean {
    if (this.#radio === null) return false
    const held = this.#elementTrackId
    if (held === null || (this.#element === null && this.#pendingLoad === null)) return false
    if (held !== track.id && held !== track.libraryTrack?.id) return false
    this.#setRadioEntry(track)
    this.#radioBuffering = null
    this.#elementTrackId = track.id
    this.#elementFromRadio = true
    this.#elementCarried = false
    this.#emit()
    if (!this.#playing && !this.#userPauseRequested) this.resume()
    return true
  }

  /** #199：此刻在响或正要响（元素在放、加载完就放、`play()` 在飞），含交叉淡化中淡出的那一首。电台据此决定缓冲时要不要用试听顶上。 */
  sounding(): boolean {
    return this.#playing || this.#pendingLoad === 'play' || this.#confirming || this.#retiring !== null
  }

  /** #199：此刻在出声的音轨（当前元素与交叉淡化中淡出的上一首）的读数：曲目、位置、音量。e2e 与单测读它断言交叉淡化与续播。 */
  audioLanes(): JukeboxAudioLane[] {
    const now = this.#clock.now()
    const lanes: JukeboxAudioLane[] = []
    const retiring = this.#retiring
    if (retiring !== null) {
      lanes.push({ role: 'retiring', trackId: retiring.trackId, timeMs: retiring.element.currentTime * 1000, volume: retiring.gain?.gain.value ?? rampVolumeAt(retiring.ramp, now), paused: false })
    }
    if (this.#element !== null) {
      const real = this.#mediaSource !== null && this.#gain !== null ? this.#gain.gain.value : null
      lanes.push({ role: 'current', trackId: this.#elementTrackId, timeMs: this.#element.currentTime * 1000, volume: real ?? rampVolumeAt(this.#currentRamp, now), paused: !this.#playing })
    }
    return lanes
  }

  /**
   * #120 电台缓冲转正的交叉淡化。试听占着音频（`holdForPreview`）时，`playRadio` 只建好元素、不出声；这里叫它现在就起播，
   * 音量（单位增益 `#gain`）在 `ms` 内从 0 升到 1，试听随后由电台控制器淡出、停下。放回意图在这里清掉：试听停下放回时不再 `resume()` 一次。
   * 返回的 promise 在元素真的放起来（`play()` 兑现）时为真；不在电台里、没有电台起播的元素、起播被拒为假。系统发起的：不改用户暂停的标记。
   * 有意偏离官方，见 #87：官方没有漫游电台，试听占用时只把主音轨压到 0（`PreviewTrackManager.cs:51`），没有这条交接。
   */
  async fadeInRadio(ms: number): Promise<boolean> {
    const element = this.#element
    if (this.#radio === null || element === null || !this.#elementFromRadio) return false
    if (this.#playing) return true
    this.#resumeAfterHold = false
    this.#rampGainFromSilence(ms)
    const myGeneration = this.#generation
    const myEpoch = ++this.#playEpoch
    this.#confirming = true
    this.#emit()
    void audioManager.resume()
    await this.#playElement(element, myGeneration, myEpoch)
    return myGeneration === this.#generation && this.#element === element && this.#playing
  }

  /** #120：单位增益从 0 线性升到 1（只有真实元素接在 `#gain` 上；测试的假元素没有这条链，什么都不做）。 */
  #rampGainFromSilence(ms: number): void {
    this.#currentRamp = { from: 0, to: 1, startMs: this.#clock.now(), durMs: Math.max(0, ms) }
    if (this.#mediaSource === null || this.#gain === null) return
    const now = audioManager.context.currentTime
    const gain = this.#gain.gain
    gain.cancelScheduledValues(now)
    gain.setValueAtTime(0, now)
    gain.linearRampToValueAtTime(1, now + Math.max(0, ms) / 1000)
  }

  /**
   * 出电台：收起来的整库队列原样放回（#99 的队列没被电台碰过）。
   * - `keepSounding`（#199：回主菜单、去选歌页都是）：电台那首正在响就让它接着放。库里也有这一集（`libraryTrack`）时认回库队列里那一项；
   *   否则作为「已不在库里的当前曲目」挂在库队列原来的当前曲目之后（与 300 的 `#missing` 同一条路），放完由 `ended` 接库里的下一首，那一刻它被拿掉，从不进整库队列。
   *   之后切走它的那次换曲交叉淡化（`#elementCarried`）。
   * - 否则（删全部之后电台作废），或它没在响：拆掉电台的元素；库里那首没有元素，之后的 `resume()` / 选歌页的开播从头起。
   * 元素若是进电台之前库里那首（电台还没放过），不动它。
   */
  exitRadio(options: { readonly keepSounding: boolean }): void {
    const radio = this.#radio
    if (radio === null) return
    const current = this.currentTrack
    const sounding = this.#playing || this.#pendingLoad === 'play' || this.#confirming
    const keep = options.keepSounding && sounding && this.#elementFromRadio && current !== null && this.#elementTrackId === current.id && this.#radioBuffering === null
    const s = radio.stash
    this.#radio = null
    this.#radioBuffering = null
    this.#queue = s.queue
    this.#order = s.order
    this.#currentPos = s.currentPos
    this.#shuffled = s.shuffled
    this.#roundSteps = s.roundSteps
    this.#missing = s.missing
    if (keep) {
      this.#elementCarried = true
      // #199：库里也有这一集（`libraryTrack`）且它在整库队列里：就是库里那一项在放。换成这张难度的身份、当前位置指向它，元素认作库里的那首（选歌页把它当全局选中，不换曲）。
      const home = current.libraryTrack
      const homeIndex = home === undefined || this.#missing.has(home.id) ? -1 : this.#queue.findIndex((t) => t.id === home.id)
      if (home !== undefined && homeIndex >= 0) {
        this.#queue = this.#queue.map((t, i) => (i === homeIndex ? home : t))
        this.#currentPos = this.#order.indexOf(homeIndex)
        this.#elementTrackId = home.id
        this.#elementFromRadio = false
      } else {
        const at = this.#currentPos < 0 ? this.#order.length : this.#currentPos + 1
        this.#queue = [...this.#queue, current]
        this.#order = [...this.#order.slice(0, at), this.#queue.length - 1, ...this.#order.slice(at)]
        this.#currentPos = at
        this.#missing = new Set([...this.#missing, current.id])
      }
    } else if (this.#elementFromRadio) {
      this.#releaseRetiring()
      this.#teardownElement()
    }
    this.#emit()
  }

  /** 电台期间：库那边的队列改动落在收起来的整库队列上（把它换进来改、再换回去，期间不发通知）。不在电台里直接改。 */
  #onLibraryQueue(apply: () => void): void {
    const radio = this.#radio
    if (radio === null) {
      apply()
      return
    }
    const swap = (): void => {
      const s = radio.stash
      radio.stash = { queue: this.#queue, order: this.#order, currentPos: this.#currentPos, shuffled: this.#shuffled, roundSteps: this.#roundSteps, missing: this.#missing }
      this.#queue = s.queue
      this.#order = s.order
      this.#currentPos = s.currentPos
      this.#shuffled = s.shuffled
      this.#roundSteps = s.roundSteps
      this.#missing = s.missing
    }
    const radioState = this.#radio
    this.#radio = null // 换进来改的时候按普通点唱机走（`setQueue` 等方法自己不认电台）
    swap()
    this.#muted++
    try {
      apply()
    } finally {
      this.#muted--
      swap()
      this.#radio = radioState
    }
  }

  /** #91：置「选歌页在前台」（官方 `beginLooping` / `endLooping` 的开关，见 `#songSelectActive`）。**只改标志，不 seek、不换曲、不 emit**：
   *  官方 `endLooping` 只关 `Looping`，在放的曲目照常放到自然结束；`beginLooping` 也只设 `RestartPoint`，不动播放位置。
   *  标志在两处被读：`#startTrack` 决定起播位置（选歌页 = 预览起点，其它 = 0），`ended` 监听器决定放完回预览起点还是接下一首。 */
  setSongSelectActive(active: boolean): void {
    this.#songSelectActive = active
  }

  /** 当前是不是「选歌页在前台」（`setSongSelectActive` 置的那个标志；测试钩子读它）。 */
  get songSelectActive(): boolean {
    return this.#songSelectActive
  }

  /** 对外显示的锁：挂着结算页音轨时不算锁（见 `JukeboxExternalTrack`：下一首、上一首要能把它换掉）。屏幕自己进出游玩取还的锁在 `#selectionLocked`。 */
  get selectionLocked(): boolean {
    return this.#selectionLocked && this.#external === null
  }

  /** 挂上 / 摘下结算页的音轨（`null` = 摘）。摘下不停它（谁摘谁负责）；状态变了发一次通知，浮层、工具栏据此刷新。 */
  setExternalTrack(track: JukeboxExternalTrack | null): void {
    if (this.#external === track) return
    this.#offExternalEnded?.()
    this.#external = track
    this.#offExternalEnded = track?.onEnded(() => this.#emit()) ?? null // 放完：`playing` 随之变假，订阅者当场收到
    this.#emit()
  }

  /** 点唱机要自己出声或换曲：先让结算页的音轨停掉。 */
  #dropExternal(): void {
    const external = this.#external
    if (external === null) return
    this.#offExternalEnded?.()
    this.#offExternalEnded = null
    this.#external = null
    external.stop()
  }

  get trackControlAllowed(): boolean {
    return this.#trackControlAllowed
  }

  /** 38g（DEBTS D169）：上锁 / 解锁全局选中，对应官方屏幕租约的取与还（`OsuScreenDependencies.cs:32` 取，
   *  `LeasedBindable.cs:104-118` 还；`ScreenStack.cs:68`、`:353` 在屏幕退出时归还）。
   *
   *  锁住时，换曲类入口一律**静默忽略**：`play(id)`、`next()`、`prev()`（连「播过 5 s 就重播当前」的 seek 一起挡，官方
   *  `MusicController.cs:244-245` 在 `:249-253` 之前返回）、`ensurePlaying(新 id)`。官方的失败语义同样是不抛、不记日志、
   *  返回 false / `None`（`MusicController.cs:244-245`、`:348-349`；`MusicKeyBindingHandler.cs:48`、`:56`），调用方
   *  （以后的 38f 热键处理器）自己读 `selectionLocked` 决定要不要弹提示。
   *
   *  不挡：`pause()`、`resume()`、`togglePlayPause()`、`ensurePlaying()` 无参 / 同一首、`toggleShuffle()`、`setQueue()`、
   *  `replaceQueueEntry()`——官方这些都不看 `beatmap.Disabled`（播放 / 暂停另看 `AllowTrackControl`，见 `setTrackControlAllowed()`）。
   *  值变化时 `#emit()`，浮层据此实时收起 / 恢复队列。 */
  setSelectionLocked(locked: boolean): void {
    if (this.#selectionLocked === locked) return
    this.#selectionLocked = locked
    this.#emit()
  }

  /** 38g（DEBTS D178）：置官方 `AllowTrackControl`（`OsuScreen.cs:231-232` 在进入屏幕时应用，`:200-212` 在恢复时还原）。
   *
   *  为假时：用户发起的 `pause(true)`、`resume(true)`、`togglePlayPause()` 静默忽略（官方 `MusicController.cs:176`、`:200`、
   *  `:214`），上一首、下一首、点选换曲同样不生效（`:244`、`:348`）。**屏幕自己发起的不拦**：`pause()`、`resume()`、
   *  `ensurePlaying()` 默认参数 `requestedByUser = false`，对应官方 `Play(requestedByUser: false)` / `Stop(false)`
   *  不读 `AllowTrackControl`（`:176`、`:200` 的条件都带 `requestedByUser &&`）——`App.svelte` 进游玩让位的 `pause()` 照常生效。 */
  setTrackControlAllowed(allowed: boolean): void {
    if (this.#trackControlAllowed === allowed) return
    this.#trackControlAllowed = allowed
    this.#emit()
  }

  /** 49e：置 / 清当前曲目的调整（`null` = 原速、保持音高）。立即作用于正在播或暂停中的元素（`playbackRate` 改了不会重新开播、不动位置），之后每首新曲目建好元素时同样带上。
   *  官方出处：`SongSelect.cs:132` `ApplyModTrackAdjustments => true`；`MusicController.cs:555-591` 打开时对当前曲目套所有 `IApplicableToTrack` mod；
   *  `OsuScreen.cs:200-230` 进出屏幕各自恢复——离开选歌页的那一端清除，由调用方（`SongSelect.svelte`）负责。 */
  setTrackAdjustment(adjustment: JukeboxTrackAdjustment | null): void {
    this.#adjustment = adjustment ?? NO_ADJUSTMENT
    if (this.#element) this.#applyAdjustment(this.#element)
  }

  get trackAdjustment(): JukeboxTrackAdjustment {
    return this.#adjustment
  }

  /** 把当前调整写到元素上。`preservesPitch` 先于 `playbackRate` 写：改速率时浏览器按当时的 `preservesPitch` 决定变不变调。 */
  #applyAdjustment(element: JukeboxElement): void {
    element.preservesPitch = this.#adjustment.preservePitch
    element.playbackRate = this.#adjustment.rate
  }

  /** 官方 `beatmap.Disabled || !AllowTrackControl`（`MusicController.cs:244`、`:348`）：换曲类入口的统一前置条件。 */
  #canChangeTrack(): boolean {
    return (!this.#selectionLocked || this.#external !== null) && this.#trackControlAllowed
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get currentTrack(): JukeboxTrack | null {
    const idx = this.getSnapshot().currentIndex
    return idx >= 0 ? (this.#queue[idx] ?? null) : null
  }

  /** #199：当前曲目是「已经不在库里的」那一首（电台出来时库里没有的那首、或库里刚删掉的正在播的那首，`#missing`）。选歌页进场时用它判断：这一首还在放时，
   *  挂载时的兜底选中只选中、不换曲（玩家自己选了别的谱面才切）。没有当前曲目时为假。 */
  get currentTrackMissing(): boolean {
    const track = this.currentTrack
    return track !== null && this.#missing.has(track.id)
  }

  /** 当前播放元素播到的位置（毫秒）——beatSync 挂载点（`src/shell/beatSync.ts` 的
   *  `BeatSyncSource.trackTimeMs`）用它驱动跟拍相位。没有当前播放元素（还没 `play()` 过/已
   *  `stop()`）时为 0；这不是"静息态"信号本身，调用方仍要用 `currentTrack === null` 判断要不要
   *  把 `source` 整体传 `null`（见 `beatSyncSource()`）。 */
  currentTimeMs(): number {
    if (this.#external !== null) return this.#external.timeMs()
    if (this.#radioBuffering !== null) return 0 // #87：缓冲中显示的是还没有元素的那一张，元素（若有）是上一张
    return (this.#element?.currentTime ?? 0) * 1000
  }

  /** 当前这次播放**开始时**的位置（毫秒）——不随时间推移变化，与 `currentTimeMs()`（实时位置）
   *  区分开。`null` = 还没有任何一次真正开始过的播放（`#teardownElement()` 会清空它）。
   *  给 `#currentStartSeconds` 字段一个真实用途，见其头注释（票面 item 6）。 */
  currentStartMs(): number | null {
    return this.#currentStartSeconds === null ? null : this.#currentStartSeconds * 1000
  }

  /**
   * 直接把当前播放元素的位置跳到指定毫秒——仅供**确定性 e2e 测试**用（例如让 kiai 边界触发类
   * 用例不必真的等上好几秒真实播放时间流逝，从而避免长真实等待窗口在云端并发负载下被
   * `requestAnimationFrame` 停顿撞上小概率错过），不是面向玩家的产品功能（玩家拖进度条走下面带
   * `AllowTrackControl` 守卫的 `seekTo`）。没有当前播放元素（还没 `play()` 过/已 `stop()`）时静默无操作。
   *
   * 这个方法只改变**播放位置**这一个底层事实，不模拟/绕过任何上层判定逻辑——调用方（测试）之后
   * 仍然要靠真实的 `requestAnimationFrame` 驱动的 `kiaiTick`/`stepFountainTrigger` 之类的生产代码
   * 自己去读到这个新位置、自己判断是否触发，这条 seek 只是缩短了"需要真实播放时间流逝多久才能
   * 到达目标时刻附近"这段等待，不改变触发逻辑本身有没有被真实跑到。
   */
  seekToMs(ms: number): void {
    if (!this.#element) return
    this.#element.currentTime = ms / 1000
  }

  /**
   * 132：当前曲目的总长（毫秒），进度条的 `EndTime`（官方 `NowPlayingOverlay.cs:337` `track.Length`）。取元素的 `duration`；
   * 元数据还没到（`NaN`）时退回队列里这首给的长度；没有曲目为 0。
   */
  currentLengthMs(): number {
    if (this.#external !== null) return this.#external.lengthMs()
    if (this.#radioBuffering !== null) return this.currentTrack?.lengthMs ?? 0
    const d = this.#element?.duration
    if (d !== undefined && Number.isFinite(d) && d > 0) return d * 1000
    return this.currentTrack?.lengthMs ?? 0
  }

  /**
   * 132：用户拖动 / 点击进度条的 seek。官方 `MusicController.SeekTo`（`MusicController.cs:129-139`）：不允许控制音轨
   * （`AllowTrackControl` 假，游玩与加载期间）时直接返回；选中被锁（`beatmap.Disabled`）不管它。没有当前元素时是空操作。
   * 与 `seekToMs`（e2e 钩子，不带守卫）不同，这是面向玩家的入口。
   */
  seekTo(ms: number): void {
    if (!this.#trackControlAllowed) return
    if (this.#external !== null) return // 结算页的音轨不支持拖动进度（官方此处可以；本仓的游玩时钟没有 seek 入口，留作后续）
    if (this.#radioBuffering !== null) return // #87：缓冲中还没有这一张的元素
    this.seekToMs(ms)
  }

  /** 便捷方法：把当前播放状态转成 `attachBeatSync` 需要的 `BeatSyncSource | null`——
   *
   *  **核实方证伪 #4 修复点**：早期版本只判断"有没有 `currentTrack`"，`pause()` 之后 `currentTrack`
   *  仍然非空（`pause()` 保留它，供 `resume()`），于是暂停之后节拍相位仍然继续跑、`beat-live` 仍然
   *  常亮——官方 `BeatSyncedContainer.cs:95`：`IsBeatSyncedWithTrack = BeatSyncSource.Clock.IsRunning`，
   *  时钟不走（暂停）时退回静息心跳。这里同理，必须额外判断 `#playing`；`#currentControlPoints`
   *  为空同样退回静息心跳（曲目还没真正加载成功过，例如刚 `play()` 但 `load()` 还在飞）。 */
  beatSyncSource(): { controlPoints: ControlPointInfo; trackTimeMs: number } | null {
    if (!this.#playing || !this.#currentControlPoints) return null
    return { controlPoints: this.#currentControlPoints, trackTimeMs: this.currentTimeMs() }
  }

  /** 替换队列。不主动改变播放状态——正在播的曲目即便不在新队列里也继续播，只是失去有效的
   *  `currentIndex`（与归档版本 `setQueue` 的语义一致：队列是"可选列表"，不是"播放控制"）。 */
  setQueue(tracks: readonly JukeboxTrack[]): void {
    if (this.#radio !== null) return this.#onLibraryQueue(() => this.setQueue(tracks)) // #87：电台期间改收起来的整库队列
    // **必须在改动 `#queue`/`#order` 之前读**：`currentTrack` 的 getter 是拿"旧 order 里的
    // `#currentPos`"去查——一旦先把 `#order` 换成新队列长度的顺序表，同一个 `#currentPos` 数字在
    // 新表里可能指向完全不同的下标，读出一首错的"当前曲目"（这里曾经先换 order 再读，
    // 结果在缩短/重排队列时把 currentTrack 读错，被下面两条测试当场抓到）。
    const track = this.currentTrack
    // 300：正在播的那首已经被库删掉（`retainPresent` 标记过）：留在队列末尾，它照常是当前曲目，播完或切走时再拿掉。
    // 没有被库删掉、只是不在新列表里的（例如选歌页在筛选），照旧失去 `currentIndex`，见上面的说明。
    const keep = track !== null && this.#missing.has(track.id) && !tracks.some((t) => t.id === track.id) ? track : null
    this.#queue = keep ? [...tracks, keep] : tracks.slice()
    this.#missing = new Set(keep ? [keep.id] : [])
    this.#order = this.#shuffled ? buildShuffleOrder(this.#queue.length, this.#rng) : sequentialOrder(this.#queue.length)
    this.#roundSteps = 0
    this.#currentPos = -1
    if (track) {
      const queueIndex = this.#queue.findIndex((t) => t.id === track.id)
      if (queueIndex >= 0) this.#currentPos = this.#order.indexOf(queueIndex)
    }
    this.#emit()
  }

  /** 300：库已变（设置页删了谱面）之后，按库里现在的集合 id 收队列（由 `jukeboxLibrarySync.ts` 调用）。
   *  不在库里的曲目：不是当前的，立刻拿掉；是当前的，留着，照常播完，离开它的那一刻才拿掉。顺序、当前位置与播放状态都不动。 */
  retainPresent(present: ReadonlySet<string>): void {
    if (this.#radio !== null) return this.#onLibraryQueue(() => this.retainPresent(present)) // #87：电台期间改收起来的整库队列（电台那张不在库里，不能被它拿掉）
    this.#missing = new Set(this.#queue.filter((t) => !present.has(t.id)).map((t) => t.id))
    if (this.#dropMissing()) this.#emit()
  }

  /** 300：拿掉队列里已经不在库里、又不是当前曲目的条目；顺序表与 `#currentPos` 跟着重排（当前曲目本身不会被拿掉）。返回是否动了队列。 */
  #dropMissing(): boolean {
    if (this.#missing.size === 0) return false
    const currentId = this.currentTrack?.id
    const dropped = new Set<number>()
    this.#queue.forEach((t, i) => {
      if (this.#missing.has(t.id) && t.id !== currentId) dropped.add(i)
    })
    if (dropped.size === 0) return false
    // 旧队列下标 → 新队列下标（被拿掉的是 -1）。
    const remap: number[] = []
    let kept = 0
    for (let i = 0; i < this.#queue.length; i++) remap.push(dropped.has(i) ? -1 : kept++)
    const order: number[] = []
    let pos = -1
    this.#order.forEach((queueIndex, p) => {
      const m = remap[queueIndex] ?? -1
      if (m < 0) return
      if (p === this.#currentPos) pos = order.length
      order.push(m)
    })
    for (const i of dropped) this.#missing.delete(this.#queue[i]!.id)
    this.#queue = this.#queue.filter((_, i) => !dropped.has(i))
    this.#order = order
    this.#currentPos = pos
    return true
  }

  toggleShuffle(): void {
    if (this.#radio !== null) return this.#onLibraryQueue(() => this.toggleShuffle()) // #87：电台只有一张，随机切的是收起来的整库队列
    this.#shuffled = !this.#shuffled
    const currentQueueIndex = this.getSnapshot().currentIndex
    this.#order = this.#shuffled ? buildShuffleOrder(this.#queue.length, this.#rng) : sequentialOrder(this.#queue.length)
    this.#roundSteps = 0
    this.#currentPos = currentQueueIndex >= 0 ? this.#order.indexOf(currentQueueIndex) : -1
    this.#emit()
  }

  /**
   * 撤销当前播放元素与它引用的 blob URL（38c，DEBTS D88）。
   *
   * 释放顺序必须是 `pause()` → `removeAttribute('src')` → `load()`，URL 撤销排在最后。原因：
   * `new Audio(url)` 之后若很快就撤销 URL，而元素的取流还在排队（快速换首、主线程繁忙时很常见），
   * Chromium 会对这条取流报 `net::ERR_FILE_NOT_FOUND`（type media）。只 `pause()` 不够：取流仍会
   * 去解析一个已经失效的 URL。摘掉 `src` 后 `load()` 按 HTML 规范中止仍在进行的取流、把元素复位为
   * NETWORK_EMPTY，此后撤销 URL 就没有进行中的取流会失败。`jukebox.test.mts` 的「撤销前先释放」
   * 用例断言了这个调用顺序；拔掉释放两步后那条用例必须红。
   *
   * 38e（DEBTS D100）：释放之后没有元素了，所以 `#playing` 在这里复位——官方 `IsPlaying` 问的是音轨是否
   * 真在走（见 `#pendingLoad` 注释），元素没了就不是在播。此前这里不复位，换首的加载窗口里浮层一直报「在播」。
   * `#generation++` 同时作废了任何在飞的加载，所以 `#pendingLoad` 也清掉；要播新曲目的 `#startTrack` 紧接着
   * 自己重设它。调用方（`#selectAndStart`/`#step`/`stop()`）都在调用之后 `#emit()`，订阅者当场收到新值。
   */
  #teardownElement(): void {
    this.#generation++
    this.#playing = false
    this.#pendingLoad = null
    this.#confirming = false
    const element = this.#element
    if (element) {
      element.pause()
      element.removeAttribute('src')
      element.load()
    }
    this.#element = null
    this.#mediaSource?.disconnect()
    this.#mediaSource = null
    // #120：电台淡入到一半就换曲：下一首从单位增益起，不接着那条斜坡。
    if (this.#gain !== null) {
      const now = audioManager.context.currentTime
      this.#gain.gain.cancelScheduledValues(now)
      this.#gain.gain.setValueAtTime(1, now)
    }
    this.#currentControlPoints = null
    this.#currentStartSeconds = null
    this.#elapsedBaseSeconds = 0
    this.#elementTrackId = null
    this.#elementFromRadio = false
    this.#elementCarried = false
    this.#currentRamp = null
    if (this.#objectUrl) {
      this.#host.revokeObjectUrl(this.#objectUrl)
      this.#objectUrl = null
    }
  }

  /**
   * #199 交叉淡化的前半：换曲时此刻在响的元素不停，摘成「淡出中」（它的音源从共用的 `#gain` 上摘下、单独接一个增益到音乐总线），
   * 当前元素的位置空出来给新的一首（随后的 `#teardownElement()` 不再碰它）。新的一首起播时 `#crossfadeRetiring` 让两边同时走斜坡。
   * 已有一条在淡出的先释放（同一时刻至多一条）。
   */
  #retireCurrent(): void {
    const element = this.#element
    if (element === null) return
    this.#releaseRetiring()
    const now = this.#clock.now()
    const volume = this.#mediaSource !== null && this.#gain !== null ? this.#gain.gain.value : rampVolumeAt(this.#currentRamp, now)
    let gain: GainNode | null = null
    const source = this.#mediaSource
    if (source !== null) {
      source.disconnect()
      gain = audioManager.context.createGain()
      gain.gain.value = volume
      gain.connect(audioManager.musicGain)
      source.connect(gain)
    }
    this.#retiring = { element, trackId: this.#elementTrackId, objectUrl: this.#objectUrl, mediaSource: source, gain, ramp: volume === 1 ? null : { from: volume, to: volume, startMs: now, durMs: 0 }, timer: null }
    this.#element = null
    this.#mediaSource = null
    this.#objectUrl = null
  }

  /** #199：淡出中的那一首在 `ms` 内降到无声，走完释放；新的一首（若有）同时从 0 升到 1（`#rampGainFromSilence`）。 */
  #crossfadeRetiring(ms: number, fadeInCurrent: boolean): void {
    const retiring = this.#retiring
    if (retiring === null) return
    const now = this.#clock.now()
    const from = retiring.gain?.gain.value ?? rampVolumeAt(retiring.ramp, now)
    retiring.ramp = { from, to: 0, startMs: now, durMs: Math.max(0, ms) }
    if (retiring.gain !== null) {
      const t = audioManager.context.currentTime
      retiring.gain.gain.cancelScheduledValues(t)
      retiring.gain.gain.setValueAtTime(from, t)
      retiring.gain.gain.linearRampToValueAtTime(0, t + Math.max(0, ms) / 1000)
    }
    if (fadeInCurrent) this.#rampGainFromSilence(ms)
    if (retiring.timer !== null) this.#clock.clearTimeout(retiring.timer)
    retiring.timer = this.#clock.setTimeout(() => {
      if (this.#retiring === retiring) this.#releaseRetiring()
    }, Math.max(0, ms))
  }

  /** #199：释放淡出中的那一首（顺序同 `#teardownElement`：暂停、摘 `src`、`load()`，最后撤销 URL）。没有就什么都不做。 */
  #releaseRetiring(): void {
    const retiring = this.#retiring
    if (retiring === null) return
    this.#retiring = null
    if (retiring.timer !== null) this.#clock.clearTimeout(retiring.timer)
    retiring.element.pause()
    retiring.element.removeAttribute('src')
    retiring.element.load()
    retiring.mediaSource?.disconnect()
    retiring.gain?.disconnect()
    if (retiring.objectUrl !== null) this.#host.revokeObjectUrl(retiring.objectUrl)
  }

  #ensureGain(): GainNode {
    if (this.#gain) return this.#gain
    const gain = audioManager.context.createGain()
    gain.gain.value = 1
    gain.connect(audioManager.musicGain)
    this.#gain = gain
    return gain
  }

  /** 见 `#analyser` 字段头注释。不连去任何下游（分析器只用来读数据，不需要参与声音输出链路）。
   *
   *  修复轮 3（leader 裁定 2026-09-23 item 6）：官方 `BassAmplitudeProcessor.cs:47`
   *  `channel.Mixer.ChannelGetData(channel, frequencyData, (int)DataFlags.FFT512)`——BASS 用的
   *  FFT 尺寸就是 512（对应 `ChannelAmplitudes.AMPLITUDES_SIZE=256` 个频段，`FFT512` 产出
   *  `512/2=256` 个 bin，逐字吻合）。`AnalyserNode.fftSize` 是 Web Audio 里同一概念的参数
   *  （同样是"喂给 FFT 的时域采样点数"，同样产出 `fftSize/2` 个频段），默认值 2048 会把
   *  `LogoVisualiser.svelte` 取的前 200 个 bin 限制在约 0–4.7kHz（`sampleRate/fftSize` 每 bin
   *  的频宽在默认设置下太窄）；改成 512 后每个 bin 的频宽扩大 4 倍，前 200 个 bin 覆盖约
   *  0–17kHz，与官方 200 根条形实际覆盖的频段对齐。 */
  #ensureAnalyser(): AnalyserNode {
    if (this.#analyser) return this.#analyser
    const analyser = audioManager.context.createAnalyser()
    analyser.fftSize = 512
    // 历史记录（修复轮 5/6 分别加过 `smoothingTimeConstant=0`/`maxDecibels=0`，本轮撤掉）：
    // 两个属性都只影响 `getFloatFrequencyData()`/`getByteFrequencyData()` 这两个频域方法的输出
    // （前者是跨帧指数平滑，后者是 dB 值到 0..255 的量程钳位），对 `getFloatTimeDomainData()`
    // （本文件读的是这个）完全不生效——修复轮 7 item 2 起 `LogoVisualiser.svelte` 改成读原始
    // 时域采样自己做 DFT（`logoVisualiser.ts` 的 `spectrumAmplitudes()`），不再调用任何频域方法，
    // 这两个属性因此变成没有消费者的死配置，连同它们当初解决的问题记录一并移除——保留会让后来的
    // 读者误以为它们还在影响什么。
    this.#analyser = analyser
    return analyser
  }

  /** 供 `src/screens/menu/logoVisualiser.ts` 的 `attachLogoVisualiser` 使用：`AnalyserNode` 本身
   *  始终存在（惰性创建，不因为"还没有曲目在播"就返回 null）——没有真实音源接上时
   *  `getByteFrequencyData()` 读到的是全零静音，这与"没有可用音频源"该有的降级行为天然一致，
   *  调用方不需要为这个方法本身做 null 判断（要不要驱动频谱环，判 `beatSyncSource()`/
   *  `currentTrack` 是否为空即可，那才是"有没有相关谱面在播"的权威信号）。 */
  getAnalyser(): AnalyserNode {
    return this.#ensureAnalyser()
  }

  /** 左右声道分析器组：一个 `ChannelSplitterNode(2)` 把立体声拆成两条单声道支线，各自接一个
   *  `AnalyserNode`（`splitter.connect(left, 0)` / `splitter.connect(right, 1)`）。见上面三个字段
   *  头注释——主菜单 `MenuSideFlashes` 要的是官方 `ChannelAmplitudes.LeftChannel`/`RightChannel`
   *  那样左右分开的振幅，不能像频谱环那样拿整体响度近似。惰性创建、跨调用复用同一组实例的写法与
   *  `#ensureAnalyser()` 一致（每首新曲目只是把新的 `#mediaSource` 重新接上同一个 splitter）。
   *  不连去任何下游（分析器只用来读数据，不参与声音输出链路）。 */
  #ensureStereoAnalysers(): { splitter: ChannelSplitterNode; left: AnalyserNode; right: AnalyserNode } {
    if (this.#channelSplitter && this.#leftAnalyser && this.#rightAnalyser) {
      return { splitter: this.#channelSplitter, left: this.#leftAnalyser, right: this.#rightAnalyser }
    }
    const splitter = audioManager.context.createChannelSplitter(2)
    const left = audioManager.context.createAnalyser()
    const right = audioManager.context.createAnalyser()
    splitter.connect(left, 0)
    splitter.connect(right, 1)
    this.#channelSplitter = splitter
    this.#leftAnalyser = left
    this.#rightAnalyser = right
    return { splitter, left, right }
  }

  /** 由 `#ensureStereoAnalysers()` 拆出的左声道分析器——头注释与 `getAnalyser()` 同款：分析器本身
   *  恒非 null（惰性创建，不因为"还没有曲目在播"就返回 null），没有真实立体声音源接上时
   *  `getByteFrequencyData()`/`getByteTimeDomainData()` 读到的是全零静音，这与"没有可用音频源"
   *  该有的降级行为天然一致，调用方不需要为这个方法本身做 null 判断。供主菜单 `MenuSideFlashes`
   *  读取官方的 `ChannelAmplitudes.LeftChannel`。 */
  getLeftAnalyser(): AnalyserNode {
    return this.#ensureStereoAnalysers().left
  }

  /** 与 `getLeftAnalyser()` 成对，见其头注释——对应官方 `ChannelAmplitudes.RightChannel`。 */
  getRightAnalyser(): AnalyserNode {
    return this.#ensureStereoAnalysers().right
  }

  /** @param autoAdvanceBudget #91：顺播（非选歌页 `ended`）专用——这首加载失败时还能自动往后跳几次（0 = 不跳，手动换曲与选歌页都是 0）。
   *  @param startAt 起播位置的来源：`'screen'` = 按此刻的屏幕（选歌页是预览点，其它屏是 0）；`'zero'` = 一律曲目的 0:00（主动操作：浮层点曲目、下一首、上一首、热键）。
   *  **有意偏离官方（产品裁定）**。官方 `SongSelect.cs:512-521` `beginLooping`（`:734` 进屏）在选歌页期间 `PrepareTrackForPreview(true)`，
   *  此后音轨 `Restart()` 一律回 `RestartPoint`（预览点）：选歌页上按下一首 / 上一首（`MusicController.cs:346-373`、`:242-252` 的 `restartTrack()`，`:448-453`）也是从预览点起。
   *  本站要求用户主动点歌 / 切歌从头放整首；只有选歌页轮播选行（`ensurePlaying(id)`）才从预览点起，放完回预览点的循环（`ended` 监听器）照旧。 */
  async #startTrack(track: JukeboxTrack, autoAdvanceBudget = 0, startAt: 'screen' | 'zero' | number | (() => number) = 'screen', crossfadeMs = 0): Promise<boolean> {
    songSelectPreviewPlayer.stop() // 见文件头注释：单向打断选歌页自己的预览，防止叠音。
    // #199：切走从漫游带出来的那首（选歌页选了别的谱面、点了下一首）同样交叉淡化。
    const fadeMs = crossfadeMs > 0 ? crossfadeMs : this.#elementCarried ? CARRIED_TRACK_CROSSFADE_MS : 0
    // #199：要交叉淡化、且此刻在响：旧的那首摘成「淡出中」接着响，等这一首起播再一起走斜坡（加载期间不断音）。
    if (fadeMs > 0 && this.#playing && this.#element !== null) this.#retireCurrent()
    this.#teardownElement()
    const myGeneration = this.#generation
    this.#elementTrackId = track.id
    this.#elementFromRadio = this.#radio !== null // #87：电台起播的（放完交给会话；退出电台时按 Q6 处理）
    // 38e：进入加载窗口。换首/点选本来就是「要播」；窗口里的 pause() 会改成 'hold'。
    // #73：试听占着音频时，加载完成后只建好元素、不播（'hold'），并记下放回时要接着播。
    this.#pendingLoad = this.#previewHeld ? 'hold' : 'play'
    if (this.#previewHeld) this.#resumeAfterHold = true

    let loaded: JukeboxLoadedTrack
    try {
      loaded = await track.load()
    } catch {
      // 惰性加载失败（例如底层归档已被逐出内存）——按本文件一贯的"预览播放失败不是用户可见
      // 错误"降级，不抛，只是这一首放不出来。
      // 38e：窗口到此关闭。必须清掉 `#pendingLoad`，否则它悬在那里，之后的 `resume()` 会以为
      // 「加载还在飞」而什么都不做。只清自己这一代的：被更晚的调用取代了，窗口归它。
      if (myGeneration === this.#generation) {
        this.#pendingLoad = null
        // #199：新的这首放不出来，交叉淡化等着的上一首也淡出收掉（不留一条没人管的声音）。
        this.#crossfadeRetiring(fadeMs, false)
        this.#emit() // 快照的 `startPending` 由真变假，订阅者当场收到
        // #91：顺播链不能因为一首放不出来就断掉——跳到再下一首，预算用完（最多试完一轮队列）就停在这里。
        if (autoAdvanceBudget > 0) this.#step(1, autoAdvanceBudget - 1)
      }
      return false
    }
    if (myGeneration !== this.#generation) return false // 加载期间已经被更晚的一次调用取代

    const url = this.#host.createObjectUrl(loaded.audioBytes)
    if (myGeneration !== this.#generation) {
      // 38c（DEBTS D88）：这里还没有任何 `<audio>` 引用这个 URL（元素要到下面才 `createElement`），
      // 不存在进行中的取流需要先中止，直接撤销即可。「先释放元素、再撤销」只针对 `#teardownElement()`
      // 里已经存在的元素。（上一道代号检查与本检查之间没有 await，当前实现下这条分支走不到，只是防御性的。）
      this.#host.revokeObjectUrl(url)
      return false
    }
    // 38e：窗口关闭，读出窗口里最后的意图。从这里到下面的 `await element.play()` 之间没有 `await`，
    // 意图不会再变；之后的 `pause()` 走 `this.#element?.pause()` 那条路（浏览器会让挂起的 `play()` 以
    // `AbortError` 拒绝，落进下面的 catch）。
    const playWhenLoaded = this.#pendingLoad === 'play'
    this.#pendingLoad = null
    this.#objectUrl = url
    this.#currentControlPoints = loaded.controlPoints

    // 官方 `WorkingBeatmap.PrepareTrackForPreview`（`WorkingBeatmap.cs:123-140`）：`Track.Looping = true` + `Track.RestartPoint = previewTime`（含 0.4×
    // 长度回退与 `MusicController.DELAY_BEFORE_FADE` 提前量，`previewStartMs()` 已经是这条换算规则的移植）——**循环回的是预览起点，不是曲目开头 0**。
    // `HTMLAudioElement.loop` 原生行为是"播完跳回 0"，语义不对，因此这里不用它，改成手动监听 `ended` 事件自己 seek 回预览起点再重新 `play()`。
    //
    // #91：这套预览语义只属于选歌页（官方只有 `SongSelect.cs:512-521` `beginLooping` 才调 `PrepareTrackForPreview(true)`，`:734`）。其它屏幕（主菜单等）的曲目整首从 0 起播
    // （`MusicController.restartTrack` → `Track.Restart()`，`RestartPoint` 缺省 0，`MusicController.cs:448-453`），放完由 `ended` 接下一首（`:544-548` `onTrackCompleted`）。
    // 起播位置按**此刻**的屏幕定（`await track.load()` 之后读，避开屏幕切换与加载的先后竞态）；放完时的循环 / 接续在 `ended` 触发那一刻再读一次标志，不在这里捕获。
    const previewSeconds = previewStartMs(track.previewTime, track.lengthMs) / 1000
    // #87：电台给的是具体位置（缓冲转正时接上试听的位置），此刻才求值。
    const explicitMs = typeof startAt === 'number' ? startAt : typeof startAt === 'function' ? startAt() : null
    const startSeconds = explicitMs !== null ? Math.max(0, explicitMs) / 1000 : this.#songSelectActive && startAt === 'screen' ? previewSeconds : 0
    this.#currentStartSeconds = startSeconds
    this.#elapsedBaseSeconds = startSeconds
    const element = this.#host.createElement(url)
    element.currentTime = startSeconds
    this.#applyAdjustment(element) // 49e：新曲目带当前调整（选歌页按已选 mod 设的速率与变调方式）
    element.addEventListener('ended', () => {
      if (myGeneration !== this.#generation) return // 已被更晚一次调用取代，不要复活一个过期的循环
      if (this.#radio !== null) {
        // #87：电台期间放完。电台起播的这一首交给会话（按「听过」前进，控制器随后放下一张）；进电台之前库里那首放完就停在这里（电台队列里没有它的下一首）。
        // 退出电台之后才放完的电台曲目（Q6 主菜单让它放完）不走这里，走下面普通的接下一首。
        this.#playing = false
        this.#confirming = false
        this.#emit()
        // #199：读此刻的标记，不读建元素时的：库里那首被电台接过去（`adoptRadio`）之后，它放完同样交给会话。
        if (this.#elementFromRadio) this.#radio.port.onEnded()
        return
      }
      if (!this.#songSelectActive) {
        // #91：非选歌页放完 = 官方 `onTrackCompleted`（`MusicController.cs:544-548`）：`!Looping && !beatmap.Disabled && AllowTrackControl` 才 `NextTrack`。
        // `#step` 自带 `#canChangeTrack()`（= `!Disabled && AllowTrackControl`）与「库里没有可换的曲目」两道前置；没换成就没有新一代，这条元素已经放完，`#playing` 随之变假。
        // 试听占用（`#previewHeld`）时照样排下一首：`#startTrack` 见到占用会只建元素不出声并记放回意图，放回时 `resume()` 从 0 接着放。
        this.#step(1, Math.max(0, this.#queue.length - 1))
        if (myGeneration === this.#generation) {
          this.#playing = false
          this.#confirming = false
          this.#emit()
        }
        return
      }
      element.currentTime = previewSeconds
      this.#elapsedBaseSeconds = previewSeconds // 循环回绕 = 新的一轮起播：「上一首」的已播时长从这一轮的预览点重新算（见 `prev()`）
      if (this.#previewHeld) return // #73：试听占着音频，不在它底下重播；放回时 `resume()` 从预览起点接着播
      // 修复轮 6 item 6（核实第 5 轮三·3，更正）：此前这里把 AbortError 的成因写成应用自己的
      // `pause()` 与这次重播交叉，并引了一个具体行号——这条因果叙述没有证据，引用的行号也已过期。
      // 第 4 轮实测的报错原文是 `The play() request was interrupted because a pause was requested
      // by the browser`（浏览器侧发起的暂停），不是应用调用 `pause()` 对应的「interrupted by a
      // call to pause()」；本条用例的 `silentWav` 只有 50 个采样（约 1ms），ended→重播在空转，
      // 浏览器侧打断的具体触发点没有查清，因此不再主张成因。接 `.catch` 这个修复本身仍然成立
      // ——未处理的 rejection 在 Playwright 里表现成 `pageerror: The play() request was
      // interrupted...`，被 `collectPageErrors` 断言成生产缺陷。
      // 按 HTMLMediaElement 语义分流：`AbortError` 静默吞掉（预期路径，与本文件其它"降级不抛"
      // 分支同一惯例）；其它原因（例如解码失败）不能悄悄吞——本文件其它静默降级分支都有一条
      // 用户可感知的替代路径（例如自动播放被拒时用户随时可以手动点开），这里没有：循环播放会
      // 静默停摆且不留任何痕迹，比抛出更糟。用 `console.error` 暴露（`collectPageErrors` 已经在
      // 收集 `console.error`，端到端断言 `errors==[]` 会照样抓到它）而不是重新 `throw`——在
      // `.catch` 回调内部重新抛出会产生第二个未处理 rejection，堆栈指向这一行而不是真正的调用点，
      // 对排查没有帮助，在 `node --test` 环境下未处理 rejection 还会直接让测试进程非正常退出。
      element.play().catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        console.error('[jukebox] looping replay: play() failed unexpectedly (not an AbortError cancellation)', err)
      })
    })
    this.#element = element

    void audioManager.resume()
    try {
      // `MediaElementAudioSourceNode` 只有真实 `HTMLAudioElement` 才有——测试注入的假 host 不提供
      // 真实 `Audio`，也没有 `HTMLAudioElement` 这个全局（`node --test` 没有 DOM），这里防御性地
      // 跳过接线，只驱动 play()/pause() 语义。`typeof` 检查而不是直接 `instanceof`：后者在
      // `HTMLAudioElement` 未声明的环境里会抛 `ReferenceError`，虽然外层 try/catch 也能兜住，
      // 但那是意外撞上的兜底，不是本来就该依赖的路径。
      // 离线渠道：元素是 Web Audio 实现（`channel/webAudioJukeboxHost.ts`），自带一个输出节点，照样接进下面三条链路。
      const output = (element as { output?: AudioNode }).output
      if ((typeof HTMLAudioElement !== 'undefined' && element instanceof HTMLAudioElement) || output) {
        this.#mediaSource = output ?? audioManager.context.createMediaElementSource(element as HTMLAudioElement)
        this.#mediaSource.connect(this.#ensureGain())
        // 05b 号票：并列接一路到频谱环分析器，不影响上面那条播放链路（见 `#analyser` 字段头注释）。
        this.#mediaSource.connect(this.#ensureAnalyser())
        // 主菜单侧翼闪光：再并列接一路左右声道拆分，不影响上面两条链路（见 `#channelSplitter`
        // 字段头注释）。
        this.#mediaSource.connect(this.#ensureStereoAnalysers().splitter)
      }
    } catch {
      // 同一个 element 被重复 createMediaElementSource 会抛——teardown 已经清过上一次的引用，
      // 理论上不会走到这里，仍然按本文件"宁可静默降级也不抛"的一贯风格兜底。
    }

    // 38e：窗口里有人按了暂停——元素已建好、停在预览起点，但不 `play()`（官方「音轨在、没在走」的暂停态，
    // 见 `#pendingLoad` 注释）。`#playing` 本来就是假、窗口开始时已经 `#emit()` 过，没有状态变化要通知。
    if (!playWhenLoaded) {
      this.#releaseRetiring() // #199：窗口里有人要它停：交叉淡化等着的上一首一起停
      return true
    }

    // #199：上一首还在响（交叉淡化等着）：两边同时走斜坡；这一次没要交叉淡化（被更晚的普通换曲取代了）就直接停掉上一首。
    if (fadeMs > 0) this.#crossfadeRetiring(fadeMs, true)
    else this.#releaseRetiring()

    // 加载完成要播：纪元沿用当前值，不递增——入口的 `#teardownElement()` 已经 `#generation++`，之前任何请求都被代号挡住；
    // 之后的 `pause()`/`resume()` 会递增纪元，使这条链失效（见 `#playEpoch`）。
    const myEpoch = this.#playEpoch
    this.#confirming = true
    await this.#playElement(element, myGeneration, myEpoch)
    return true
  }

  /**
   * 对已建好的元素发出 `play()` 并收尾——`#startTrack`（加载完成之后）与 `resume()`（恢复已暂停的元素）共用。
   * 调用方在**请求发出时**已经取好纪元 `myEpoch`、置好 `#confirming`（见 `#playEpoch`）；这里兑现与拒绝之后都先比
   * `myEpoch === #playEpoch`，不等就是之后有人 `pause()` 过或发起了更新的请求，这条链不再改状态。所以
   * 「`play()` 挂起期间落进来的暂停」不会被随后兑现的 `play()` 覆盖（真实浏览器里挂起的 `play()` 会被 `pause()` 以
   * `AbortError` 拒绝，这里对「照样兑现」的情形同样安全），旧请求迟到的拒绝也清不掉新请求的意图。
   */
  async #playElement(element: JukeboxElement, myGeneration: number, myEpoch: number): Promise<void> {
    try {
      await element.play()
    } catch {
      // 自动播放策略拒绝（尚无用户手势），或被 `pause()` 中止——与 `songSelectPreview.ts` 同样的降级：预览播放失败
      // 不是用户可见错误。只有「还是这一代、且自己还是最新一次请求」才收尾：已被取代（换曲）的归新的那一代，
      // 之后有过 `pause()`/`resume()` 的归那次调用。
      if (myGeneration === this.#generation && myEpoch === this.#playEpoch) {
        this.#confirming = false
        this.#playing = false
        this.#emit()
      }
      return
    }
    if (myGeneration !== this.#generation) return // 加载期间/等待期间被取代，teardown 已经复位
    if (myEpoch !== this.#playEpoch) return // 兑现之前被 `pause()` 取消，或已有更新的请求接手：不置 `#playing`
    this.#confirming = false
    this.#dropExternal()
    this.#playing = true
    this.#emit()
  }

  /** 把队列里已有的一条曲目原地换成新的元数据/加载器（同一个 `id`，不改变它在队列里的位置、
   *  不重新洗牌、不清 `#roundSteps`）。不在队列里则是空操作。
   *
   *  **核实方证伪第二轮 #3 修复（第三处）**：`SongSelect.svelte` 的 `$effect` 按"谱面集"粒度
   *  （`uniqueSetRows`，每个集合只留排序后第一次出现的那个难度）构建 `setQueue()` 的队列——这与
   *  官方 `MusicController` 遍历 `BeatmapSet` 时用 `.Beatmaps.First()` 取代表难度的粒度一致
   *  （`git show pinned-b11b274d:osu.Game/Overlays/MusicController.cs` 的 `getNextRandom`/`prev`：
   *  `changeBeatmap(beatmaps.GetWorkingBeatmap(playableSet.Value.Beatmaps.First()))`），**但那只是
   *  点唱机自己"换到另一首歌"时的导航粒度**。用户在选歌页里点选的是一个**具体难度**，官方对应的
   *  是 `Beatmap.Value`（全局当前选中难度）——`ensurePlayingSelected`/`beginLooping()` 读的是
   *  `Beatmap.Value.Track`/`PrepareTrackForPreview`，即**选中的那个具体难度**的音频与
   *  `PreviewTime`，不是"这个集合排序后第一个难度"的代表值。`SongSelect.svelte` 的
   *  `selectRow()` 因此在调 `ensurePlaying()` 之前先用这个方法把队列里对应 `id` 的那个槽位换成
   *  选中难度自己的 `previewTime`/`lengthMs`/`load`——队列导航（next/prev/随机）仍然按"集合"
   *  粒度移动，只是"当前播放的这一条"的音源换成了真正被点开的那个难度。 */
  replaceQueueEntry(track: JukeboxTrack): void {
    if (this.#radio !== null) return this.#onLibraryQueue(() => this.replaceQueueEntry(track))
    const idx = this.#queue.findIndex((t) => t.id === track.id)
    if (idx < 0) return
    this.#queue[idx] = track
    this.#emit()
  }

  /** `replaceQueueEntry` 的「没有就加」版：同 `id` 已在队列里就原位替换（同 `replaceQueueEntry`），不在就**追加到队尾**。选歌页选中一行时用它——目标集合可能还没进队列
   *  （队列由另一条 `$effect` 推进来，还没跑；或刚导入 / 刚下载的集合），此前这里静默空操作，点唱机就留在旧曲目上。
   *  追加只往 `#queue` 与 `#order` 末尾各加一项：当前位置、本轮洗牌的顺序与已走步数都不动（新曲目在本轮最后才轮到），不打断「一轮内不重复」。
   *  这个 `id` 若被 `retainPresent` 标过缺（库里删过又导入回来），此刻不再算缺。 */
  upsertQueueEntry(track: JukeboxTrack): void {
    if (this.#radio !== null) return this.#onLibraryQueue(() => this.upsertQueueEntry(track))
    const idx = this.#queue.findIndex((t) => t.id === track.id)
    if (idx >= 0) {
      this.#queue[idx] = track
    } else {
      this.#queue = [...this.#queue, track]
      this.#order.push(this.#queue.length - 1)
    }
    this.#missing.delete(track.id)
    this.#emit()
  }

  /** 库里有、队列里没有的曲目追加进来（`jukeboxLibrarySync.ts` 在库变了——导入、下载——之后调；与 `retainPresent` 成对）。已在队列里的条目（含用户选的具体难度）、当前曲目、
   *  播放状态、洗牌顺序都不动；没有要追加的就什么都不做（队列引用不变）。官方 `MusicController` 的候选是全库可用谱面集（`getBeatmapSets()`，`MusicController.cs:459-464`），
   *  不看选歌页的筛选；所以队列要随库增长，不能只靠选歌页挂载时推一次。 */
  addMissing(tracks: readonly JukeboxTrack[]): void {
    if (this.#radio !== null) return this.#onLibraryQueue(() => this.addMissing(tracks)) // #87：库里新进的集合进收起来的整库队列，不进电台
    const have = new Set(this.#queue.map((t) => t.id))
    const fresh = tracks.filter((t) => {
      if (have.has(t.id)) return false
      have.add(t.id)
      return true
    })
    let changed = false
    for (const t of tracks) changed = this.#missing.delete(t.id) || changed
    if (fresh.length > 0) {
      const base = this.#queue.length
      this.#queue = [...this.#queue, ...fresh]
      for (let i = 0; i < fresh.length; i++) this.#order.push(base + i)
      changed = true
    }
    if (changed) this.#emit()
  }

  /** 用给定 `id` 定位队列位置并（重新）开始播放——不触碰 `#userPauseRequested`，供
   *  `ensurePlaying()` 的"新曲目"分支复用（官方 `ensurePlayingSelected()` 里的
   *  `music.Play(isNewTrack)` 调用没有传 `requestedByUser`，因此不清空
   *  `UserPauseRequested`——见该字段头注释的默认参数分析）。用户显式点选一首曲目视为一轮的
   *  新起点——`#roundSteps` 归零，不与「点选之前恰好走到哪一步」纠缠。 */
  #selectAndStart(trackId: string, bypassLock = false, startAt: 'screen' | 'zero' = 'screen'): boolean {
    // 38g：官方选歌页设全局选中（`SongSelect.cs:545-563` `Beatmap.Value = …`）在租约期间被禁用。`play(id)` 在入口就返回，
    // 走到这里的只有 `ensurePlaying(新 id)`。
    if (this.#selectionLocked && !bypassLock) return false
    if (this.#missing.has(trackId)) return false // 300：已经不在库里，不播
    const queueIndex = this.#queue.findIndex((t) => t.id === trackId)
    if (queueIndex < 0) return false
    const orderPos = this.#order.indexOf(queueIndex)
    this.#currentPos = orderPos
    this.#trackChangeDirection = 'none'
    this.#roundSteps = 0
    const track = this.#queue[queueIndex]!
    this.#dropMissing() // 300：离开的旧当前曲目若已不在库里，此刻拿掉（`track` 已经取出，下标变了也不影响）
    void this.#startTrack(track, 0, startAt).catch(ignoreReportedStorageFailure)
    this.#emit()
    return true
  }

  /**
   * 进选歌页的渐回（D170）。官方 `SongSelect.onArrivingAtScreen`（`SongSelect.cs:721-732`）：`OnEntering`（`:663-668`）与
   * `OnResuming`（`:671-676`）都走，`!music.IsPlaying` 时 `DuckMomentarily(0, …)`，音量从 0 以 800 ms OutQuint 渐回，
   * 开播不突然出声。调用方要在开播（`resume` / `play`）之前调用，否则读到的已经是在播。
   * `#playing` 对应官方 `IsPlaying`（`MusicController.cs:120`）。duck 落在音乐总线上（`audioManager`），与官方 `TrackMixer` 一致；
   * 这里的单位增益（`#ensureGain`）不动。
   */
  duckForArrival(): void {
    if (this.#playing) return
    audioManager.duckMusicMomentarily(0, SONG_SELECT_ARRIVAL_DUCK)
  }

  /** 播放 `queue` 中的某一首（按 id）；不在队列里则是空操作。**这是一次用户显式的"就放这首"
   *  请求**（例如点唱机浮层里直接点队列中的一项）——对应官方 `Play(requestedByUser: true)` 分支，
   *  清空 `UserPauseRequested`（`MusicController.cs`：`if (requestedByUser) UserPauseRequested =
   *  false;`），保证"用户刚手动选了一首"之后，`ensurePlaying()` 不会因为一个已经过期的手动暂停
   *  标记而拒绝之后的自动续播。选歌页的 `selectRow()`**不**调这个方法——它调的是下面语义更贴切
   *  的 `ensurePlaying()`，见其头注释与核实方证伪第二轮 #1/#3。
   *
   *  `startAt` 缺省 `'zero'`：用户主动点歌从 0:00 起播整首（偏离官方，见 `#startTrack`）。选歌页进场时对当前曲目的重开（`SongSelect.svelte` 的 `'enter'` 路径，
   *  官方 `Play(restart: true)` 回预览点）传 `'screen'`，照屏幕走。 */
  play(trackId: string, startAt: 'screen' | 'zero' = 'zero'): void {
    // 38g：必须在清 `#userPauseRequested` **之前**返回——被忽略的点选不是一次生效的「用户显式要播」。
    if (!this.#canChangeTrack()) return
    if (this.#radio !== null) {
      // #87：电台队列只有在播的那一张：点它 = 接着播；别的 id（库那边的调用）不换曲。
      if (trackId === this.currentTrack?.id && !this.#playing && this.#radioBuffering === null) this.resume(true)
      return
    }
    if (this.#missing.has(trackId)) return // 300：已经不在库里，不播（也不算一次用户的显式播放请求）
    const hadExternal = this.#external !== null // 挂着结算页音轨时 `canChangeTrack` 放行了锁；停掉它之后挂载状态没了，这一次换曲要明说绕过
    this.#dropExternal()
    this.#userPauseRequested = false
    this.#selectAndStart(trackId, hadExternal, startAt)
  }

  /** @param requestedByUser 官方 `Stop(bool requestedByUser = false)`：只会把
   *  `UserPauseRequested` **置真**（`|=`），从不在这里清它——清空只发生在一次显式的
   *  `requestedByUser: true` 的 `Play`/`Resume`（见 `resume()`/`play()`）。
   *
   *  **核实方证伪第二轮 #1**：`App.svelte` 的 `handleStart`/`handleWatch`（进入实况游玩）调用
   *  这个方法时用默认参数 `false`——这是"让位"而不是"用户要暂停"，不能触碰
   *  `#userPauseRequested`，否则回到壳层后即使用户从没手动暂停过点唱机，也会因为这个标记被
   *  误置真而永远不自动恢复。`JukeboxPopover.svelte` 的暂停按钮走 `togglePlayPause()`，那里传
   *  `true`。 */
  pause(requestedByUser = false): void {
    // 38g（D178）：官方 `Stop(requestedByUser)`：不允许控制音轨时用户发起的暂停直接返回（`MusicController.cs:200-201`）。
    if (requestedByUser && !this.#trackControlAllowed) return
    if (requestedByUser) this.#userPauseRequested = true
    if (this.#previewHeld) this.#resumeAfterHold = false // #73：试听期间有人要它停（用户暂停、进入游玩让位）：放回时不接着播
    // #17 PR-1：挂着结算页的音轨时，它就是当前音源：暂停落在它身上（用户暂停的标记上面已经置了；偏移向导等系统让位也走这里）。点唱机自己那条早已让位，不用再动。
    if (this.#external !== null) {
      this.#external.pause()
      this.#emit()
      return
    }
    // 38e：加载窗口里还没有元素可 pause()——把意图记下来，加载完成后建好元素但不播（见 `#pendingLoad`）。
    // 用户暂停与系统让位都算：两者都是「现在不要响」，区别只在 `#userPauseRequested`，由上一行单独处理。
    if (this.#pendingLoad !== null) this.#pendingLoad = 'hold'
    // 38e②：元素已经在、但 `play()` 还没兑现（含 `resume()` 正在等 `audioManager.resume()`）——取消那些请求：
    // 纪元递增，之前发出的请求（等待中的、`play()` 挂起的）之后兑现/拒绝/等待结束都不再有权改状态；
    // 意图置假，快照的 `startPending` 立刻变假（见 `#playEpoch`、`#confirming`）。
    this.#playEpoch++
    this.#confirming = false
    this.#element?.pause()
    this.#releaseRetiring() // #199：交叉淡化中淡出的上一首也一起停（「现在不要响」）
    this.#playing = false
    this.#emit()
  }

  /** @param requestedByUser 官方 `Play(bool restart, bool requestedByUser = false)`：只有
   *  `requestedByUser: true` 才会把 `UserPauseRequested` 清回 `false`。`ensurePlaying()` 的
   *  "旧曲目、继续播放"分支调用这个方法时用默认参数 `false`——对应 `ensurePlayingSelected()` 里
   *  `music.Play(isNewTrack)` 同样不传 `requestedByUser` 这件事。 */
  resume(requestedByUser = false): void {
    // 38g（D178）：官方 `Play(requestedByUser: true)`：不允许控制音轨时直接返回（`MusicController.cs:176-177`）。
    if (requestedByUser && !this.#trackControlAllowed) return
    if (requestedByUser) this.#userPauseRequested = false
    if (this.#previewHeld) {
      // #73：试听占着音频——只记下意图，放回时再播。必须早于下面的 `#pendingLoad` 分支与纪元递增（那些会真的发起播放）。
      this.#resumeAfterHold = true
      return
    }
    // #17 PR-1：同 `pause()`：挂着结算页的音轨时，继续落在它身上。
    if (this.#external !== null) {
      this.#external.resume()
      this.#emit()
      return
    }
    if (this.#pendingLoad !== null) {
      // 38e：加载还在飞（此时必然没有元素）——只把意图翻回「加载完成后播」，不重新 `#startTrack`：
      // 那会作废正在进行的加载、白白重来一次。窗口里已被暂停（`'hold'`）时浮层按钮显示「播放」、
      // `togglePlayPause()` 走到这里（`'play'` 时它显示「暂停」、走 `pause(true)`），`ensurePlaying()` 的两条续播路径也走到这里。
      this.#pendingLoad = 'play'
      return
    }
    if (this.#element) {
      // 捕获这次调用当时的元素/generation：`resume()` 之后是两段异步（`audioManager.resume()` →
      // `element.play()`），中途若 `stop()`/`#startTrack()` 换了曲目或清空了元素，不能事后把
      // `playing` 硬置 `true`——那会覆盖一个已经不再对应"当前元素确实在播"的状态。
      // 已经在播：没有要恢复的东西（`play()` 对已经在播的元素本来也是空操作）。
      if (this.#playing) return
      const myGeneration = this.#generation
      const myElement = this.#element
      // 38e②：这次 resume() 是一个新的播放请求——纪元在**调用的这一刻**递增，并把意图置真。等 `audioManager.resume()`
      // 兑现之后、`play()` 兑现/拒绝之后，这条链都先比 `myEpoch === #playEpoch`：期间有人 `pause()` 或发起了更新的
      // 请求就不再改状态。否则 `audioManager.resume()` 挂着（context 还是 suspended）的这段里按下的暂停，会被随后的
      // `myElement.play()` 覆盖；旧请求迟到的拒绝也会把这次 resume() 的意图清掉（见 `#playEpoch`）。
      const myEpoch = ++this.#playEpoch
      if (!this.#confirming) {
        this.#confirming = true
        this.#emit() // 快照的 `startPending` 由假变真，订阅者当场收到
      }
      void audioManager
        .resume()
        .then(() => {
          // 守卫必须包住 `play()` 调用本身，不能只包后面赋值那一步——`stop()`/换曲会 pause 掉
          // 旧 element 并释放其 URL，但一个已经缓冲过数据的 `<audio>` 仍然可能响应迟来的
          // `play()`，若不在这里拦下就会把已经"退役"的孤儿元素重新播起来，和新曲目叠音。
          if (myGeneration !== this.#generation) return
          if (myEpoch !== this.#playEpoch) return // 38e②：等待期间被 `pause()` 取消，或被更新的请求取代
          return this.#playElement(myElement, myGeneration, myEpoch)
        })
        .catch(() => {})
    } else {
      const track = this.currentTrack
      // 300：当前曲目已经不在库里、元素也已经拆掉（没有内存里的音源）：没有东西可以再播，不去加载（加载会静默失败）。
      if (track && !this.#missing.has(track.id)) void this.#startTrack(track).catch(ignoreReportedStorageFailure)
    }
  }

  togglePlayPause(): void {
    // 38g（D178）：官方 `TogglePause()` 第一行（`MusicController.cs:214-215`）。
    if (!this.#trackControlAllowed) return
    // #87：电台缓冲中响的是试听（不是本元素），交给控制器。
    if (this.#radio !== null && this.#radioBuffering !== null) {
      this.#radio.port.onBufferingToggle()
      return
    }
    // 用户点这个按钮永远是显式意图——两个分支都传 `requestedByUser: true`（官方 `TogglePause()`：
    // `Stop(true)` / `Play(requestedByUser: true)`）。
    // #73：试听占用中 `#playing` 恒假，按放回意图切：意图为真 → 用户暂停（放回时不播），意图为假 → 用户要播（放回时才响）。
    // #17 PR-1：结算页的音轨挂着时，它在放就算在播；暂停 / 继续走 `pause(true)` / `resume(true)`，所以用户暂停标记照样置上（回主菜单时不会把旧歌放起来）。
    // 浮层的播放 / 暂停钮显示「暂停」的三种状态（在播、开播请求在飞、试听让位中会接着播）与这里的判据是同一份：显示什么，点下去就做什么——
    // 开播请求在飞（`#pendingLoad === 'play'` 加载中，或 `#confirming` 元素已建好、`play()` 还没兑现）点「暂停」= 取消开播意图（`pause(true)` 把它们翻成 hold / 清掉）。
    if (this.#playing || this.#pendingLoad === 'play' || this.#confirming || (this.#external?.isPlaying() ?? false) || (this.#previewHeld && this.#resumeAfterHold)) this.pause(true)
    else this.resume(true)
  }

  /** 官方 `SongSelect.ensurePlayingSelected()`（`git show
   *  pinned-b11b274d:osu.Game/Screens/Select/SongSelect.cs:489-507`）的移植：
   *
   *  ```csharp
   *  bool isNewTrack = !lastTrack.TryGetTarget(out var last) || last != track;
   *  if (!track.IsRunning && (music.UserPauseRequested != true || isNewTrack))
   *      music.Play(isNewTrack);
   *  ```
   *
   *  两个入口：
   *  - `ensurePlaying(trackId)`——选歌页选中某一行时调用（`isNewTrack` = 这个 id 是否与当前
   *    播放/暂停中的曲目不同）。**核实方证伪第二轮 #1 + #3**：
   *    - 同一集合内换难度（`trackId` 不变，只是 `replaceQueueEntry()` 换了元数据）——`isNewTrack`
   *      为假，若已经在播（`#playing`）直接空操作，不重新 `#startTrack`（不从预览起点重播）；
   *      若之前被用户手动暂停过（`#userPauseRequested`），保持暂停（不会被选中同一集合内的另一
   *      难度强制拉回播放）。
   *    - 换到不同集合——`isNewTrack` 为真，无论 `#userPauseRequested` 是什么都会播放这首新曲目
   *      （官方原文：`|| isNewTrack` 这个或条件），但**不清空** `#userPauseRequested` 本身
   *      （`#selectAndStart` 不碰它），这样如果播完这首用户又手动暂停过，下一次选中同一首不会
   *      被强制重播。
   *  - `ensurePlaying()`（无参）——退出实况游玩回到壳层屏幕时调用（draft §2.3「进入实况游玩时
   *    点唱机让位…退出游玩回到壳层屏幕后点唱机从暂停处恢复」）。这里没有一个新的 `trackId` 需要
   *    切换到，等价于官方"`Beatmap.Value` 没有变化"的那一路（`isNewTrack` 恒为假）——只有在
   *    "确实不是用户自己暂停的"前提下才继续，且 `resume()` 从 `#element` 已经暂停在的位置接着播，
   *    不会被拉回预览起点（官方注释原文："This is important so that when exiting gameplay, the
   *    track is not restarted back to the preview point."，同一处方法头注释）。 */
  ensurePlaying(trackId?: string, track?: JukeboxTrack): void {
    if (trackId !== undefined && this.#radio !== null) return // #87：电台期间不按库里的曲目换（选歌页这时没挂着）
    if (trackId === undefined) {
      if (!this.#playing && !this.#userPauseRequested && this.currentTrack) this.resume()
      return
    }
    // 目标不在队列里（刚导入 / 刚下载的集合，队列还没轮到它）：调用方带了曲目就先 upsert 再起播，不再静默丢。没带曲目就只能空操作（调用方有责任带上）。
    // 带了曲目且已在队列里：不动那一项（槽位的曲目由调用方先 `replaceQueueEntry` / `upsertQueueEntry`）。
    if (track && !this.#missing.has(trackId) && !this.#queue.some((t) => t.id === trackId)) this.upsertQueueEntry(track)
    const queued = this.#queue.find((t) => t.id === trackId)
    if (!queued || this.#missing.has(queued.id)) return
    const isNewTrack = this.currentTrack?.id !== trackId
    if (this.#playing && !isNewTrack) return // `!track.IsRunning` 不成立——已经在播这首，空操作
    if (this.#userPauseRequested && !isNewTrack) return // 用户自己暂停过、且不是新曲目——保持暂停
    if (isNewTrack) this.#selectAndStart(trackId)
    else this.resume()
  }

  #step(direction: 1 | -1, autoAdvanceBudget = 0): void {
    if (this.#radio !== null) return // #87：电台的换曲走会话（`next()` 经端口），不在电台队列里步进
    if (!this.#canChangeTrack()) return // 38g：官方 `next()` 的 `:348`（`prev()` 的 `:244` 在 `prev()` 入口另挡）
    if (this.#queue.length === 0) return
    // 300：队列里没有一首还在库里的（只剩已经删掉的当前曲目）：没有可以换去的曲目，原地不动（不建播放元素，不换曲）。
    if (this.#queue.every((t) => this.#missing.has(t.id))) return
    // 洗牌模式下，走满一轮才重新洗牌——不是数组下标碰到 0/length-1 边界就洗，理由见
    // `stepOrderPosition` 头注释与 `jukebox.test.mts`「toggleShuffle 开启后…覆盖整个队列不重复」
    // 这条用例（曾经按数组边界洗牌，从中间位置开始走一整轮会在洗牌前后两段拼接处产生重复，
    // 被这条用例当场证伪）。
    //
    // 阈值是 `length - 1` 不是 `length`：从起点算起，恰好 `length` 个位置各不相同（起点本身 +
    // `length - 1` 次 next()），第 `length` 次 next()（`#roundSteps` 已经等于 `length - 1`，
    // 正要迈出这一步）在数学上会绕回起点本身——那是"这一轮已经放完"的那一步，必须在**迈出它
    // 之前**先重新洗牌，否则会先原地重播一次起点曲目才轮到新一轮。
    if (this.#shuffled && this.#roundSteps >= this.#order.length - 1) {
      // **核实方证伪 #6 的核心修复**：重新洗牌之后，若新排列凑巧把"刚播完的那首"排在了下一步会
      // 落到的位置，会出现"新一轮紧接着重播上一首"的听感 bug（原测试为了绕开这个场景，每轮开头都
      // 重新调 `play()` 从而"顺便"把 `#roundSteps` 清零、绕过了这条 reshuffle 分支本身）。
      // 官方对应逻辑——`MusicController.getNextRandom`（`git show
      // pinned-b11b274d:osu.Game/Overlays/MusicController.cs`）：可选集合数量 > 1 时，
      // `possibleSets.RemoveAll(s => s.Value.Equals(current?.BeatmapSetInfo))`，即"排除当前曲目"
      // 这一步在**每一次**挑下一首之前都做，不只是首次。这里的等价形状：新一轮的落点位置若恰好
      // 是刚播完那首，与另一个位置对换（数组仍是同一个排列，只是把它挪去别处）。
      const justPlayedQueueIndex = this.#currentPos >= 0 ? this.#order[this.#currentPos] : undefined
      const newOrder = buildShuffleOrder(this.#queue.length, this.#rng)
      if (this.#queue.length > 1 && newOrder[0] === justPlayedQueueIndex) {
        const swapWith = 1 + Math.floor(this.#rng() * (newOrder.length - 1))
        const tmp = newOrder[0]!
        newOrder[0] = newOrder[swapWith]!
        newOrder[swapWith] = tmp
      }
      this.#order = newOrder
      this.#roundSteps = 0
      // 强制下面的 `stepOrderPosition` 落到新排列的位置 0——重洗之后"接着旧排列里的第几个位置走"
      // 不再有意义（旧位置数字对应的是已经被替换掉的排列），新一轮统一从头开始，两个方向一致
      // （`stepOrderPosition` 对 `currentPos < 0` 的两个方向都返回 0，见其头注释）。
      this.#currentPos = -1
    }
    const pos = stepOrderPosition(this.#order.length, this.#currentPos, direction)
    if (pos < 0) return
    this.#dropExternal() // 真的要换曲了：结算页的音轨同时停掉
    this.#currentPos = pos
    this.#trackChangeDirection = direction === 1 ? 'next' : 'prev'
    this.#roundSteps++
    this.#dropMissing() // 300：离开的那首若已不在库里，此刻拿掉（下面按新的位置取曲目）
    const queueIndex = this.#order[this.#currentPos]
    const track = queueIndex !== undefined ? this.#queue[queueIndex] : undefined
    if (track) void this.#startTrack(track, autoAdvanceBudget, 'zero').catch(ignoreReportedStorageFailure)
    this.#emit()
  }

  next(): void {
    if (this.#radio !== null) {
      // #87：电台的「下一首」= 跳过在播的那张（会话前进，控制器随后放新的在播）。锁照常挡（游玩中不许换）。
      if (this.#canChangeTrack()) this.#radio.port.onNext()
      return
    }
    this.#step(1)
  }

  /** 官方 `MusicController.prev()`（`git show pinned-b11b274d:osu.Game/Overlays/MusicController.cs:242-252`）：
   *
   *  ```csharp
   *  double currentTrackPosition = CurrentTrack.CurrentTime;
   *  if (currentTrackPosition >= restart_cutoff_point) { SeekTo(0); return PreviousTrackResult.Restart; }
   *  ```
   *
   *  **有意偏离官方（产品裁定）**——比较对象不是官方的绝对位置 `CurrentTrack.CurrentTime`，而是**本次起播后已播的时长**（`playedSinceStartMs`，基准见
   *  `#elapsedBaseSeconds`）。原因：选歌页从预览点（`SongSelect.cs:512-521` `beginLooping` 的 `RestartPoint`，常在 60 s 以上）起播，官方在那里刚起播按上一首也走「重播」；
   *  本站要求刚起播就能切到上一首。选歌页以外的屏幕起播点就是 0、重播之后基准也归零，那时两种判据逐值相同，行为与官方 `prev()` 一致。
   *  计时基准的变化点：起播（`#startTrack`，选歌页轮播选行是预览点，其它是 0）、选歌页循环回绕到预览点（`ended` 监听器：新的一轮从预览点重新算）、重播当前（归零）；
   *  用户拖进度条不改基准，位置落在基准之前时回退到绝对位置判据（没有「起播后」可言，也就是官方的行为）。
   *
   *  重播目标仍是官方的字面 `SeekTo(0)`——**曲目真正的 0 秒，不是预览起点**：`SeekTo` 转发到 `CurrentTrack.Seek(position)`（`MusicController.cs:129-137`），接受调用方给定的字面值；
   *  `RestartPoint`（预览起点）只被 `Track.Restart()` / `RestartAsync()` 读取（`git show pinned-framework-2026.629.0:osu.Framework/Audio/Track/Track.cs:47-53`），`prev()` 走的是 `SeekTo`。
   *
   *  真的切到上一首时起播位置是 0:00（偏离官方，见 `#startTrack` 的 `startAt`）。 */
  prev(): void {
    // 38g：官方 `prev()` 第一行（`MusicController.cs:244-245`）早于「播过 5 s 就重播」的 seek（`:249-253`），所以重播也一并挡。
    if (!this.#canChangeTrack()) return
    if (this.#radio !== null) {
      // #87（Q7）：电台的流只进不退，「上一首」= 这一首从头放（官方的「重播当前」分支，`MusicController.cs:249-253`，不看 5 s）。
      if (this.#external === null && this.#radioBuffering === null && this.#element !== null && this.#elementTrackId === this.currentTrack?.id) {
        this.#element.currentTime = 0
        this.#elapsedBaseSeconds = 0
        this.#emit()
      }
      return
    }
    // 结算页的音轨挂着：上一首就是换到点唱机队列里的上一首，不走下面「放过 5 s 就重播当前」（那是对点唱机自己那条元素说的）。
    const hadExternal = this.#external !== null
    if (!hadExternal && this.#element && this.playedSinceStartMs() >= JukeboxPlayer.RESTART_CUTOFF_MS) {
      this.#element.currentTime = 0
      this.#elapsedBaseSeconds = 0 // 重播之后计时基准归零：紧接着再按就是真的切到上一首
      this.#emit()
      return
    }
    this.#step(-1)
  }

  /** `prev()` 用的「本次起播后已播的时长」（毫秒；音乐热键的「重播」提示也读它，与 `prev()` 同一个判据）：`当前位置 - 计时基准`（基准见 `#elapsedBaseSeconds`）。位置在基准之前（用户把进度条拖回了起播点之前）时没有「起播后」可言，
   *  回退到官方的判据——位置本身（离曲目开头多远）。基准是 0 时（选歌页以外的屏幕起播、重播之后）与官方 `CurrentTrack.CurrentTime` 逐值相同。 */
  playedSinceStartMs(): number {
    const position = this.currentTimeMs()
    const base = this.#elapsedBaseSeconds * 1000
    return position >= base ? position - base : position
  }

  /** #73：谱面列表卡片试听开始占用音频（官方 `PreviewTrackManager.Get` 的 `Started` 回调：`PreviewTrackManager.cs:47-53` 给主音轨加音量 0 的调整）。
   *  点唱机、选歌页预览（它走点唱机）、主菜单自动开播都归这一个入口管，不在各个调用点各自暂停。
   *
   *  状态表（占用 = `#previewHeld`，放回意图 = `#resumeAfterHold`）：
   *  | 事件                                                     | 自由                                     | 占用中                                           |
   *  | `holdForPreview()`                                       | 在播或即将开播：暂停并记放回意图 = 真；否则 = 假；进占用 | 空操作（A 换 B 不放回，官方 `:57-58` 同款）      |
   *  | `releaseFromPreview()`                                   | 空操作                                   | 出占用；放回意图为真则 `resume()`（非用户）       |
   *  | `resume()` / `ensurePlaying()` / `play()` / `next()` / `prev()` / 加载完成开播 | 照常               | 不出声，放回意图 = 真                            |
   *  | `pause()`（系统让位，如进入游玩）                        | 照常                                     | 放回意图 = 假（回来时由 `ensurePlaying()` 续播） |
   *  | `pause(true)`（用户）                                    | 照常                                     | 放回意图 = 假，用户暂停标记照常置真              |
   *  放回从不碰 `#userPauseRequested`：占用前用户已暂停的，放回意图本来就是假（`ensurePlaying()` 也不会替它在占用中开播）。
   *
   *  偏离官方：官方只把音量压到 0、音轨照常往前走（`PreviewTrackManager.cs:51`、`:61`），点唱机本身不动。这里暂停并在放回时从原位置接着播：
   *  票面（#73）要求「开始试听停掉游戏内全部音乐」，而且压音量的音轨在静音中会自己放完、切到下一首。 */
  holdForPreview(): void {
    if (this.#previewHeld) return
    const resumeAfter = this.#playing || this.#pendingLoad === 'play' || this.#confirming || (this.#external?.isPlaying() ?? false) // #17 PR-1：结算页的音轨在放也算在播：先暂停它，放回时接着放（同 #74）
    if (resumeAfter) this.pause() // 非用户：不碰 `#userPauseRequested`；要在置占用之前调，否则 `pause()` 会把放回意图清掉
    this.#previewHeld = true
    this.#resumeAfterHold = resumeAfter
  }

  /** #73：试听结束（停止、放完、失败、浮层关闭、换屏、进入游玩）。见 `holdForPreview` 的状态表。 */
  releaseFromPreview(): void {
    if (!this.#previewHeld) return
    this.#previewHeld = false
    const resumeAfter = this.#resumeAfterHold
    this.#resumeAfterHold = false
    if (resumeAfter) this.resume()
  }

  /** 完全停止并清空「当前曲目」这条指向本身（不只是暂停）。**不是**「进入实况游玩时点唱机让位」
   *  用的方法——那条路径改用 `pause()`（见其头注释与 `App.svelte` 的 `handleStart`/`handleWatch`）：
   *  `stop()` 会清掉 `#currentPos`/`#currentControlPoints`，回到壳层后既没有可 `resume()` 的曲目、
   *  `beatSyncSource()` 也永久退回静息心跳，做不到 draft §2.3「退出游玩回到壳层屏幕后点唱机从
   *  暂停处恢复」这条要求（核实方证伪第二轮 #1 点名的正是这个方法被错用）。这个方法留给真正需要
   *  「硬重置，不留任何恢复线索」语义的调用方（当前没有调用点，保留作为公共 API 的完整性——
   *  `pause()`/`resume()` 覆盖了本票范围内的所有已知场景）。与 `pause()` 的区别：`pause()` 保留
   *  `currentTrack` 供 `resume()`，这里连当前曲目指向都清掉。 */
  stop(): void {
    this.#releaseRetiring()
    this.#teardownElement()
    this.#playing = false
    this.#currentPos = -1
    this.#dropMissing() // 300：没有当前曲目了，已经不在库里的那一首也拿掉
    this.#trackChangeDirection = 'none'
    this.#emit()
  }
}

/** 全站共享单例——工具栏浮层、主菜单/选歌页内嵌面板三处渲染视图共同订阅的那一份状态。 */
export const jukebox = new JukeboxPlayer()

// #199 测试钩子：此刻在出声的音轨（曲目、位置、真实增益），e2e 断言续播与交叉淡化时一次读全。
if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
  ;(window as unknown as { __owJukeboxLanes?: () => JukeboxAudioLane[] }).__owJukeboxLanes = () => jukebox.audioLanes()
}
