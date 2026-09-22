// 打击音播放引擎——28 号票范围。消费 `sampleResolution.ts` 的纯函数结果，真正去查
// `BeatmapArchive`/`SkinSource`、解码、接进 `AudioManager.effectGain`、按两套互不相同的并发策略
// 播放。四个方法之外的所有状态（当前谱面归档、模式、全局开关、断连音是否已经响过、正在播放的
// 音源）全部私有——调用方（`ModeRuleset` 具体实现 / 游玩屏）只应该打 `onJudgement` /
// `playWhiff` / `setLoopState` / `setBeatmap` / `setSuppressed` 这几个动作
// （28c-B 号：与它并行的死方法 `playLoop` 已删除，见下方 `setLoopState` 一节）。
//
// **接线缺口（本票已知、写进最终报告，不在这里补）**：`ModeRuleset` 接口（`src/modes/types.ts`）
// 目前没有任何"判定发生了"的对外事件，四个具体 Ruleset 类内部直接把 `JudgementResult` 喂给
// `scoreProcessor.applyResult`/`healthProcessor.applyResult`，从不对外广播。真正让 `onJudgement`
// 被调用、让 `setBeatmap` 在游玩开始时拿到 `BeatmapArchive`，需要在 `src/modes/*`（每个 Ruleset）
// 与 `src/screens/Gameplay.svelte`/`App.svelte`/`SongSelect.svelte` 里加几行——这些文件本票不拥有，
// 具体代码见最终报告。
//
// 三层来源优先级（issue 28 正文）：**谱面自带文件 → 皮肤 → 什么都不放**，解析不到静默无操作。
// 两套并发限流（`drafts/11-audio-hitsounds-offset.md` 2.3 节，不可合并）：
//   - 普通一次性命中音：按"采样标识"（归档文件名或皮肤 URL）各自独立计数，上限 6，
//     超限踢掉**播放时间最长**的那一路（官方 BASS `SampleOverrideLongestPlaying` 语义）。
//   - taiko 鼓面反馈音 / mania 落空反馈音：走独立的 6 槽**轮转**播放池，与上面那套互不共享状态。

import type { BeatmapArchive } from '../beatmap/osz.ts'
import { getArchiveFile } from '../beatmap/osz.ts'
import type { HitSample, RulesetId, SampleBankName } from '../beatmap/types.ts'
import type { HitSamplePlayback } from '../modes/types.ts'
import type { JudgementResult } from '../scoring/judgementResult.ts'
import { judgedAtMsOf } from '../modes/judgementStack.ts'
import { isHit } from '../scoring/hitResult.ts'
import type { SkinSource } from '../skin/types.ts'
import { currentSkin } from '../skin/currentSkin.ts'
import { synthSoundDataUri } from '../skin/audio/wavSynth.ts'
import { audioManager } from './AudioManager.ts'
import {
  buildArchiveLookupPlan,
  buildSkinCandidateNames,
  effectiveSampleVolume,
  panFor,
  SAMPLE_EXTENSIONS,
  shouldPlayComboBreak,
  type SampleLike,
} from './sampleResolution.ts'

/** 24b 收尾票：把 `mutedVolume.ts` 算出的 `mainVolumeAdjust`/`metronomeVolumeAdjust`（官方两个
 *  `BindableDouble(0.5)`，构造时无 `MinValue`/`MaxValue`，combo 远超 `MuteComboCount` 时可以为负、
 *  为反转模式时可以超过 1）喂到 `AggregateVolume` 之前的最后一道夹紧——官方这道夹紧不在源头的
 *  adjustment bindable 上，而在聚合结果本身：`AudioAdjustments.cs:22-26` 的 `Volume` 带
 *  `[MinValue=0,MaxValue=1]`；`AudioAdjustments.cs:68`（`getAggregate(type) = new
 *  AggregateBindable<double>(..., getProperty(type).GetUnboundCopy())`）把这对边界原样拷进聚合结果
 *  bindable；`RangeConstrainedBindable.CopyTo`（`osu-framework/osu.Framework/Bindables/
 *  RangeConstrainedBindable.cs`，约 201-213 行，注释原话"Value assignment...automatically clamps to
 *  [MinValue, MaxValue]"）确认边界随 `GetUnboundCopy()` 一并复制；`AggregateBindable.recalculateAggregate`
 *  （`osu-framework/osu.Framework/Bindables/AggregateBindable.cs`）里 `result.Value = calculated` 触发
 *  `RangeConstrainedBindable<T>.Value` setter（`RangeConstrainedBindable.cs` 45-48 行）覆写出的
 *  `setValue`——`RangeConstrainedBindable.cs:256`：`base.Value = ClampValue(value, minValue, maxValue)`
 *  （🔴 24b 收尾修复轮更正：**不是** `BindableNumber.cs:83` 的 `T.Clamp`——那一行只在
 *  `decPrecision > 0` 分支执行，`double` 默认精度 `Epsilon` 转 `decimal` 恒为 0，实际走的是同方法
 *  `else` 分支 `base.Value = value`，本身不夹紧）——
 *  ⇒ 到达 BASS/Web Audio 增益节点的**聚合结果**恒在 [0,1]，越界的是源头 adjustment 本身，不是最终
 *  喂进硬件的值。Web Audio 的 `GainNode` 对负增益不是静音而是反相后原样发声，因此这道夹紧不做的话
 *  是真实的可闻缺陷，不是审美选择。逐样本夹紧（而不是只夹端点）——官方是"未夹紧的 bindable 用
 *  500ms OutQuint 从 -1 线性/曲线过渡到 1，聚合结果每一帧各自夹紧"，只夹端点会让穿越 0 的那一段
 *  斜率失真。 */
function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}

/** 对曲线逐样本应用 `clamp01`，返回一份新数组——不修改调用方持有的 `curve`（`mutedVolume.ts` 的
 *  `buildMutedVolumeCurve` 返回值可能被同一局内多次复用/比较）。 */
function clampCurve01(curve: Float32Array): Float32Array {
  const out = new Float32Array(curve.length)
  for (let i = 0; i < curve.length; i++) out[i] = clamp01(curve[i]!)
  return out
}

/** 普通一次性命中音，按采样标识独立计数的并发上限。 */
const MAX_CONCURRENT_PER_KEY = 6

/** taiko 鼓面反馈音 / mania 落空反馈音共用的轮转池大小——与上面共享同一个常量值，但两套机制
 *  不得合并实现（见头注释）。 */
const WHIFF_POOL_SIZE = 6

/** 默认声像强度（`drafts/11-audio-hitsounds-offset.md` 回归锁定常量）。 */
const DEFAULT_PAN_LEVEL = 0.2

/** 皮肤没有提供 `combobreak` 采样时的本地合成兜底——**不是**默认皮肤该有的一部分（默认皮肤本身
 *  的 `KNOWN_SAMPLE_NAMES` 尚未收录 `combobreak`，见最终报告「需要 leader 代为接线」一节），
 *  这里只是让「四模式都要响一声断连音」这条验收条在默认皮肤补上这个键之前也能通过。
 *  音色设计：短促、下滑的三角波 + 一层噎住般的噪声收尾，与 `hitwhistle`（上扬）方向相反，
 *  避免被听成"又一次哨声"。 */
