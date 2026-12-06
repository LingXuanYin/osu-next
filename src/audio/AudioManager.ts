// 全站唯一的音频基座（09 号票的第 4 条约束）。
//
// 存在理由：`AudioClock`（`src/engine/AudioClock.ts`）需要把播放接到一条服从全局音量的总线上，
// 而不是各自 `new AudioContext()`——浏览器对同时存活的 `AudioContext` 数量有硬上限，且各自独立的
// 上下文时钟无法互相对齐，会连带毁掉延迟校准（判定基准建在 `AudioContext.currentTime` 上）。
//
// 官方（`osu.Framework/Audio/AudioManager.cs`）也不是「框架自动单例」，而是 Game 基类显式 new 一份
// 再注入 DI 容器，全游戏共享；这里是同一个角色的 Web Audio 版：
//
//     AudioContext（全局唯一）
//       └── masterGain          ← Master 音量
//            ├── musicGain      ← Music 音量  → AudioClock（游玩曲目）/ 点唱机
//            │     └ [载入屏扫频链]  → musicBusOut   （loaderSweep.ts 挂接）
//            │   musicBusOut    ← 单位增益，音乐总线的稳定出口
//            │     └ [duck：入口 → 低通 → 音量]  → masterGain   （首次 duckMusic 时挂上，见 #ensureDuck）
//            ├── effectGain     ← Effect 音量 → UI 音效 / 断连、失败、重开音 / Muted 的节拍器 / 故事板 / 校准节拍器
//            ├── hitsoundGain   ← Hitsound 音量 → 游玩层（`gameplayMixer` 之内）的打击音、转盘 / 滑条循环音（与 Effect 并列，见下）
//            │     └ [mixerEffectGain：Effect 音量，只有 `SampleInfo`（非打击音）的样本从这里进] → hitsoundGain 的上游，由 SamplePlayer 接线
//       masterGain 之后：[holdDim] → destination   （按住确认压低音量，首次 setHoldDim 时才串上，见 `setHoldDim`）
//
// `gameplayMixer` 只包 Playfield 与 Overlays（`DrawableRuleset.cs:183-189`）；Muted 的节拍器在 `FrameStableComponents`（`ModMuted.cs:72-73`）、断连 / 失败音在 `Player` 的
// `FrameStableComponents` 与演出层里，都在它之外，不受打击音音量管。
//
// 打击音音量与 Effect 并列、不嵌套：官方 `DrawableRuleset.cs:201-202`（latest-20261126）把 `gameplayMixer.Volume` 绑到 `HitsoundVolume`，
// 而物件打击音（`HitSampleInfo.IsHitsound` 恒为 true，`HitSampleInfo.cs:33`）取自 `GetSampleStore(..., applyGlobalAdjustments: false)` 的样本库
// （`Skin.cs:181`、`:94`；`LegacySkin.cs:709`、`ArgonSkin.cs:87-89`、`TrianglesSkin.cs:51` 按 `IsHitsound` 分流），osu-framework `AudioManager.cs:323-330`
// （latest-20261126）只给 `applyGlobalAdjustments` 为 true 的库挂 `VolumeSample`——所以打击音的有效响度是 hitsound × master，Effect 调到 0 照样响。
// 例外是 `IsHitsound` 为 false 的 `SampleInfo`（`SampleInfo.cs:17`）且又在 mixer 里的样本（目前只有 taiko `LegacySwell.cs:109` 的 `spinner-osu`）：
// 走带 `VolumeSample` 的库，再乘 mixer 的 hitsound，即 effect × hitsound × master——`mixerEffectGain`（值 = Effect 音量）就是这一段额外的 effect 乘数。
//
// 扫频链与 duck 都以 `musicBusOut` 为稳定端点（扫频链接它的上游、duck 接它的下游），
// 两者挂上、摘下都只动各自的边，互不影响（见 `musicBusWiring.test.mts`）。
//
// 官方用 `AggregateBindable<double>` 把父子组件的音量以**乘法**聚合。Web Audio 里 GainNode
// 串联天然等价于相乘，这里不复刻那套 Bindable 机制——一条 `sourceGain → musicGain → masterGain
// → destination` 的链路，数学上就是 `sourceVolume × music × master`，与官方语义一致。
//
// 音量一律是**线性振幅** 0..1（对齐官方 BASS 语义，不做感知曲线映射：那会让「设置里显示 50%」与
// 「判定/录像里听到的响度」对不上，也与官方数值不可比）。

