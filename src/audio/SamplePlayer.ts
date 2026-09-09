// 打击音播放引擎——28 号票范围。消费 `sampleResolution.ts` 的纯函数结果，真正去查
// `BeatmapArchive`/`SkinSource`、解码、接进 `AudioManager.effectGain`、按两套互不相同的并发策略
// 播放。四个方法之外的所有状态（当前谱面归档、模式、全局开关、断连音是否已经响过、正在播放的
// 音源）全部私有——调用方（`ModeRuleset` 具体实现 / 游玩屏）只应该打 `onJudgement` /
// `playWhiff` / `playLoop` / `setBeatmap` / `setSuppressed` 这几个动作。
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
import type { JudgementResult } from '../scoring/judgementResult.ts'
import { isHit } from '../scoring/hitResult.ts'
import type { SkinSource } from '../skin/types.ts'
import { defaultSkin } from '../skin/index.ts'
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

/** `AudioManager` 真正被用到的那一小片形状——测试可以传一个 `new AudioManager()`（装了假
 *  `AudioContext`），生产代码用全局单例 `audioManager`。 */
export interface AudioBus {
  readonly context: AudioContext
  readonly effectGain: GainNode
}

export interface SamplePlayerDeps {
  skin?: SkinSource
  audio?: AudioBus
}

interface ActiveSource {
  source: AudioBufferSourceNode
  startedAt: number
}

export interface LoopHandle {
  /** 更新这段循环音的声像位置（0..1，随小球/长条实时位置变化）。解码尚未完成或已经
   *  `stop()` 过时静默无操作。 */
  setPosition(position: number): void
  /** 停止并释放这一路循环音。可以在解码完成前调用——解码结果落地时会发现已经 stop 过，直接
   *  不启动播放。 */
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
  #comboBreakHappened = false

  #suppressed = false

  /** 解码结果缓存，key 见 `Resolved.key`（皮肤 URL 天然全局唯一；归档候选名前缀了
   *  `#archiveGeneration`，见 `setBeatmap`——避免两份不同谱面里同名的自带采样文件互相串味）。 */
  #bufferCache = new Map<string, Promise<AudioBuffer | null>>()

  #activeByKey = new Map<string, ActiveSource[]>()
  #whiffSlots: Array<ActiveSource | null> = new Array(WHIFF_POOL_SIZE).fill(null)
  #whiffCursor = 0

