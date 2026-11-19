// 43i：选歌页「跟随当前 mods 的星级」——标题楔形与轮播行的**同一份**跟随器。
//
// 官方出处（固定 `pinned-b11b274d`）：
//   - `osu.Game/Beatmaps/BeatmapDifficultyCache.cs`（下称 BDC）：
//     - `:34` 缓存只在本次会话内有效（`MemoryCachingComponent`，不落盘）；
//     - `:132-151` `GetBindableDifficulty`：初值取 `beatmapInfo.StarRating`（导入时存下的无 mod
//       星级）当**近似值**，不是 0；
//     - `:166-196` `GetDifficultyAsync`：`computationDelay` 只在"没有缓存命中"时才是真的延迟
//       （`MemoryCachingComponent.GetAsync` 先查缓存，命中就直接返回，不经过延迟）；
//     - `:209-243` `updateTrackedBindables`：ruleset / mods 一变，取消**所有**跟随方的在途更新，
//       然后按新的 ruleset/mods 对每一个跟随方重新发起请求；
//     - `:270` 被取消的结果永不写回（`if (!linkedCancellationTokenSource.IsCancellationRequested)`）；
//     - `:274-275` 计算失败时保留原值（`if (starDifficulty != null)` 才赋值）；
//     - `:196`+`:309` 失败不进缓存（`CacheNullValues => false`）；
//     - `:371-401` 缓存键 = 难度身份 + 模式 + **按缩写排序**的 mods（`OrderBy(m => m.Acronym)`）。
//   - `osu.Game/Screens/Select/SongSelect.cs:76`：`DIFFICULTY_CALCULATION_DEBOUNCE = 150`。
//   - `osu.Game/Screens/Select/PanelBeatmap.cs:245`、`PanelBeatmapStandalone.cs:269`：轮播行向缓存
//     要bindable，`Item.IsVisible != true` 时取消（`:267-272` 的 `Update`）——**这正是"行离开可见
//     范围就取消"的出处**；`:233-238` 面板被回收（`FreeAfterUse`）时同样取消。
//   - `osu.Game/Screens/Select/BeatmapTitleWedge.DifficultyDisplay.cs:236-258`：楔形每次 `updateDisplay`
//     先取消上一个 `cancellationSource`，再对当前难度要一个 bindable。
//
// 与官方的两处**有意差异**（都写在这里，不留口头约定）：
//   1. 官方 `BDC` 有一个 `ModSettingChangeTracker` + 100 ms 防抖（`:90-97`），因为 mod 有**可编辑
//      设置**（rate mod 的 `speed_change`）。22i 起本仓也有了：设置值经 `setMods(mods, settings)` 进来，设置变了与 mods 变了走同一条
//      「取消在途、重新请求」，请求本身已经有 150 ms 的延迟（下面第 2 条之外的 `debounceMs`），所以不另加一层 100 ms。
//   2. 官方把计算放进 `ThreadedTaskScheduler(1, …)`（`:35`，`updateScheduler`），每次请求都入队。
//      **在线的旧 job 无法中止**，而 `BeatmapDifficultyCache.DifficultyCacheLookup` 的排队是 FIFO——
//      快速连切 mods 时，排在队首、已经被取消的旧 job 仍然会先跑完，把当前请求推后。本模块因此
//      显式实现"**取消 = 从队列里摘掉，还没开始就永不开始**"：见 `Scheduler` 的文档与
//      `droppedQueuedCount`（同一份语义，但可测量）。

import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import { floorToDecimalDigits } from '../scoring/formatUtils.ts'
import { ignoreReportedStorageFailure } from '../storage/kvStore.ts'
import { serializeSelectedModSettings, type SelectedModSettings } from '../mods/modSettings.ts'

/** 官方 `SongSelect.DIFFICULTY_CALCULATION_DEBOUNCE`（`SongSelect.cs:76`）。 */
export const DIFFICULTY_CALCULATION_DEBOUNCE_MS = 150

/**
 * `S` 是「交给 `calculate` 的那个难度」：过渡屏手里已经有整份谱面（`Beatmap`）；选歌页交的是归档里的难度引用
 * （`songSelectRawBeatmap.ts` 的 `ArchiveDifficultyRef`），谱面只在星级 Worker 里解析（250，官方 `BeatmapDifficultyCache.cs:187-200`）。
 */
