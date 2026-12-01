// 全站唯一的「现在几点」（09 号票）。
//
// 判定与物件位置一律读 `getCurrentTimeMs()`，不得读 rAF 时间戳/帧差/帧计数——渲染帧可以掉，
// 判定不能因此偏移。时间由 `AudioContext.currentTime` 外推（硬件音频时钟，不会相对音乐漂移），
// 而不是自己维护一个 setInterval/rAF 计数器。
//
// ## 本类对归档陷阱的修复（`baseline-survey.md` R8）
//
// 归档版本的 `play()` 收的是**未修正**的 buffer 位置，而「现在几点」返回的是**已减 offset**
// 的读数；暂停时把后者存下来，恢复时又喂回 `play()`，于是每一轮暂停/恢复都多扣一次 offset，
// 位置持续漂移。根因是接口里同时存在两种「时间」却不加区分。
//
// 本类的做法是**从公开接口里彻底删除「原始 buffer 位置」这个概念**：`play()`/`resume()`/
// `getCurrentTimeMs()` 全部只说同一种语言——「已经减去偏移的谱面时间」。原始 buffer 位置只在
// `play()` 内部换算一次（`trackTimeMs + totalOffsetMs × rate`），从不出现在任何签名里。
// 这样「暂停 → 恢复」天然是恒等操作：不是因为调用方小心，而是因为公开接口根本没有第二套时间
// 基准可以喂错。
//
// ## 偏移的单位是真实毫秒，按此刻的有效速率换算成谱面毫秒（D352）
//
// `totalOffsetMs`（输出延迟 L + 用户偏移 U，T = L + U）是**真实（墙钟）毫秒**。读数
//
//     R(t) = track(t) − T × r(t)
//
// `track(t)` 是不含偏移的谱面位置（buffer 位置，毫秒），`r(t)` 是 t 时刻的有效速率（基准速率 ×
// 频率斜坡乘数）。T × r(t) 是「T 个真实毫秒内谱面走过的毫秒数」：不管速率是多少，读数相对
// 「正在被听到的那段音频」的提前/延后量都是同样的 T 个真实毫秒。对应官方
// `OffsetCorrectionClock.updateOffset()`：`base.Offset = Offset * Rate`，注释
// 「we always want to apply the same real-time offset, so it should be adjusted by the difference in
// playback rate (from realtime) to achieve this」（`osu.Game/Screens/Play/OffsetCorrectionClock.cs:39-43`；
// 平台偏移与用户全局偏移都挂在这种时钟上，`osu.Game/Beatmaps/FramedBeatmapClock.cs:83-90`）。
// 旧实现把 T 当谱面毫秒直接加减，实际补偿只有 T / r 个真实毫秒：1.5× 时是设定值的 2/3，0.75× 时是 4/3。
//
// 速率连续变化（WU/WD 的斜坡、AS 的逐帧 `setRate()`、失败演出的斜坡）时 r(t) 连续，R(t) 随之连续，
// 只是 R 的走速不再恰好等于 r：R′ = r − T·r′。速率发生离散跳变（`setRate()` 一次改大、斜坡起点给了
// `fromRate`）的那一刻，谱面位置 track 仍然连续（那是 buffer 的物理位置），读数 R 台阶 T × (r_旧 − r_新)，
// 与官方每帧 `Offset × Rate` 的台阶同形。

import { createClockInterpolationState, resetClockInterpolation, stepClockInterpolation, type ClockInterpolationState } from './clockInterpolation.ts'
import { replaceParamCurve } from '../audio/paramCurve.ts'

export interface AudioClockOptions {
  /**
   * 这个时钟的输出接到哪个节点。正式调用点应传 `audioManager.musicGain`（见
   * `src/audio/AudioManager.ts`），让播放遵守 Music × Master 总线链——GainNode 串联即是乘法
   * 聚合，等价于官方的 `AggregateBindable`。
   *
   * 默认落到 `context.destination`（绕开总线），只是为了让本类可以脱离 `AudioManager`
   * 独立构造与单测（见同目录 `AudioClock.test.mts` 用的假 `AudioContext`）；正式代码路径
   * 必须显式传 `destination`。
   */
  destination?: AudioNode
  /** 这个时钟自己的音量（0..1），叠在 `destination` 已经应用的总线音量之上。默认 1。 */
  volume?: number
  /** 用户在设置页/校准向导里配置的全局偏移（ms）。见 `totalOffsetMs` 的说明。默认 0。 */
  userOffsetMs?: number
  /** 24d 号票：注入的「现在几点」（毫秒），驱动帧间插值的墙钟推进。默认 `performance.now`；
   *  单测传一个可控的假时钟，写法同 `src/shell/beatSync.ts` 的 `BeatSyncScheduler.now`。 */
  now?: () => number
}

/** 音量变更的平滑时间常数（秒）。直接赋 `gain.value` 会在采样点上产生阶跃 → 可闻的「咔」声；
 *  `setTargetAtTime` 是指数趋近，10ms 的时间常数听感上是瞬时的。与 `AudioManager` 用同一个值。 */
const VOLUME_RAMP_TAU = 0.01

/** 24d 号票修复轮 4：`confirmPendingOutputLatency()` 判"连续两次读数是否一致"的容差（ms）——
 *  见该方法文档第 1 点，1ms 远小于 D13 要修的约 32ms 冷启动落差，又留了足够余量吸收真实设备上的
 *  读数抖动。 */
const CONFIRM_TOLERANCE_MS = 1

/**
 * 频率斜坡按**无量纲乘数**记录：有效速率 = 基准速率 × m(τ)，τ 为自锚点起算的 `AudioContext` 秒数。
 *
 * - 斜坡只作用于锚点之后：`rampFrequencyTo()`、`rampFrequencyByGameTime()` 与播放中的 `setRate()` 都把锚点钉在调用那一刻，
 *   所以锚点之后的乘数就是当前这一条斜坡的乘数；锚点之前按 1 外推。
 * - 同一时刻只有一条斜坡生效，后调用的替换先前的；替换时锚点重钉在当前读数上，积分连续。
 * - `wall`（21d-1，`rampFrequencyTo`）：m(τ) 按墙钟从 `fromMul` 线性走到 `toMul`，历时 `durationSec`，之后保持 `toMul`
 *   （`durationSec = 0` 即常数）。
 * - `game`（21d-1b，`rampFrequencyByGameTime`）：m 按**谱面时间**线性降到 0，谱面时间每走 `spanSec` 秒降 1；墙钟上因此是
 *   指数衰减 m(τ) = `fromMul`·e^(−r·τ/`spanSec`)，r 为基准速率。闭式见 `frequencyIntegralSec()`。
 * - 恒等斜坡 `NO_FREQUENCY_RAMP`（wall，1 → 1，0 秒）表示没有斜坡。
 *
 * 对应官方 `Track.Rate => AggregateFrequency.Value * AggregateTempo.Value`（framework
 * `osu.Framework/Audio/Track/Track.cs:110-112`）：频率调整是音轨速率的乘法因子，游戏时钟以音轨为源。回放指示器的扫频挂在
 * 游戏时钟上（`osu.Game/Screens/Play/ReplayFailIndicator.cs:48`；`:137` 的 `trackFreq` 按游戏时间从 1 走到 0，1000 ms），
 * 所以它的斜率按谱面时间定义，即 `game` 这一种。
 */
type FrequencyRamp = WallFrequencyRamp | GameFrequencyRamp

interface WallFrequencyRamp {
  readonly kind: 'wall'
  readonly fromMul: number
  readonly toMul: number
  readonly durationSec: number
}

interface GameFrequencyRamp {
  readonly kind: 'game'
  readonly fromMul: number
  /** 谱面时间每走这么多秒（= D / 1000，D 为 `rampFrequencyByGameTime()` 的毫秒参数），乘数降 1。 */
  readonly spanSec: number
}

const NO_FREQUENCY_RAMP: FrequencyRamp = { kind: 'wall', fromMul: 1, toMul: 1, durationSec: 0 }

/**
 * `contextTimeAtTrackTime()` 对「谱面时刻在斜坡降到 0 之后永远到不了」的情形返回的 AudioContext 时刻（秒）。
 *
 * 取有限值而不是 `Infinity`：`AudioBufferSourceNode.start(when)` 的 `when` 是 WebIDL `double`，非有限值会抛
 * TypeError（依 WebIDL 规范；本段没有在浏览器里核过）。`Gameplay.svelte` 的节拍器路径会把返回值原样交给
 * `start()`（`SamplePlayer.#startMetronomeSource` 的 `contextTimeSec > ctx.currentTime` 分支）。1e9 秒约 31.7 年，
 * `AudioContext.currentTime` 在任何会话里都走不到它，所以这一拍排定之后永远不会响。
 */
export const NEVER_CONTEXT_TIME_SEC = 1e9

/**
 * 谱面斜坡在 source.playbackRate 上的指数衰减一共排多长，按时间常数的倍数：e^(−16) ≈ 1.1e-7，斜坡终点之后保持终值，与「永远趋近 0」的差可以忽略
 * （读数的闭式仍按渐近线算，差一个 1e-7 量级的速率）。
 */
const GAME_DECAY_HORIZON_TAUS = 16

/**
 * 谱面斜坡（`rampFrequencyByGameTime`）排给 source 的那一段的参数：起点 `setValueAtTime(r·m₀, anchorSec)`，之后 m(τ) = m₀·e^(−τ/timeConstantSec)，
 * τ 为 `anchorSec` 起算的墙钟秒数（source 上用指数斜坡实现，见 `scheduleGameDecay`）。
 *
 * 72：回放失败的低通与音高必须挂在**同一个锚点**上。锚点是 `AudioClock` 在排斜坡那一刻自己读的 `context.currentTime`，调用方
 * 再去读一次会读到更晚的值（音频时钟在两次读数之间走过回调），所以由这里把它交出去。浏览器把「起点已落在过去」的新事件挪到当前渲染量子
 * （Chromium `ClampNewEventsToCurrentTime`），同一个锚点上的两条参数被挪的幅度一样，音高与低通因此始终在同一个进度上。
 */
export interface GameRampAnchor {
  /** 事件的起点（`AudioContext` 秒）：锚点。 */
  readonly anchorSec: number
  /** 锚点处的乘数 m₀（可听速率 / 基准速率）。 */
  readonly startMultiplier: number
  /** 乘数的墙钟时间常数（秒）= 谱面斜坡跨度 D′ / 基准速率。基准速率不为正时乘数不衰减，为 `null`。 */
  readonly timeConstantSec: number | null
}