import { createMusicDuck, type DuckHandle, type DuckParameters, type MusicDuck } from './musicDuck.ts'

/** 四个音量通道：官方 `AudioManager` 的 `Volume` / `VolumeTrack` / `VolumeSample`，加 latest 新增的 `OsuSetting.HitsoundVolume`（`OsuConfigManager.cs:106`）。 */
export interface AudioVolumes {
  /** 总音量，乘在所有声音上。 */
  master: number
  /** 音乐总线：`AudioClock` 的游玩曲目 + 浏览时的预览点唱机。 */
  music: number
  /** 音效总线：UI 音效、断连 / 失败 / 重开音、Muted 的节拍器、故事板采样、校准节拍器。 */
  effect: number
  /** 打击音总线（游玩层，与 effect 并列）：物件打击音、转盘 / 滑条循环音。官方默认 0.6（`OsuConfigManager.cs:106`）。 */
  hitsound: number
}

/**
 * 出厂默认三总线音量：**照官方的 0.6**。
 *
 * 已核实的出处：`git show pinned-b11b274d:osu.Game/OsuGame.cs` 第 1051 行起的
 * `GetFrameworkConfigDefaults()`，`VolumeUniversal` / `VolumeMusic` / `VolumeEffect` 三者均为 `0.6`。
 *
 * **这个数值此前不在任何一次逐题作答的范围内**（`drafts/11-audio-hitsounds-offset.md` 第 5 节缺口 1
 * 点明了这一点）：归档取 0.8，理由是「留一档余量，防止打击音叠在满音量音乐上削顶」，
 * 但那个理由从未被任何裁定确认或否决。**由 leader 于 2026-09-08 裁定跟官方走**，
 * 依据是 Q8 已确立的设计阶段默认立场「官方有的先做到，官方没有的不做」——
 * 归档那条工程理由若真的成立，应当作为一次**显式的、带证据的**偏离重新提出，而不是默认继承。
 */
export const DEFAULT_VOLUMES: Readonly<AudioVolumes> = Object.freeze({
  master: 0.6,
  music: 0.6,
  effect: 0.6,
  hitsound: 0.6,
})

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}

/** 音量变更的平滑时间常数（秒）。直接赋 `gain.value` 会在采样点上产生阶跃 → 可闻的「咔」声；
 *  `setTargetAtTime` 是指数趋近，10ms 的时间常数听感上是瞬时的。与 `AudioClock` 用同一个值。 */
const VOLUME_RAMP_TAU = 0.01

/** 触发 autoplay 解锁的手势事件。捕获阶段 + 内部自行摘除，只负责 `resume()`，不吞掉事件本身。 */
const GESTURE_EVENTS = ['pointerdown', 'keydown', 'touchend'] as const

/** 计时器替身的接口：`setInterval` / `clearInterval` 给轮询用，`setTimeout` 给 duck 的 `duckMomentarily` 到点恢复用。缺省用全局的，并且在调用时才解析，所以测试替换全局计时器照样生效。 */
export interface AudioTimers {
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
  setTimeout(fn: () => void, ms: number): unknown
}

const GLOBAL_TIMERS: AudioTimers = {
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
}

/**
 * duck 的低通摘除轮询（`MusicDuck.detachSettled` 的调用方，见 musicDuck.ts 头注释）。
 * 过渡走完、低通直通之后由 `detachSettled` 把截止停回恒等值（低通本身一直接在链上，「摘除」只改截止），轮询随之收掉；
 * 在那之前每 50 ms 查一次（与载入屏的收尾计时器同一间隔）。
 */
const DUCK_DETACH_POLL_MS = 50

/** 官方 `Duck` 在样本音量为 0 时整段不做（`MusicController.cs:298-300`、`:336-337`）：返回空句柄，不挂 duck。 */
const NO_DUCK: DuckHandle = { dispose: () => {} }