export interface StarRatingFollowerOptions<S = Beatmap> {
  /** 算一个难度的星级。测试注入一个可控的假实现。 */
  readonly calculate: (source: S, mode: RulesetId, mods: readonly string[], settings: SelectedModSettings | undefined) => Promise<number>
  /** 取一个难度交给 `calculate` 的东西；取不到（集合已不在、归档缺失）返回 null。`contentHash` 是"重新导入就会变"的内容身份。 */
  readonly loadBeatmap: (contentHash: string, difficultyFilename: string) => Promise<S | null>
  /** 延迟（毫秒）。默认 150；测试用假时钟把它归零，让用例确定性。 */
  readonly debounceMs?: number
  /** 时钟——只需要有界延迟。默认 `setTimeout`/`clearTimeout`。 */
  readonly schedule?: (callback: () => void, delayMs: number) => unknown
  readonly cancelScheduled?: (handle: unknown) => void
  /** 同时最多几条计算在飞。默认 1：worker 侧本来就是一次一条，主线程回退路径（Node / 无 Worker
   *  环境）也不会因为"十几行一起算"把一次事件循环阻塞十几倍。 */
  readonly maxConcurrent?: number
  /** 结果缓存。不传 = 这个跟随器自带一份私有缓存；传全局那一份（`src/shell/beatmapDifficultyCache.ts`）= 与别的屏幕共用（16b S4）。 */
  readonly cache?: StarRatingCache
  /** 变化回调：近似值、新算出的值、以及"失败后仍是旧值"都会走这里。 */
  readonly onChange?: (requesterId: string, value: number) => void
  /** 诊断计数（性能与覆盖用，不参与行为）。 */
  readonly onEvent?: (event: FollowerEvent) => void
}

/** 诊断事件——单测与性能测量都读它。 */
export interface FollowerEvent {
  readonly type: 'cache-hit' | 'cache-miss' | 'started' | 'resolved' | 'failed' | 'superseded' | 'cancelled-queued' | 'cancelled'
  readonly key: string
}

/**
 * 缓存键：难度内容身份 + 模式 + 按缩写排序的 mods（官方 `DifficultyCacheLookup`，BDC `:371-401`：`BeatmapInfo` + `Ruleset` + `OrderedMods`）。
 *
 * 「难度内容身份」= `contentHash`（**整个谱面集**的内容身份）+ `difficultyFilename`（集内哪一个难度）。官方的 `BeatmapInfo` 是**一个难度**，
 * 所以两者缺一不可。16b S4 之前这里只有 `contentHash`，同一集合的几个难度共用一个键：先算完的那个难度的星级会被当成同集合其他难度的缓存命中
 * （实测：同一集合的 a.osu 算出 3、b.osu 的真值 7，b 却拿到 3）。单难度集合看不出来，所以 43i 的端到端没有发现。
 *
 * 原值 → 新值：`${contentHash}|${mode}|${mods}` → `${contentHash}|${difficultyFilename}|${mode}|${mods}`。
 */
export function starRatingCacheKey(contentHash: string, difficultyFilename: string, mode: RulesetId, mods: readonly string[], settings?: SelectedModSettings): string {
  const sorted = [...mods].sort()
  // 22i：非默认的设置值（APIMod 形状，只写非默认值，按缩写排序）接在后面；全默认时键不变。
  const wire = settings === undefined ? {} : serializeSelectedModSettings(mode, sorted, settings)
  const suffix = Object.keys(wire).length === 0 ? '' : `|${JSON.stringify(wire)}`
  return `${contentHash}|${difficultyFilename}|${mode}|${sorted.join(',')}${suffix}`
}

/**
 * 星级结果缓存（官方 `BeatmapDifficultyCache` 的 `MemoryCachingComponent` 那一半，`:36`；会话内有效、不落盘，`:33-35`）。
 *
 * 官方的缓存是 `OsuGameBase` 注册的全局唯一一份（`OsuGameBase.cs:323`），选歌页与 `PlayerLoader` 向同一份要值。本仓的跟随器（下面的
 * `StarRatingFollower`）每个屏幕各建一个——取消、防抖、在飞上限是屏幕自己的事——但结果缓存可以经 `options.cache` 共用：
 * 全局那一份见 `src/shell/beatmapDifficultyCache.ts`。不传时每个跟随器自带一份私有缓存（单测、不需要共享的场合）。
 *
 * 失败 / 取消的结果从不写进来（BDC `:196` `CacheNullValues => false`）；这一条由跟随器保证，缓存本身只存值。
 */
export class StarRatingCache {
  private readonly entries = new Map<string, number>()
  /** 诊断计数：查到值的次数 / 没查到的次数 / 写入次数（= 真正算出并存下的结果数）。 */
  private hitTotal = 0
  private missTotal = 0
  private writeTotal = 0