  constructor(deps: SamplePlayerDeps = {}) {
    this.#skin = deps.skin ?? defaultSkin
    this.#audio = deps.audio ?? audioManager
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
   *  `playComboBreak`/`playWhiff` 调用都变成无操作；恢复正常播放时置回 false。不影响已经在放的
   *  循环音——那些由调用方自己 `stop()`。 */
  setSuppressed(suppressed: boolean): void {
    this.#suppressed = suppressed
  }

  /** 加载一局谱面：记住它的归档（谱面自带打击音查找用）与模式（taiko 候选名前缀用）。传 `null`
   *  代表离开游玩（结算/退出）——停掉所有仍在播放的一次性/轮转音源，且让下一份谱面的归档候选名
   *  与这一份互不冲突（`#archiveGeneration` 自增）。**不清空皮肤音效的解码缓存**——皮肤不随谱面
   *  变化，没必要重新解码。 */
  setBeatmap(info: { archive: BeatmapArchive; mode: RulesetId } | null): void {
    this.#stopAllActive()
    this.#archive = info?.archive ?? null
    this.#mode = info?.mode ?? null
    this.#archiveGeneration += 1
    this.#comboBreakHappened = false
  }

  /** 新的一次游玩尝试（Retry）：谱面归档不变，但断连音的"本局是否已经响过"状态要重置。 */
  resetAttempt(): void {
    this.#comboBreakHappened = false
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
  onJudgement(result: JudgementResult, opts?: { position?: number; samples?: HitSample[] }): void {
    const brokeCombo = shouldPlayComboBreak({
      oldCombo: result.comboAtJudgement,
      newCombo: result.comboAfterJudgement,
      firstBreakAlreadyHappened: this.#comboBreakHappened,
      alwaysPlayFirst: this.#alwaysPlayFirstComboBreak,
    })
    if (brokeCombo) {
      this.#comboBreakHappened = true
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
  playHitSamples(samples: readonly HitSample[] | null | undefined, opts?: { position?: number }): void {
    if (!samples || samples.length === 0 || this.#suppressed) return
    const pan = panFor(opts?.position ?? 0.5, this.#panLevel)
    for (const sample of samples) {
      const resolved = this.#resolve(sample)
      if (!resolved) continue
      this.#playOneShot(resolved, effectiveSampleVolume(sample.volume), pan)
    }
  }

  /**
   * taiko 鼓面反馈音 / mania 落空反馈音——不经过物件自己的 `HitSample`（鼓面本身不带采样，
   * mania 落空反馈用的是"当前最合适物件"的音色组，不是它自己的采样条目），直接给一个音色组
   * 与打击类型即可。走独立的 6 槽轮转池，不与 `playHitSamples` 共享并发状态。
   */
  playWhiff(bank: SampleBankName, hitType: HitSample['name'] = 'hitnormal', opts?: { position?: number; volumePercent?: number }): void {
    if (this.#suppressed) return
    const resolved = this.#resolve({ name: hitType, normalSet: bank, index: 0, filename: '' })
    if (!resolved) return
    const pan = panFor(opts?.position ?? 0.5, this.#panLevel)
    const volume = effectiveSampleVolume(opts?.volumePercent ?? 100)
    void resolved.decode().then((buffer) => {
      if (!buffer || this.#suppressed) return
      this.#startRoundRobin(buffer, volume, pan)
    })
  }

  /**
   * 持续/循环音源（osu! 滑条滑行、转盘旋转、mania 长条滑行）。`kind` 是 `EXTRA_SPECS`
   * （`src/skin/audio/hitSounds.ts`）里那批非四大打击类型的逻辑名——`sliderslide`/`slidertick`
   * 走 `${bank}-${kind}` 候选（与 `buildSkinCandidateNames` 对打击音同一套构造方式），
   * `spinnerspin`/`spinnerbonus` 是跨 bank 的固定名，`bank` 参数此时不参与候选名组装（但仍需要
   * 传一个值以满足签名——调用方随便给哪个 bank 都不影响解析结果）。
   *
   * **范围缩减（写进最终报告）**：循环音源只查皮肤，不查谱面自带归档——官方持续音源同样受
   * `SampleControlPoint` 管辖、理论上也能被谱面自带文件覆盖，但那需要 `buildArchiveLookupPlan`
   * 认识这四个非 `HitSampleName` 的逻辑名，本票验收清单没有一条要求"循环音也能被谱面自带素材
   * 覆盖"，为了不把 `sampleResolution.ts` 的候选名规则搞成两套平行分支，这里选择先只接皮肤。
   *
   * 返回的 handle 只暴露 `setPosition`/`stop`；解析不到时返回 `null`，调用方按"没有这段循环音"
   * 处理（不抛错）。
   */
  playLoop(
    bank: SampleBankName,
    kind: 'sliderslide' | 'slidertick' | 'spinnerspin' | 'spinnerbonus',
    opts?: { position?: number; volumePercent?: number },
  ): LoopHandle | null {
    if (this.#suppressed) return null
    const logicalName = kind === 'spinnerspin' || kind === 'spinnerbonus' ? kind : `${bank}-${kind}`
    const url = this.#skin.getSampleUrl(logicalName)
    if (!url) return null
    const resolved: Resolved = { key: url, decode: () => this.#cachedDecode(url, () => this.#decodeDataUri(url)) }

    const volume = effectiveSampleVolume(opts?.volumePercent ?? 100)
    let stopped = false
    let panner: StereoPannerNode | null = null
    let source: AudioBufferSourceNode | null = null

    void resolved.decode().then((buffer) => {
      if (!buffer || stopped) return
      const ctx = this.#audio.context
      source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      const gain = ctx.createGain()
      gain.gain.value = volume
      panner = ctx.createStereoPanner()
      panner.pan.value = panFor(opts?.position ?? 0.5, this.#panLevel)
      source.connect(gain)
      gain.connect(panner)
      panner.connect(this.#audio.effectGain)
      source.start()
    })

    return {
      setPosition: (position: number) => {
        if (panner) panner.pan.value = panFor(position, this.#panLevel)
      },
      stop: () => {
        stopped = true
        if (source) {
          try {
            source.stop()
          } catch {
            // 已经自然结束/已经 stop 过——不是错误。
          }
        }
      },
    }
  }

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
    if (this.#archive && this.#useBeatmapSamples) {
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
    const candidates = buildSkinCandidateNames(sample, this.#mode ?? 'osu')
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

  #playOneShot(resolved: Resolved, volume: number, pan: number): void {
    void resolved.decode().then((buffer) => {
      if (!buffer || this.#suppressed) return
      this.#startOneShotSource(buffer, volume, pan, resolved.key)
    })
  }

  #startOneShotSource(buffer: AudioBuffer, volume: number, pan: number, key?: string): void {
    const ctx = this.#audio.context
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = volume
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    source.connect(gain)
    gain.connect(panner)
    panner.connect(this.#audio.effectGain)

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

  #startRoundRobin(buffer: AudioBuffer, volume: number, pan: number): void {
    const ctx = this.#audio.context
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = volume
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    source.connect(gain)
    gain.connect(panner)
    panner.connect(this.#audio.effectGain)

    const slotIndex = this.#whiffCursor
    this.#whiffCursor = (this.#whiffCursor + 1) % this.#whiffSlots.length

    const occupant = this.#whiffSlots[slotIndex]
    if (occupant) stopQuietly(occupant.source)

    const entry: ActiveSource = { source, startedAt: ctx.currentTime }
    this.#whiffSlots[slotIndex] = entry
    source.onended = () => {
      if (this.#whiffSlots[slotIndex] === entry) this.#whiffSlots[slotIndex] = null
    }
    source.start()
  }

  #stopAllActive(): void {
    for (const bucket of this.#activeByKey.values()) for (const entry of bucket) stopQuietly(entry.source)
    this.#activeByKey.clear()
    for (let i = 0; i < this.#whiffSlots.length; i++) {
      const entry = this.#whiffSlots[i]
      if (entry) stopQuietly(entry.source)
      this.#whiffSlots[i] = null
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

function extractSamplesFromHitObject(hitObject: unknown): HitSample[] | null {
  if (!hitObject || typeof hitObject !== 'object') return null
  const withSamples = hitObject as { samples?: unknown }
  return Array.isArray(withSamples.samples) ? (withSamples.samples as HitSample[]) : null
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