export class AudioClock {
  private readonly context: AudioContext
  /** 解码后的原始音轨。`durationMs` 读它。 */
  private buffer: AudioBuffer | null = null
  /** 23c：出声用的音轨。默认就是 `buffer`；`useTimeStretchedTrack()` 换成按 `tempo` 时间伸缩过的那份。 */
  private playBuffer: AudioBuffer | null = null
  /**
   * 23c：`playBuffer` 相对原始音轨的时间伸缩倍数（官方 `AdjustableProperty.Tempo`）：伸缩后的位置 × `tempo` = 原始位置。
   * 只在把读数换算成 source 的参数那一步用：起播偏移 ÷ `tempo`、`playbackRate` ÷ `tempo`。锚点、积分、斜坡、`currentRate`
   * 全部仍按原始位置记，所以判定读的时间与不伸缩时逐项相同（`AudioClock.test.mts`「23c」一条）。
   */
  private tempo = 1
  private source: AudioBufferSourceNode | null = null
  private readonly gainNode: GainNode
  private volumeValue: number

  /**
   * 72：播放中途改速率（`setRate()` / `setUserRate()`）把进行中的谱面斜坡重锚时调用，参数是重锚之后的那一对事件。
   * 跟着斜坡走的别的参数（回放失败的低通）靠它在同一个锚点上重排。没有谱面斜坡在走（或不在播放）时不调用；
   * `rampFrequencyByGameTime()` 自己的锚点走返回值，不走这里。
   */
  onGameRampReanchor: ((anchor: GameRampAnchor) => void) | null = null

  /** 锚点：`play()`、`setRate()`、`rampFrequencyTo()` 被调用那一刻的 `context.currentTime`（秒）。 */
  private anchorContextTimeSec = 0
  /**
   * 锚点处的**原始 buffer 位置**（不含偏移的谱面位置 track），单位 ms。
   *
   * 全类唯一允许「原始位置」这个概念存在的地方——纯私有实现细节，从不出现在任何公开方法的
   * 参数或返回值里（见文件头注释）。D352：它不含偏移，换算偏移的是读数那一步
   * （`rawSourceTimeMs()` 减 T × 此刻的有效速率）；重新起锚时存的是 track，不是读数，这样偏移项
   * 才能随速率更新。
   */
  private anchorRawTrackTimeMs = 0
  /** 暂停时定格的、已修正的谱面时间；也是尚未开始播放前 `getCurrentTimeMs()` 的返回值。 */
  private pausedTrackTimeMs = 0
  private playing = false
  /** 基准速率 = `modRate` × `userRate`。有效速率 = 它 × `freqRamp` 在此刻的乘数（21d）。 */
  private rate = 1
  /** 最近一次 `play()` / `resume()` / `seek()` / `setRate()` 传入的 mod 速率（判定口径，`ruleset.getGameplayRate()`）。 */
  private modRate = 1
  /** 27：观看倍速（官方 `UserPlaybackRate`，`MasterGameplayClockContainer.cs:36-41`）。只由 `setUserRate()` 改，跨 `play` / `seek` / `setRate` 保留。 */
  private userRate = 1
  /** 失败演出的频率斜坡，乘数形式，见 `FrequencyRamp`（21d）。没有斜坡时为 `NO_FREQUENCY_RAMP`。 */
  private freqRamp: FrequencyRamp = NO_FREQUENCY_RAMP

  /**
   * 输出管线的延迟估算，单位 ms。
   *
   * = `AudioContext.outputLatency ?? AudioContext.baseLatency ?? 0`——`outputLatency` 更准确，
   * 部分浏览器/环境不暴露该属性时才退化到 `baseLatency`。
   *
   * **这条回退关系必须写在字段声明这里，不能只埋在构造函数里**：归档版本把同一个取值存进了一个
   * 叫 `baseLatencyMs` 的字段，于是「`totalOffsetMs = baseLatencyMs + userOffsetMs`」这句话字面
   * 为真、却把读者指向 `AudioContext.baseLatency` 本身——而不是这里实际优先读取的 `outputLatency`。
   * 两者量级能差几十毫秒（`tests/helpers/trackTime.ts` 记录 headless 环境下 `outputLatency`
   * 约 64ms），这正是 02 号票要修的判定偏早 bug 的量级。字段改名成 `outputLatencyMs` 就不会再有
   * 「名字叫什么就该读什么」这种误导。
   *
   * 24d 号票修复轮 2（D13，核实方 v-24d 实测）：**不再是构造时冻结一次的常量**——见
   * `refreshOutputLatency()` 文档，这里只保留字段声明与只读访问器。
   */
  private outputLatencyMsValue: number
  private userOffsetMsValue: number
  /** 24d 号票修复轮 3（核实第 2 轮缺陷 2）：`statechange` 读到的候选新值，等下一次
   *  `getCurrentTimeMs()` 调用时再确认一遍才真正生效——`null` 表示当前没有待确认的候选。
   *  见 `handleStatechangeOutputLatency()`/`confirmPendingOutputLatency()` 文档。 */
  private pendingStatechangeOutputLatencyMs: number | null = null
  /** `handleStatechangeOutputLatency()` 挂在 `context` 上的 `statechange` 监听器引用，供
   *  `dispose()` 摘下——`AudioClock` 每局都 `new` 一个新实例（`Gameplay.svelte` 每次开局/重开），
   *  共享的是同一个 `AudioContext`，不摘的话监听器会一局一局地在它身上累积。 */
  private readonly onContextStateChange = (): void => this.handleStatechangeOutputLatency()

  /** 24d 号票：帧间插值状态与「上次读取的真实墙钟时刻」，配合 `clockInterpolation.ts`
   *  把 `getCurrentTimeMs()` 的每一次调用当成一帧来处理（见该文件头注释）。 */
  private readonly nowMs: () => number
  private interpolation: ClockInterpolationState
  private lastRealTimeMs = 0

  constructor(context: AudioContext, options: AudioClockOptions = {}) {
    this.context = context
    this.gainNode = context.createGain()
    this.gainNode.connect(options.destination ?? context.destination)
    this.volumeValue = clamp01(options.volume ?? 1)
    this.gainNode.gain.value = this.volumeValue

    this.outputLatencyMsValue = readOutputLatencyMs(context)
    this.userOffsetMsValue = options.userOffsetMs ?? 0

    this.nowMs = options.now ?? (() => performance.now())
    this.interpolation = createClockInterpolationState(0)
    this.lastRealTimeMs = this.nowMs()

    // D13 修复：见 refreshOutputLatency() 文档——`suspended`→`running` 一类状态切换往往伴随
    // `outputLatency` 报出更准的新值。`addEventListener` 用可选链是因为单测的假 AudioContext
    // 不实现 EventTarget（不需要为此给假类补一个从不被真正断言的方法）。
    ;(context as unknown as { addEventListener?: typeof EventTarget.prototype.addEventListener }).addEventListener?.(
      'statechange',
      this.onContextStateChange,
    )
  }

  /**
   * D13 修复（24d 号票修复轮 2，核实方 v-24d 实测）：`AudioContext.outputLatency` 在浏览器刚创建
   * context 时还没有真实值可报（headless Chromium 实测读到 0），要等音频管线真正开始跑一段时间后
   * 才爬升到稳定值（headless 环境约 32ms）。旧实现只在构造函数里读一次并冻结——`AudioClock` 每局
   * 都 `new` 一个新实例（`Gameplay.svelte`），如果这实例恰好是页面这一局的第一次构造，冻结的就是
   * 还没爬升完成的 0；而 `play()` 真正起播主音轨时（构造之后，通常已经过了 `loadTrack` 的 decode
   * 耗时）该值已经爬升到位——两者之间的固定落差（约 32ms）会让判定时钟系统性偏离真实听到的音频
   * （核实方 P-d13/tracer 漂移用例实测：第一局判定偏移与独立测量偏移恒差 -32ms，第二局起两者一致，
   * 见 `tests/gameplay-osu-tracer.spec.ts` 漂移用例头注释）。
   *
   * 修法**不是**放弃 02 号票「用 `outputLatency` 补偿判定偏移」这个决定——官方虽然不读设备延迟，
   * 但那是因为它有 BASS 提供的平台专属固定偏移（`FramedBeatmapClock.cs:135-140`），本仓没有等价物，
   * 02 号票的裁定仍然成立——而是改**读取的时机**：不再只读一次，`play()`（含 `resume()`——两者都
   * 走同一个方法）这个重新起锚的时刻会当场重读并立刻生效（"我们自己主动触发的重新起锚"，读到什么
   * 就是什么，不存在"正在漂移、还没稳定"这个疑虑）。构造函数仍然读一次作为初始值（供还没开始播放
   * 前的只读访问，例如单测直接断言 `outputLatencyMs`），但不再是唯一的真相来源。
   *
   * 24d 号票修复轮 3（核实第 2 轮缺陷 2）：`AudioContext` 的 `statechange` 事件**不再**调用这个
   * 方法——见 `handleStatechangeOutputLatency()` 文档，它要经两阶段确认才生效，不能像 `play()`
   * 那样当场直接写。
   *
   * 24d 号票修复轮 5（核实第 4 轮缺陷 D-B）：**`setRate()` 不再调用这个方法**——round 4 曾经让
   * `setRate()` 与 `play()` 一样"当场重读并立刻生效"，理由是"我们自己主动触发的重新起锚"，但
   * 这条理由对 `setRate()` 不成立：Adaptive Speed 每帧都调用一次 `setRate()`，等于把
   * `confirmPendingOutputLatency()` 精心设计的"两阶段确认 + 推迟到下一次锚点才生效"整个短路
   * 成零延迟——`statechange` 一触发候选值，AS/WU 场景下最多一帧之后就会被 `setRate()` 直接写入
   * `outputLatencyMsValue`，判定时钟当场回跳 33–49ms（核实方 D-B 实测 AS 3/3、WU 3/3）。
   * `play()`/`resume()`（`resume()` 内部就是 `play()`）才是真正意义上的"锚点"——玩家主动开局/
   * 继续/seek 到新位置，这一刻听到的声音本来就要重新起播一个 source，延迟基准同时刷新不会制造
   * 额外的可闻跳变；`setRate()` 不重建 source，谱面时间在这一刻是连续的，此时改变延迟基准纯粹是
   * 平白无故地让判定时钟跳一下，不是"重新起锚"，是"借着调用频繁的方法把推迟机制绕过去"。
   *
   * 24d 号票修复轮 5（同一缺陷 D-B 的第二处根因）：新增 `<= 0` 守护——`resume()`（`ctx.resume()`
   * 之后触发的 `statechange`）之类的瞬间常常先报一个无效的 `0`（同 `handleStatechangeOutputLatency()`
   * 文档"常常先报一个瞬时的 0"一节，核实方指出 `refreshOutputLatency()` 结构上没有这层防守：
   * `play()`/`resume()` 恰好撞上这类瞬时 0 时会把 `outputLatencyMsValue` 写成 0，等价于放弃了
   * D13 要修的那截延迟补偿，R4-suspend-as 未实测复现，但代码路径确实可达，顺手堵上，不等下一次
   * 真的复现再来一轮）。
   */
  private refreshOutputLatency(): void {
    const v = readOutputLatencyMs(this.context)
    if (v <= 0) return
    this.outputLatencyMsValue = v
  }