  get size(): number {
    return this.entries.size
  }

  get hits(): number {
    return this.hitTotal
  }

  get misses(): number {
    return this.missTotal
  }

  get writes(): number {
    return this.writeTotal
  }

  get(key: string): number | undefined {
    const value = this.entries.get(key)
    if (value === undefined) this.missTotal += 1
    else this.hitTotal += 1
    return value
  }

  set(key: string, value: number): void {
    this.entries.set(key, value)
    this.writeTotal += 1
  }

  /** 当前所有键（诊断用；键里只有内容身份、难度文件名、模式、mods 缩写，没有谱面内容）。 */
  keys(): string[] {
    return [...this.entries.keys()]
  }

  /**
   * 作废某个谱面集内容身份下的全部条目（官方 `BeatmapDifficultyCache.Invalidate`，`BeatmapDifficultyCache.cs:101-108`：
   * `base.Invalidate(lookup => lookup.BeatmapInfo.Equals(oldBeatmap))`）。缓存是全局的、活得比选歌页久，删除 / 替换谱面集时要调它，
   * 否则旧内容身份的条目会一直占着内存（键里带内容身份，所以不会被新内容命中，只是白占）。返回删掉的条数。
   */
  forget(contentHash: string): number {
    const prefix = `${contentHash}|`
    let removed = 0
    for (const key of [...this.entries.keys()]) {
      if (!key.startsWith(prefix)) continue
      this.entries.delete(key)
      removed += 1
    }
    return removed
  }
}

interface Requester {
  readonly id: string
  contentHash: string
  difficultyFilename: string
  mode: RulesetId
  /** 当前值——初值是导入时存下的无 mod 星级（近似）。 */
  value: number
  /** 当前这一轮的取消标记。 */
  generation: number
  /** 当前这一轮是否已经在计算（延迟已过、`calculate` 已发出）。 */
  inFlight: boolean
  /** 放弃订阅时用。 */
  active: boolean
}

export class StarRatingFollower<S = Beatmap> {
  private readonly options: Required<Pick<StarRatingFollowerOptions<S>, 'debounceMs'>> & StarRatingFollowerOptions<S>
  /** 会话内结果缓存（BDC `:34`）。失败/取消的结果从不写进来。可以与别的跟随器共用（`options.cache`）。 */
  private readonly cache: StarRatingCache
  private readonly requesters = new Map<string, Requester>()
  private readonly schedule: (callback: () => void, delayMs: number) => unknown
  private readonly cancelScheduled: (handle: unknown) => void

  /** 队列里"还没开始"的待办，按 requester id 一条。取消就是把那条摘掉。 */
  private readonly queued = new Map<string, { readonly generation: number; readonly handle: unknown }>()
  /** 正在计算的那几条的 requester id（见 `maxConcurrent`）。 */
  private readonly running = new Set<string>()
  /** 在飞数量达到上限时，按顺序等待的空闲槽。 */
  private readonly waiting: { readonly requesterId: string; readonly generation: number; readonly key: string }[] = []

  private nextRequesterId = 1
  private generation = 0

  /** 当前 mods。变了就取消一切在途、对所有跟随方重新请求。 */
  private currentMods: readonly string[] = []
  /** 22i：当前 mods 的设置值。 */
  private currentSettings: SelectedModSettings | undefined = undefined

  /** 诊断计数——见文件头第 2 条：这是"取消 = 从队列摘掉"的可测量证据。 */
  readonly droppedQueuedCount = { value: 0 }
  readonly startedCount = { value: 0 }
  readonly cacheHitCount = { value: 0 }

  constructor(options: StarRatingFollowerOptions<S>) {
    this.options = { debounceMs: DIFFICULTY_CALCULATION_DEBOUNCE_MS, ...options }
    this.cache = options.cache ?? new StarRatingCache()
    this.schedule = options.schedule ?? ((callback, delayMs) => setTimeout(callback, delayMs))
    this.cancelScheduled = options.cancelScheduled ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  }

  /** 供测试读取当前会话缓存条数。 */
  get cacheSize(): number {
    return this.cache.size
  }