interface DuckWindow {
  /** 只读测试钩子：duck 的实际音量（出口增益）、截止频率（低通节点）、低通是否在生效（`isLowpassAttached`），以及读的那一刻的 `ctxSec`（`AudioContext.currentTime`，秒）。duck 还没挂上时没有这个钩子。 */
  __owMusicDuckState?: () => { volume: number; cutoffHz: number; lowpassAttached: boolean; ctxSec: number }
}

/**
 * 类本身也导出（而不是只导出下面的单例）：全站生产代码只应该用 `audioManager` 这一个实例，
 * 但导出类让 `AudioManager.test.mts` 可以在每条用例里各自 `new` 一份，注入一个假
 * `AudioContext` 全局并断言内部行为，不必共享/重置同一个进程级单例的状态。
 */
export class AudioManager {
  readonly #timers: AudioTimers
  #context: AudioContext | null = null
  #masterGain: GainNode | null = null
  #musicGain: GainNode | null = null
  #effectGain: GainNode | null = null
  #hitsoundGain: GainNode | null = null
  #mixerEffectGain: GainNode | null = null
  /** 音乐总线出口（单位增益），见 `musicBusOut`。 */
  #musicBusOut: GainNode | null = null
  /** 音乐总线上的 duck：首次 `duckMusic` / `duckMusicMomentarily` 时才创建并挂上（见 `#ensureDuck`）。 */
  #duck: MusicDuck | null = null
  /** duck 低通摘除的轮询句柄：只在低通还在生效时存在，直通之后自己收掉（见 `#armDuckPoll`）。 */
  #duckPoll: unknown = null
  /** 按住确认的音量压低节点（`masterGain → holdDim → destination`）：首次压低时才建（见 `setHoldDim`）。 */
  #holdDim: GainNode | null = null

  #volumes: AudioVolumes = { ...DEFAULT_VOLUMES }
  #listeners = new Set<(v: AudioVolumes) => void>()

  #gestureHooked = false

  constructor(timers: AudioTimers = GLOBAL_TIMERS) {
    this.#timers = timers
  }

  /**
   * 全局唯一的 `AudioContext`，首次访问时创建。此后任何调用都返回同一个实例——**禁止**在本文件
   * 之外的任何地方 `new AudioContext()`：浏览器有并发上限，且各上下文时钟不可对齐，会连带毁掉
   * 建在 `AudioContext.currentTime` 上的延迟校准。
   *
   * 调用点注意：浏览器的 autoplay policy 要求 context 在**用户手势内**被 resume 才会真正跑起来。
   * 这里的处理是「创建时若是 suspended，就挂一组一次性手势监听自动 resume」（见 `#hookGesture`），
   * 业务代码不需要各自记得这件事；确实需要在手势里立刻出声的路径再显式 `await resume()`。
   *
   * 这个 context **绝不能被 `close()`**——关闭后无法恢复，会让整页音频报废。本类不提供任何
   * 关闭/销毁自身的公开方法，正是为了不给出「看起来可以关闭全局 context」的入口；各处释放资源
   * 只应断开自己接进总线的节点（`AudioClock.dispose()` 就是这么做的）。
   */
  get context(): AudioContext {
    return this.#ensure().context
  }

  /** Master 总线。一般不要直接往这里接东西——音乐接 `musicGain`，音效接 `effectGain`。
   *  留出来是给「必须绕过分类音量」的场景（目前没有）。 */
  get masterGain(): GainNode {
    return this.#ensure().masterGain
  }

  /** 音乐总线：`AudioClock`（游玩曲目）与点唱机的目标节点。 */
  get musicGain(): GainNode {
    return this.#ensure().musicGain
  }

  /**
   * 音乐总线的出口（单位增益）：`musicGain → [载入屏扫频链] → musicBusOut → [duck] → masterGain`。
   * 扫频链接它的上游、duck 接它的下游，它本身从不摘挂，所以两者可以在任何顺序挂上、摘下。
   * 只为串联共存而存在；音乐的播放源仍然只接 `musicGain`。
   */
  get musicBusOut(): GainNode {
    return this.#ensure().musicBusOut
  }