  /**
   * 24d 号票修复轮 3（核实第 2 轮缺陷 2，核实方 P-suspend/P-suspend2 实测）：`suspend()`→
   * `resume()` 这类状态切换触发 `statechange` 时，`outputLatency` 常常先报一个瞬时的 `0`
   * （下一帧才回到稳定值，3/3 复现）——`refreshOutputLatency()` 那种"当场直接写"会把这个瞬时
   * 无效值当真，判定时钟在这一刻凭空多补偿 `outputLatencyMs` 那么多、变成整整比听到的音频快了
   * 一截，D13 重新出现，一直持续到下一次 `play()`/`setRate()` 才被纠正回来。
   *
   * 两阶段确认：
   *   1) `statechange` 触发时调这个方法读一次——读到的值 `<= 0` 直接丢弃（不覆盖任何已有候选，
   *      也不改变已经生效的 `outputLatencyMsValue`）；`> 0` 才记成候选
   *      `pendingStatechangeOutputLatencyMs`，但**不立刻生效**。
   *   2) 下一次 `getCurrentTimeMs()`（也就是下一帧）被调用时，`confirmPendingOutputLatency()`
   *      重新读一次活值：与候选足够接近就采信、真正写入 `outputLatencyMsValue`；仍在漂移就把
   *      这次读到的值当作新候选，继续等下一帧，绝不提前生效。
   *
   * 为什么这样就不会在播放中途制造跳变：被 `<= 0` 拒绝的读数从未进入 `outputLatencyMsValue`，
   * `getCurrentTimeMs()`/`contextTimeAtTrackTime()` 用的值全程没变过，没有"跳"这回事；真正稳定
   * 的新值最多晚一帧生效（headless 环境一帧 ~16.7ms，`suspend` 期间源时钟本来就不推进，这一帧的
   * 延迟不会让玩家观察到判定错位）。 */
  private handleStatechangeOutputLatency(): void {
    const v = readOutputLatencyMs(this.context)
    if (v <= 0) return
    this.pendingStatechangeOutputLatencyMs = v
  }

  /** 见 `handleStatechangeOutputLatency()` 文档「两阶段确认」——`getCurrentTimeMs()` 每次调用都
   *  先经过这里。没有待确认候选时是一次纯读字段判空，开销可忽略。
   *
   *  24d 号票修复轮 4（核实第 3 轮遗留缺陷 5，两处改正）：
   *
   *  1) **判"两次读数是否一致"改用 `CONFIRM_TOLERANCE_MS`（1ms），不再用 `1e-6`**——`1e-6` 是
   *     毫秒单位下的亚纳秒级容差，真机上 `outputLatency` 哪怕只有最普通的量化/浮点噪声也几乎不
   *     可能连续两次读到完全相同的值，候选会因此永远确认不了，`outputLatencyMsValue` 卡在冷启动
   *     时的旧值出不来。1ms 远小于 D13 要修的量级（约 32ms 的冷启动落差），又留了足够余量吸收
   *     真实设备上的读数抖动。
   *
   *  2) **播放中途确认到位的候选，不立即写入 `outputLatencyMsValue`**——`getCurrentTimeMs()` 用
   *     `totalOffsetMs`（= `outputLatencyMs + userOffsetMs`）做减法，播放中途这个值一变，读数会
   *     瞬间跳一截（变大读数往回跳、违反判定时间单调性；变小则凭空多补偿一截），跟修 D13 本身
   *     要消灭的"凭空跳变"是同一类问题，只是触发条件从"冷启动"换成"播放中途 statechange"。
   *     修法：确认到位时只在**没有播放**（`!this.playing`，此时 `getCurrentTimeMs()` 直接返回
   *     冻结的 `pausedTrackTimeMs`，`outputLatencyMsValue` 改不改这一刻都不影响任何读数）才真正
   *     写入；播放中途确认到位就直接清空候选、不写——真正的最新值会在下一次锚点（`play()`——
   *     `resume()` 内部就是 `play()`——会调 `refreshOutputLatency()` 当场重读一次活值）自然
   *     生效，不需要这里额外补一次。
   *
   *     24d 号票修复轮 5（核实第 4 轮缺陷 D-B）更正：**`setRate()` 不再是锚点之一**——上一句
   *     曾经写"`play()`/`setRate()` 两者都会调 `refreshOutputLatency()`"，那是 round 4 的行为，
   *     round 5 已经把 `setRate()` 里的这次调用删掉了（AS/WU 下 `setRate()` 几乎每帧都调用，
   *     当场重读会把这里"推迟到下一次锚点"的设计短路成零延迟，见 `setRate()`/
   *     `refreshOutputLatency()` 自己的文档）。真正的锚点现在只剩 `play()`（含 `resume()`）。 */
  private confirmPendingOutputLatency(): void {
    if (this.pendingStatechangeOutputLatencyMs === null) return
    const v = readOutputLatencyMs(this.context)
    if (v <= 0) {
      // 又跌回瞬时无效值，候选作废——继续等下一次 statechange 或下一次确认。
      this.pendingStatechangeOutputLatencyMs = null
      return
    }
    if (Math.abs(v - this.pendingStatechangeOutputLatencyMs) < CONFIRM_TOLERANCE_MS) {
      if (!this.playing) this.outputLatencyMsValue = v
      // 播放中途：不写——见本方法文档第 2 点，推迟到下一次锚点由 refreshOutputLatency() 自己重读。
      this.pendingStatechangeOutputLatencyMs = null
    } else {
      // 仍在漂移：用这次读到的值刷新候选，继续等下一帧再确认，不提前生效。
      this.pendingStatechangeOutputLatencyMs = v
    }
  }

  get outputLatencyMs(): number {
    return this.outputLatencyMsValue
  }

  /** 设置校准向导/设置页写入的全局偏移。不分谱面/曲目集，全站只有这一个值（CLAUDE.md 不变量）。 */
  setUserOffsetMs(ms: number): void {
    this.userOffsetMsValue = ms
  }

  get userOffsetMs(): number {
    return this.userOffsetMsValue
  }

  /**
   * 唯一的音频偏移：硬件管线延迟 + 用户校准偏移，单位是**真实（墙钟）毫秒**，在 `getCurrentTimeMs()`
   * 内部乘此刻的有效速率后相减（D352，见文件头注释）。调大它 → 读数变小 → 同一次按键判得更「早」。
   */
  get totalOffsetMs(): number {
    return this.outputLatencyMs + this.userOffsetMsValue
  }

  /** 这个时钟自己的音量（0..1），与 `destination` 已经应用的总线音量相乘。纯增益变更，
   *  从不触碰播放位置，因此不影响 `getCurrentTimeMs()`（判定不受音量调整干扰）。
   *
   *  24d 号票修复轮 6（核实第 5 轮缺陷「MU 重开卡死」）：调用 `setTargetAtTime`/`setValueAtTime`
   *  前先 `cancelScheduledValues(now)`——Web Audio 规范不允许一次新的自动化事件的起始时刻落在
   *  另一段仍在生效的 `setValueCurveAtTime` 区间内部，违反会同步抛 `InvalidStateError`（真实报错：
   *  `setTargetAtTime(1, t, 0.01) overlaps setValueCurveAtTime(..., t0, 0.5)`）。触发链路：MU
   *  的连击音量曲线（`rampVolumeToCurve()`，500ms `setValueCurveAtTime`）还没走完时，重开
   *  （`armRulesetForRun()` → `setUpMutedMod()`）会调这个方法把音量收回 1——曲线区间内调用就炸，
   *  异常从 `requestRestart()` 的同步代码路径里抛出、没有任何 catch，`playState` 已经被置成
   *  `'loading'` 之后中断，整局卡死在这个状态出不来（核实方 3/3 复现）。
   *  `cancelScheduledValues(now)` 为什么安全：它只丢弃 `now` **之后**还没发生的自动化事件，
   *  `now` 这一刻的瞬时值保持不变（Web Audio 规范："hold" 住取消那一刻的值，不会跳变）——调用方
   *  紧接着用这个"当前瞬时值"作为新自动化的起点，等价于"不管之前在往哪个目标趋近，从此刻起改追
   *  新目标"，这正是 `setVolume()` 这个方法名字本身的语义（重设音量），不是要保留旧曲线的残余
   *  轨迹。`rampVolumeToCurve()`（下面）与 `rampFrequencyTo()` 已经是这个模式，这里补齐第三处。 */
  setVolume(volume: number): void {
    this.volumeValue = clamp01(volume)
    const now = this.context.currentTime
    this.gainNode.gain.cancelScheduledValues(now)
    // 精确到 0 必须用 setValueAtTime——setTargetAtTime 是渐近曲线，永远到不了 0，会留下可闻残噪。
    if (this.volumeValue === 0) this.gainNode.gain.setValueAtTime(0, now)
    else this.gainNode.gain.setTargetAtTime(this.volumeValue, now, VOLUME_RAMP_TAU)
  }

  get volume(): number {
    return this.volumeValue
  }

  /**
   * 24b 号票：Muted（MU）mod 需要精确的「500ms OutQuint」补间，`setVolume()` 的
   * `setTargetAtTime` 是指数趋近曲线、到不了目标值也不服从固定时长，不能满足这个要求——
   * 与 `src/screens/gameplayFailSequence.ts` 对低通滤波器 OutCubic 补间同一处理：调用方
   * （`src/mods/mutedVolume.ts` 的 `buildMutedVolumeCurve`）离散采样好曲线，这里只负责喂给
   * `AudioParam.setValueCurveAtTime`。仍然只碰增益节点，不触碰播放位置/`rate`——判定时钟不受影响。
   *
   * 24b 收尾票：`curve` 可能带负值/超过 1 的样本（`mutedVolume.ts` 的 `mainVolumeAdjust` 官方不
   * 二次夹紧，`combo` 远超 `MuteComboCount` 或 `InverseMuting` 时会越界）——**逐样本 `clamp01`
   * 之后才喂给 `gainNode.gain`**，不只是夹紧下面这个 `volumeValue` 标量（此前的 bug：`volumeValue`
   * 夹了、真正喂进 `AudioParam.setValueCurveAtTime` 的 `curve` 却是未夹紧的原始数组，Web Audio 的
   * `GainNode` 对负增益是反相后原样发声，不是静音）。出处见 `src/audio/SamplePlayer.ts` 里
   * `clamp01` 上方那段官方 `AggregateVolume` 夹紧链路核对。
   */
  rampVolumeToCurve(curve: Float32Array, durationMs: number): void {
    if (curve.length === 0 || durationMs <= 0) return
    const clamped = new Float32Array(curve.length)
    for (let i = 0; i < curve.length; i++) clamped[i] = clamp01(curve[i]!)
    this.volumeValue = clamped[clamped.length - 1]!
    const now = this.context.currentTime
    replaceParamCurve(this.gainNode.gain, now, durationMs / 1000, clamped)
  }