  /**
   * 注册一个跟随方（楔形或轮播行）。返回它的身份与一个"取消订阅"函数。
   * `initialValue` 是导入时存下的无 mod 星级（近似值，BDC `:134-138`）。
   */
  subscribe(params: {
    readonly contentHash: string
    readonly difficultyFilename: string
    readonly mode: RulesetId
    readonly initialValue: number
  }): { readonly id: string; readonly unsubscribe: () => void } {
    const id = `r${this.nextRequesterId++}`
    const requester: Requester = {
      id,
      contentHash: params.contentHash,
      difficultyFilename: params.difficultyFilename,
      mode: params.mode,
      value: params.initialValue,
      generation: this.generation,
      inFlight: false,
      active: true,
    }
    this.requesters.set(id, requester)
    this.request(requester)
    return { id, unsubscribe: () => this.unsubscribe(id) }
  }

  /** 一个跟随方换了难度身份（虚拟列表复用行 DOM / 楔形换了选中项）：改身份并按新身份重取。 */
  retarget(id: string, params: { readonly contentHash: string; readonly difficultyFilename: string; readonly mode: RulesetId; readonly initialValue: number }): void {
    const requester = this.requesters.get(id)
    if (!requester || !requester.active) return
    requester.contentHash = params.contentHash
    requester.difficultyFilename = params.difficultyFilename
    requester.mode = params.mode
    requester.value = params.initialValue
    requester.inFlight = false
    requester.generation = this.generation
    this.emit('cancelled', starRatingCacheKey(params.contentHash, params.difficultyFilename, params.mode, this.currentMods, this.currentSettings))
    this.request(requester)
  }

  unsubscribe(id: string): void {
    const requester = this.requesters.get(id)
    if (!requester) return
    requester.active = false
    requester.generation = -1
    this.requesters.delete(id)
    const queued = this.queued.get(id)
    if (queued) {
      this.cancelScheduled(queued.handle)
      this.queued.delete(id)
      this.droppedQueuedCount.value += 1
      this.emit('cancelled-queued', starRatingCacheKey(requester.contentHash, requester.difficultyFilename, requester.mode, this.currentMods, this.currentSettings))
    }
  }

  /** 当前值（近似值或已算出的值）。 */
  valueOf(id: string): number | undefined {
    return this.requesters.get(id)?.value
  }

  /** mods 变化：取消一切在途，对**所有**跟随方按新 mods 重新请求（BDC `:209-243`）。 */
  setMods(mods: readonly string[], settings?: SelectedModSettings): void {
    const next = [...mods]
    const sameMods = next.length === this.currentMods.length && next.every((acronym) => this.currentMods.includes(acronym))
    if (sameMods && JSON.stringify(settings ?? {}) === JSON.stringify(this.currentSettings ?? {})) return
    this.currentMods = next
    this.currentSettings = settings
    this.generation += 1

    // 所有还没开始的排队条目直接摘掉（官方是纯 FIFO，被取消的旧 job 仍会先跑完再轮到新的）。
    for (const [, entry] of this.queued) this.cancelScheduled(entry.handle)
    this.droppedQueuedCount.value += this.queued.size + this.waiting.length
    this.queued.clear()
    // 等待空位、已在算的，都按 generation 判定作废——已在算的不能中止（worker 内部无法 abort），
    // 但它的结果回来时会被 `isCurrent` 丢掉。
    this.waiting.length = 0

    for (const requester of this.requesters.values()) {
      if (!requester.active) continue
      requester.generation = this.generation
      requester.inFlight = false
      this.request(requester)
    }
  }

  /** 当前 mods（诊断/测试读）。 */
  get mods(): readonly string[] {
    return this.currentMods
  }

  private request(requester: Requester): void {
    const key = starRatingCacheKey(requester.contentHash, requester.difficultyFilename, requester.mode, this.currentMods, this.currentSettings)
    const cached = this.cache.get(key)
    if (cached !== undefined) {
      // 缓存命中：**没有延迟**，也不算一次计算（BDC `:166-196` 先查缓存）。
      this.cacheHitCount.value += 1
      this.emit('cache-hit', key)
      requester.value = cached
      this.options.onChange?.(requester.id, cached)
      return
    }
    this.emit('cache-miss', key)

    // 一个跟随方同时只有一条待办——重复请求同一个跟随方时把它的旧条目换掉，不排队等待。
    // 这是与官方的有意差异之一（文件头第 2 条）：官方 `ThreadedTaskScheduler(1, …)` 会把每次请求
    // 都入队，快速连切 mods / 快速换选中项时，已被取消的旧 job 仍然会先跑完，把当前请求推后。
    const previous = this.queued.get(requester.id)
    if (previous) {
      this.cancelScheduled(previous.handle)
      this.droppedQueuedCount.value += 1
      this.emit('cancelled-queued', key)
    }

    const generation = requester.generation
    const handle = this.schedule(() => {
      this.queued.delete(requester.id)
      this.run(requester.id, generation, key).catch(ignoreReportedStorageFailure)
    }, this.options.debounceMs)
    this.queued.set(requester.id, { generation, handle })
  }