  /** 音效总线：UI 音效、断连 / 失败 / 重开音、Muted 的节拍器、故事板采样与校准节拍器的目标节点。游玩层的打击音接 `hitsoundGain`。 */
  get effectGain(): GainNode {
    return this.#ensure().effectGain
  }

  /** 打击音总线：与 `effectGain` 并列、直接接 `masterGain`，游玩层的打击音与循环音的目标节点（有效响度 hitsound × master，不乘 effect）。 */
  get hitsoundGain(): GainNode {
    return this.#ensure().hitsoundGain
  }

  /** 值 = Effect 音量、没有出边的增益节点：mixer 之内但 `IsHitsound` 为 false 的样本（taiko 旧版摇铃的 `spinner-osu`）经它再进 hitsound 总线，
   *  得到 effect × hitsound × master。出边由 `SamplePlayer` 接到它自己的 MU 压低总线（压低要作用在这类样本上）。 */
  get mixerEffectGain(): GainNode {
    return this.#ensure().mixerEffectGain
  }

  /**
   * 启动期把音频设备建好（254 F-N2）。`new AudioContext()` 是同步的，浏览器要向音频服务取一次输出设备参数：
   * 本机（Windows）一次约 400 ms，远端 Linux 约 63 ms。惰性建在第一个用到它的地方（主菜单判拍读振幅）时，这笔成本就落在动画中间，
   * 主菜单出现后整屏停住约 0.4 s。官方在游戏启动时初始化音频设备（osu-framework `Audio/AudioManager.cs:182-199`），
   * 这里对应的是 `main.ts` 挂应用之前调一次。已经建过就什么都不做。
   */
  initialize(): void {
    this.#ensure()
  }