  async loadTrack(encoded: ArrayBuffer): Promise<void> {
    this.useDecodedTrack(await this.context.decodeAudioData(encoded))
  }

  /**
   * 49f：换上别处已经解码好的音轨（游玩屏重开复用，`src/audio/playTrackCache.ts`）。与 `loadTrack()` 同一个落点：原始音轨、出声音轨都是它，未伸缩（tempo 1）。
   * 这个 `AudioBuffer` 不归时钟：`dispose()` 只丢引用，不改它的内容，缓存可以把同一个交给下一局的时钟。
   */
  useDecodedTrack(decoded: AudioBuffer): void {
    this.buffer = decoded
    this.playBuffer = decoded
    this.tempo = 1
  }

  /** 23c：解码后的原始音轨（时间伸缩的输入）。`loadTrack()` 之前为 null。 */
  get decodedTrack(): AudioBuffer | null {
    return this.buffer
  }

  /**
   * 23c：变速不变调。换上把原始音轨按 `tempo` 时间伸缩过的那份（时长 = 原始 / `tempo`，音高不变，`src/audio/timeStretch.ts`），
   * 之后出声都用它，`playbackRate` 只剩 `tempo` 之外的那部分（mod 速率 ÷ `tempo`、观看倍速、失败演出的频率斜坡——官方这些都是
   * `AdjustableProperty.Frequency`，音高随之变，`osu.Game/Rulesets/Mods/RateAdjustModHelper.cs:45-46`）。在 `play()` 之前调用。
   *
   * 判定时间的不变量：读数、`contextTimeAtTrackTime()`、`currentRate` 都与不伸缩时相同；可听到的原始位置 = 伸缩后位置 × `tempo`。
   *
   * `__owTimeStretchTempo` 是给端到端的音轨时基 helper（`tests/helpers/trackTime.ts`）看的：它从 source 的起播偏移与
   * `playbackRate` 还原音轨时间，伸缩音轨上要乘回 `tempo` 才是判定读的那个参照系。
   */
  useTimeStretchedTrack(stretched: AudioBuffer, tempo: number): void {
    if (__OW_TEST_HOOKS__) {
      ;(stretched as AudioBuffer & { __owTimeStretchTempo?: number }).__owTimeStretchTempo = tempo
    }
    this.playBuffer = stretched
    this.tempo = tempo
  }

  get durationMs(): number {
    return (this.buffer?.duration ?? 0) * 1000
  }

  /**
   * (重新)开始播放，使得**从此刻起** `getCurrentTimeMs()` 读到的值以 `trackTimeMs` 为起点、
   * 按 `rate` 前进。
   *
   * `trackTimeMs` 与 `getCurrentTimeMs()` 的返回值**说同一种语言**：都是「已经减去偏移
   * （`totalOffsetMs` × 有效速率，D352）的谱面时间」。这是本类对归档陷阱的根本修复——开始一局（0）、Retry（0）、
   * seek（任意谱面时刻）都调用这一个方法；「从暂停恢复」见 `resume()`，同样落到这里。
   *
   * `rate` 是必填参数，不给默认值 1——这是刻意的：命中窗口/AR/HP drain 全部停留在谱面时间，
   * 时钟的速率是唯一的缩放来源，恢复播放/seek 若忘记传当前速率就会静默丢掉 DT/HT。不给默认值，
   * 让「忘记传」在类型层面就写不出来，而不是运行时悄悄退化成 1x。
   *
   * `trackTimeMs` 可以是负数（例如倒计时/前奏阶段，谱面时间尚未到 0）：真正的音频缓冲区没有
   * 负数内容，此时会把 `source.start()` 的实际起播时刻往后**延迟**到虚拟位置到达 0 buffer 偏移
   * 的那一刻，而不是提前把开头几秒的音频放掉——`getCurrentTimeMs()` 在这段延迟期间仍然按真实
   * 流逝的墙钟时间平滑地从负数推进到 0。
   *
   * 21d：进行中的频率斜坡随 source 一起作废，回到基准速率（`seek()` 播放中与 `resume()` 都走到这里）。
   *
   * 27：`rate` 是 mod 速率；实际基准速率再乘上 `setUserRate()` 设下的观看倍速。
   */
  play(trackTimeMs: number, modRate: number): void {
    if (!this.buffer) throw new Error('AudioClock.play called before loadTrack resolved')
    this.modRate = modRate
    const rate = modRate * this.userRate
    this.stopSource()
    this.freqRamp = NO_FREQUENCY_RAMP
    // D13 修复：每次重新起锚都当场重读一次活的 outputLatency——见 refreshOutputLatency() 文档。
    // 必须排在下面读 totalOffsetMs 之前，这次 play() 用的就应该是刚刷新的值。
    this.refreshOutputLatency()

    const source = this.context.createBufferSource()
    source.buffer = this.playBuffer
    source.playbackRate.value = rate / this.tempo
    source.connect(this.gainNode)

    // 把「已修正」的入参换算回 buffer 里的原始播放位置——全类唯一发生这次换算的地方。
    // D352：偏移是真实毫秒，换成谱面毫秒要乘**这次起播的速率**（入参 `rate`；下面 `this.rate = rate` 之前
    // `this.rate` 还是旧值，不能用它）。读数 R = track − T × r，起播瞬间 R 必须等于 `trackTimeMs`，所以 track = trackTimeMs + T × rate。
    const rawTrackTimeMs = trackTimeMs + this.totalOffsetMs * rate
    const nowSec = this.context.currentTime
    let whenSec = nowSec
    let bufferOffsetSec = rawTrackTimeMs / 1000
    if (bufferOffsetSec < 0) {
      // 原始位置还没到 buffer 起点：延迟到真正到达那一刻才出声，期间保持静音而不是把
      // 位置钳到 0 直接提前放（那会让听到的内容和 getCurrentTimeMs() 报告的时刻错位）。
      whenSec = nowSec + -bufferOffsetSec / rate
      bufferOffsetSec = 0
    }
    source.start(whenSec, bufferOffsetSec / this.tempo)

    this.source = source
    this.rate = rate
    this.anchorContextTimeSec = nowSec
    this.anchorRawTrackTimeMs = rawTrackTimeMs
    this.playing = true
    this.reanchorInterpolation()
  }

  /**
   * 暂停播放，记住当前（已修正的）谱面时间供 `resume()` 使用。
   *
   * 24d 号票修复轮 1（interpolation 完整性核对）：这里刻意读 `rawSourceTimeMs()`（未插值的源
   * 时钟真值），不读 `getCurrentTimeMs()`（会经过 `stepClockInterpolation` 的阻尼）——逐字对应
   * 官方 `InterpolatingFramedClock.ProcessFrame()` 里「源时钟刚停」这一分支
   * （`InterpolatingFramedClock.cs:113-123`）：`sourceIsRunning` 变假的那一帧，若
   * `sourceHasElapsed`，直接 `IsInterpolating = false; currentTime = framedSourceClock.CurrentTime;`
   * ——不经过 `DampContinuously`，停止的瞬间对齐的是源时钟真值，不是可能还带着未追平残余误差
   * （至多 `ALLOWABLE_ERROR_MS ≈ 33ms`）的插值读数。冻结在带误差的插值值上会让下一次 `resume()`
   * 从错误位置重新起播，产生本可避免的可闻跳变——`reanchorInterpolation()`（`play()`/`resume()`
   * 末尾）已经会在恢复播放时把插值状态重新起锚，这里不需要额外调用。
   *
   * 21d：定格的是**积分值**（`rawSourceTimeMs()` 已经含了到此刻为止的频率斜坡），不是斜坡起点的基准外推。进行中的
   * 斜坡随 source 作废：`resume()` 回到基准速率，不接着走完剩下的斜坡。官方 `Player.Pause()` 在失败之后不允许暂停
   * （`osu.Game/Screens/Play/Player.cs:1060`、`:1066` 的 `!GameplayState.HasFailed`），所以这条分支只在本仓允许暂停的
   * 情形下才会走到。
   */
  pause(): void {
    if (!this.playing) return
    this.pausedTrackTimeMs = this.rawSourceTimeMs()
    this.stopSource()
    this.playing = false
    this.freqRamp = NO_FREQUENCY_RAMP
  }

  /**
   * 从上一次 `pause()` 定格的谱面时间继续播放。
   *
   * **不接受位置参数**——这是刻意的接口设计：调用方不需要（也不能）自己去读
   * `getCurrentTimeMs()` 再喂回来，从根上消灭「传进去的到底是修正前还是修正后的时间」这个
   * 问题存在的可能性。`rate` 仍然必填，理由同 `play()`。
   */
  resume(rate: number): void {
    this.play(this.pausedTrackTimeMs, rate)
  }

  /**
   * 26 号票：seek——跳到 `trackTimeMs`，但**不改变播放/暂停这个二元状态本身**。
   *
   * 不能简单地在调用方统一写 `clock.play(targetMs, rate)`：`play()` 总是让 `this.playing`
   * 变真、真正起播一个新 source。如果调用时时钟正处于暂停态（`playState === 'paused'`，
   * 27 号票的拖动条主场景——暂停后拖动、此时预览新位置但不应该出声/不应该让判定继续流逝），
   * 这样调会产生两个错误：(1) 静默开始播放，用户没有按"继续"却听见了声音；(2) 更隐蔽的是，
   * 后续真正点"继续"时 `resumeClock` 效果调用的是 `clock.resume()`，它读的是 `pausedTrackTimeMs`
   * 而不是 seek 刚跳到的位置——`play()` 从不写这个字段（只有 `pause()` 会写），于是恢复播放会
   * 跳回 seek 之前的旧暂停点，把这次 seek 静默丢弃。
   *
   * 因此这里按 `this.playing` 分支：播放中就等价于 `play()`（重锚 + 换算，行为不变——`rate`
   * 必填，理由同 `play()`：调用方此刻手里通常已经拿着 `ruleset.getGameplayRate()` 的最新值，
   * 不应该退化成读 `this.rate` 这个"上一次 `setRate()` 生效时"的旧值，两者在 Adaptive Speed/
   * Wind Up 下可能已经不同步）；暂停中只重写 `pausedTrackTimeMs`，不触碰 source/playing/rate，
   * 保持"仍是暂停态、仍不出声"——`rate` 在这个分支被忽略（暂停时没有正在播放的 source 可改速率，
   * 真正生效要等下一次 `resume()`，那时会读 `ruleset.getGameplayRate()` 的当值,不是这里的旧值）。
   */
  seek(trackTimeMs: number, rate: number): void {
    if (this.playing) {
      this.play(trackTimeMs, rate)
      return
    }
    this.pausedTrackTimeMs = trackTimeMs
  }