  private async run(requesterId: string, generation: number, key: string): Promise<void> {
    if (!this.isCurrent(requesterId, generation)) {
      this.emit('superseded', key)
      return
    }
    if (this.running.size >= (this.options.maxConcurrent ?? 1)) {
      // 在飞已满：进等待槽。**不预占延迟**——轮到时再读归档，避免为一个还要排很久的请求先做一次
      // 昂贵且可能白做的读取。等待槽里的条目在 `setMods`/`unsubscribe` 时被判定作废。
      this.waiting.push({ requesterId, generation, key })
      return
    }
    await this.perform(requesterId, generation, key)
  }

  private async perform(requesterId: string, generation: number, key: string): Promise<void> {
    const requester = this.requesters.get(requesterId)!
    this.running.add(requesterId)
    requester.inFlight = true
    this.startedCount.value += 1
    this.emit('started', key)

    let value: number
    try {
      const source = await this.options.loadBeatmap(requester.contentHash, requester.difficultyFilename)
      if (!source) throw new Error('Missing local archive')
      // 读归档是个异步点，期间可能已经被取代——在**发出**计算前再判一次，让被取代的工作根本不进入
      // 计算器（读归档已经花的代价收不回来，但昂贵的计算这一步不再浪费）。
      if (!this.isCurrent(requesterId, generation)) {
        this.emit('superseded', key)
        return
      }
      value = await this.options.calculate(source, requester.mode, this.currentMods, this.currentSettings)
    } catch {
      // 失败：保留原值、不写缓存（BDC `:274-275`、`:196`）。消费方看不到异常。
      this.emit('failed', key)
      return
    } finally {
      this.running.delete(requesterId)
      this.pump()
    }

    // 被取消 / 被更新的请求取代 ⇒ 结果**永不**写回（BDC `:270`）。
    if (!this.isCurrent(requesterId, generation)) {
      this.emit('superseded', key)
      return
    }
    const stillCurrent = this.requesters.get(requesterId)!
    this.cache.set(key, value)
    stillCurrent.value = value
    stillCurrent.inFlight = false
    this.emit('resolved', key)
    this.options.onChange?.(requesterId, value)
  }

  /** 腾出的空位交给等待队列里最靠前、且仍然当前的那一条。 */
  private pump(): void {
    while (this.running.size < (this.options.maxConcurrent ?? 1) && this.waiting.length > 0) {
      const next = this.waiting.shift()!
      if (!this.isCurrent(next.requesterId, next.generation)) {
        this.emit('superseded', next.key)
        continue
      }
      this.perform(next.requesterId, next.generation, next.key).catch(ignoreReportedStorageFailure)
      return
    }
  }

  private isCurrent(requesterId: string, generation: number): boolean {
    const requester = this.requesters.get(requesterId)
    return requester !== undefined && requester.active && requester.generation === generation
  }

  private emit(type: FollowerEvent['type'], key: string): void {
    this.options.onEvent?.({ type, key })
  }
}

/** 官方 `FormatUtils.FormatStarRating`（`osu.Game/Utils/FormatUtils.cs:46-53`）：
 *  `starRating.FloorToDecimalDigits(2).ToLocalisableString("0.00")`。先用官方的 `FloorToDecimalDigits`
 *  （即 `floorToDecimalDigits(stars, 2)`，`FormatUtils.cs:16-20` 的 `Math.Floor(value * 100) / 100`）
 *  向下取整到两位，再固定两位小数显示——不是四舍五入；理由是官方那段注释原话（6.9999★ 不该显示成 7.00★，
 *  星级奖牌按整数硬切）。**不加任何容差**：官方的浮点尾巴照原样保留，同一个 double 与官方逐位同显示。
 *  例：`4.35 * 100` 在双精度里是 434.99999999999994，官方得 434，所以 4.35★ 显示 `4.34`；`1.13` 同理显示 `1.12`。
 *  （ticket 43t：旧版带 `1e-9` 容差，会把这些值显示成 4.35 / 1.13，与官方不一致。） */
export function formatStarRating(stars: number): string {
  if (stars < 0) return '-'
  return floorToDecimalDigits(stars, 2).toFixed(2)
}