  /** 当前四档音量的快照（拷贝，外部改不动内部状态）。 */
  get volumes(): AudioVolumes {
    return { ...this.#volumes }
  }

  /** context 是否已经真的在跑（autoplay 已解锁）。还没创建时为 false。 */
  get isRunning(): boolean {
    return this.#context?.state === 'running'
  }

  /** context 是否已经被创建过。用于「不要为了读状态而把 context 建出来」的场景。 */
  get isInitialized(): boolean {
    return this.#context !== null
  }

  /**
   * 部分更新音量并立即作用到实时音频图上（不需要重启任何播放——纯增益变更，不触碰任何播放位置，
   * 因此不会影响 `AudioClock.getCurrentTimeMs()`）。只传变化的那一档即可，未传的保持原值。
   */
  setVolumes(patch: Partial<AudioVolumes>): void {
    let changed = false
    for (const key of ['master', 'music', 'effect', 'hitsound'] as const) {
      const raw = patch[key]
      if (raw === undefined) continue
      const next = clamp01(raw)
      if (next !== this.#volumes[key]) {
        this.#volumes[key] = next
        changed = true
      }
    }
    if (!changed) return
    this.#applyVolumes()
    const snapshot = this.volumes
    for (const listener of this.#listeners) listener(snapshot)
  }

  /**
   * 订阅音量变更。返回退订函数。
   *
   * 用途与 `engine/PixiApp.ts` 的 `subscribeRenderPrefs` 对称：一处订阅写回持久化存储，
   * 一处订阅让设置页 UI 跟随任何来源的改动。订阅时**不会**立刻回调一次，需要初值就读 `volumes`。
   */
  subscribe(listener: (v: AudioVolumes) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /**
   * 官方 `MusicController.Duck`（`MusicController.cs:296-312`）：压低音乐总线，返回的句柄释放即恢复。
   * 第一次调用时把 duck 挂上音乐总线（见 `#ensureDuck`），之后每次只增减操作。样本音量为 0 时什么都不做（官方 `:298-300`）。
   */
  duckMusic(partial?: Partial<DuckParameters>): DuckHandle {
    if (this.#volumes.effect === 0) return NO_DUCK
    const duck = this.#ensureDuck()
    const handle = duck.state.duck(partial)
    this.#armDuckPoll(duck)
    return handle
  }

  /** 官方 `MusicController.DuckMomentarily`（`MusicController.cs:333-344`）：压低，`delayMs` 之后自动恢复。 */
  duckMusicMomentarily(delayMs: number, partial?: Partial<DuckParameters>): void {
    if (this.#volumes.effect === 0) return
    const duck = this.#ensureDuck()
    duck.state.duckMomentarily(delayMs, partial)
    this.#armDuckPoll(duck)
  }

  /**
   * 16d：按住确认的音量压低（官方 `HoldToConfirmOverlay.cs:54-61`：`1 − progress × finalFillAlpha` 同时乘在 Tracks 与 Samples 的音量上，不走低通）。
   * `multiplier` 是这个乘数，1 = 不压低；逐帧调，瞬时赋值（官方每帧写绑定值，不补间）。音乐与音效都汇入 `masterGain`，所以在它之后串一个增益节点
   * （`masterGain → holdDim → destination`）就同时压住两者。节点第一次压低（乘数 < 1）时才建并挂上，从没用过就保持原拓扑。
   * #158：官方后来把同一个乘数也加到游玩层混音器上（tag 2026.1204.0-tachyon `HoldToConfirmOverlay.cs:65`，ppy/osu #39279），让打击音也跟着变小；
   * 本仓的打击音总线 `hitsoundGain` 汇入 `masterGain`，在压低节点上游，已经被压住，不需要另接。
   */
  setHoldDim(multiplier: number): void {
    const value = clamp01(multiplier)
    if (this.#holdDim === null && value === 1) return
    const dim = this.#ensureHoldDim()
    dim.gain.setValueAtTime(value, this.#ensure().context.currentTime)
  }

  /**
   * 尝试解除 autoplay 挂起。在用户手势的调用栈里 await 它，之后 context 一定是 running
   * （除非浏览器拒绝，此时 state 保持 suspended，调用方应把「没出声」当作正常降级处理）。
   */
  async resume(): Promise<void> {
    const ctx = this.context
    if (ctx.state === 'running') return
    try {
      await ctx.resume()
    } catch {
      // 不在手势窗口内时浏览器会拒绝；#hookGesture 已经挂好了下一次手势的兜底。
    }
  }

  #ensure(): { context: AudioContext; masterGain: GainNode; musicGain: GainNode; musicBusOut: GainNode; effectGain: GainNode; hitsoundGain: GainNode; mixerEffectGain: GainNode } {
    const existing = this.#context
    if (existing && this.#masterGain && this.#musicGain && this.#musicBusOut && this.#effectGain && this.#hitsoundGain && this.#mixerEffectGain) {
      return {
        context: existing,
        masterGain: this.#masterGain,
        musicGain: this.#musicGain,
        musicBusOut: this.#musicBusOut,
        effectGain: this.#effectGain,
        hitsoundGain: this.#hitsoundGain,
        mixerEffectGain: this.#mixerEffectGain,
      }
    }

    const context = new AudioContext()

    const masterGain = context.createGain()
    masterGain.connect(context.destination)
    // 音乐总线：`musicGain → musicBusOut → masterGain`。出口是单位增益的稳定节点，扫频链与 duck 都挂在它上面（见 `#ensureDuck`）。
    const musicBusOut = context.createGain()
    musicBusOut.connect(masterGain)
    const musicGain = context.createGain()
    musicGain.connect(musicBusOut)
    const effectGain = context.createGain()
    effectGain.connect(masterGain)
    const hitsoundGain = context.createGain()
    hitsoundGain.connect(masterGain)
    const mixerEffectGain = context.createGain()

    this.#context = context
    this.#masterGain = masterGain
    this.#musicGain = musicGain
    this.#musicBusOut = musicBusOut
    this.#effectGain = effectGain
    this.#hitsoundGain = hitsoundGain
    this.#mixerEffectGain = mixerEffectGain
    this.#applyVolumes()

    if (context.state !== 'running') this.#hookGesture()
    return { context, masterGain, musicGain, musicBusOut, effectGain, hitsoundGain, mixerEffectGain }
  }

  /**
   * 首次需要 duck 时创建并挂上（之后一直在）。挂上只改两处：`musicBusOut` 原本直接接 `masterGain`，现在改接 duck 的入口；
   * duck 的出口接回 `masterGain`。扫频链的边（`musicGain → … → musicBusOut`）不碰，所以扫频链挂着的时候也能挂 duck。
   * 挂接前 duck 的节点已经存在但没有任何连接，不参与渲染。
   */
  #ensureDuck(): MusicDuck {
    const existing = this.#duck
    if (existing) return existing
    const { context, masterGain, musicBusOut } = this.#ensure()
    const duck = createMusicDuck(context, {
      sampleVolume: () => this.#volumes.effect,
      after: (delayMs, fn) => {
        this.#timers.setTimeout(fn, delayMs)
      },
    })
    musicBusOut.disconnect(masterGain)
    musicBusOut.connect(duck.input)
    duck.output.connect(masterGain)
    this.#duck = duck
    if (__OW_TEST_HOOKS__) {
      installDuckHook(duck, context)
    }
    return duck
  }

  /** 首次压低时建节点并串到 `masterGain` 与 `destination` 之间（见 `setHoldDim`）。 */
  #ensureHoldDim(): GainNode {
    const existing = this.#holdDim
    if (existing) return existing
    const { context, masterGain } = this.#ensure()
    const dim = context.createGain()
    masterGain.disconnect(context.destination)
    masterGain.connect(dim)
    dim.connect(context.destination)
    this.#holdDim = dim
    return dim
  }

  /**
   * 轮询 `detachSettled`：低通还在生效（`isLowpassAttached`）时每 50 ms 调一次，直通之后停回恒等值并收掉轮询。已经在轮询就什么都不做。
   * 只在 duck 被用到时才会有轮询，没有 duck 的时候没有任何计时器。
   */
  #armDuckPoll(duck: MusicDuck): void {
    if (this.#duckPoll !== null) return
    const handle = this.#timers.setInterval(() => {
      duck.detachSettled()
      if (duck.isLowpassAttached) return
      this.#timers.clearInterval(handle)
      if (this.#duckPoll === handle) this.#duckPoll = null
    }, DUCK_DETACH_POLL_MS)
    this.#duckPoll = handle
  }

  #applyVolumes(): void {
    const ctx = this.#context
    if (!ctx) return
    const now = ctx.currentTime
    const pairs: Array<[GainNode | null, number]> = [
      [this.#masterGain, this.#volumes.master],
      [this.#musicGain, this.#volumes.music],
      [this.#effectGain, this.#volumes.effect],
      [this.#hitsoundGain, this.#volumes.hitsound],
      [this.#mixerEffectGain, this.#volumes.effect],
    ]
    for (const [node, value] of pairs) {
      if (!node) continue
      // 精确到 0 必须用 setValueAtTime——setTargetAtTime 是渐近曲线，永远到不了 0，会留下可闻残噪。
      if (value === 0) node.gain.setValueAtTime(0, now)
      else node.gain.setTargetAtTime(value, now, VOLUME_RAMP_TAU)
    }
  }

  /** 首次创建时若 context 处于 suspended（页面还没有过用户手势），挂一组一次性手势监听。
   *  收在这一处，业务代码就不必各自复制一份 autoplay 解锁逻辑。 */
  #hookGesture(): void {
    if (this.#gestureHooked || typeof window === 'undefined') return
    this.#gestureHooked = true
    const unlock = (): void => {
      void this.#context?.resume().catch(() => {})
      if (this.#context?.state === 'running') detach()
    }
    const detach = (): void => {
      for (const type of GESTURE_EVENTS) window.removeEventListener(type, unlock, true)
    }
    for (const type of GESTURE_EVENTS) window.addEventListener(type, unlock, true)
  }
}

/** 只读测试钩子（同 `loaderSweep.ts` 的 `__owLoaderFilterAttached`）：挂上 duck 时注册，读的是此刻的实际参数与 `ctxSec`（读的那一刻的 `ctx.currentTime`）。 */
function installDuckHook(duck: MusicDuck, ctx: BaseAudioContext): void {
  ;(globalThis as unknown as DuckWindow).__owMusicDuckState = () => ({
    volume: duck.output.gain.value,
    cutoffHz: duck.lowpass.frequency.value,
    lowpassAttached: duck.isLowpassAttached,
    ctxSec: ctx.currentTime,
  })
}

/** 全 app 唯一的音频基座实例。 */
export const audioManager = new AudioManager()