  /**
   * 播放中途改变速率（Wind Up/Down、Adaptive Speed 这类「游玩中速率持续变化」的 mod 用）。
   *
   * 不重建 `AudioBufferSourceNode`（那会产生可闻的咔嗒声），只重设当前 source 的
   * `playbackRate` 并把锚点重新钉在此刻——否则直接改 `rate` 会把已经流逝的整段时间一起按新
   * 速率重新缩放，造成 `getCurrentTimeMs()` 当场跳变。重锚保证谱面位置 track 连续，时间函数因此从单段线性变成分段线性。
   *
   * D352：偏移是真实毫秒，读数 R = track − T × r，速率一变偏移项就变。`setRate(rate)` 前后同一瞬间 **track 不变**、
   * 读数台阶 T × (r_旧 − r_新)；有效速率不变（`rate` 等于此刻的基准）时读数不变。AS 每帧调用，每次的 Δr 很小，台阶 T × Δr
   * 在毫秒的百分之几以内。**不能**为了让读数连续而把锚点钉成 `读数 + T × r_新`：那样 track 被挪了 T × Δr，
   * 之后偏移项永远停在旧速率的值上，补偿量不再跟着速率走。
   *
   * 若尚未播放，只是记下 `rate` 供下一次 `play()`/`resume()` 使用（不影响暂停态的读数）。
   *
   * 21d：**进行中的频率斜坡在当前积分值上重锚**。锚点钉在此刻的积分值（`rawSourceTimeMs()` 已经含了到此刻为止的斜坡），
   * 斜坡此刻的乘数原样带进新锚点，只把剩余时长带过去；有效速率从此刻起是新基准 × 剩余乘数。斜坡已经结束时乘数保持终值，
   * 所以失败演出结束后 `setRate()`（Adaptive Speed 每帧都会调）不会让可听速率或读数重新动起来。
   *
   * 21d-1b：谱面斜坡（`rampFrequencyByGameTime()`）重锚同理：乘数原样带过去，时间常数改成 D′/r_new。
   *
   * 24d 号票修复轮 2（leader 裁定，核实方 v-24d 缺陷 1）：重锚**必须**用 `rawSourceTimeMs()`
   * （未插值源时钟真值），**不能**用 `getCurrentTimeMs()`（插值读数）——旧实现读插值值重锚，
   * 把"插值值与源值此刻的瞬时差"永久固化进了新锚点，WU/WD 下持续变速会让判定时钟相对音频随机
   * 游走（核实方端到端实测：2 秒窗口均值跨度 32-39ms；只改这一行降到 4.1ms）。同时**不再调用
   * `reanchorInterpolation()`**——核实方查证官方语义：`InterpolatingFramedClock.Rate` 每帧从源
   * 读（`InterpolatingFramedClock.cs:62,129,137`），变速既不复位插值、也不重锚插值状态，复位只
   * 发生在真正换源时（`ChangeSource()`，`:85-98`）；旧实现每次 `setRate()` 都复位插值状态，在
   * Adaptive Speed（每帧都调 `setRate()`）下等于插值从未真正生效（核实方实测：平台帧数与不插值
   * 的 HEAD 版本完全相同）。`rawSourceTimeMs()` 在这次重锚前后是连续的（同一个源锚点的代数变换），
   * 不触碰插值状态不会造成跳变——插值状态本来就应该在"源时钟连续变化"时继续跨越这次调用平滑下去，
   * 这正是它被设计出来要做的事。
   *
   * 已知限制（未核实是否会成为实际问题）：若此刻仍处于 `play()` 因负数 `trackTimeMs` 而安排的
   * 「延迟到 0 才出声」窗口内（`source.start()` 的 `when` 还没到），这里只重设了
   * `playbackRate`、没有重新计算那个已经排定的 `when`——理论上会让实际出声时刻与新速率下
   * `getCurrentTimeMs()` 到达 0 的时刻略微对不齐。变速类 mod 与「倒计时/前奏尚未结束」同时成立
   * 是一个很窄的时间窗，此处未特殊处理。
   *
   * 24d 号票修复轮 5（核实第 4 轮缺陷 D-B）：**不再调用 `refreshOutputLatency()`**——round 4 曾经
   * 让这里与 `play()` 一样当场重读延迟基准，理由是"重新起锚"，但 `setRate()` 在 Adaptive
   * Speed 下每帧都调用，等于把 `confirmPendingOutputLatency()` 的"推迟到下一次锚点才生效"缩短成
   * 零延迟，statechange 一触发候选值最多一帧后就直接生效，判定时钟当场回跳（核实方实测 33–49ms，
   * AS 3/3、WU 3/3）。延迟基准的刷新现在只发生在真正的锚点——`play()`/`resume()`（后者内部就是
   * `play()`）——见 `refreshOutputLatency()` 文档。
   */
  setRate(modRate: number): void {
    this.modRate = modRate
    this.applyBaseRate(modRate * this.userRate)
  }

  /**
   * 27：观看倍速（官方 `UserPlaybackRate`：默认 1，[0.05, 2]，精度 0.01，`MasterGameplayClockContainer.cs:36-41`；钳位与舍入由调用方用
   * `src/replay/playbackRate.ts` 的 `clampUserRate` 做）。官方把它以 `AdjustableProperty.Frequency` 加到音轨上（`:109-113`、`:202-213`），
   * 与 mod 的频率调整、失败扫频按乘法聚合（framework `AudioAdjustments.cs:143-144`），所以这里乘进基准速率：读数、可听速率、`currentRate`
   * 都随它变；重锚做法与 `setRate()` 相同（读数连续、斜坡乘数带过去）。
   *
   * 判定口径不含它：`ruleset.getGameplayRate()`（`HitEvent.gameplayRate`）只是 mod 速率，官方 `GetTrueGameplayRate()` 注释写明排除用户调整
   * （`osu.Game/Screens/Play/GameplayClockExtensions.cs:10-23`）。调用方仍只往 `play` / `resume` / `seek` / `setRate` 传 mod 速率。
   */
  setUserRate(userRate: number): void {
    this.userRate = userRate
    this.applyBaseRate(this.modRate * userRate)
  }

  /** `setRate()` 与 `setUserRate()` 共用：基准速率换成 `rate`，播放中在当前积分上重锚（见 `setRate()` 文档）。 */
  private applyBaseRate(rate: number): void {
    if (!this.playing || !this.source) {
      this.rate = rate
      return
    }
    const now = this.context.currentTime
    const elapsedSec = now - this.anchorContextTimeSec
    // 积分到此刻为止（旧基准 × 旧斜坡）固化进新锚点；斜坡的乘数与剩余时长原样带过去（21d）。
    // 必须在 `this.rate = rate` 之前算：谱面斜坡的乘数与积分都以旧基准速率为准（21d-1b）。
    const ramp = this.freqRamp
    // D352：锚点存的是此刻的 track（不含偏移的 buffer 位置，物理上连续），不是读数；偏移项由 `rawSourceTimeMs()` 在每次读数时
    // 按**当时**的有效速率重算。`this.rate`、`multiplierNow` 此刻都还是改速率之前的值，`sourceTrackPositionMs()` 用的正是它们。
    const trackPositionMs = this.sourceTrackPositionMs(now)
    const multiplierNow = this.frequencyMultiplierAt(elapsedSec)
    this.anchorContextTimeSec = now
    this.anchorRawTrackTimeMs = trackPositionMs
    this.rate = rate
    // 可听速率按新基准 × 乘数重排：先取消旧调度（斜坡剩余部分也一并作废），再接上此刻的值与剩余斜坡。
    const param = this.source.playbackRate
    if (ramp.kind === 'wall') {
      param.cancelScheduledValues(now)
      param.setValueAtTime((rate * multiplierNow) / this.tempo, now)
      const remainingSec = Math.max(0, ramp.durationSec - elapsedSec)
      this.freqRamp = { kind: 'wall', fromMul: multiplierNow, toMul: ramp.toMul, durationSec: remainingSec }
      if (remainingSec > 0) param.linearRampToValueAtTime((rate * ramp.toMul) / this.tempo, now + remainingSec)
    } else {
      // 谱面斜率与 r 无关：乘数降 1 所需的谱面时间不变，墙钟上的时间常数改成 D′/r_new（21d-1b）。
      this.freqRamp = { kind: 'game', fromMul: multiplierNow, spanSec: ramp.spanSec }
      const timeConstantSec = rate > 0 ? ramp.spanSec / rate : null
      this.scheduleGameDecay(param, now, (rate * multiplierNow) / this.tempo, timeConstantSec)
      this.onGameRampReanchor?.({ anchorSec: now, startMultiplier: multiplierNow, timeConstantSec })
    }
  }

  /**
   * 72：谱面斜坡在 source.playbackRate 上排的那一段：取消 `nowSec` 之后的旧调度，`setValueAtTime(startValue, nowSec)` 之后接一段指数斜坡
   * `exponentialRampToValueAtTime(startValue·e^(−H/τc), nowSec + H)`，H = `GAME_DECAY_HORIZON_TAUS`·τc。几何插值 v(t) = v0·(v1/v0)^((t − t0)/(t1 − t0))
   * 就是 v0·e^(−(t − t0)/τc)，与 `setTargetAtTime(0, nowSec, τc)` 逐点相同。`timeConstantSec` 为 `null`（基准速率不为正）或起点为 0 时只排起点，不排衰减。
   *
   * 为什么不用 `setTargetAtTime`：`AudioBufferSourceNode.playbackRate` 是 k-rate 参数，「setValueAtTime(m₀, now) + setTargetAtTime(0, now, τ)」这一对同一时刻的事件
   * 偶发（本机 Chromium 微基准约 13 / 310 次）丢掉起点值，衰减从旧值（1.0）起算，于是音高比按 m₀ 起算的曲线慢 τ·ln(1/m₀)（m₀ = 0.9877 时 11.7 ms，
   * 0.5884 时 505 ms）——27-2 :373 里低通「超前」11–35 ms 的偶发超限就是它（低通是 a-rate，同样一对写法在微基准里 0 / 160 次）。指数斜坡的两条事件
   * 时刻不同（起点 `nowSec`，终点 `nowSec + H`），微基准 0 / 310 次。证据见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-play3/72/`。
   */
  private scheduleGameDecay(param: AudioParam, nowSec: number, startValue: number, timeConstantSec: number | null): void {
    param.cancelScheduledValues(nowSec)
    param.setValueAtTime(startValue, nowSec)
    if (timeConstantSec === null || !(startValue > 0)) return
    const horizonSec = GAME_DECAY_HORIZON_TAUS * timeConstantSec
    param.exponentialRampToValueAtTime(startValue * Math.exp(-GAME_DECAY_HORIZON_TAUS), nowSec + horizonSec)
  }