function comboBreakFallbackSpec() {
  return {
    durationMs: 260,
    decayRate: 2.5,
    volume: 0.7,
    layers: [
      { waveform: 'triangle' as const, freqHz: 500, sweepToHz: 220, weight: 1 },
      { waveform: 'noise' as const, weight: 0.35, noiseFilter: 0.6 },
    ],
  }
}

let cachedComboBreakFallbackUrl: string | null = null
function comboBreakFallbackUrl(): string {
  if (cachedComboBreakFallbackUrl === null) cachedComboBreakFallbackUrl = synthSoundDataUri(comboBreakFallbackSpec())
  return cachedComboBreakFallbackUrl
}

/** 24b 号票：Muted mod 节拍器点击——自绘合成，音色与官方 `Gameplay/catch-banana` 无关（那是
 *  指向 `ppy.osu.Game.Resources` 的采样名，永不可抄，见 CLAUDE.md 素材版权判据）。设计：短促的
 *  方波"嗒"声，起音极快、衰减快，听感接近节拍器/军鼓 rimshot，不与任何一款既有打击音（三角波为主）
 *  混淆。downbeat/非 downbeat 的音高差异由 `playMetronomeClick` 的 `playbackRate` 负责，不在这里
 *  分两个音色。 */
function metronomeClickSpec() {
  return {
    durationMs: 60,
    decayRate: 8,
    volume: 0.6,
    layers: [{ waveform: 'square' as const, freqHz: 1200, weight: 1 }],
  }
}

let cachedMetronomeClickUrl: string | null = null
function metronomeClickUrl(): string {
  if (cachedMetronomeClickUrl === null) cachedMetronomeClickUrl = synthSoundDataUri(metronomeClickSpec())
  return cachedMetronomeClickUrl
}

/** `AudioManager` 真正被用到的那一小片形状——测试可以传一个 `new AudioManager()`（装了假
 *  `AudioContext`），生产代码用全局单例 `audioManager`。 */
export interface AudioBus {
  readonly context: AudioContext
  readonly effectGain: GainNode
}

export interface SamplePlayerDeps {
  skin?: SkinSource
  audio?: AudioBus
  /** 28c-B 号：`DrumSampleTriggerSource.ApplySampleInfo` 的 `-0.05 + RNG.NextDouble(0.1)`
   *  随机声像抖动用的随机源——可注入，测试里固定返回值让抖动量确定。缺省 `Math.random`。 */
  randomPan?: () => number
}

interface ActiveSource {
  source: AudioBufferSourceNode
  startedAt: number
}

export interface LoopHandle {
  /** 更新这段循环音的声像位置（0..1，随小球/长条实时位置变化）。解码尚未完成或已经
   *  `stop()` 过时静默无操作。 */
  setPosition(position: number): void
  /** 28c-A 号：更新这段循环音的播放速率倍数（转盘 spinnerspin 的频率调制,`DrawableSpinner.
   *  cs:283`）。解码尚未完成时记住这个值,留给解码落地那一刻的初始 `playbackRate` 用；已经
   *  `stop()` 过时静默无操作。 */
  setFrequency(rate: number): void
  /** 停止并释放这一路循环音——**瞬时**,不带音量淡出（`stopAllLoops()`/`setSuppressed(true)`
   *  这类"立即静音"路径用,对应官方 `ISamplePlaybackDisabler` 那条独立机制,`PausableSkinnableSound.
   *  SamplePlaybackDisabledChanged` 直接 `base.Stop()`,不淡出）。可以在解码完成前调用——解码
   *  结果落地时会发现已经 stop 过，直接不启动播放。 */
  stop(): void
  /** 28c-A 号：按 `fadeOutMs` 淡出后再真正停止（`DrawableSpinner.cs:163`
   *  `spinningSample.VolumeTo(0, fade_out_duration)`,`UpdateHitStateTransforms` 的
   *  `OnComplete` 里才真正 `Stop()`）——`setLoopState` 因"这一帧不该响了"（`active:false`/
   *  `samples` 变空）而自然收尾时用这条,不是 `stopAllLoops()` 那种强制立即停。`ms<=0` 退化成
   *  瞬时 `stop()`。 */
  fadeOutAndStop(ms: number): void
}

function normalizeCandidate(name: string): string {
  return name.trim().toLowerCase()
}

/** 一次采样解析的结果：`key` 是并发限流分组用的标识（归档文件名或皮肤 URL），`decode()` 才真正
 *  取字节并解码——分两步是为了让"选中哪个候选"这一步保持同步（`getArchiveFile`/`getSampleUrl`
 *  都是同步接口），只有解码本身是异步的。 */
interface Resolved {
  key: string
  decode: () => Promise<AudioBuffer | null>
}

export class SamplePlayer {
  #skin: SkinSource
  #audio: AudioBus

  #archive: BeatmapArchive | null = null
  #archiveGeneration = 0
  #mode: RulesetId | null = null
  #useBeatmapSamples = true

  #panLevel = DEFAULT_PAN_LEVEL
  #alwaysPlayFirstComboBreak = true
  /** 28b-fix 号：官方 `ComboEffects.cs` 的 `firstBreakTime`（`double?`）——不是简单的"本局是否
   *  已经响过"布尔量。记的是"上一次断连音真正发生时的谱面时间"，`null` 代表本局（或本次装配/
   *  重开）还没响过。见 `onJudgement` 里对 `onComboChange` 开头那一行
   *  `if (gameplayClock.CurrentTime < firstBreakTime) firstBreakTime = null;` 的移植。 */
  #firstBreakTimeMs: number | null = null

  #suppressed = false

  /** 28c-B 号：专门给"失败演出期间循环音必须保持停掉,不能被之后仍在推进的 `advance()`
   *  重新拉起"用的独立开关——**不**复用 `#suppressed`（那个开关连带挡住 `playHitSamples`/
   *  `playWhiff`/`playComboBreak`,而 28b-fix 号的既有决定是"失败演出期间一次性打击音不受影响,
   *  只有循环音要停",两者语义不同,不能共用一个标志位）。
   *  根因（本票 leftUnwired 第 6 条实测坐实）：`stopAllLoops()` 只是清空 `#loopHandlesById`
   *  这个瞬时快照,不带任何"之后不许再起播"的记忆——`startFailSequence` 效果调一次
   *  `stopAllLoops()` 之后,`playState==='failing'` 期间 `loop()` 仍然继续跑
   *  `replayPlayer.advanceTo(ruleset, nowMs)`（观看模式：回放/autoplay 帧继续喂给
   *  `ruleset.applyInput()`,不受"真人输入被 `playState!=='playing'` 挡住"这条防线保护）——
   *  如果回放数据里光标此刻仍贴着滑条球,`ruleset.advance()` 会重新算出 `tracking:true`,
   *  下一次 `kind:'loop'` 事件带 `active:true`,`setLoopState` 无从得知"这个 id 的循环音
   *  是被失败演出刚强制停掉的",当成一次正常的"重新起播"处理,把已经停掉的滑条/转盘循环音
   *  在结算前的演出画面里重新拉起。 */
  #loopsSuppressed = false

