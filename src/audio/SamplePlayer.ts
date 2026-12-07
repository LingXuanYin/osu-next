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
import { synthSoundDataUri, type SoundSpec } from '../skin/audio/wavSynth.ts'
import { audioManager } from './AudioManager.ts'
import { replaceParamCurve } from './paramCurve.ts'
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

/** 24d 号票修复轮 4：`#pruneOldEndedMetronomeBeats()` 用——已经自然放完、且 `whenSec` 距当前
 *  `ctx.currentTime` 超过这么多真实秒的表项直接删除，见该方法文档的余量推导。 */
const METRONOME_ENDED_RETENTION_SEC = 5

/** 皮肤没有提供 `combobreak` 采样时的本地合成兜底——**不是**默认皮肤该有的一部分（默认皮肤本身
 *  的 `KNOWN_SAMPLE_NAMES` 尚未收录 `combobreak`，见最终报告「需要 leader 代为接线」一节），
 *  这里只是让「四模式都要响一声断连音」这条验收条在默认皮肤补上这个键之前也能通过。
 *  音色设计：短促、下滑的三角波 + 一层噎住般的噪声收尾，与 `hitwhistle`（上扬）方向相反，
 *  避免被听成"又一次哨声"。 */
export function comboBreakFallbackSpec(): SoundSpec {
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

/** 皮肤没有提供 `failsound` 时的本地合成兜底（原创，不是对官方 `Gameplay/failsound` 的任何复刻）。
 *  设计依据（写法照 `hitSounds.ts`）：
 *  - 音高：下行滑移，瞬时频率从 392 Hz（G4）降到 131 Hz（C3），约 1.6 个八度。"能量泄掉"的听感就来自
 *    这个下行。方向与断连音（500 → 220 Hz）同向，但起点更低、降幅更大、时长更长，两者耳朵能分开。
 *    起点 392 Hz 低于 `normal-hitnormal` 的 900 Hz，不与一次性打击音混在一起。
 *  - 波形：三角波。奇次谐波按 1/n² 衰减，比方波柔和、比正弦多一点泛音，小喇叭上也能听清滑移。不加噪声层，
 *    与断连音的"噎住"噪声收尾撞车，失败音效只靠音高滑移区分。
 *  - 包络：沿用默认 3 ms 起音（打击感，不是渐入）。衰减速率 2：`exp(-2·progress)` 在整段 1500 ms 内把振幅
 *    降到峰值的约 13%，是"泄掉"，不是"切断"。
 *  - 时长 1500 ms，不超过实况失败演出的总长 2500 ms（`FailAnimationContainer.cs:50`）。
 *  - 峰值 0.8：`wavSynth` 归一化后峰值恒等于 `volume`，0.8 留出 0.9 以下的余量，不削顶。 */
export function failSoundFallbackSpec(): SoundSpec {
  return {
    durationMs: 1500,
    decayRate: 2,
    volume: 0.8,
    layers: [{ waveform: 'triangle', freqHz: 392, sweepToHz: 131, weight: 1 }],
  }
}

let cachedFailSoundFallbackUrl: string | null = null
function failSoundFallbackUrl(): string {
  if (cachedFailSoundFallbackUrl === null) cachedFailSoundFallbackUrl = synthSoundDataUri(failSoundFallbackSpec())
  return cachedFailSoundFallbackUrl
}

/** 16d：重开音效的皮肤文件名。官方 `PlayerLoader.cs:307` 的 sampleRestart 有两个查找名，其中 `pause-retry-click` 是 stable 皮肤里这个样本的文件名
 *  （玩家导入的旧版皮肤带它就用它）；另一个 `Gameplay/restart` 带资源包路径前缀，指向 `ppy.osu.Game.Resources`，永不可抄，本仓不用。 */
const RESTART_SOUND_SKIN_NAME = 'pause-retry-click'

/** 玩家皮肤没有 `pause-retry-click` 时的本地合成兜底（原创）：短促上扬的三角波一声「咔」，180 ms。
 *  方向与失败音（下行）、断连音（下行）相反：重开是「回到开头」，听起来该是向上的。峰值 0.6，UI 提示音，比打击音轻。 */
export function restartSoundFallbackSpec(): SoundSpec {
  return {
    durationMs: 180,
    decayRate: 5,
    volume: 0.6,
    layers: [{ waveform: 'triangle', freqHz: 520, sweepToHz: 840, weight: 1 }],
  }
}

let cachedRestartSoundFallbackUrl: string | null = null
function restartSoundFallbackUrl(): string {
  if (cachedRestartSoundFallbackUrl === null) cachedRestartSoundFallbackUrl = synthSoundDataUri(restartSoundFallbackSpec())
  return cachedRestartSoundFallbackUrl
}

/** 24b 号票：Muted mod 节拍器点击——自绘合成，音色与官方 `Gameplay/catch-banana` 无关（那是
 *  指向 `ppy.osu.Game.Resources` 的采样名，永不可抄，见 CLAUDE.md 素材版权判据）。设计：短促的
 *  方波"嗒"声，起音极快、衰减快，听感接近节拍器/军鼓 rimshot，不与任何一款既有打击音（三角波为主）
 *  混淆。downbeat/非 downbeat 的音高差异由 `playMetronomeClick` 的 `playbackRate` 负责，不在这里
 *  分两个音色。 */
export function metronomeClickSpec() {
  return {
    durationMs: 60,
    decayRate: 8,
    volume: 0.6,
    layers: [{ waveform: 'square' as const, freqHz: 1200, weight: 1 }],
  }
}

/** 27：观看控制面按住连发（±10 s、±1 s、逐帧）的提示音。官方是 `UI/notch-tick`（`RepeatingButtonBehaviour.cs:45`），指向
 *  `ppy.osu.Game.Resources` 的 UI 样本，永不可抄；这里原创合成。设计：很短的正弦"嗒"（35 ms、衰减速率 12），1800 Hz 落在打击音
 *  （≤ 900 Hz 基频）与节拍器方波（1200 Hz）之外；正弦没有泛音，连发到 12 次/秒也不刺耳。音高差由 `playRepeatTick` 的 `playbackRate`
 *  负责（官方 `:79-84` 的 `Frequency`）。峰值 0.35：UI 提示音，比打击音轻。 */
export function repeatTickSpec(): SoundSpec {
  return {
    durationMs: 35,
    decayRate: 12,
    volume: 0.35,
    layers: [{ waveform: 'sine', freqHz: 1800, weight: 1 }],
  }
}

let cachedRepeatTickUrl: string | null = null
function repeatTickUrl(): string {
  if (cachedRepeatTickUrl === null) cachedRepeatTickUrl = synthSoundDataUri(repeatTickSpec())
  return cachedRepeatTickUrl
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
  /** 打击音总线（与 `effectGain` 并列、直接接 master）：`gameplayMixer` 之内的声音（物件打击音、循环音）接这里；断连 / 失败 / 重开 / 连发音与 Muted 的节拍器直接接 `effectGain`。 */
  readonly hitsoundGain: GainNode
  /** 值 = Effect 音量的增益节点：mixer 之内的非打击音 `SampleInfo`（`HitSamplePlayback.isHitsound === false`）先过它再进打击音总线。 */
  readonly mixerEffectGain: GainNode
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

/** `playFailSound()` 返回的句柄。回放倒放越过 `T_fail` 时由调用方 `stop()`；多次调用无害。 */
export interface FailSoundHandle {
  stop(): void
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

  /** 失败音效：每次 `playFailSound()` 递增。解码落地时若世代已经不是自己（之后又调过一次，或离开了游玩），就不起播。 */
  #failSoundGeneration = 0
  /** 失败音效当前在播的那一路（同一时刻最多一路，见 `playFailSound`）。 */
  #failSoundSource: AudioBufferSourceNode | null = null

  /** 解码结果缓存，key 见 `Resolved.key`（皮肤 URL 天然全局唯一；归档候选名前缀了
   *  `#archiveGeneration`，见 `setBeatmap`——避免两份不同谱面里同名的自带采样文件互相串味）。 */
  #bufferCache = new Map<string, Promise<AudioBuffer | null>>()
  /** 19c：解码失败时 `decodeAudioData`/`atob` 抛出的原始异常，按 `#bufferCache` 的 key 记——只给 `warmRunSamples`
   *  失败时带 `Error.cause` 用（缓存里存的是 `null`，原因不会自己留下）。与 `#bufferCache` 同寿命、同样不清。 */
  #decodeFailureCause = new Map<string, unknown>()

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
   *  这个节点再接到 `#audio.hitsoundGain`（打击音总线，与 effectGain 并列、直接到 masterGain；官方 `DrawableRuleset.cs:201-202`）。惰性创建——没有开 MU 的整局游戏不需要这个节点。 */
  #hitSoundDimGain: GainNode | null = null
  /** `#audio.mixerEffectGain` 的出边是否已经接到本播放器的 dim 总线（只接一次）。 */
  #mixerEffectWired = false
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

  /**
   * 24d 号票修复轮 3（核实第 2 轮缺陷 3/4）：按**拍的身份**（`beatKey` = `src/mods/metronome.ts`
   * 的 `MetronomeBeatEvent.boundaryTrackTimeMs`——纯粹由 `timingPoint.time + beatIndex *
   * beatLength` 算出，不依赖 `AudioClock` 的锚点/`rate`，同一拍在整个前瞻窗口内、乃至变速前后
   * 恒定不变）记录"这一拍现在处于什么调度状态"，取代修复轮 1/2 的三个单值字段
   * （`#pendingScheduledMetronomeSource`/`#pendingScheduledMetronomeWhenSec`/
   * `#lastRequestedMetronomeWhenSec`）。
   *
   * **单值字段为什么不够、必须按拍分桶**：修复轮 2 的去重键是换算好的浮点 `contextTimeSec`——
   * Adaptive Speed 下每帧都 `setRate()` 重锚，`AudioClock.contextTimeAtTrackTime()` 用的锚点跟着
   * 变，同一拍在连续几帧里换算出的 `contextTimeSec` 几乎不可能相等，"值相同才算重复"这个判据
   * 因此形同虚设。更深的坑在"已经在响就跳过"这条防线本身：它只认"当前记着的那一个"单值字段，
   * 而"落在过去，立即播放"分支（调用方喂进来的 `contextTimeSec` 因为重锚而被推到了 `ctx.
   * currentTime` 之前）从不写这个字段——一旦某一拍的某一次解码走了这条分支，`#pendingScheduled
   * MetronomeSource` 就被清空，紧接着为同一拍再解码出来的下一次调用读到"空"、误以为自己是这一拍
   * 的第一次请求，各自独立播放——核实方 P-rate 实测 AS 下 33/35、32/36 拍几乎每拍两声，根因正是
   * 这条分支造成的"记忆丢失"，不是"没去重"。改成按 `beatKey` 分桶后，不论某一拍的某一次调度
   * 走的是"未来排定"还是"立即播放"分支，都写同一个 Map 条目，同一拍后续任何一次解码 resolve 都
   * 能查到"这一拍已经处理过"，不会因为分支不同而失忆。
   *
   * **反过来，"不同拍互不干扰"也必须是 Map 而不是单值字段的直接原因**：核实方 P-fast 214ms
   * （280BPM）+DT 实测 47 拍丢 16 拍——旧的单值字段把"当前记着的排定"当成全局唯一的"正在处理的
   * 一拍"，下一拍的请求进来时，只要旧字段还没被清空（哪怕它是**另一拍**、只是碰巧还没
   * `onended`），"已经在响就跳过"就会把这个**不同拍**的合法请求也一并跳过，永久丢掉这一拍。
   * 按 `beatKey` 分桶后，不同 key 是完全独立的表项，互不遮挡。
   *
   * 24d 号票修复轮 3（云端复测坐实：AS 场景 1/36 拍偶发真实双响）：**表项在 `onended` 里不删除，
   * 只标记 `ended: true`**——早期版本在 `onended` 里 `delete()` 自己，云端复测抓到一次真实竞态：
   * AS 下同一拍在前瞻窗口内会被很多帧反复请求，当时每次都各自发起一次独立的解码（round 4 之前
   * `#decodeDataUri()` 不缓存），多个解码可以同时在飞；如果最早的那次解码创建的 source 已经真正
   * 播完、`onended` 把表项删掉了，而一次**很晚才 resolve 的陈旧解码**（同一拍、很多帧之前发起的）
   * 这时候才姗姗来迟，它查表会查到"空"，于是把自己当成这一拍的第一次请求，独立创建一个新 source
   * 并真正播放——两声都是真实发声，不是账务问题。24d 号票修复轮 4（核实第 3 轮缺陷 3）之后
   * `playMetronomeClick` 改走 `#cachedDecode`，"两次独立解码谁先谁后"这个 race 本身已经不存在
   * （见该方法文档），但表项仍然不删除——tombstone 这层防御与"decode 是否缓存"是两件独立的事，
   * 缓存消灭了"陈旧解码"这个**触发路径**，不删表项防的是"任何其它未预见到的重复调用"这个**后果**，
   * 两者都保留更稳妥。
   * `beatKey`（谱面绝对位置）在同一局游戏里恒不重复（除非 seek 回退，而 seek 会经
   * `stopAllLoops()` 整表清空+世代号递增，陈旧解码在那之前已经被世代号挡掉，不会污染 seek 之后的
   * 新表项）——因此表项留着不删也不会误伤任何"合法的新请求"：`ctx.currentTime` 只会越来越晚，
   * 一旦晚于某个 `whenSec`，就永远晚于它，"已经在响就跳过"这条判据对着一个"已经播完很久"的表项
   * 依然成立，不需要用删除来表达"已经结束"。
   *
   * `ended` 只用来让 `#cancelMetronomeBeatEntry()` 区分"这条要不要真的 `stop()`/退计数"——已经
   * 自然放完的表项不需要再碰 source（`stopQuietly` 虽然本身安全，但没有意义）、也不能退计数（它
   * 已经真实响过，退计数会让 `getMetronomeClickCount()` 少算）；`stopAllLoops()` 整表遍历时对已
   * `ended` 的表项只做清表，不当成"取消一条还没放完的声音"处理。
   *
   * 24d 号票修复轮 3b（leader 裁定）：`metronome.ts` 改成每拍只排一次之后，上面"AS 每帧重锚导致
   * 浮点键对不上"这条触发路径本身在正常调用下不再发生（`playMetronomeClick` 每拍只会被调用一次），
   * 但按 `beatKey` 分桶这个设计**仍然保留**——(1) "不同拍互不遮挡"这条性质与是否重排无关，本来
   * 就该按拍隔离；(2) `ended` 墓碑机制依赖能用 `beatKey` 查到"这一拍处理过"，防的是任何未预见到
   * 的重复调用（真正发生过一次：修复轮 3 的"晚到解码"竞态），不是只防"重排"这一种触发方式。 */
  #pendingMetronomeByBeat = new Map<number, { source: AudioBufferSourceNode; whenSec: number; ended: boolean }>()
  /** 24d 号票修复轮 2（核实方缺陷 2）：只由 `stopAllLoops()` 递增的世代号——decode 是异步的，
   *  `playMetronomeClick` 发起时读一次（不自增，见该方法文档为什么不能自增），解码完成时若世代号
   *  已经变了，说明这段飞行期间发生过一次真正的时间轴不连续跳变（暂停/进入失败演出/seek/重开），
   *  这次排定应该作废，不应该再真正播放。 */
  #metronomeGeneration = 0
  /** 24d 号票修复轮 2（核实方缺陷 3）：`playMetronomeClick` 判定"目标已经在响、这次调用是冲着
   *  一个已经在响的声音来的"而跳过整次排定的次数——只增不减，供端到端断言直接观察"截断+立即重播"
   *  这类缺陷是否被拦住了（计数 +1 −1 的净效应看不出这类事件，必须单独计数，见修复轮 2 报告）。 */
  #metronomeSkippedReplayCount = 0

  /** 24f：已经解码好的节拍器点击音。非空时 `playMetronomeClick` 在调用当场同步创建 source 并
   *  `start(when)`（见该方法文档「24f」一节）；为空（本页面第一次用、`warmMetronomeClick` 还没完成）时
   *  走原来的异步解码路径。`AudioBuffer` 与 `AudioContext` 无关、不可变，整个页面生命周期共用同一份，
   *  与 `#bufferCache` 里那条 promise 同寿命（皮肤切换、`setBeatmap` 都不清）。 */
  #metronomeClickBuffer: AudioBuffer | null = null

  /** 只读探针：见 `#metronomeSkippedReplayCount` 字段文档。 */
  getMetronomeSkippedReplayCount(): number {
    return this.#metronomeSkippedReplayCount
  }

  /** 只读探针（24d 号票修复轮 3）：当前仍在 `#pendingMetronomeByBeat` 表里的拍数（不论仍未响还是
   *  已经在响、尚未 `onended`）——端到端断言用来核对"停止之后表被清空""不同拍互不覆盖"这类表
   *  自身的不变量，不依赖读取私有字段。 */
  getMetronomePendingBeatCount(): number {
    return this.#pendingMetronomeByBeat.size
  }

  constructor(deps: SamplePlayerDeps = {}) {
    this.#skin = deps.skin ?? currentSkin
    this.#audio = deps.audio ?? audioManager
    this.#randomPan = deps.randomPan ?? Math.random
  }

  #getHitSoundDimGain(): GainNode {
    if (!this.#hitSoundDimGain) {
      this.#hitSoundDimGain = this.#audio.context.createGain()
      this.#hitSoundDimGain.gain.value = 1
      this.#hitSoundDimGain.connect(this.#audio.hitsoundGain)
    }
    return this.#hitSoundDimGain
  }

  /** 24bc 修复轮：一次性/轮转/循环打击音源接进 MU 打击音压低总线的**唯一**入口——所有播放路径
   *  必须经这里连接，不许直接 `.connect(this.#getHitSoundDimGain())`，否则 `#hitSoundBusConnectCount`
   *  这个真实路由证据就会被绕过而不自知。 */
  #connectHitSoundDimBus(node: AudioNode, nonHitsound = false): void {
    if (nonHitsound) {
      // `IsHitsound` 为 false 的 `SampleInfo`（目前只有 taiko 旧版摇铃的 `spinner-osu`）：先过 Effect 音量，再进 dim 总线与 hitsound 总线（effect × hitsound × master）。
      if (!this.#mixerEffectWired) {
        this.#audio.mixerEffectGain.connect(this.#getHitSoundDimGain())
        this.#mixerEffectWired = true
      }
      node.connect(this.#audio.mixerEffectGain)
    } else {
      node.connect(this.#getHitSoundDimGain())
    }
    this.#hitSoundBusConnectCount++
  }

  /** 24bc 修复轮测试专用只读钩子：真正把打击音源接上 MU 压低总线的累计次数——与
   *  `getHitSoundDimGainTarget()` 互补，后者只证明"算对了目标值"，这个证明"真的接上了那个节点"。 */
  getHitSoundBusConnectCount(): number {
    return this.#hitSoundBusConnectCount
  }

  /** 节拍器总线接 `effectGain`，**不经** `hitsoundGain`：官方 `ModMuted.cs:72-73`（latest-20261126 与 pinned 同）把 `MetronomeBeat` 加进 `FrameStableComponents`，
   *  它与 `gameplayMixer` 是兄弟节点（`DrawableRuleset.cs:184-189`），代码注释写明放这里是为了不被 mod 自己对 `drawableRuleset.Audio` 的音量调整静音；
   *  所以打击音音量管不到它。（官方提交说明 4418cfd 写「includes things like the metronome from muted mod」，与代码不符，以代码为准。） */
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
    replaceParamCurve(param, ctx.currentTime, durationMs / 1000, clamped)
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
    replaceParamCurve(param, ctx.currentTime, durationMs / 1000, clamped)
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
   *
   * 24d 号票修复轮 1（leader 第二次裁定）：`contextTimeSec` 是这一拍换算好的
   * `AudioContext.currentTime`（`src/mods/metronome.ts` 的 `MetronomeBeatEvent.boundaryTrackTimeMs`
   * 经 `AudioClock.contextTimeAtTrackTime()` 换算而来），或 `null`（时钟当下没有生效中的锚点——
   * 理论上不该发生，防御性退化成立即播放）——不区分“反应式命中”与“前瞻排定”这两种情形：
   *   - `contextTimeSec` 落在“现在或过去”（`<= ctx.currentTime`）：`AudioBufferSourceNode.
   *     start(when)` 对 `when <= currentTime` 按 Web Audio 规范立即播放，不需要本方法自己分支
   *     判断——这天然覆盖了“这一拍已经追上、按官方 `MISTIMED_ALLOWANCE` 反应式命中”的情形，且比
   *     旧版“直接 `source.start()` 不带时间参数”更精确（旧版把“何时精确响”完全交给调用这个方法
   *     那一刻的墙钟，本版即使是反应式命中也精确对齐到这一拍真正的谱面时刻）。
   *   - `contextTimeSec` 落在未来：精确排定。
   *
   * `beatKey` 是 `MetronomeBeatEvent.boundaryTrackTimeMs`——这一拍在谱面时间轴上的绝对位置，
   * 不依赖 `AudioClock` 锚点/`rate`。
   *
   * 24d 号票修复轮 3b（leader 裁定）：**`metronome.ts` 现在每一拍只调用本方法一次**（见该文件
   * “不重排的误差上界推导”一节）——本方法因此不再需要“同一拍、旧排定仍未响，取消重排”这条分支，
   * 规则简化成两条（`beatKey` 相同 = 同一拍）：
   *   1. **同一拍、表里已经有条目**（不论那条目是仍未响、已经在响、还是已经 `ended`）：跳过，
   *      不创建新 source——正常情况下这只在“防御性重复调用”时才会命中（`metronome.ts` 理论上
   *      不会为同一拍调两次），保留这层检查是因为它几乎零成本，且能防住任何未预见到的重复调用
   *      变成真实双响（修复轮 2/3 的截断竞态、AS 晚到解码双响都源自“取消重排”这条路径本身，
   *      3b 把这条路径整个删掉，不是把安全余量调大——见 `.tmp/24d-fix-r3.md` 3b 节）。
   *   2. **不同拍**：直接排，不看、不碰任何其它 `beatKey` 的表项——旧的单值字段实现里，“已经在响
   *      就跳过”这条判据不核对是不是同一拍，导致一拍的排定“正在响”这件事会连带把下一拍的合法请求
   *      也跳过（核实第 2 轮实测 280BPM+DT 下 47 拍丢 16 拍，见 `#pendingMetronomeByBeat` 字段文档）。
   *
   * 24d 号票修复轮 2（leader 裁定，核实方 v-24d 缺陷 2）遗留、修复轮 3/3b 沿用：**暂停撞上 decode
   * 在飞时，暂停后仍然响一声**——`decodeAudioData` 是异步的（核实方实测耗时 1.4-4.6ms），如果这段
   * 时间里发生了暂停/进入失败演出/seek/重开（`stopAllLoops()` 代表的时间轴不连续跳变），此时这条
   * 排定还没创建 `AudioBufferSourceNode`，`#pendingMetronomeByBeat` 都够不着它——decode resolve
   * 之后会在“游戏已经不是正常播放”的状态下凭空响一声。修法：把调用这一刻的 `#metronomeGeneration`
   * 读出来捕获成 `generation`（**只读，不自增**——自增会误伤“短时间内多个独立节拍/点击互不相关地
   * 并发 decode”这个合法场景，把后一个的世代号顶掉前一个），只有 `stopAllLoops()` 才会递增它——
   * decode resolve 时比对两者，世代号不匹配就说明这次排定在飞行途中被一次真正的时间轴不连续跳变
   * “作废”过，直接放弃，不再真正播放。
   *
   * 去重判断做两次（调用当场 + decode resolve 之后）：调用当场那次省下一次不必要的 decode；
   * decode 是异步的，调用当场判断“表里还没有条目”完全可能在 decode 飞行期间被**另一次并发调用**
   * 抢先建了条目，所以 resolve 之后必须重新查一次表，不能只信调用当场那次结果。
   *
   * **24f 号票：warm 时同步起播**。`this.#metronomeClickBuffer` 非空（`warmMetronomeClick()` 已完成，
   * 或本页面此前已经用过一次）时，本方法在**调用当场**同步创建 source 并 `start(when)`，不经过
   * promise。原因：`.then()` 的续体要等当前 rAF 回调返回之后的微任务检查点才跑，而游玩主循环里
   * `advanceMutedMetronome()` 之后紧跟着渲染——开局第一帧渲染一旦花几十 ms，续体里的 `start(when)`
   * 就被推迟到渲染之后，`when` 早已过去，退化成"立即播放"，这一拍迟到而不是准点（这正是前瞻窗口下限
   * 单独解决不了的那一半，见 `metronome.ts` 文件头「24f 号票」）。同步 `start(when)` 之后，准点
   * 与否交给音频线程，主线程之后停多久都不影响。冷路径（buffer 还没解码好）保持原样：异步、带
   * 世代号检查、解码后重新去重。 */
  playMetronomeClick(pitchMultiplier: 1 | 0.5, contextTimeSec: number | null, beatKey: number): void {
    if (this.#suppressed) return
    if (this.#pendingMetronomeByBeat.has(beatKey)) {
      // 同一拍已经有条目——见本方法文档「三条规则」简化后的第 1 条，正常情况下不该命中。
      this.#metronomeSkippedReplayCount++
      return
    }
    // 24f：热路径——buffer 已经解码好，当场同步起播（见本方法文档「24f 号票」一节）。不需要世代号检查：
    // 世代号防的是"解码飞行途中发生了时间轴不连续跳变"，同步路径没有飞行途中。
    if (this.#metronomeClickBuffer) {
      this.#startMetronomeSource(this.#metronomeClickBuffer, pitchMultiplier, contextTimeSec, beatKey)
      return
    }
    const generation = this.#metronomeGeneration
    // 24d 号票修复轮 4（核实第 3 轮缺陷 3）：改用 `#cachedDecode`（与皮肤/归档采样同一套缓存）而不是
    // 每次都裸调 `#decodeDataUri`——节拍器点击音是同一份固定合成音，url 恒定不变，没理由每一拍都
    // 重新 `decodeAudioData` 一次（核实方实测每份约 11KB，长曲不暂停时线性累积）。`AudioBuffer`
    // 本身是不可变的只读数据，多个 `AudioBufferSourceNode` 共享同一个 `buffer` 是 Web Audio 的
    // 标准用法（`source.buffer = sharedBuffer` 不会互相干扰，每个 source 独立维护自己的播放位置）。
    void this.#decodeMetronomeClick().then((buffer) => {
      if (!buffer || this.#suppressed || generation !== this.#metronomeGeneration) return
      if (this.#pendingMetronomeByBeat.has(beatKey)) {
        // decode 飞行期间，这一拍已经被另一次并发调用抢先建了条目。
        this.#metronomeSkippedReplayCount++
        return
      }
      this.#startMetronomeSource(buffer, pitchMultiplier, contextTimeSec, beatKey)
    })
  }

  /** 24f：预热节拍器点击音的解码，并记下解码结果，让之后的 `playMetronomeClick` 走同步起播。
   *  幂等（同一个 url 整页只真正解码一次，见 `#cachedDecode`）。应该在时钟起播之前、前瞻第一次可能
   *  调用 `playMetronomeClick` 之前至少一帧调用——解码本身是原生线程上的毫秒级工作，但结果要回到
   *  主线程才能记下，所以调用方要在起播之前 `await` 它（`Gameplay.svelte` `warmMutedMetronome`）。
   *
   *  **解码失败时 reject**（`Error`，`cause` 是 `decodeAudioData`/`atob` 抛出的原始异常；解码返回空时没有原始异常，
   *  `cause` 为 `null`），让调用方有原因可以记录，而不是静默吞掉。注意失败的结果（`null`）会留在 `#bufferCache`
   *  里，之后的 `playMetronomeClick` 走冷路径同样拿到 `null` 而不发声——与 24f 之前解码失败时的行为一致，
   *  这里只是让失败变得可见。 */
  warmMetronomeClick(): Promise<void> {
    return this.#decodeMetronomeClick().then((buffer) => {
      if (buffer) return
      const cause = this.#metronomeDecodeFailure
      throw new Error('Metronome click sound failed to decode: ' + (cause === null ? 'decodeAudioData returned empty' : String(cause)), { cause })
    })
  }

  /** 24f：最近一次节拍器点击音解码失败时 `decodeAudioData`/`atob` 抛出的原始异常；没抛（返回空）或没失败过为 `null`。
   *  只在 `warmMetronomeClick` 失败时读，让 `Error.cause` 带上原因。 */
  #metronomeDecodeFailure: unknown = null

  #decodeMetronomeClick(): Promise<AudioBuffer | null> {
    const url = metronomeClickUrl()
    return this.#cachedDecode(url, () => this.#decodeDataUri(url, (error) => (this.#metronomeDecodeFailure = error))).then((buffer) => {
      if (buffer) this.#metronomeClickBuffer = buffer
      return buffer
    })
  }

  /** 24f：`playMetronomeClick` 的"创建 source 并起播"部分，热路径（同步）与冷路径（解码后）共用，
   *  逐字沿用此前的实现。调用方负责 `#suppressed` / `has(beatKey)` / 世代号这些前置检查。 */
  #startMetronomeSource(buffer: AudioBuffer, pitchMultiplier: 1 | 0.5, contextTimeSec: number | null, beatKey: number): void {
    const ctx = this.#audio.context
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = pitchMultiplier
    const gain = ctx.createGain()
    gain.gain.value = 1
    source.connect(gain)
    this.#connectMetronomeBus(gain)
    let whenSec: number
    if (contextTimeSec !== null && contextTimeSec > ctx.currentTime) {
      source.start(contextTimeSec)
      whenSec = contextTimeSec
    } else if (contextTimeSec !== null) {
      // 落在过去：Web Audio 按规范立即播放。`Math.max(0, ...)` 防御性夹到 0——`AudioContext.
      // currentTime` 恒非负，理论上换算结果不应该是负数，但 `start(when<0)` 会同步抛
      // RangeError，防守一下比让整局静默崩在这里更安全（同旧版 `delaySec` 钳 0 的理由）。
      // `whenSec` 记 `ctx.currentTime`（不是 `contextTimeSec` 本身，它已经在过去）——语义是
      // “已经开始响了”，后续同一拍的任何请求立刻会被上面“已经有条目”分支判定命中。
      source.start(Math.max(0, contextTimeSec))
      whenSec = ctx.currentTime
    } else {
      source.start()
      whenSec = ctx.currentTime
    }
    this.#pendingMetronomeByBeat.set(beatKey, { source, whenSec, ended: false })
    this.#metronomeClickCount++
    source.onended = () => {
      // 表项不删除，只标记 ended——见字段文档"云端复测坐实"一节。
      const entry = this.#pendingMetronomeByBeat.get(beatKey)
      if (entry?.source === source) entry.ended = true
      source.disconnect()
      gain.disconnect()
      // 24d 号票修复轮 4（核实第 3 轮缺陷 4）：每次真正有一拍放完，顺带清一次"太老的" ended
      // 表项——见 #pruneOldEndedMetronomeBeats 文档。选在 onended 里做（而不是每次 set() 都扫）
      // 是因为这是表项数量真正增长的唯一时刻，且"放完一拍"本身就是低频事件（几百 ms 一次），
      // 扫描 Map 的开销可以忽略。
      this.#pruneOldEndedMetronomeBeats(ctx)
    }
  }

  /**
   * 24d 号票修复轮 4（核实第 3 轮缺陷 4）：`#pendingMetronomeByBeat` 的表项只在 `stopAllLoops()`
   * 时被清空——核实方实测：不暂停的长曲（例如几千拍的马拉松图）里，即使 `ended` 的表项已经不需要
   * 持有 source 引用，Map 本身仍然线性增长，每拍一条记录留一整局。改法：每次有一拍自然放完
   * （`onended`）时，顺带清掉"早就该被遗忘"的旧 `ended` 表项——按 `whenSec` 距当前 `ctx.
   * currentTime` 的真实秒数判断，超过 `METRONOME_ENDED_RETENTION_SEC` 的直接删除。
   *
   * 这个阈值只需要盖过"这一拍的 `beatKey` 还有可能被合法地再次请求"这段真实窗口——`metronome.ts`
   * 的前瞻窗口顶多几百 ms（见该文件"误差上界推导"一节，掉帧对照口径也只到约 100ms），`5` 秒是
   * 这个窗口的 50 倍以上，留了足够宽的安全余量，不会把"decode 还没真正落地"的表项误删（那种表项
   * `ended` 恒为 `false`，本来就不在这里的删除范围内）。清掉之后，如果这个 `beatKey` 真的又被
   * 请求了一次（理论上不会发生，因为它早就过去了），会被当成全新请求正常处理——不是正确性问题，
   * 只是失去了"记得曾经响过"这个信息，而那个时间点的 `ctx.currentTime` 早就不可能倒退回去了。 */
  #pruneOldEndedMetronomeBeats(ctx: AudioContext): void {
    for (const [beatKey, entry] of this.#pendingMetronomeByBeat) {
      if (entry.ended && ctx.currentTime - entry.whenSec > METRONOME_ENDED_RETENTION_SEC) {
        this.#pendingMetronomeByBeat.delete(beatKey)
      }
    }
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
   *  置回 `false` 不主动重启——下一帧 `advance()` 重新 emit `kind:'loop'` 事件会自然重建。
   *  24d 号票修复轮 5：seek 走 `#stopAllLoopsInternal(false)`（无条件全清），不能像公开的
   *  `stopAllLoops()`（只服务暂停）那样放过已起播的节拍器点击——见该方法文档"暂停 vs.
   *  seek/重开/失败演出"一节。 */
  setSuppressed(suppressed: boolean): void {
    this.#suppressed = suppressed
    if (suppressed) this.#stopAllLoopsInternal(false)
  }

  /** 28c-B 号：失败演出（`startFailSequence`）专用——见 `#loopsSuppressed` 字段头注释。
   *  置 `true` 时立即停掉全部循环音+节拍器点击并在此之后拒绝所有 `setLoopState` 重新起播的请求
   *  （直到调用方显式置回 `false`）；置 `false` 不主动重启,与 `setSuppressed(false)` 同一条
   *  "下一帧 `advance()` 重新 emit 会自然重建"的约定。调用点：`Gameplay.svelte` 的
   *  `startFailSequence` 效果置 `true`；`resetAttempt()`（重开/新一次尝试）置回 `false`。
   *  24d 号票修复轮 5：同 `setSuppressed`，走 `#stopAllLoopsInternal(false)`——失败演出不是
   *  暂停，不需要保留已起播的节拍器点击。 */
  setLoopsSuppressed(suppressed: boolean): void {
    this.#loopsSuppressed = suppressed
    if (suppressed) this.#stopAllLoopsInternal(false)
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
   *  头注释,不解除的话重开后新的一局会永远起不了循环音。
   *  24d 号票修复轮 5：走 `#stopAllLoopsInternal(false)`——重开回到谱面开头，上一次尝试里
   *  任何已经起播但还没放完的节拍器点击都必须真正停掉，不能沿用暂停那条"放完不截断"的分支。 */
  resetAttempt(): void {
    this.#firstBreakTimeMs = null
    this.#loopsSuppressed = false
    this.#stopAllLoopsInternal(false)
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
      if (this.#isSilencedLayered(sample)) continue
      const resolved = this.#resolve(sample)
      if (!resolved) continue
      this.#playOneShot(resolved, effectiveSampleVolume(sample.volume), pan, sample.playbackRate ?? 1, sample.isHitsound === false)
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
      if (this.#isSilencedLayered(sample)) continue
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
   *  合成兜底（见文件顶部 `comboBreakFallbackUrl`）。
   *
   *  - 抑制：调用时与解码落地时都看 `#suppressed`（seek/回放重建期间不响）。官方 `ComboEffects.cs:56-57` 在
   *    `IsRewinding` 时直接返回；`:63-66` 注释写明"断连音本身不可暂停、让它放完；但 seek 期间仍需禁用"，然后检查
   *    `SamplePlaybackDisabled` 再 `Play()`。两处都是触发时刻判断，被挡下的不会排队到之后补播。
   *  - 总线：直连音效总线，不经打击音的 MU dim 总线（见 `#startComboBreakSource`）。 */
  playComboBreak(): void {
    if (this.#suppressed) return
    void this.#decodeComboBreak().then((buffer) => {
      if (!buffer || this.#suppressed) return
      this.#startComboBreakSource(buffer)
    })
  }

  /** 断连音的起播：直连音效总线 `effectGain`，**不经** `#connectHitSoundDimBus`，也不经打击音总线 `hitsoundGain`
   *  （latest-20261126 里 `gameplayMixer` 只包 Playfield 与 Overlays，`DrawableRuleset.cs:183-189`，断连音在它之外，不受打击音音量管）。
   *
   *  依据（结构读法，未运行验证）：官方断连音挂在 `FrameStableComponents`（`Player.cs:465-472`），它与 `audioContainer`
   *  是兄弟节点（`DrawableRuleset.cs:182-183`）；MU 的「影响打击音」只给 `drawableRuleset.Audio`（即 `audioContainer`，
   *  `DrawableRuleset.cs:77`）加音量调整（`ModMuted.cs:78-79`），所以官方断连音不被压低。本仓此前经 dim 总线，开 MU 时
   *  会被一起压低，与官方不一致（D266）。
   *
   *  保留 StereoPanner（pan 0）这一跳：关 MU 时 dim 总线恒为 1，音量与改动前一致，只改最后一跳的去向。 */
  #startComboBreakSource(buffer: AudioBuffer): void {
    const ctx = this.#audio.context
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = effectiveSampleVolume(100)
    const panner = ctx.createStereoPanner()
    panner.pan.value = 0
    source.connect(gain)
    gain.connect(panner)
    panner.connect(this.#audio.effectGain)
    source.start()
  }

  /** 断连音的 URL：皮肤优先（`combobreak`），没有就是本类自带的合成兜底。 */
  #comboBreakUrl(): string {
    return this.#skin.getSampleUrl('combobreak') ?? comboBreakFallbackUrl()
  }

  /** 19c：断连音的解码，走 `#cachedDecode`（此前 `playComboBreak` 直接裸调 `#decodeDataUri`，每次断连都重新解码一遍，
   *  也没法被预热）。缓存键与皮肤采样同一个命名空间（url），同一份 data URI 只解码一次。 */
  #decodeComboBreak(): Promise<AudioBuffer | null> {
    const url = this.#comboBreakUrl()
    return this.#cachedDecode(url, () => this.#decodeDataUri(url, (error) => this.#decodeFailureCause.set(url, error)))
  }

  /** 失败音效（实况失败演出 `FailAnimationContainer.cs:127` 的 `failSample.Play()`；回放由 27 号票接）。
   *
   *  - 音源：皮肤优先（`failsound`，`docs/FORMATS.md:821`），皮肤没有就用本类自带的合成兜底 `failSoundFallbackSpec()`，
   *    与 `playComboBreak` 同一做法。
   *  - 音量与总线：音量口径同断连音（`effectiveSampleVolume(100)`），接进音效总线 `effectGain`，**不经** `#connectHitSoundDimBus`。
   *    依据（结构读法，未运行验证）：失败样本是 `FailAnimationContainer` 自己的子节点（`FailAnimationContainer.cs:80`），
   *    而 `FailAnimationContainer` 挂在 `rulesetSkinProvider` 下面（`Player.cs:311`），不在 `drawableRuleset.Audio`
   *    （即 `audioContainer`，`DrawableRuleset.cs:77`）的子树里，所以官方 `ModMuted.cs:78-79` 的 `AffectsHitSounds` 压不到它。
   *    断连音官方挂在 `FrameStableComponents`（`Player.cs:470`，与 `audioContainer` 是兄弟节点，`DrawableRuleset.cs:182-183`），
   *    同样不被 MU 压制；本地断连音的总线与此对齐（见 `#startComboBreakSource`）。
   *  - 不做 `SamplePlaybackDisabled` 门控，与官方一致：实况与回放的失败样本都是普通 `SkinnableSound`
   *    （`FailAnimationContainer.cs:80`、`ReplayFailIndicator.cs:36`、`:64`）。`SkinnableSound.Play()`（`SkinnableSound.cs:122-134`）
   *    只看音量是否为 0，不查 `ISamplePlaybackDisabler`，`SkinnableSound.cs` 里也没有任何对它的引用，所以 `setSuppressed` 对失败音效不起作用。
   *    回放里 seek 越过 `T_fail` 之后官方照样播，倒回就停，这由 27 的 `Update` 逻辑承担（`ReplayFailIndicator.cs:152-162`）。
   *    因此调用瞬间与解码落地时都不看抑制：被抑制时调用照样起播，解码期间进入抑制也照样起播。
   *  - 换谱面（`setBeatmap` → `#stopAllActive`）：停掉在播的那一路，并作废还没落地的解码结果。官方 `FailAnimationContainer.Stop()`
   *    （`FailAnimationContainer.cs:158-162`）与 `ReplayFailIndicator` 的 Dispose（`:165-167`）都 `failSample.Stop()`。
   *  - 同一播放器再次调用：先停掉上一次，更早的、还没起播的解码结果作废（官方 `SkinnableSound.Play()` 对同一个样本先
   *    `Stop()` 再 `Play()`，`SkinnableSound.cs:126-131`）。
   *  - 句柄 `stop()`：幂等。解码完成前调用，落地时不起播。 */
  playFailSound(): FailSoundHandle {
    const generation = ++this.#failSoundGeneration
    let stopped = false
    let started: AudioBufferSourceNode | null = null
    void this.#decodeFailSound().then((buffer) => {
      if (!buffer || stopped || generation !== this.#failSoundGeneration) return
      if (this.#failSoundSource) stopQuietly(this.#failSoundSource)
      started = this.#startFailSoundSource(buffer)
      this.#failSoundSource = started
    })
    return {
      stop: () => {
        stopped = true
        if (started) stopQuietly(started)
      },
    }
  }

  /** 失败音效的 URL：皮肤优先（`failsound`），没有就是本类自带的合成兜底。 */
  #failSoundUrl(): string {
    return this.#skin.getSampleUrl('failsound') ?? failSoundFallbackUrl()
  }

  #decodeFailSound(): Promise<AudioBuffer | null> {
    const url = this.#failSoundUrl()
    return this.#cachedDecode(url, () => this.#decodeDataUri(url, (error) => this.#decodeFailureCause.set(url, error)))
  }

  #startFailSoundSource(buffer: AudioBuffer): AudioBufferSourceNode {
    const ctx = this.#audio.context
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = effectiveSampleVolume(100)
    source.connect(gain)
    gain.connect(this.#audio.effectGain)
    source.onended = () => {
      if (this.#failSoundSource === source) this.#failSoundSource = null
    }
    source.start()
    return source
  }

  /**
   * 16d：重开音效（官方 `PlayerLoader.cs:307` 的 sampleRestart，重开那一刻播）。音源：玩家皮肤的 `pause-retry-click` 优先，没有就用合成兜底
   * （`restartSoundFallbackSpec()`）。是一次性的 UI 提示：不进 `#failSoundSource` 那样的单路记录，所以旧一局卸载（`setBeatmap(null)` →
   * `#stopAllActive`）不会打断它；不看抑制（它与打击音的静音规则无关）；每次调用各起一路，互不打断。接音效总线 `effectGain`。
   */
  playRestartSound(): void {
    const url = this.#skin.getSampleUrl(RESTART_SOUND_SKIN_NAME) ?? restartSoundFallbackUrl()
    void this.#cachedDecode(url, () => this.#decodeDataUri(url, (error) => this.#decodeFailureCause.set(url, error))).then((buffer) => {
      if (!buffer) return
      const ctx = this.#audio.context
      const source = ctx.createBufferSource()
      source.buffer = buffer
      const gain = ctx.createGain()
      gain.gain.value = effectiveSampleVolume(100)
      source.connect(gain)
      gain.connect(this.#audio.effectGain)
      source.start()
    })
  }

  /**
   * #198「对齐 stable」：开场倒数（`readys`、`count3s`…`gos`、`count`）与休息段（`sectionpass` / `sectionfail`）的游玩音效，URL 是调用方从玩家皮肤层查到的
   * （`stablePlayKit.ts`，只在 `stableLegacyActive` 时）。stable 才有的元素，lazer 没有；ppy/osu PR 21009 / 37680（MIT，未合并）里它们是 HUD / 覆盖层的
   * 普通皮肤样本，不在 `drawableRuleset.Audio` 里，所以这里同断连音：直连音效总线 `effectGain`，不经打击音的 MU dim 总线，音量 `effectiveSampleVolume(100)`。
   * - 抑制：调用时与解码落地时都看 `#suppressed`（seek、回放重建期间不响，同 `playComboBreak`）。
   * - 解不开：`console.error` 一次（解码缓存按 URL，只报一次），之后静音（皮肤有文件但坏了，规则同 ST-A 的界面音效）。没有内置兜底：原生模式没有这两种元素。
   */
  playSkinCue(url: string): void {
    if (this.#suppressed) return
    const decode = this.#cachedDecode(url, () =>
      this.#decodeDataUri(url, (error) => {
        this.#decodeFailureCause.set(url, error)
        console.error('skin gameplay cue could not be decoded; it stays silent', error)
      }),
    )
    void decode.then((buffer) => {
      if (!buffer || this.#suppressed) return
      this.#startComboBreakSource(buffer)
    })
  }

  /**
   * 27：观看控制面按住连发的提示音（官方 `RepeatingButtonBehaviour.cs:79-86`：每次连发点击后 `sample.Frequency.Value = pitch`、`Play()`）。
   * - 音源：原创合成（`repeatTickSpec()`），不查皮肤：官方取的是游戏资源里的 UI 样本（`audio.Samples.Get(@"UI/notch-tick")`，`:45`），
   *   不是 `SkinnableSound`。
   * - 不做 `setSuppressed` 门控：官方这是普通 UI 样本，不经 `ISamplePlaybackDisabler`；而且连发点击本身就是一次 seek，seek 的静音窗口
   *   正好盖住同一帧，门控了就永远不响。
   * - 接音效总线 `effectGain`（UI 样本走全局样本混音器）。每次一路新的 source，互不打断。
   */
  playRepeatTick(pitch: number): void {
    const url = repeatTickUrl()
    void this.#cachedDecode(url, () => this.#decodeDataUri(url, (error) => this.#decodeFailureCause.set(url, error))).then((buffer) => {
      if (!buffer) return
      const ctx = this.#audio.context
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.playbackRate.value = pitch
      const gain = ctx.createGain()
      gain.gain.value = 1
      source.connect(gain)
      gain.connect(this.#audio.effectGain)
      source.start()
    })
  }

  /**
   * 19c：预热一局会用到的全部打击音采样的解码，并保证它们在 resolve 时已经写进 `#bufferCache`——之后
   * `playHitSamples`/`playWhiffSamples`/`setLoopState`/`playComboBreak` 对这些采样不再发起任何 `decodeAudioData`。
   *
   * 官方在 load 阶段就把本局的采样池建好（`Playfield.preloadSamples`，`Playfield.cs:308-319`），之后第一次发声不付初始化成本；
   * 本仓的解码是懒的，第一次判定发声时才解码，所以在起播前把它做完（24f `warmMetronomeClick` 同一做法）。
   * 官方不等音频线程解码完成（靠 `PlayerLoader.cs:734` 的 500ms 推送延迟和 2 秒前奏兜住）；本仓起播前等完，比官方更严。
   *
   * `samples` 是 `enumerateRunSamples`（`runSamples.ts`）枚举出的输入；每一个都走和真正播放**同一个** `#resolve`
   * （同样的归档 → 皮肤 → 默认合成顺序、同样的 `skinOnly`/mania 分层静音规则），按解析出的缓存键去重，所以一个文件只解码一次。
   * 断连音（`combobreak`）不经 `#resolve`，这里一并预热。解析不到任何文件的采样（皮肤与归档都没有）与真正播放时一样，
   * 静默跳过，不算失败。
   *
   * **有采样解码失败时 reject**（`Error`，`cause` 是 `Array<{ sample, cause }>`，`cause` 是 `decodeAudioData`/`atob` 抛出的原始异常，
   * 解码返回空时为 `undefined`）。**其余采样照常解码完才 reject**——不因一个坏文件让整批半途而废。失败的结果（`null`）留在
   * `#bufferCache`，之后真正播放它时同样拿到 `null` 而不发声，与预热之前的行为一致，这里只是让失败变得可见。
   * 没有上限：先不设等待上限，最坏耗时由 19c 的实测给出。
   */
  async warmRunSamples(samples: readonly HitSamplePlayback[]): Promise<void> {
    const targets = new Map<string, { label: string; decode: () => Promise<AudioBuffer | null> }>()
    for (const sample of samples) {
      if (this.#isSilencedLayered(sample)) continue
      const resolved = this.#resolve(sample)
      if (!resolved || targets.has(resolved.key)) continue
      targets.set(resolved.key, { label: describeSample(sample), decode: resolved.decode })
    }
    const comboBreakUrl = this.#comboBreakUrl()
    if (!targets.has(comboBreakUrl)) targets.set(comboBreakUrl, { label: 'combobreak', decode: () => this.#decodeComboBreak() })

    const entries = [...targets.entries()]
    const buffers = await Promise.all(entries.map(([, target]) => target.decode()))
    const failures: Array<{ sample: string; cause: unknown }> = []
    entries.forEach(([key, target], i) => {
      if (buffers[i] === null) failures.push({ sample: target.label, cause: this.#decodeFailureCause.get(key) })
    })
    if (failures.length > 0) {
      throw new Error(`Hit sample warm-up failed (${failures.length}/${entries.length}): ${failures.map((f) => f.sample).join(', ')}`, { cause: failures })
    }
  }

  /**
   * 21b-1：开局预热失败音效的解码，与 `warmRunSamples` 并排调用（不并进它：19c 的测试把那一条的解码数钉在打击音上）。
   * 失败瞬间 `playFailSound()` 就不必再等解码（官方在 load 阶段就解码 `failsound`）。解码失败（皮肤与合成兜底都解不出）时 reject，
   * 原因挂在 `cause` 上；失败的结果留在缓存里，之后真正播放时同样拿到 null 而不发声，与打击音的预热约定一致。
   */
  async warmFailSound(): Promise<void> {
    const url = this.#failSoundUrl()
    const buffer = await this.#decodeFailSound()
    if (buffer === null) throw new Error('Fail sound warm-up failed', { cause: this.#decodeFailureCause.get(url) })
  }

  /** 39b：mania 上、且当前生效皮肤是玩家导入的旧版皮肤时，`layered` 采样静音（`ManiaLegacySkinTransformer.cs:205`）。
   *  `playHitSamples`、`playWhiffSamples` 与 `warmRunSamples` 共用这一条判据，不各抄一份。 */
  #isSilencedLayered(sample: { readonly isLayered?: boolean }): boolean {
    return sample.isLayered === true && this.#mode === 'mania' && this.#skin.hasUserSkin?.() === true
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
    // 39g：`LegacySkinTransformer.GetSample`（`LegacySkinTransformer.cs:31-33`）：皮肤显式声明 `LayeredHitSounds: 0`（`== false`，未声明不算）时，层叠采样（`IsLayered`）在这一层变成
    // `SampleVirtual`：不发声，也不再往后面的层（内置默认）找。谱面自带的采样在更前面一层已答出（上面），不受它管。
    if (sample.isLayered === true && this.#skin.getConfig<boolean>('LayeredHitSounds') === false) return null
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
    return { key, decode: () => this.#cachedDecode(key, () => this.#decodeBytes(bytes, (error) => this.#decodeFailureCause.set(key, error))) }
  }

  #resolveFromSkin(sample: SampleLike): Resolved | null {
    // 28b-fix 号：`lookupNames` 提供时整体替代通用的 bank+name 组装——官方
    // `HitSampleInfo.LookupNames` 被具体子类覆写（如 `BananaHitSampleInfo`）就是这个语义。
    const candidates = sample.lookupNames ?? buildSkinCandidateNames(sample, this.#mode ?? 'osu')
    const url = this.#skin.getSampleUrl(candidates)
    if (!url) return null
    return { key: url, decode: () => this.#cachedDecode(url, () => this.#decodeDataUri(url, (error) => this.#decodeFailureCause.set(url, error))) }
  }

  #cachedDecode(key: string, factory: () => Promise<AudioBuffer | null>): Promise<AudioBuffer | null> {
    const existing = this.#bufferCache.get(key)
    if (existing) return existing
    const promise = factory()
    this.#bufferCache.set(key, promise)
    return promise
  }

  async #decodeBytes(bytes: Uint8Array, onError?: (error: unknown) => void): Promise<AudioBuffer | null> {
    try {
      // `decodeAudioData` 会 detach 传入的 `ArrayBuffer`；`bytes` 是 `archive.files` 里存活整局
      // 游玩期间的共享视图，`.slice()` 先拷贝一份全新的、字节对齐到 0 的底层 buffer 再喂给它，
      // 不然下一次任何人（渲染层读同一个背景图字节、下一次重新 decode 同一份采样）都会读到一个
      // 已经被摘除内容的 buffer。
      const copy = bytes.slice()
      return await this.#audio.context.decodeAudioData(copy.buffer)
    } catch (error) {
      onError?.(error)
      return null
    }
  }

  async #decodeDataUri(uri: string, onError?: (error: unknown) => void): Promise<AudioBuffer | null> {
    try {
      const comma = uri.indexOf(',')
      const base64 = comma >= 0 ? uri.slice(comma + 1) : uri
      const binary = atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      return await this.#audio.context.decodeAudioData(bytes.buffer)
    } catch (error) {
      onError?.(error)
      return null
    }
  }

  // ---------------------------------------------------------------------
  // 播放 + 并发限流
  // ---------------------------------------------------------------------

  #playOneShot(resolved: Resolved, volume: number, pan: number, rate = 1, nonHitsound = false): void {
    void resolved.decode().then((buffer) => {
      if (!buffer || this.#suppressed) return
      this.#startOneShotSource(buffer, volume, pan, resolved.key, rate, nonHitsound)
    })
  }

  /** `rate`：`AudioBufferSourceNode.playbackRate`，省略按 1（不变调）处理——28b-fix 号补齐,
   *  banana `0.77 + BananaIndex*0.006`（`DrawableBanana.cs:78-82`）需要它。 */
  #startOneShotSource(buffer: AudioBuffer, volume: number, pan: number, key?: string, rate = 1, nonHitsound = false): void {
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
    this.#connectHitSoundDimBus(panner, nonHitsound)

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
    // 失败音效随"离开游玩/换谱面"一起停：官方 `FailAnimationContainer.Stop()`（`FailAnimationContainer.cs:158-162`）
    // 与 `ReplayFailIndicator` 的 Dispose（`ReplayFailIndicator.cs:165-167`）都 `failSample.Stop()`。
    // 同时让还没落地的解码结果作废。
    this.#failSoundGeneration += 1
    if (this.#failSoundSource) stopQuietly(this.#failSoundSource)
    this.#failSoundSource = null
    this.stopAllLoops()
  }

  // ---------------------------------------------------------------------
  // 28b-fix 号：状态化循环音——osu! 滑条滑行/whistle、转盘旋转，逐帧按当前状态调用（不是边缘
  // 触发），内部做幂等 start/stop，等价官方 `DrawableSlider.Update()`/`DrawableSpinner.
  // updateSpinningSample` 每帧检查 `Tracking.Value` 后 `Play()`/`Stop()`（`PausableSkinnableSound.
  // Play()` 本身对"已经在放"是幂等的）。
  // ---------------------------------------------------------------------

  /** 立即停掉全部仍在播的状态化循环音（不影响 `playHitSamples`/`playWhiff` 的一次性音池）。
   *  `Gameplay.svelte` 的暂停效果（`pauseClock`）直接调用这个公开方法（`grep -rn stopAllLoops
   *  src/screens/Gameplay.svelte` 唯一一处，:462）；`setSuppressed(true)`（seek，见
   *  `gameplaySeek.ts` 的 `performSeek()`）、`setLoopsSuppressed(true)`（失败演出）、
   *  `resetAttempt()`（重开）三个入口改走 `#stopAllLoopsInternal(false)`——见下方"暂停 vs.
   *  seek/重开/失败演出"一节，四个入口唯一的行为差异只在节拍器点击这一项，循环音（滑条/转盘）
   *  四处都是立即停，没有分支。
   *
   *  24d 号票修复轮 1：这里也是取消"前瞻调度但还没真正响起"的节拍器点击的唯一收口点——
   *  该点击用 `source.start(未来某个 ctx.currentTime)` 排定，Web Audio 的调度不会因为
   *  `playState` 在 JS 里变了就自动停，必须显式 `stop()`。选这里而不是新开一个方法/新增调用点，
   *  是因为这个方法已经覆盖了本票关心的全部时间轴不连续跳变点（暂停/进入失败演出/seek/重开/
   *  dispose），不需要在 `Gameplay.svelte` 里再加任何新的取消钩子。
   *
   *  24d 号票修复轮 2（核实方缺陷 2）：同时递增 `#metronomeGeneration`——`playMetronomeClick`
   *  的 decode 还在飞行途中时，时间轴发生这类不连续跳变必须让那次飞行中的排定作废，而不只是
   *  取消"已经创建好 source"的那一条（decode 还没回来之前根本没有 source 可以 `stop()`，见
   *  `playMetronomeClick` 文档）。**四个入口都要递增**——decode 在飞时暂停同样不许日后凭空响
   *  一声（M9 端到端守护覆盖的正是这一点，见该用例文档"缓存化后的作用范围"）。
   *
   *  24d 号票修复轮 3（核实第 2 轮缺陷 3/4）：`#pendingScheduledMetronomeSource` 单值字段换成
   *  `#pendingMetronomeByBeat` 表（见该字段文档）之后，这里也要跟着改成**整表遍历取消**——
   *  逐条走 `#cancelMetronomeBeatEntry()`（不直接清表）是因为计数撤销（`#metronomeClickCount`/
   *  `#metronomeBusConnectCount`）必须逐条做，一次性 `.clear()` 会把计数账务跳过去。
   *
   *  24d 号票修复轮 5（核实第 4 轮缺陷 D-A）：**暂停 vs. seek/重开/失败演出，行为不再相同**——
   *  暂停落在"节拍器点击已经起播（`ctx.currentTime >= entry.whenSec`）、还没自然放完"这个窗口时，
   *  旧行为（四个入口一律 `stop()` + 删表项）会让这一拍在恢复后被 `has(beatKey)===false` 放行、
   *  重新排一次，实测两声：原来那声被截断成残片，恢复后又补一整声、晚 20.8–23.7ms（核实方 D-A
   *  6/6 复现，见 `.tmp/24d-verify-r4.md` 一节表格）。官方 `PausableSkinnableSound.cs:55-56`
   *  对已经起播的非循环采样是直接 `return`、放完不截断——移植过来：暂停（且仅暂停）时，已经
   *  起播、还没 `ended` 的表项**跳过取消**，让它自然放完（`onended` 自己会把表项标成
   *  `ended`），表项本身继续留在表里，`has(beatKey)` 继续为真，恢复后不会被前瞻/反应式分支的
   *  "这拍没排过"判断重新排定——不需要新写一个"墓碑"标记，留着这条已存在的表项本身就是墓碑。
   *  **还没起播**（`ctx.currentTime < entry.whenSec`）的表项仍然照常取消（这条子情形核实方复测
   *  无异常，见 `.tmp/24d-verify-r4.md` 一·「起播前」档 7/7 恰好 1 声）。
   *
   *  seek（尤其回退）与重开**不能**继承这条"放完不截断"——它们代表玩家/回放主动把时间轴挪到了
   *  别处，这一拍在新的时间线上可能已经不该存在（回退到拍点之前）或已经彻底过期（重开回到谱面
   *  开头），继续放着这一声、或留着表项挡住新时间线上同一个 `beatKey` 该有的正常排定，都是错的。
   *  区分办法不需要新的入参/新的信号：四个入口本来就分别走三个不同的公开方法（见本文档开头），
   *  只要让 `stopAllLoops()` 自己保留"放完"这条分支、另外三个（`setSuppressed`/
   *  `setLoopsSuppressed`/`resetAttempt`）改走 `#stopAllLoopsInternal(false)`（旧的、无条件全
   *  清），就是纯粹按"从哪个公开方法进来"区分，不需要 `AudioClock`/`Gameplay.svelte` 再传任何
   *  新状态过来——本票地盘之外的那几行完全不用动。 */
  stopAllLoops(): void {
    this.#stopAllLoopsInternal(true)
  }

  /** 24d 号票修复轮 5：`stopAllLoops()` 与 seek/重开/失败演出三个入口共用的实现——
   *  `preserveAlreadyStartedMetronome` 为真时（只有公开的 `stopAllLoops()` 传真）跳过"已经
   *  起播、还没 `ended`"的节拍器表项，其余（循环音立即停、还没起播的节拍器表项照常取消、
   *  `#metronomeGeneration` 递增）两条路径完全一致。见 `stopAllLoops()` 文档"暂停 vs.
   *  seek/重开/失败演出"一节。 */
  #stopAllLoopsInternal(preserveAlreadyStartedMetronome: boolean): void {
    for (const handles of this.#loopHandlesById.values()) for (const h of handles) h.stop()
    this.#loopHandlesById.clear()
    this.#metronomeGeneration++
    const ctx = this.#audio.context
    for (const beatKey of [...this.#pendingMetronomeByBeat.keys()]) {
      if (preserveAlreadyStartedMetronome) {
        const entry = this.#pendingMetronomeByBeat.get(beatKey)
        if (entry && !entry.ended && ctx.currentTime >= entry.whenSec) continue
      }
      this.#cancelMetronomeBeatEntry(beatKey)
    }
  }

  /** 24d 号票修复轮 1：取消某一拍”排到未来但还没真正响起”的节拍器点击（如果有）——`#stopAllLoopsInternal()`
   *  的整表遍历是当前**唯一**调用点（24d 号票修复轮 5：从 `stopAllLoops()` 自己的循环搬进这个
   *  内部方法，四个入口——暂停/seek/重开/失败演出——共用，见该内部方法与 `stopAllLoops()` 文档）。
   *  仍然抽成独立方法是因为必须同时撤销 `#metronomeClickCount`
   *  里为这条被取消的 source 记的那一次增量——`playMetronomeClick` 在真正 `start()` 之后无条件
   *  `#metronomeClickCount++`（不知道调用方会不会在它响之前就把它取消掉），如果只在这里 `stop()`
   *  而不把计数一起退回去，`getMetronomeClickCount()`（端到端断言”节拍器真的响过几次”的唯一
   *  依据）就会把”排过但被取消、从未真正发声”的那一次也算进去。
   *
   *  24d 号票修复轮 2（核实方缺陷 4，24bc 回归）：**同时撤销 `#metronomeBusConnectCount`**——
   *  原因与撤销 `#metronomeClickCount` 完全对称：`playMetronomeClick` 每次尝试排定都会新建一个
   *  `GainNode` 并无条件 `#connectMetronomeBus()`（计数 +1），不知道这次尝试会不会立刻被下一次
   *  调用取消掉；只撤销点击计数、不撤销总线连接计数，会让 `getMetronomeBusConnectCount()` 系统性
   *  高于 `getMetronomeClickCount()`——两个计数器的不变量是“只统计真正存活、真正响过的那些”，
   *  必须同步撤销，不能只退一半。
   *
   *  24d 号票修复轮 3：改成按 `beatKey` 从 `#pendingMetronomeByBeat` 表里查、删对应的一条——
   *  单值字段时代这里只有一条可取消；表化之后调用方必须指名是哪一拍。
   *
   *  24d 号票修复轮 3（云端复测坐实，见字段文档）：`entry.ended` 为真时（已经自然放完，只是表项
   *  还留着当"这一拍处理过"的记号）只清表、不 `stop()`、不退计数——它已经真实响过一次，退计数会
   *  让 `getMetronomeClickCount()` 少算；`stop()` 一个已经放完的 source 虽然 `stopQuietly` 本身
   *  安全，但没有意义。 */
  #cancelMetronomeBeatEntry(beatKey: number): void {
    const entry = this.#pendingMetronomeByBeat.get(beatKey)
    if (!entry) return
    this.#pendingMetronomeByBeat.delete(beatKey)
    if (entry.ended) return
    stopQuietly(entry.source)
    this.#metronomeClickCount = Math.max(0, this.#metronomeClickCount - 1)
    this.#metronomeBusConnectCount = Math.max(0, this.#metronomeBusConnectCount - 1)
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

/** 预热失败信息里点名采样用——不含 data URI（几十 KB），只写逻辑名、bank、序号与自带文件名。 */
function describeSample(sample: HitSamplePlayback): string {
  const logical = sample.lookupNames?.[0] ?? sample.name
  const bank = sample.lookupNames ? '' : `${sample.normalSet}-`
  return `${bank}${logical}${sample.index > 0 ? sample.index : ''}${sample.filename ? ` (${sample.filename})` : ''}`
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