  /**
   * fail 演出专用：把**可听的**播放速率线性斜降到 `targetRate`，历时 `durationMs`，同时让谱面时间随之减速。
   *
   * 21d：斜坡同时作用在谱面时间上，与官方 `Track.Rate => AggregateFrequency.Value * AggregateTempo.Value`
   * 一致（framework `osu.Framework/Audio/Track/Track.cs:110-112`）：频率调整是音轨速率的乘法因子，游戏时钟以音轨为源
   * （`osu.Game/Screens/Play/Player.cs:991` 启动演出，`:1020-1022` 演出结束才停钟），所以官方实况失败时物件越走越慢、
   * 停住。本仓的读数（`getCurrentTimeMs()`、`contextTimeAtTrackTime()`）随之减速：有效速率 = 基准速率 ×
   * m(τ)，m 从起点乘数线性走到 `targetRate / 基准`，历时 `durationMs`，之后保持终值。谱面位移是闭式积分，不逐帧累加。
   *
   * 不改 `this.rate`（mod 速率与用户倍速）：斜坡只乘在它上面，`setRate()` 改基准时斜坡继续乘。判定记录的速率
   * （`HitEvent.gameplayRate`）不受影响：官方 `GetTrueGameplayRate()` 只乘 mod 的频率与速度
   * （`osu.Game/Screens/Play/GameplayClockExtensions.cs:14-22`），不含音轨上挂的频率调整。
   *
   * 若当前没有正在播放的 source，直接 no-op（没有什么可以衰减，暂停中也不改定格值）。
   *
   * 端点是**绝对**的可听速率（调用签名不变）。`fromRate`（27-1）：斜坡的起点。缺省时从此刻的有效速率起算（实况：就是
   * `play()`/`setRate()` 设下的基准速率，若上一条斜坡还在走则是它此刻的值）；回放从扫频中途接着排时，起点是 φ 处的值，
   * 必须由调用方给出，否则斜坡会从基准值重新开始。调用会把锚点重钉在此刻，积分值不变，读数不跳变；之前的斜坡因此被替换。
   */
  rampFrequencyTo(targetRate: number, durationMs: number, fromRate?: number): void {
    if (!this.playing || !this.source) return
    const now = this.context.currentTime
    const elapsedSec = now - this.anchorContextTimeSec
    // 旧斜坡在此刻的积分先固化进锚点（track 连续），再换上新斜坡；起点乘数在换之前按旧斜坡算。D352：锚点存 track，
    // 读数在新斜坡的起点乘数下重算偏移项——缺省起点（此刻的有效乘数）时读数连续；给了 `fromRate` 且与此刻的有效速率不同时，
    // 读数台阶 T × (r_旧 − r_新)（见文件头注释）。
    const trackPositionMs = this.sourceTrackPositionMs(now)
    const durationSec = Math.max(0, durationMs) / 1000
    const fromMul = fromRate === undefined ? this.frequencyMultiplierAt(elapsedSec) : this.toMultiplier(fromRate)
    this.anchorContextTimeSec = now
    this.anchorRawTrackTimeMs = trackPositionMs
    this.freqRamp = { kind: 'wall', fromMul, toMul: this.toMultiplier(targetRate), durationSec }
    // 可听速率：端点用调用方给的绝对值（与改动前逐项相同）；起点缺省时取此刻的有效速率，不读 `param.value`
    // （它不保证是此刻的值）。
    const param = this.source.playbackRate
    param.cancelScheduledValues(now)
    param.setValueAtTime((fromRate ?? this.rate * fromMul) / this.tempo, now)
    param.linearRampToValueAtTime(targetRate / this.tempo, now + durationSec)
  }

  /**
   * 27-2 回放失败指示器专用（21d-1b）：可听速率与谱面时间都按**谱面时间**斜降到 0——频率乘数从起点 m₀ 起，谱面时间每走
   * `spanMs` 毫秒降 1，只支持终点为 0（回放失败只用到它）。与 `rampFrequencyTo()` 并列：同一时刻只有一条斜坡生效，后调用的
   * 替换先前的，替换时积分连续。
   *
   * 依据：官方回放指示器挂在游戏时钟上（`osu.Game/Screens/Play/ReplayFailIndicator.cs:48`），`trackFreq` 以
   * `TransformBindableTo(trackFreq, 0, 1000)` 按游戏时间从 1 走到 0（`:137`）。`trackFreq` 是音轨频率调整，进入
   * `Track.Rate`（`Track.cs:110-112`），所以斜率由游戏时间决定。记 r 为基准速率、D′ = `spanMs` / 1000、τ 为锚点起算的墙钟秒数：
   *   - 乘数 m(τ) = m₀·e^(−r·τ/D′)；谱面位移 1000·D′·m₀·(1 − e^(−r·τ/D′))（毫秒）；
   *   - 渐近线：谱面时间停在锚点之后 1000·D′·m₀ 毫秒处，永远到不了，只是越来越慢（不会真正停住）；
   *   - 可听速率：`setValueAtTime(r·m₀, now)` 之后接一段与 `setTargetAtTime(0, now, D′/r)` 逐点相同的指数斜坡（`scheduleGameDecay`），与 m(τ) 精确相等。
   *
   * 起点 m₀：缺省取此刻的有效乘数；给 `fromRate`（绝对速率）时按它换算（m₀ = fromRate / 基准速率），与 `rampFrequencyTo()`
   * 同一口径。`fromRate` 也可以是读数的函数：在锚点那一刻、换斜坡之前的读数（`getCurrentTimeMs()` 的源时钟值）上求值一次。
   * 起点要按「此刻的读数」算的调用方（回放扫频）用它：`currentTime` 在同一个任务里也会变，调用方先读 `currentTime` 再换算的话，
   * 与这里读的锚点之间音频时钟可能已经走过一次回调，起点乘数就对应了锚点之前的时刻（门禁修复 09b 本机一次实测：早 8.71 ms，
   * 即 `currentTime` 的一步 384 帧）。
   * `spanMs` 非正（或非数）时退化成 `rampFrequencyTo(0, 0, fromRate)`：乘数立即为 0，谱面停住。
   *
   * 四种操作：暂停定格积分并作废斜坡；`seek`、`play` 作废斜坡（与 21d-1 相同）；暂停中调用是 no-op；`setRate()` 在当前积分上
   * 重锚，乘数原样带过去，时间常数改成 D′/r_new（斜率按谱面时间定，与 r 无关）。无正在播放的 source 时 no-op。
   *
   * 返回值（72）：排给 source 的那一对事件的锚点、起点乘数与时间常数（见 `GameRampAnchor`），no-op 时为 `null`。与这条斜坡
   * 同进度的别的参数（回放失败的低通）用它在同一个锚点上排程，不要再自己读 `context.currentTime`。退化情形（`spanMs` 非正）
   * 乘数立即为 0：起点乘数 0、无时间常数。
   *
   * 谱面时刻超过渐近线之后，`contextTimeAtTrackTime()` 返回 `NEVER_CONTEXT_TIME_SEC`（逆运算见 `gameElapsedForOffsetTarget()`）。
   */
  rampFrequencyByGameTime(spanMs: number, fromRate?: number | ((readingMs: number) => number)): GameRampAnchor | null {
    if (!this.playing || !this.source) return null
    const now = this.context.currentTime
    const startRate = typeof fromRate === 'function' ? fromRate(this.rawSourceTimeMs(now)) : fromRate
    const spanSec = spanMs / 1000
    if (!(spanSec > 0)) {
      this.rampFrequencyTo(0, 0, startRate)
      return { anchorSec: now, startMultiplier: 0, timeConstantSec: null }
    }
    const elapsedSec = now - this.anchorContextTimeSec
    // 与 rampFrequencyTo() 同一顺序与同一约定（D352）：旧斜坡的积分先固化进锚点（存 track，不存读数），起点乘数在换斜坡之前按旧斜坡算。
    const trackPositionMs = this.sourceTrackPositionMs(now)
    const fromMul = startRate === undefined ? this.frequencyMultiplierAt(elapsedSec) : this.toMultiplier(startRate)
    this.anchorContextTimeSec = now
    this.anchorRawTrackTimeMs = trackPositionMs
    this.freqRamp = { kind: 'game', fromMul, spanSec }
    // 可听速率：起点口径同 rampFrequencyTo()（缺省取此刻的有效速率）。基准速率非正时谱面与乘数都不走，不排衰减。
    const timeConstantSec = this.rate > 0 ? spanSec / this.rate : null
    this.scheduleGameDecay(this.source.playbackRate, now, (startRate ?? this.rate * fromMul) / this.tempo, timeConstantSec)
    return { anchorSec: now, startMultiplier: fromMul, timeConstantSec }
  }

  private stopSource(): void {
    if (this.source) {
      try {
        this.source.stop()
      } catch {
        // 已经停止过，忽略。
      }
      this.source.disconnect()
      this.source = null
    }
  }

  get isPlaying(): boolean {
    return this.playing
  }

  /**
   * 基准速率倍率：最近一次 `play()`/`resume()`/`setRate()` 传入的 mod 速率（DT/NC 1.5x、HT/DC 0.75x，否则 1）乘上观看倍速
   * （27，`setUserRate()`；实况恒为 1）。读数按它走，所以需要把「墙钟时长」换算成「谱面时长」的调用方（例如 `InputManager` 回推派发延迟、
   * 节拍器排程）用它。判定记录的速率不读这里，读 `ruleset.getGameplayRate()`（只含 mod）。
   *
   * 21d：**不含**失败演出的频率斜坡（`rampFrequencyTo`）的乘数——斜坡只改可听速率与谱面时间的走速，不改这个字段
   * （现有单测「27-1」锁住了这一点）。斜坡进行中读数实际走的是 `currentRate × 斜坡乘数`，需要墙钟→谱面换算的调用方
   * 在斜坡期间的处理留给接线的那一段决定（见 21d-2）。
   */
  get currentRate(): number {
    return this.rate
  }