  /** 解码结果缓存，key 见 `Resolved.key`（皮肤 URL 天然全局唯一；归档候选名前缀了
   *  `#archiveGeneration`，见 `setBeatmap`——避免两份不同谱面里同名的自带采样文件互相串味）。 */
  #bufferCache = new Map<string, Promise<AudioBuffer | null>>()

  #activeByKey = new Map<string, ActiveSource[]>()
  /** 28c-B 号：轮转池按 `channel` 分组——`''`（默认频道）是 28b 号票原有的共享池
   *  （mania 列反馈、taiko 未指定频道时的调用都落在这里，行为与改动前完全一致）；
   *  taiko 鼓面反馈额外传 `'centre'`/`'rim'`，让 `flushChannel()`（`DrumSamplePlayer.
   *  flushCenterTriggerSources`/`flushRimTriggerSources` 的等价物）能只打断同一类鼓面的
   *  在播音，不牵连另一类。每个频道各自 `WHIFF_POOL_SIZE` 槽，互不共享游标/占用。 */
  #whiffPools = new Map<string, { slots: Array<ActiveSource | null>; cursor: number }>()
  #randomPan: () => number

  /** 28b-fix 号：`setLoopState` 的状态化循环音注册表——`id` 由调用方（各 Ruleset）保证同一条
   *  循环音跨帧稳定（例如同一个滑条自己的物件下标），value 是这个 id 当前正在播的每一层循环音源
   *  （sliderslide+sliderwhistle 可以同时有两条）。空的 id 不出现在这个 Map 里（stop 后立即
   *  delete，不留 `[]` 占位）。 */
  #loopHandlesById = new Map<string, LoopHandle[]>()

  /** 24b 号票：Muted（MU）`AffectsHitSounds` 用——一次性/轮转打击音源都改接到这个节点、
   *  这个节点再接到 `#audio.effectGain`。惰性创建——没有开 MU 的整局游戏不需要这个节点。 */
  #hitSoundDimGain: GainNode | null = null
  /** 24b 号票：节拍器点击音专用总线——`metronomeVolumeAdjust`（`dimFactor`）只作用在这一路，
   *  与 `#hitSoundDimGain`（`mainVolumeAdjust`）完全独立，逐字对应官方两个 `BindableDouble`
   *  各自只 `AddAdjustment` 到各自的组件（`ModMuted.cs:61-79`）。 */
  #metronomeGain: GainNode | null = null

  /** 24b 收尾票：`#hitSoundDimGain`/`#metronomeGain` 曲线的当前目标值（夹紧后），供
   *  `getHitSoundDimGainTarget()`/`getMetronomeGainTarget()` 只读探针使用——同 `AudioClock.volume`
   *  先例（`rampVolumeToCurve` 把曲线终值缓存成可读标量），端到端断言不了 `GainNode.gain` 这个
   *  真实音频参数，只能从这里读"调度进去的目标值"。 */
  #hitSoundDimGainTarget = 1
  #metronomeGainTarget = 1
  /** 24b 收尾票：`playMetronomeClick` 真正 `source.start()` 过的次数——端到端断言"节拍器真的响过"
   *  用（听不到声音，只能数触发次数）。只增不减，调用方按需自己清零/读差值。 */
  #metronomeClickCount = 0

  /** 24bc 修复轮：核实方指出（拔线 m1/m2）此前的探针只读 JS 缓存的目标值，改直连
   *  `#audio.effectGain`（绕开 dim/节拍器总线）也不会让任何断言变红——目标值是调度参数算出来的，
   *  与"这次真正把音源接到了哪个节点"是两件事。这两个计数器只在**真正调用了下面
   *  `#connectHitSoundDimBus`/`#connectMetronomeBus` 这两个唯一的连接入口**时自增——每一次一次性
   *  打击音（`#startOneShotSource`）、轮转打击音（`#startRoundRobin`）、状态化循环音
   *  （`#startLoopSample`）、节拍器点击（`playMetronomeClick`）真正把节点接上对应总线时各 +1；
   *  若把某个调用点的 `.connect(this.#getXxxGain())` 改成直连 `effectGain`（绕开总线），对应计数器
   *  不再增长，而目标值探针仍然"看起来正确"——两个计数器合起来才是"声音真的经过这些增益节点"的
   *  证据，不是"JS 算出了正确的数"这层假形状。 */
  #hitSoundBusConnectCount = 0
  #metronomeBusConnectCount = 0

  constructor(deps: SamplePlayerDeps = {}) {
    this.#skin = deps.skin ?? currentSkin
    this.#audio = deps.audio ?? audioManager
    this.#randomPan = deps.randomPan ?? Math.random
  }