  /**
   * 权威的「现在几点」，单位 ms，已减去偏移 `totalOffsetMs`（真实毫秒）× 此刻的有效速率（D352）。这是全站唯一允许判定/物件位置读取的
   * 时间来源。
   *
   * 24d 号票修复轮 3：每次调用最先 `confirmPendingOutputLatency()`（见该方法文档）——把
   * `statechange` 触发的 outputLatency 变化当成一帧来推进确认状态，与本类把 `nowMs()` 当帧驱动
   * 插值是同一个设计思路，不需要 `Gameplay.svelte` 额外挂一个 rAF 钩子。
   *
   * 21d：读数的走速是**有效速率**（基准 × 失败斜坡在此刻的乘数），插值层与源时钟取的是同一瞬间的值。斜坡结束后有效速率
   * 为 0，读数停住（官方 `InterpolatingFramedClock.Rate => framedSourceClock.Rate`，即 `Track.Rate` 含频率调整）。
   */
  getCurrentTimeMs(): number {
    this.confirmPendingOutputLatency()
    if (!this.playing) return this.pausedTrackTimeMs
    const nowSec = this.context.currentTime
    const sourceTimeMs = this.rawSourceTimeMs(nowSec)
    const nowMs = this.nowMs()
    const realElapsedMs = nowMs - this.lastRealTimeMs
    this.lastRealTimeMs = nowMs
    // 24d 号票修复轮 4（核实第 3 轮遗留缺陷 5）：`context.state === 'running'` 就是
    // `stepClockInterpolation()` 要的 `sourceIsRunning`——`suspend()` 期间 `ctx.currentTime`
    // 冻结，源时钟没有在走，见该函数文档"源不走时不插值"一节。
    return stepClockInterpolation(this.interpolation, sourceTimeMs, realElapsedMs, this.effectiveRateAt(nowSec), this.context.state === 'running')
  }

  /**
   * 未插值的源时钟真值——原 `getCurrentTimeMs()` 的全部内容，逐字保留，只是改名并抽出来供
   * `stepClockInterpolation()` 当作「源时钟」输入（对应官方 `framedSourceClock.CurrentTime`）。
   *
   * 21d：谱面位置 = 锚点处的原始位置 + 基准速率 × ∫₀^τ m(s) ds（秒换算成毫秒）。没有斜坡时 m ≡ 1，积分就是 τ，
   * 与改动前的 `elapsedSec * 1000 * this.rate` 逐项相同。`nowSec` 缺省取 `context.currentTime`；要与同一瞬间的有效速率
   * 配对的调用方传入同一个值（见 `getCurrentTimeMs()`）。
   *
   * D352：读数 = 谱面位置 − `totalOffsetMs` × **此刻**的有效速率 `r(nowSec)`（已含斜坡乘数），见文件头注释。
   */
  private rawSourceTimeMs(nowSec = this.context.currentTime): number {
    return this.sourceTrackPositionMs(nowSec) - this.totalOffsetMs * this.effectiveRateAt(nowSec)
  }

  /** 不含偏移的谱面位置 track(t)（毫秒）：锚点位置 + 基准速率 × 斜坡积分。这是 buffer 的物理位置，在 `setRate()`、斜坡起点
   *  这些速率跳变处连续；重新起锚存的就是它（D352）。 */
  private sourceTrackPositionMs(nowSec = this.context.currentTime): number {
    const elapsedSec = nowSec - this.anchorContextTimeSec
    return this.anchorRawTrackTimeMs + this.frequencyIntegralSec(elapsedSec) * 1000 * this.rate
  }

  /** 有效速率 = 基准速率 × 斜坡在 `nowSec` 这一刻的乘数（21d）。没有斜坡时就是 `rate`。`getCurrentTimeMs()` 的插值层用它
   *  （与源时钟取同一瞬间的值）：读数走多快，就用同一个速率去换算墙钟。`currentRate` 不用它，见该访问器文档。 */
  private effectiveRateAt(nowSec: number): number {
    return this.rate * this.frequencyMultiplierAt(nowSec - this.anchorContextTimeSec)
  }

  /** 斜坡在锚点之后 `elapsedSec` 秒处的乘数 m(τ)（21d）。锚点之前为 1——斜坡只作用于锚点之后（见 `FrequencyRamp`）。
   *  谱面斜坡（21d-1b）：m(τ) = m₀·e^(−r·τ/D′)，r 为基准速率（r = 0 时乘数不衰减）。 */
  private frequencyMultiplierAt(elapsedSec: number): number {
    if (elapsedSec < 0) return 1
    const ramp = this.freqRamp
    if (ramp.kind === 'game') return ramp.fromMul * Math.exp(-((this.rate * elapsedSec) / ramp.spanSec))
    const { fromMul, toMul, durationSec } = ramp
    if (durationSec > 0 && elapsedSec < durationSec) return fromMul + (toMul - fromMul) * (elapsedSec / durationSec)
    return toMul
  }

  /** ∫₀^τ m(s) ds（秒，21d）：斜坡段 `m0·τ + (m1−m0)·τ²/(2D)` 闭式解，不逐帧累加；斜坡结束后按终值线性增长。 */
  private frequencyIntegralSec(elapsedSec: number): number {
    if (elapsedSec < 0) return elapsedSec
    const ramp = this.freqRamp
    if (ramp.kind === 'game') {
      // 谱面斜坡（21d-1b）：I(τ) = m₀·(D′/r)·(1 − e^(−x))，x = r·τ/D′。写成 m₀·τ·g(x)、g(x) = (1 − e^(−x))/x，
      // 这样 r = 0 时 x = 0、g = 1，取极限 I = m₀·τ，不会出现 0/0。
      const x = (this.rate * elapsedSec) / ramp.spanSec
      const g = x === 0 ? 1 : -Math.expm1(-x) / x
      return ramp.fromMul * elapsedSec * g
    }
    const { fromMul, toMul, durationSec } = ramp
    if (durationSec > 0 && elapsedSec <= durationSec) {
      return fromMul * elapsedSec + ((toMul - fromMul) * elapsedSec * elapsedSec) / (2 * durationSec)
    }
    return ((fromMul + toMul) * durationSec) / 2 + toMul * (elapsedSec - durationSec)
  }

  /** `frequencyIntegralSec()` 的逆，带偏移项（21d、D352）：解 τ 使 `I(τ) − u·m(τ) = K`，返回自锚点起算的墙钟秒数。
   *
   *  - I(τ) 是 `frequencyIntegralSec()`，m(τ) 是 `frequencyMultiplierAt()`；K = `targetSec`（乘数·秒），u = `shiftSec`（偏移，真实秒）。
   *  - 这个方程怎么来的：谱面位置 track(τ) = A + 1000·rate·I(τ)，有效速率 r(τ) = rate·m(τ)。要找的是「只含偏移 U 的读数
   *    track(τ) − U·r(τ) 等于目标 x」的那一刻，即 A + 1000·rate·I − U·rate·m = x，两边除以 1000·rate，
   *    得 I − (U/1000)·m = (x − A)/(1000·rate) = K。恒速（m ≡ 1）时 τ = K + u，即 `(x − A)/(1000·rate) + U/1000`：
   *    谱面毫秒除以速率是墙钟，偏移本来就是墙钟，**不除以速率**。
   *  - **闭式，不迭代**。不动点迭代 τ ← I⁻¹(K + u·m(τ)) 的压缩因子是 |u·m′/m|，线性斜坡末端 m → 0 时它超过 1，迭代发散；
   *    下面的解在每一段上都是精确解。u = 0 时与改动前的 `I⁻¹` 逐项相同（21d 的单测原样不动）。
   *  - 锚点之前（目标不高于 F(0⁺) = −u·m(0⁺)）：m ≡ 1，F(τ) = τ − u，返回 `K + u`。斜坡起点乘数 ≠ 1（`fromRate`）时读数在锚点处有台阶，
   *    夹在台阶里的那一小段目标没有精确解，也取这条线性解（那是已经过去的时刻，调用方不会拿它排拍）。
   *  - 线性斜坡段（D > 0）：F(τ) = m0·τ + (m1−m0)·τ²/(2D) − u·(m0 + (m1−m0)·τ/D)，解 a·τ² + b·τ − J = 0，
   *    a = (m1−m0)/(2D)，b = m0 − u·(m1−m0)/D，J = K + u·m0 > 0，取第一个正根（数值稳定形式 `τ = 2J/(b + √(b² + 4aJ))`）。
   *    单调（b > 0 且 b + 2aD > 0，即 u·|Δm|/D < m）时这是唯一的根；否则（负偏移加上降到 0 的陡斜坡，读数本身在斜坡末端回退）取第一次到达。
   *  - 越过斜坡段：终值 m1 > 0 时按终值线性外推，`τ = D + (K − F(D))/m1`，`F(D) = (m0+m1)·D/2 − u·m1`；m1 = 0 时读数在斜坡降到 0 之后
   *    再也不前进，目标永远到不了，返回 `+∞`（`contextTimeAtTrackTime()` 再换成 `NEVER_CONTEXT_TIME_SEC`）。 */
  private elapsedForOffsetTarget(targetSec: number, shiftSec: number): number {
    const ramp = this.freqRamp
    if (ramp.kind === 'game') return this.gameElapsedForOffsetTarget(ramp, targetSec, shiftSec)
    const { fromMul: m0, toMul: m1, durationSec: D } = ramp
    // 斜坡在锚点之后立即生效：D > 0 时 m(0⁺) = m0，D = 0 时 m(0⁺) = m1。
    const mStart = D > 0 ? m0 : m1
    if (targetSec <= -shiftSec * mStart) return targetSec + shiftSec
    const rampEndSec = ((m0 + m1) * D) / 2 - shiftSec * m1 // F(D)
    if (D > 0) {
      const a = (m1 - m0) / (2 * D)
      const b = m0 - (shiftSec * (m1 - m0)) / D
      const j = targetSec + shiftSec * m0
      const discriminant = b * b + 4 * a * j
      const reachesAtRampEnd = targetSec <= rampEndSec
      // 判别式为负又没到斜坡末端的读数：非单调情形里目标高于抛物线的峰值，段内无根。`max(0, …)` 只用来吸收单调情形（目标不高于 F(D)）里的舍入。
      if (reachesAtRampEnd || discriminant >= 0) {
        const denominator = b + Math.sqrt(Math.max(0, discriminant))
        if (denominator > 0) {
          const tau = (2 * j) / denominator
          if (reachesAtRampEnd) return Math.min(tau, D)
          if (tau <= D) return tau
        }
      }
    }
    if (m1 > 0) return D + (targetSec - rampEndSec) / m1
    return Infinity
  }

  /** 谱面斜坡（21d-1b）的逆，带偏移项（D352）：m(τ) = m₀·e^(−x)，x = r·τ/D′，I(τ) = m₀·(D′/r)·(1 − e^(−x))，
   *  F(τ) = I − u·m = m₀·[D′/r − e^(−x)·(D′/r + u)]。解 F = K：e^(−x) = 1 − r·J/(m₀·(D′ + r·u))，J = K + u·m₀，
   *  所以 τ = −(D′/r)·ln(1 − r·J/(m₀·(D′ + r·u)))（`log1p`，J 小时不丢精度）。u = 0 时就是 τ = −(D′/r)·ln(1 − r·K/(m₀·D′))，与改动前相同。
   *  - 比值 ≥ 1（目标达到或越过渐近线 F(∞) = m₀·D′/r）：返回 `+∞`（谱面永远到不了，`contextTimeAtTrackTime()` 再换成 `NEVER_CONTEXT_TIME_SEC`）。
   *  - D′ + r·u ≤ 0（负偏移的绝对值大到 1000·D′/r 毫秒以上，设置范围 ±500 ms 与 D′ = 1 s 下不会出现）：F 随 τ 单调下降，
   *    锚点之后够不着目标，同样返回 `+∞`。
   *  - r ≤ 0 时乘数不衰减、谱面不走，F = m₀·(τ − u)。m₀ ≤ 0 时 F ≡ 0，目标在锚点之后够不着。 */
  private gameElapsedForOffsetTarget(ramp: GameFrequencyRamp, targetSec: number, shiftSec: number): number {
    const m0 = ramp.fromMul
    const j = targetSec + shiftSec * m0
    if (j <= 0) return targetSec + shiftSec
    if (!(m0 > 0)) return Infinity
    if (this.rate <= 0) return targetSec / m0 + shiftSec
    const denominator = ramp.spanSec + this.rate * shiftSec
    if (!(denominator > 0)) return Infinity
    const ratio = (this.rate * j) / (m0 * denominator)
    if (ratio >= 1) return Infinity
    return -(ramp.spanSec / this.rate) * Math.log1p(-ratio)
  }

  /** 绝对的可听速率 → 相对基准速率的乘数（21d）。基准速率非正时（真实速率源都为正，不会出现）按基准 1 换算。 */
  private toMultiplier(absoluteRate: number): number {
    return this.rate > 0 ? absoluteRate / this.rate : absoluteRate
  }

  /**
   * 24d 号票修复轮 1（leader 裁定）：`trackTimeMs`（与 `getCurrentTimeMs()` 同一种"已修正"时间
   * 语言）精确对应的 `AudioContext.currentTime`（秒）——供节拍器一类需要"在某个谱面时刻精确
   * 出声"的调用方把目标时刻换算成 `AudioBufferSourceNode.start(when)` 的 `when` 参数。
   *
   * **刻意不读插值状态**：这是 `rawSourceTimeMs()` 的代数逆运算，只用源时钟锚点
   * （`anchorContextTimeSec`/`anchorRawTrackTimeMs`/`rate`/`totalOffsetMs`）——插值
   * （`stepClockInterpolation`）解决的是"读数被 `AudioContext.currentTime` 的量化步长拖住"这个
   * 问题，而这里恰恰要反过来：给定一个已知的谱面时刻，精确求出它在连续、未量化的物理时间轴上
   * 对应哪一个 `AudioContext.currentTime`——用插值值反推只会引入插值本身的阻尼/单调钳制带来的
   * 误差，偏离真正的音频时刻。
   *
   * 未播放（`!this.playing`）时没有正在生效的锚点，返回 `null`——调用方（`playMetronomeClick`
   * 一类）应该退化成"立即播放"，不应该用一个凭空的锚点算出无意义的 `when`。
   *
   * 21d：谱面时刻若在失败斜坡降到 0 之后永远到不了，返回 `NEVER_CONTEXT_TIME_SEC`（有限的远未来时刻：`start()` 接受它，
   * 这一拍永远不响；不返回 `Infinity`，理由见该常量的文档）。`null` 仍然只表示「没有生效中的锚点」，两者不要混用。
   * 斜坡段内的换算是斜坡的逆（解二次方程），见 `elapsedForOffsetTarget()`；谱面斜坡（21d-1b）的逆是对数，见 `gameElapsedForOffsetTarget()`。
   */
  contextTimeAtTrackTime(trackTimeMs: number): number | null {
    if (!this.playing) return null
    // 24d 号票修复轮 2（leader 裁定，核实方 v-24d 缺陷 5 / D13 交叉验证）：**这里只加
    // `userOffsetMs`，不加 `outputLatencyMs`**——与 `getCurrentTimeMs()`/`rawSourceTimeMs()`
    // 的方向刻意不对称，不是疏漏。这个方法回答的是"要在物理时间轴的哪一点调用
    // `source.start()`，才能让节拍器点击与谱面时间 `trackTimeMs` 对应的那段主音轨音频同时被
    // 听众听到"——节拍器点击与主音轨走的是同一条 `AudioContext` 输出管线，经历同样的硬件输出
    // 延迟，这段延迟对两者是等量的，在"何时能同时听到"这个问题里自然抵消，不需要在这里重新叠加
    // 一次（官方 `MetronomeBeat.Play()` 与主音轨共享同一条 BASS 管线，没有对设备延迟做任何补偿，
    // 见 `MetronomeBeat.cs`）。`userOffsetMs` 不同：它是用户主动选择的全局校准偏移（不是硬件
    // 延迟），用户期望它同时影响"听感"与"节拍器排定"，两者都要叠加。
    // **如果未来有人把这里"对称化"成 `totalOffsetMs`，D13 修好之后节拍器会整拍晚响
    // `outputLatencyMs` 那么多**（核实方 M8 实测：58/58 拍精确晚 32.000ms）——
    // `AudioClock.test.mts`「不对称」一节的单测专门锁住这条不对称，改动前先看那条测试为什么会红。
    //
    // D352：`userOffsetMs` 是真实毫秒。要找的那一刻 t 满足「只含用户偏移的读数」等于目标：
    // track(t) − U × r(t) = trackTimeMs，r(t) 是 t 那一刻（不是此刻）的有效速率。恒速时即
    // `(trackTimeMs − A)/(1000 × rate) + U/1000`（谱面毫秒除以速率得墙钟，U 本来就是墙钟，不再除以速率）；
    // 斜坡进行中 r(t) 随 t 变，方程是 `I(τ) − (U/1000)·m(τ) = (trackTimeMs − A)/(1000·rate)`，闭式解见 `elapsedForOffsetTarget()`。
    // 输出延迟 L 仍然不进这个方程（上面的不对称）：D352 之后读数里 L 也随速率缩放，但这个方法本来就不含 L。
    return this.contextTimeForOffsetTarget(trackTimeMs, this.userOffsetMs)
  }

  /**
   * （D352）读数等于 `readingMs` 的那一刻的 `AudioContext.currentTime`（秒）：`getCurrentTimeMs()` 的源时钟值
   * R(t) = track(t) − (L + U)·r(t) 的逆。与 `contextTimeAtTrackTime()` 的区别只有偏移项：这里是**完整**的 `totalOffsetMs`
   * （输出延迟 L 也进方程），那边只有用户偏移 U。要把「游戏时间」g（读数的语言）映射回 ctx 时刻的调用方用这个：
   * 回放失败扫频期间的低通曲线与扫频起点（`Gameplay.svelte` 的两处 `toCtx`）。那里有效速率 r(t) 随 t 变，
   * 「`contextTimeAtTrackTime(g + L × currentRate)`」只在恒速下等于它——`currentRate` 是基准速率、不含斜坡乘数，
   * 扫频中会偏 L·(基准 − r(t)) 个游戏 ms；只有解 `I(τ) − (T/1000)·m(τ) = K` 才对（见 `elapsedForOffsetTarget()`）。
   * 恒速时 `(readingMs − 起播读数)/(1000·rate)` 加上起播时刻：偏移项在两边约掉了。
   * 返回值约定与 `contextTimeAtTrackTime()` 相同：未播放 `null`，永远到不了 `NEVER_CONTEXT_TIME_SEC`。
   */
  contextTimeAtReading(readingMs: number): number | null {
    if (!this.playing) return null
    return this.contextTimeForOffsetTarget(readingMs, this.totalOffsetMs)
  }

  /** 解 track(t) − O × r(t) = targetMs 的 t（AudioContext 秒）：`contextTimeAtTrackTime()`（O = U）与 `contextTimeAtReading()`
   *  （O = T）共用。O 是真实毫秒。track(t) = A + 1000·rate·I(τ)，r(t) = rate·m(τ)，两边除以 1000·rate：
   *  I(τ) − (O/1000)·m(τ) = (targetMs − A)/(1000·rate)。 */
  private contextTimeForOffsetTarget(targetMs: number, offsetMs: number): number {
    const targetSec = (targetMs - this.anchorRawTrackTimeMs) / (1000 * this.rate)
    const elapsedSec = this.elapsedForOffsetTarget(targetSec, offsetMs / 1000)
    if (elapsedSec === Infinity) return NEVER_CONTEXT_TIME_SEC
    return this.anchorContextTimeSec + elapsedSec
  }

  /** `play()` 重新起锚时调用：源时钟本身发生了不连续的跳变（起播/seek/恢复），插值状态必须跟着
   *  重置，否则会把这次跳变误当成需要平滑的漂移去插值（对应官方 `ChangeSource()` 的复位，见
   *  `clockInterpolation.ts` 的 `resetClockInterpolation` 头注释）。**`setRate()` 不再调用这个
   *  方法**——见该方法文档"官方语义"一节：变速不是换源，插值状态应该连续跨越变速继续平滑。 */
  private reanchorInterpolation(): void {
    resetClockInterpolation(this.interpolation, this.rawSourceTimeMs())
    this.lastRealTimeMs = this.nowMs()
  }

  /** 停止播放并断开这个时钟自己的增益节点。**绝不关闭 `AudioContext`**——那是
   *  `src/audio/AudioManager.ts` 拥有的全站共享资源，各处释放时只断开自己接进总线的那个节点。
   *  也摘掉 D13 修复加的 `statechange` 监听器——不摘的话每一局的 `AudioClock` 实例都会在共享的
   *  `AudioContext` 上留下一个监听器，长会话累积成泄漏。 */
  dispose(): void {
    ;(this.context as unknown as { removeEventListener?: typeof EventTarget.prototype.removeEventListener }).removeEventListener?.(
      'statechange',
      this.onContextStateChange,
    )
    this.stopSource()
    this.playing = false
    this.gainNode.disconnect()
    this.buffer = null
    this.playBuffer = null
  }
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}

/** `outputLatencyMsValue` 的取值公式，抽成纯函数供构造函数与 `refreshOutputLatency()` 共用——
 *  见后者的文档（D13 修复）。 */
function readOutputLatencyMs(context: AudioContext): number {
  const ctxWithOutputLatency = context as AudioContext & { outputLatency?: number }
  return (ctxWithOutputLatency.outputLatency ?? context.baseLatency ?? 0) * 1000
}