  #getHitSoundDimGain(): GainNode {
    if (!this.#hitSoundDimGain) {
      this.#hitSoundDimGain = this.#audio.context.createGain()
      this.#hitSoundDimGain.gain.value = 1
      this.#hitSoundDimGain.connect(this.#audio.effectGain)
    }
    return this.#hitSoundDimGain
  }

  /** 24bc 修复轮：一次性/轮转/循环打击音源接进 MU 打击音压低总线的**唯一**入口——所有播放路径
   *  必须经这里连接，不许直接 `.connect(this.#getHitSoundDimGain())`，否则 `#hitSoundBusConnectCount`
   *  这个真实路由证据就会被绕过而不自知。 */
  #connectHitSoundDimBus(node: AudioNode): void {
    node.connect(this.#getHitSoundDimGain())
    this.#hitSoundBusConnectCount++
  }

  /** 24bc 修复轮测试专用只读钩子：真正把打击音源接上 MU 压低总线的累计次数——与
   *  `getHitSoundDimGainTarget()` 互补，后者只证明"算对了目标值"，这个证明"真的接上了那个节点"。 */
  getHitSoundBusConnectCount(): number {
    return this.#hitSoundBusConnectCount
  }

  #getMetronomeGain(): GainNode {
    if (!this.#metronomeGain) {
      this.#metronomeGain = this.#audio.context.createGain()
      this.#metronomeGain.gain.value = 1
      this.#metronomeGain.connect(this.#audio.effectGain)
    }
    return this.#metronomeGain
  }

  /** 24bc 修复轮：节拍器点击音接进节拍器总线的唯一入口——与 `#connectHitSoundDimBus` 同一理由。 */
  #connectMetronomeBus(node: AudioNode): void {
    node.connect(this.#getMetronomeGain())
    this.#metronomeBusConnectCount++
  }

  /** 24bc 修复轮测试专用只读钩子：真正把节拍器点击音接上节拍器总线的累计次数。 */
  getMetronomeBusConnectCount(): number {
    return this.#metronomeBusConnectCount
  }

  /** 逐字对应 `mainVolumeAdjust`（`ApplyToDrawableRuleset` 里只在 `AffectsHitSounds.Value` 为真时
   *  `AddAdjustment` 到 `drawableRuleset.Audio`）——`curve` 由 `mutedVolume.ts` 的
   *  `buildMutedVolumeCurve` 离散采样好，这里只负责调度。关闭 MU/`AffectsHitSounds` 时调用方
   *  应该改用 `setHitSoundDimGain(1)` 瞬时归位。**逐样本 `clamp01`**——见文件头 `clamp01` 上方那段
   *  官方出处：越界的是 `mainVolumeAdjust` 这个源头 bindable，喂进 `AggregateVolume`/硬件的聚合值
   *  恒在 [0,1]，Web Audio 的 `GainNode` 对负增益是反相后原样发声，不夹紧会产生真实可闻缺陷。 */
  setHitSoundDimGainCurve(curve: Float32Array, durationMs: number): void {
    if (curve.length === 0 || durationMs <= 0) return
    const clamped = clampCurve01(curve)
    this.#hitSoundDimGainTarget = clamped[clamped.length - 1]!
    const ctx = this.#audio.context
    const param = this.#getHitSoundDimGain().gain
    param.cancelScheduledValues(ctx.currentTime)
    param.setValueCurveAtTime(clamped, ctx.currentTime, durationMs / 1000)
  }

  /** 瞬时设定（不补间）——用于"关闭 MU/关闭 AffectsHitSounds 时立刻恢复满音量"。同样夹紧到 [0,1]。 */
  setHitSoundDimGain(value: number): void {
    const clamped = clamp01(value)
    this.#hitSoundDimGainTarget = clamped
    const ctx = this.#audio.context
    const param = this.#getHitSoundDimGain().gain
    param.cancelScheduledValues(ctx.currentTime)
    param.setValueAtTime(clamped, ctx.currentTime)
  }

  /** 24b 收尾票测试专用只读钩子：读当前打击音总线夹紧后的目标增益（`Gameplay.svelte` 装的
   *  `__owHitSoundDimGainTarget` 就转发这个方法）。 */
  getHitSoundDimGainTarget(): number {
    return this.#hitSoundDimGainTarget
  }

  /** 逐字对应 `metronomeVolumeAdjust`。用法与 `setHitSoundDimGainCurve` 对称，同样逐样本夹紧。 */
  setMetronomeGainCurve(curve: Float32Array, durationMs: number): void {
    if (curve.length === 0 || durationMs <= 0) return
    const clamped = clampCurve01(curve)
    this.#metronomeGainTarget = clamped[clamped.length - 1]!
    const ctx = this.#audio.context
    const param = this.#getMetronomeGain().gain
    param.cancelScheduledValues(ctx.currentTime)
    param.setValueCurveAtTime(clamped, ctx.currentTime, durationMs / 1000)
  }

  /** 24b 收尾票测试专用只读钩子：节拍器总线夹紧后的目标增益。 */
  getMetronomeGainTarget(): number {
    return this.#metronomeGainTarget
  }

  /** 24b 收尾票测试专用只读钩子：`playMetronomeClick` 真正 `source.start()` 过的累计次数。 */
  getMetronomeClickCount(): number {
    return this.#metronomeClickCount
  }

  /**
   * 24b 号票：节拍器点击——自绘合成（不使用官方 `Gameplay/catch-banana` 这个指向
   * `ppy.osu.Game.Resources` 的采样名，CLAUDE.md 素材版权判据）。`pitchMultiplier` 对应官方
   * `sample.Frequency.Value`（1 = downbeat 原音高，0.5 = 其余拍低八度），走
   * `AudioBufferSourceNode.playbackRate` 实现。仅在 `#suppressed` 时静默跳过（seek/回放重建期间）。
   */
  playMetronomeClick(pitchMultiplier: 1 | 0.5): void {
    if (this.#suppressed) return
    const url = metronomeClickUrl()
    void this.#decodeDataUri(url).then((buffer) => {
      if (!buffer || this.#suppressed) return
      const ctx = this.#audio.context
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.playbackRate.value = pitchMultiplier
      const gain = ctx.createGain()
      gain.gain.value = 1
      source.connect(gain)
      this.#connectMetronomeBus(gain)
      source.start()
      this.#metronomeClickCount++
      source.onended = () => {
        source.disconnect()
        gain.disconnect()
      }
    })
  }

  /** 「使用谱面自带打击音」全局开关（默认开启）。关闭后所有采样解析直接跳过归档，只查皮肤。 */
  setUseBeatmapSamples(enabled: boolean): void {
    this.#useBeatmapSamples = enabled
  }

  setPanLevel(level: number): void {
    this.#panLevel = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0
  }

  setAlwaysPlayFirstComboBreak(enabled: boolean): void {
    this.#alwaysPlayFirstComboBreak = enabled
  }

  /** seek/回放重建期间调用方（回放/ruleset 区域）应该置 true——期间的每一次 `playHitSamples`/
   *  `playComboBreak`/`playWhiff` 调用都变成无操作；恢复正常播放时置回 false。
   *  28b-fix 号更正：置 `true` 时**立即**停掉 `setLoopState` 名下所有仍在播的循环音——
   *  票面第 1 条"seek 时循环音必须停"，不能像旧文档说的那样指望"调用方自己 stop()"（seek 拔起的
   *  循环音 id 本就是调用方自己的临时状态，`seekTo()` 内部重建时不一定会记得逐个 stop）。
   *  置回 `false` 不主动重启——下一帧 `advance()` 重新 emit `kind:'loop'` 事件会自然重建。 */
  setSuppressed(suppressed: boolean): void {
    this.#suppressed = suppressed
    if (suppressed) this.stopAllLoops()
  }

  /** 28c-B 号：失败演出（`startFailSequence`）专用——见 `#loopsSuppressed` 字段头注释。
   *  置 `true` 时立即 `stopAllLoops()` 并在此之后拒绝所有 `setLoopState` 重新起播的请求
   *  （直到调用方显式置回 `false`）；置 `false` 不主动重启,与 `setSuppressed(false)` 同一条
   *  "下一帧 `advance()` 重新 emit 会自然重建"的约定。调用点：`Gameplay.svelte` 的
   *  `startFailSequence` 效果置 `true`；`resetAttempt()`（重开/新一次尝试）置回 `false`。 */
  setLoopsSuppressed(suppressed: boolean): void {
    this.#loopsSuppressed = suppressed
    if (suppressed) this.stopAllLoops()
  }

  /** 加载一局谱面：记住它的归档（谱面自带打击音查找用）与模式（taiko 候选名前缀用）。传 `null`
   *  代表离开游玩（结算/退出）——停掉所有仍在播放的一次性/轮转音源，且让下一份谱面的归档候选名
   *  与这一份互不冲突（`#archiveGeneration` 自增）。**不清空皮肤音效的解码缓存**——皮肤不随谱面
   *  变化，没必要重新解码。 */
  setBeatmap(info: { archive: BeatmapArchive | null; mode: RulesetId } | null): void {
    this.#stopAllActive()
    this.#archive = info?.archive ?? null
    this.#mode = info?.mode ?? null
    this.#archiveGeneration += 1
    this.#firstBreakTimeMs = null
    // 28c-B 号：新谱面/离开游玩必须清掉上一局失败演出可能遗留的循环音封锁,否则下一局刚开始
    // 就会莫名其妙一直播不出滑条/转盘循环音。
    this.#loopsSuppressed = false
  }

  /** 新的一次游玩尝试（Retry）：谱面归档不变，但断连音的"本局是否已经响过"状态要重置。
   *  28b-fix 号：连带停掉上一次尝试遗留的所有循环音——重开瞬间旧的滑条/转盘循环音源必须停,
   *  不能等它们自己在下一帧因为"新物件的 tracking 恰好也是 false"才被动停掉。
   *  28c-B 号：连带解除上一次尝试如果是"失败结束"遗留的 `#loopsSuppressed` 封锁——见该字段
   *  头注释,不解除的话重开后新的一局会永远起不了循环音。 */
  resetAttempt(): void {
    this.#firstBreakTimeMs = null
    this.#loopsSuppressed = false
    this.stopAllLoops()
  }

  dispose(): void {
    this.setBeatmap(null)
  }

  // ---------------------------------------------------------------------
  // 判定驱动的打击音 + 断连音——四模式共用的唯一入口
  // ---------------------------------------------------------------------

  /**
   * 一次判定发生：按官方 `ComboEffects` 的真值表检查是否要响一声跨模式断连音，
   * 再按 `isHit` 判断是否要响物件自己的打击音（miss 永不发声，含 `ComboBreak` 这个判定类型
   * 本身——它专门用于 mania 长条提前松手，`isHit(ComboBreak)` 恒为 `false`）。
   *
   * `opts.samples` 用于滑条按节点取样（头/每次折返/尾巴各自的 `HitSample[]`）——`hitObject`
   * 是不透明引用，本类不知道"滑条第几次折返"这件事，调用方（`OsuRuleset` 等）必须在有多组
   * 候选采样时显式传这一项；不传则尝试从 `hitObject.samples` 读（命中圈/转盘/mania 长条这类
   * 只有一组采样的物件天然满足）。
   *
   * `opts.position`：0..1 归一化声像位置，各模式取值方式不同（osu!按屏幕空间 X 比例、mania 按
   * 列序号/总列数、catch 按谱面 X/512、taiko 恒 0.5），调用方必须自己算好再传——本类不认识任何
   * 具体模式的坐标系。不传时退化成 `result.position`（仅 osu! 判定会有）按 512 宽度粗略归一化，
   * 再退化成 0.5（居中）。
   */
  onJudgement(result: JudgementResult, opts?: { position?: number; samples?: readonly HitSamplePlayback[] }): void {
    // 28b-fix 号：`ComboEffects.onComboChange` 开头那一行——"倒放/seek 回退到早于上一次断连音
    // 发生时刻"的处理，与是否正在 rewind 无关，每次收到判定事件都先检查一次。本类不直接观察
    // `gameplayClock.CurrentTime`，用这次判定自己的真实发生时刻（`judgedAtMsOf`，与
    // `JudgementStack` 记账用的是同一个量）作为等价物——见类头/字段注释。 */
    const judgedAtMs = judgedAtMsOf(result)
    if (this.#firstBreakTimeMs !== null && judgedAtMs < this.#firstBreakTimeMs) {
      this.#firstBreakTimeMs = null
    }

    const brokeCombo = shouldPlayComboBreak({
      oldCombo: result.comboAtJudgement,
      newCombo: result.comboAfterJudgement,
      firstBreakAlreadyHappened: this.#firstBreakTimeMs !== null,
      alwaysPlayFirst: this.#alwaysPlayFirstComboBreak,
    })
    if (brokeCombo) {
      this.#firstBreakTimeMs = judgedAtMs
      this.playComboBreak()
    }

    if (!isHit(result.type)) return

    const samples = opts?.samples ?? extractSamplesFromHitObject(result.hitObject)
    if (!samples || samples.length === 0) return

    const position = opts?.position ?? fallbackPositionFromResult(result)
    this.playHitSamples(samples, { position })
  }

  /** 一次性播放一组"层叠"打击音（基础音 + 哨声/终止音/拍手，同时响）。`position` 见
   *  `onJudgement` 的文档，缺省居中。解析不到（皮肤与归档都没有）静默跳过，不抛错。 */
  playHitSamples(samples: readonly HitSamplePlayback[] | null | undefined, opts?: { position?: number }): void {
    if (!samples || samples.length === 0 || this.#suppressed) return
    const pan = panFor(opts?.position ?? 0.5, this.#panLevel)
    for (const sample of samples) {
      // 39b 号票：`ManiaLegacySkinTransformer.cs:205`——`layered` 采样（官方 `ConvertHitObjectParser`
      // 给没有显式声明 Normal 位的物件隐式追加的那条 hitnormal）在 mania 上、且当前生效皮肤是玩家
      // 导入的旧版皮肤时静音（`new SampleVirtual()`——不发声，不是"找不到皮肤就跳过"那种静默）。
      // 默认内置外观（`hasUserSkin?.()` 未实现或返回 false）不受影响,仍然照常播放。本仓没有
      // 跨模式转谱管线（mania 只播放原生 mania 谱面）,因此官方 `!isBeatmapConverted` 这个额外条件
      // 在这里恒为真,不需要单独建模——见 39b 报告 `decisionsForLeader`。
      if (sample.isLayered && this.#mode === 'mania' && this.#skin.hasUserSkin?.() === true) continue
      const resolved = this.#resolve(sample)
      if (!resolved) continue
      this.#playOneShot(resolved, effectiveSampleVolume(sample.volume), pan, sample.playbackRate ?? 1)
    }
  }

  /**
   * taiko 鼓面反馈音 / mania 落空反馈音——不经过物件自己的 `HitSample`（鼓面本身不带采样，
   * mania 落空反馈用的是"当前最合适物件"的音色组，不是它自己的采样条目），直接给一个音色组
   * 与打击类型即可。走独立的 6 槽轮转池，不与 `playHitSamples` 共享并发状态。
   */
  /**
   * `opts.extra`：taiko 强击（连打两侧同色键，`DrumSampleTriggerSource.Play(hitType, strong:true)`）
   * 追加的第二层采样（whistle/finish）——与 `hitType` 各自独立解析、各自占用一个轮转槽,
   * 近似官方"两个 `ISampleInfo` 同一次 `PlaySamples` 调用"的听感（同一帧几乎同时起播），
   * 不追求两者共享同一个音源节点。 */
  playWhiff(bank: SampleBankName, hitType: HitSample['name'] = 'hitnormal', opts?: { position?: number; volumePercent?: number; extra?: HitSample['name']; channel?: string; randomPanJitter?: boolean }): void {
    if (this.#suppressed) return
    const pan = this.#panWithJitter(opts?.position ?? 0.5, opts?.randomPanJitter ?? false)
    const volume = effectiveSampleVolume(opts?.volumePercent ?? 100)
    const channel = opts?.channel ?? ''
    this.#playWhiffOne(bank, hitType, volume, pan, channel)
    if (opts?.extra) this.#playWhiffOne(bank, opts.extra, volume, pan, channel)
  }

  /**
   * 28b 号票：`playWhiff` 的通用版——taiko 鼓面反馈（`triggerDrumFeedback` 派生出的
   * 完整 `HitSample`，含真实 bank/volume，见 `deriveTaikoDrumSample`）与 mania 列反馈
   * （`GetMostValidObject` 解出的物件的完整原始 `samples` 数组）都给的是**完整**
   * `HitSample` 条目而不是"裸 bank+名字"，直接复用 `#resolve`（走谱面自带文件 → 皮肤同一条
   * 解析路径）即可,不需要 `playWhiff` 那种"用默认 index/filename 现场拼一个 `SampleLike`"
   * 的退化路径。数组里每个条目各自解析、各自占一个轮转槽（taiko 强击的 base+extra 两层，
   * mania 是"这个物件的完整采样组"，与 `playHitSamples` 对一次命中的处理方式一致，唯一区别是
   * 走轮转池而不是按 key 计数的一次性音池——见类头注释"两套并发限流"）。
   */
  /**
   * `opts.channel`：28c-B 号新增——`DrumSampleTriggerSource` 每个鼓面/强击组合各自一份
   *  `AudioContainer.Balance`（`SampleBalance.Left/Centre/Right`）与各自独立的并发池,本 port
   *  不逐一复刻六个物理实例,但用**频道**分组保留"flush 只打断同一类鼓面"这个可观察行为——
   *  省略时落在共享的默认频道（mania 列反馈、未指定频道的旧调用都在这，行为不变）。
   * `opts.randomPanJitter`：28c-B 号新增——`DrumSampleTriggerSource.ApplySampleInfo` 的
   *  `-0.05 + RNG.NextDouble(0.1)`,只有 taiko 鼓面反馈会传 `true`。
   */
  playWhiffSamples(
    samples: readonly HitSamplePlayback[] | null | undefined,
    opts?: { position?: number; channel?: string; randomPanJitter?: boolean },
  ): void {
    if (!samples || samples.length === 0 || this.#suppressed) return
    const pan = this.#panWithJitter(opts?.position ?? 0.5, opts?.randomPanJitter ?? false)
    const channel = opts?.channel ?? ''
    for (const sample of samples) {
      // 修复轮 1（核实方遗留发现，本轮自查确认）：官方 `ManiaLegacySkinTransformer.GetSample`
      // 是在**皮肤解析层**拦截 layered 采样（对所有播放路径一视同仁），本 port 把等价判断放在
      // 调用侧——mania 的按键反馈（`Column.OnPressed` → `GameplaySampleTriggerSource.Play()`，
      // 见 `ManiaRuleset.ts` `triggerColumnFeedback` 头注释）与判定命中（`playHitSamples`）是
      // **两条独立的调用路径**，此前只在 `playHitSamples` 补了这一判断——mania 里真正响给玩家听
      // 的打击音主要就是按键触发的这条（`triggerColumnFeedback`，逐列即时反馈，不等判定结果），
      // 漏了这里等于静音完全没生效（云端 e2e 拔线复核时发现：导入旧版皮肤后 layered 的 hitnormal
      // 仍然通过这条路径照常播放）。跟 `playHitSamples` 用同一条判据。
      if (sample.isLayered && this.#mode === 'mania' && this.#skin.hasUserSkin?.() === true) continue
      const resolved = this.#resolve(sample)
      if (!resolved) continue
      const volume = effectiveSampleVolume(sample.volume)
      void resolved.decode().then((buffer) => {
        if (!buffer || this.#suppressed) return
        this.#startRoundRobin(buffer, volume, pan, channel)
      })
    }
  }

  /** `panFor` 的结果加上（若请求）`-0.05 + rng(0.1)` 的随机声像抖动，再夹回 `[-1, 1]`——
   *  `AudioContainer.Balance`（固定的左右/居中偏移）与 `hitSound.Balance`（随机抖动）在官方是
   *  两个独立的 `Bindable<double>` 级联相乘/叠加,这里简化成一次性算好最终 pan 值传给
   *  `StereoPannerNode`,可观察的抖动幅度与官方一致（不追求内部两层节点的实现同构）。 */
  #panWithJitter(position: number, jitter: boolean): number {
    const base = panFor(position, this.#panLevel)
    if (!jitter) return base
    const offset = -0.05 + this.#randomPan() * 0.1
    return Math.max(-1, Math.min(1, base + offset))
  }

  /** 28c-B 号：`DrumSamplePlayer.flushCenterTriggerSources`/`flushRimTriggerSources`
   *  （`DrumSamplePlayer.cs:83-95`）的等价物——强击命中时,先打断同一类鼓面（centre/rim）
   *  仍在响的普通单击一次性音,再播放这次的强击音,避免旧的单响与新的强击叠在一起。
   *  只清空这个频道自己的槽位,不影响其他频道（比如另一类鼓面,或 mania 用的默认频道）。 */
  flushChannel(channel: string): void {
    const pool = this.#whiffPools.get(channel)
    if (!pool) return
    for (let i = 0; i < pool.slots.length; i++) {
      const entry = pool.slots[i]
      if (entry) stopQuietly(entry.source)
      pool.slots[i] = null
    }
  }

  #playWhiffOne(bank: SampleBankName, hitType: HitSample['name'], volume: number, pan: number, channel: string): void {
    const resolved = this.#resolve({ name: hitType, normalSet: bank, index: 0, filename: '' })
    if (!resolved) return
    void resolved.decode().then((buffer) => {
      if (!buffer || this.#suppressed) return
      this.#startRoundRobin(buffer, volume, pan, channel)
    })
  }

  // 28c-B 号：既有报告点名的死方法 `playLoop`（无任何调用点,持续音源实际统一走下面的
  // `setLoopState`/`#startLoopSample`，那条路径经通用 `#resolve` 同时查归档与皮肤）已删除——
  // 不留两套并行的循环音起播实现。

  /** 跨模式统一的断连音——独立于任何物件音效。皮肤优先（`combobreak`），皮肤没有就用本类自带的
   *  合成兜底（见文件顶部 `comboBreakFallbackUrl`）。 */
  playComboBreak(): void {
    if (this.#suppressed) return
    const url = this.#skin.getSampleUrl('combobreak') ?? comboBreakFallbackUrl()
    void this.#decodeDataUri(url).then((buffer) => {
      if (!buffer || this.#suppressed) return
      this.#startOneShotSource(buffer, effectiveSampleVolume(100), 0)
    })
  }

  // ---------------------------------------------------------------------
  // 解析：归档 → 皮肤 → null
  // ---------------------------------------------------------------------

  #resolve(sample: SampleLike): Resolved | null {
    // 28b-fix 号：`skinOnly`（banana 的官方 `Gameplay/...` 固定查找名——见 `SampleLike.skinOnly`
    // 注释）跳过归档解析,直接查皮肤。
    if (!sample.skinOnly && this.#archive && this.#useBeatmapSamples) {
      const archiveResolved = this.#resolveFromArchive(sample)
      if (archiveResolved) return archiveResolved
    }
    return this.#resolveFromSkin(sample)
  }

  #resolveFromArchive(sample: SampleLike): Resolved | null {
    const archive = this.#archive
    if (!archive) return null
    const plan = buildArchiveLookupPlan(sample)

    for (const filename of plan.exactFilenames) {
      const bytes = getArchiveFile(archive, filename)
      if (bytes) return this.#archiveResolved(filename, bytes)
    }
    for (const base of plan.probeBaseNames) {
      for (const ext of SAMPLE_EXTENSIONS) {
        const filename = `${base}.${ext}`
        const bytes = getArchiveFile(archive, filename)
        if (bytes) return this.#archiveResolved(filename, bytes)
      }
    }
    return null
  }

  #archiveResolved(filename: string, bytes: Uint8Array): Resolved {
    const key = `archive:${this.#archiveGeneration}:${normalizeCandidate(filename)}`
    return { key, decode: () => this.#cachedDecode(key, () => this.#decodeBytes(bytes)) }
  }

  #resolveFromSkin(sample: SampleLike): Resolved | null {
    // 28b-fix 号：`lookupNames` 提供时整体替代通用的 bank+name 组装——官方
    // `HitSampleInfo.LookupNames` 被具体子类覆写（如 `BananaHitSampleInfo`）就是这个语义。
    const candidates = sample.lookupNames ?? buildSkinCandidateNames(sample, this.#mode ?? 'osu')
    const url = this.#skin.getSampleUrl(candidates)
    if (!url) return null
    return { key: url, decode: () => this.#cachedDecode(url, () => this.#decodeDataUri(url)) }
  }

  #cachedDecode(key: string, factory: () => Promise<AudioBuffer | null>): Promise<AudioBuffer | null> {
    const existing = this.#bufferCache.get(key)
    if (existing) return existing
    const promise = factory()
    this.#bufferCache.set(key, promise)
    return promise
  }

  async #decodeBytes(bytes: Uint8Array): Promise<AudioBuffer | null> {
    try {
      // `decodeAudioData` 会 detach 传入的 `ArrayBuffer`；`bytes` 是 `archive.files` 里存活整局
      // 游玩期间的共享视图，`.slice()` 先拷贝一份全新的、字节对齐到 0 的底层 buffer 再喂给它，
      // 不然下一次任何人（渲染层读同一个背景图字节、下一次重新 decode 同一份采样）都会读到一个
      // 已经被摘除内容的 buffer。
      const copy = bytes.slice()
      return await this.#audio.context.decodeAudioData(copy.buffer)
    } catch {
      return null
    }
  }

  async #decodeDataUri(uri: string): Promise<AudioBuffer | null> {
    try {
      const comma = uri.indexOf(',')
      const base64 = comma >= 0 ? uri.slice(comma + 1) : uri
      const binary = atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      return await this.#audio.context.decodeAudioData(bytes.buffer)
    } catch {
      return null
    }
  }

  // ---------------------------------------------------------------------
  // 播放 + 并发限流
  // ---------------------------------------------------------------------

  #playOneShot(resolved: Resolved, volume: number, pan: number, rate = 1): void {
    void resolved.decode().then((buffer) => {
      if (!buffer || this.#suppressed) return
      this.#startOneShotSource(buffer, volume, pan, resolved.key, rate)
    })
  }

  /** `rate`：`AudioBufferSourceNode.playbackRate`，省略按 1（不变调）处理——28b-fix 号补齐,
   *  banana `0.77 + BananaIndex*0.006`（`DrawableBanana.cs:78-82`）需要它。 */
  #startOneShotSource(buffer: AudioBuffer, volume: number, pan: number, key?: string, rate = 1): void {
    const ctx = this.#audio.context
    const source = ctx.createBufferSource()
    source.buffer = buffer
    if (rate !== 1 && Number.isFinite(rate) && rate > 0) source.playbackRate.value = rate
    const gain = ctx.createGain()
    gain.gain.value = volume
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    source.connect(gain)
    gain.connect(panner)
    this.#connectHitSoundDimBus(panner)

    const entry: ActiveSource = { source, startedAt: ctx.currentTime }

    if (key !== undefined) {
      let bucket = this.#activeByKey.get(key)
      if (!bucket) {
        bucket = []
        this.#activeByKey.set(key, bucket)
      }
      bucket.push(entry)
      if (bucket.length > MAX_CONCURRENT_PER_KEY) {
        let oldestIndex = 0
        for (let i = 1; i < bucket.length; i++) if (bucket[i].startedAt < bucket[oldestIndex].startedAt) oldestIndex = i
        const [victim] = bucket.splice(oldestIndex, 1)
        stopQuietly(victim.source)
      }
      source.onended = () => {
        const index = bucket?.indexOf(entry) ?? -1
        if (index >= 0) bucket?.splice(index, 1)
      }
    }

    source.start()
  }

  /** `channel` 缺省 `''`（28b 号票原有的单一共享池）——见 `#whiffPools` 字段注释。 */
  #startRoundRobin(buffer: AudioBuffer, volume: number, pan: number, channel = ''): void {
    const ctx = this.#audio.context
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = volume
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    source.connect(gain)
    gain.connect(panner)
    this.#connectHitSoundDimBus(panner)

    const pool = this.#getWhiffPool(channel)
    const slotIndex = pool.cursor
    pool.cursor = (pool.cursor + 1) % pool.slots.length

    const occupant = pool.slots[slotIndex]
    if (occupant) stopQuietly(occupant.source)

    const entry: ActiveSource = { source, startedAt: ctx.currentTime }
    pool.slots[slotIndex] = entry
    source.onended = () => {
      if (pool.slots[slotIndex] === entry) pool.slots[slotIndex] = null
    }
    source.start()
  }

  #getWhiffPool(channel: string): { slots: Array<ActiveSource | null>; cursor: number } {
    let pool = this.#whiffPools.get(channel)
    if (!pool) {
      pool = { slots: new Array(WHIFF_POOL_SIZE).fill(null), cursor: 0 }
      this.#whiffPools.set(channel, pool)
    }
    return pool
  }

  #stopAllActive(): void {
    for (const bucket of this.#activeByKey.values()) for (const entry of bucket) stopQuietly(entry.source)
    this.#activeByKey.clear()
    for (const channel of this.#whiffPools.keys()) this.flushChannel(channel)
    this.stopAllLoops()
  }

  // ---------------------------------------------------------------------
  // 28b-fix 号：状态化循环音——osu! 滑条滑行/whistle、转盘旋转，逐帧按当前状态调用（不是边缘
  // 触发），内部做幂等 start/stop，等价官方 `DrawableSlider.Update()`/`DrawableSpinner.
  // updateSpinningSample` 每帧检查 `Tracking.Value` 后 `Play()`/`Stop()`（`PausableSkinnableSound.
  // Play()` 本身对"已经在放"是幂等的）。
  // ---------------------------------------------------------------------

  /** 立即停掉全部仍在播的状态化循环音（不影响 `playHitSamples`/`playWhiff` 的一次性音池）。
   *  `setSuppressed(true)`/`resetAttempt()`/`setBeatmap()`/`dispose()` 都会调用它；
   *  `Gameplay.svelte` 在暂停（`pauseClock` 效果）与进入失败演出（`startFailSequence` 效果）时
   *  也直接调用它——那两个转场点 `advance()` 都不会再跑,不能指望下一帧的 `loop` 事件来停。 */
  stopAllLoops(): void {
    for (const handles of this.#loopHandlesById.values()) for (const h of handles) h.stop()
    this.#loopHandlesById.clear()
  }

  /**
   * `id`：这条循环音自己的稳定标识（同一物件跨帧必须传同一个字符串，调用方保证）。
   * `opts` 为 `null`，或 `active:false`，或 `samples` 为空数组——三者语义相同："这一刻不该有
   * 声音"，若这个 `id` 名下还挂着旧的循环音源,按 `opts?.fadeOutMs`（缺省 0=瞬时）收尾并从
   * 注册表摘除——28c-A 号：**这不是** `stopAllLoops()` 那种强制立即停,是"这一帧起就不该响了"
   * 的自然收尾,对应官方 `DrawableSpinner.updateSpinningSample` 的 `VolumeTo(0, fade_out_duration)`
   * 分支（sliderslide/sliderwhistle 没有淡出配置,`fadeOutMs` 省略即退化成原来的瞬时 stop）。
   * 首次由不活跃转为活跃：为 `samples` 里每一条各起一路真正循环播放的音源（`sliderslide`+
   * `sliderwhistle` 可以同时两条），按 `opts.fadeInMs` 淡入（缺省 0=瞬时到位）。此后同一个 `id`
   * 继续传 `active:true`（同一批循环音仍在响）：只更新声像（`opts.position`）与频率
   * （`opts.frequencyRatio`，转盘频率调制用），不重新起播——这正是"幂等"的含义,避免每帧都重建
   * `AudioBufferSourceNode`。
   */
  setLoopState(
    id: string,
    opts: {
      active: boolean
      samples: readonly HitSamplePlayback[]
      position?: number
      frequencyRatio?: number
      fadeInMs?: number
      fadeOutMs?: number
    } | null,
  ): void {
    const shouldBeActive = !this.#suppressed && !this.#loopsSuppressed && !!opts?.active && (opts?.samples.length ?? 0) > 0
    const existing = this.#loopHandlesById.get(id)

    if (!shouldBeActive) {
      if (existing) {
        for (const h of existing) h.fadeOutAndStop(opts?.fadeOutMs ?? 0)
        this.#loopHandlesById.delete(id)
      }
      return
    }

    const position = opts!.position ?? 0.5
    if (existing) {
      for (const h of existing) {
        h.setPosition(position)
        if (opts!.frequencyRatio !== undefined) h.setFrequency(opts!.frequencyRatio)
      }
      return
    }

    const handles: LoopHandle[] = []
    for (const sample of opts!.samples) {
      const handle = this.#startLoopSample(sample, position, opts!.frequencyRatio, opts!.fadeInMs ?? 0)
      if (handle) handles.push(handle)
    }
    if (handles.length > 0) this.#loopHandlesById.set(id, handles)
  }

  /** 单条循环音源的起播——与 `playLoop` 内部逻辑同构，但走通用的 `#resolve(sample)`（谱面自带
   *  归档 → 皮肤,与一次性打击音同一条解析路径,不像 `playLoop` 那样只查皮肤）,因为
   *  `sliderslide`/`sliderwhistle`/`slidertick` 都是常规的 `.osu`/`.osz` 自定义采样命名空间,
   *  没有理由排除谱面自带文件覆盖这一档。
   *
   *  28c-A 号已知简化：官方转盘循环音源在 `IsSpinning` 反复横跳（一直没停到 240ms 淡出完）时
   *  只做音量淡入淡出、**不会**重建 `AudioBufferSourceNode`（`spinningSample` 整个转盘时长内
   *  只 `Play()` 一次,之后全靠 `VolumeTo` 拉音量),而本实现在每次"从不活跃转活跃"时都重新
   *  `#resolve`+`decode`+`start()` 一个全新音源——转盘轻微抖动导致的连续起停会比官方多付一次
   *  解码开销,但音频行为（渐入渐出的听感）等价，已写进最终报告。 */
  #startLoopSample(sample: HitSamplePlayback, position: number, initialFrequencyRatio: number | undefined, fadeInMs: number): LoopHandle | null {
    const resolved = this.#resolve(sample)
    if (!resolved) return null

    const volume = effectiveSampleVolume(sample.volume)
    let stopped = false
    let panner: StereoPannerNode | null = null
    let source: AudioBufferSourceNode | null = null
    let gain: GainNode | null = null
    let pendingFrequencyRatio = initialFrequencyRatio

    void resolved.decode().then((buffer) => {
      if (!buffer || stopped || this.#suppressed) return
      const ctx = this.#audio.context
      source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      const rate = pendingFrequencyRatio ?? sample.playbackRate
      if (rate !== undefined && rate !== 1 && Number.isFinite(rate) && rate > 0) source.playbackRate.value = rate
      gain = ctx.createGain()
      if (fadeInMs > 0) {
        gain.gain.value = 0
        gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + fadeInMs / 1000)
      } else {
        gain.gain.value = volume
      }
      panner = ctx.createStereoPanner()
      panner.pan.value = panFor(position, this.#panLevel)
      source.connect(gain)
      gain.connect(panner)
      this.#connectHitSoundDimBus(panner)
      source.start()
    })

    return {
      setPosition: (p: number) => {
        if (panner) panner.pan.value = panFor(p, this.#panLevel)
      },
      setFrequency: (rate: number) => {
        pendingFrequencyRatio = rate
        if (source && Number.isFinite(rate) && rate > 0) source.playbackRate.value = rate
      },
      stop: () => {
        stopped = true
        if (source) stopQuietly(source)
      },
      fadeOutAndStop: (ms: number) => {
        stopped = true
        if (!source || !gain) return
        if (ms > 0) {
          const ctx = this.#audio.context
          const activeSource = source
          gain.gain.cancelScheduledValues(ctx.currentTime)
          gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime)
          gain.gain.linearRampToValueAtTime(0, ctx.currentTime + ms / 1000)
          setTimeout(() => stopQuietly(activeSource), ms)
        } else {
          stopQuietly(source)
        }
      },
    }
  }
}

function stopQuietly(source: AudioBufferSourceNode): void {
  try {
    source.stop()
  } catch {
    // 已经自然结束/还没 start 过——两者都不是错误，静默忽略。
  }
}

function extractSamplesFromHitObject(hitObject: unknown): HitSamplePlayback[] | null {
  if (!hitObject || typeof hitObject !== 'object') return null
  const withSamples = hitObject as { samples?: unknown }
  return Array.isArray(withSamples.samples) ? (withSamples.samples as HitSamplePlayback[]) : null
}

/** `JudgementResult.position` 是 osu! 判定专属的原始 osu!pixel 坐标（0..512 宽），不是屏幕空间
 *  比例——这只是"调用方没有显式传 `opts.position`"时的粗略退化，真正准确的每模式声像应该由调用方
 *  按 `drafts/11-audio-hitsounds-offset.md` 2.3 节的公式自己算好再传（见 `onJudgement` 文档）。 */
function fallbackPositionFromResult(result: JudgementResult): number {
  if (!result.position) return 0.5
  return Math.max(0, Math.min(1, result.position.x / 512))
}

/** 全 app 唯一的打击音播放引擎实例。测试请 `new SamplePlayer({ skin, audio })` 注入假依赖，
 *  不要复用这个单例（会和其它测试共享缓存/并发状态）。 */
export const samplePlayer = new SamplePlayer()
