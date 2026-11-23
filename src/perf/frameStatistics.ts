// 帧统计（Ctrl+F11）的采样与统计：纯逻辑，不碰 DOM，时钟与堆读数都是注入的（`node --test` 里用假时钟）。
//
// 官方出处（`osu.Framework`，`pinned-framework-2026.629.0`）：
//   · 三态循环：`Game.cs:423-437`（None → Minimal → Full → None）。
//   · 单帧柱：`Graphics/Performance/FrameStatisticsDisplay.cs`，量程 `visible_ms_range = 20`（scale = HEIGHT / 20，即 5 px/ms），
//     超过瞄准时间的区段用全亮度、以内的乘 0.8（`addArea` 的 `acceptableRange`），GC 标记是 3×3 的方块（`GCBox`）。
//   · 数字读数：`Graphics/Performance/FrameTimeDisplay.cs`，`{fps}fps ({平均耗时}ms ±{抖动}ms)`，10 Hz 刷新。
//
// 本仓的约定（见票 333 的 brief）：
//   · 分段按浏览器主线程一帧实际做的事划分：判定推进（judgement）、Pixi 渲染调用（pixi，CPU 侧：调用本身的耗时，不含 GPU 执行）、
//     帧内其余（rest）、HUD/DOM（hud）。HUD/DOM 是游玩屏帧循环结束之后、Svelte 微任务里的 DOM 刷新，由 microtask 收尾量得，
//     不强制同步刷新（不改产品时序）。
//   · 刷新周期只从 rAF 回调的时间戳推：相邻差取低分位（p10）。浏览器不给真实刷新率，这个数是推出来的；持续低帧率时 p10 会跟着降
//     （半帧率时周期翻倍），周期线与掉帧判定随之变松，要和帧率读数对照着看（见 `RefreshPeriodEstimator`）。
//   · 掉帧（本仓的，不是官方项）：一帧的时长 = 它的 rAF 时间戳到下一帧 rAF 时间戳的间隔，记在它自己身上。所以脚本慢的那一帧，
//     掉帧柱和脚本栈同列；渲染慢的那一帧，掉帧柱露在低矮的脚本栈之上。时长超过 1.5 倍周期是掉帧；超过 DROP_BREAK_MS 是断开
//     （切后台、调试器暂停），两边都不计。
//   · 关闭时零开销：`enabled` 为假时 `begin` / `checkpoint` / `seal` 第一行就返回，不读时钟、不记帧。开着时每帧不分配对象：
//     收尾的 microtask 是建一次的函数，帧写进预先分配的列。叠层的脚本侧成本由记录器各入口与浮层回调一起量（`overlayCostMs`），
//     不含合成与光栅化。

export type FrameStatisticsMode = 'off' | 'minimal' | 'full'

/** Ctrl+F11 的三态循环（官方 `Game.cs:423-437` 同序）。 */
export function nextFrameStatisticsMode(mode: FrameStatisticsMode): FrameStatisticsMode {
  if (mode === 'off') return 'minimal'
  if (mode === 'minimal') return 'full'
  return 'off'
}

/** 四段（毫秒）。可变，供记录器直接写进记录，不分配。 */
export interface MutableFrameSegments {
  totalMs: number
  judgementMs: number
  pixiMs: number
  restMs: number
  hudMs: number
}

/** 检查点相减得到四段，写进 `out`；四段加起来正好是总耗时。 */
export function segmentInto(out: MutableFrameSegments, begin: number, judgement: number, pixi: number, loopEnd: number, flush: number): void {
  out.totalMs = flush - begin
  out.judgementMs = judgement - begin
  out.pixiMs = pixi - judgement
  out.restMs = loopEnd - pixi
  out.hudMs = flush - loopEnd
}

const INTERVAL_WINDOW = 120
/** 相邻 rAF 间隔低于此值视为重复或乱序的时间戳，不计。 */
const MIN_INTERVAL_MS = 1
/** 高于此值视为停顿（切后台、加载、断开的循环），不计入刷新周期的窗口。 */
const MAX_INTERVAL_MS = 250
const MIN_PERIOD_SAMPLES = 8
/** 低分位：丢帧的两倍间隔落在高侧，取 p10 就不会被它们抬高。 */
const PERIOD_PERCENTILE = 10

/** 掉帧：一帧的时长超过刷新周期的这个倍数。 */
export const DROP_FACTOR = 1.5
/** 断开：一帧的时长超过这么多毫秒（切后台、调试器暂停）不算掉帧，也不进掉帧占比的分母。 */
export const DROP_BREAK_MS = 1000

/** 一帧的时长能不能进掉帧占比的分母：有限的正数，且不是断开。 */
export function isCountedInterval(intervalMs: number): boolean {
  return intervalMs > 0 && intervalMs <= DROP_BREAK_MS
}

/** 一帧是不是掉帧：时长进分母，且超过 1.5 倍刷新周期。没有周期时为假。 */
export function isDroppedFrame(intervalMs: number, periodMs: number | null): boolean {
  return periodMs !== null && isCountedInterval(intervalMs) && intervalMs > DROP_FACTOR * periodMs
}

/** 最近秩法（nearest-rank）的分位数。`sorted` 必须是升序，只看前 `n` 个（默认全部）；n 为 0 时返回 NaN。 */
export function percentile(sorted: ArrayLike<number>, p: number, n: number = sorted.length): number {
  if (n === 0) return Number.NaN
  const rank = Math.min(n, Math.max(1, Math.ceil((p / 100) * n)))
  return sorted[rank - 1]!
}

/**
 * 由 rAF 时间戳估计刷新周期（ms）、帧率与抖动。窗口是最近 120 个有效间隔（1..250 ms）。
 *
 * 限制（写在这里，报告里也要说）：浏览器不给真实刷新率。持续低帧率时（比如 60 Hz 的屏上只出 30 帧），相邻间隔都是两个周期，
 * p10 就是那个低帧率的周期：周期线跟着升高，掉帧判定（1.5 倍）跟着松，掉帧占比会读低。这种时候以帧率读数为准。
 */
export class RefreshPeriodEstimator {
  private readonly buf: Float64Array
  private readonly sortBuf: Float64Array
  private head = 0
  private size = 0
  private lastRafMs: number | null = null

  constructor(windowSize = INTERVAL_WINDOW) {
    this.buf = new Float64Array(windowSize)
    this.sortBuf = new Float64Array(windowSize)
  }

  /**
   * 一次 rAF 回调收到的时间戳（回调的第一个参数，同一帧里所有回调共用这个值）。
   * 返回它与上一次时间戳的差（ms），没有上一次时为 NaN；只有 1..250 ms 之间的差进窗口。
   */
  push(rafTimeMs: number): number {
    const prev = this.lastRafMs
    this.lastRafMs = rafTimeMs
    if (prev === null) return Number.NaN
    const dt = rafTimeMs - prev
    if (dt >= MIN_INTERVAL_MS && dt <= MAX_INTERVAL_MS) {
      this.buf[this.head] = dt
      this.head = (this.head + 1) % this.buf.length
      if (this.size < this.buf.length) this.size++
    }
    return dt
  }

  /** 当前刷新周期（ms）：窗口内相邻间隔的 p10。样本不足（< 8）时为 null，此时不画周期线。 */
  periodMs(): number | null {
    if (this.size < MIN_PERIOD_SAMPLES) return null
    // 排序用的是预先分配的副本：窗口之外的位置填 Infinity，有效的间隔排在前面。不分配。
    this.sortBuf.set(this.buf)
    this.sortBuf.fill(Number.POSITIVE_INFINITY, this.size)
    this.sortBuf.sort()
    return percentile(this.sortBuf, PERIOD_PERCENTILE, this.size)
  }

  /** 窗口内间隔的平均值（ms），即官方 FrameTimeDisplay 的 `rollingElapsed`（帧与帧之间的耗时）。没有样本时为 null。 */
  meanIntervalMs(): number | null {
    if (this.size === 0) return null
    let sum = 0
    for (let i = 0; i < this.size; i++) sum += this.buf[i]!
    return sum / this.size
  }

  /** 帧率：平均间隔的倒数（与官方 FrameTimeDisplay 的 fps 同口径，约最近 120 帧）。 */
  fps(): number | null {
    const mean = this.meanIntervalMs()
    return mean === null ? null : 1000 / mean
  }

  /** 抖动（ms）：窗口内间隔的总体标准差，与官方 `FramedClock.Jitter`（sqrt(variance)）同口径。样本不足时为 null。 */
  jitterMs(): number | null {
    if (this.size < MIN_PERIOD_SAMPLES) return null
    const mean = this.meanIntervalMs()!
    let variance = 0
    for (let i = 0; i < this.size; i++) {
      const d = this.buf[i]! - mean
      variance += d * d
    }
    return Math.sqrt(variance / this.size)
  }

  /** 清空窗口与上一次的时间戳（关闭、重新打开时用）：窗口里的间隔全部丢弃。 */
  clear(): void {
    this.head = 0
    this.size = 0
    this.lastRafMs = null
  }
}

/** 一帧的记录（可变形式，供记录器与环形缓冲直接读写，不分配）。 */
export interface MutableFrameRecord extends MutableFrameSegments {
  /** 这一帧的 rAF 时间戳。同一帧的所有回调共用它，测试用它精确找到注入回调所在的那一帧。 */
  frameMs: number
  /** 收尾的时刻（Svelte 的 DOM 刷新之后）。 */
  atMs: number
  /** 这一帧的时长：它的 rAF 时间戳到下一帧的时间戳。要等下一帧开始才知道，所以记录比收尾晚一帧进环。 */
  intervalMs: number
  /** 近似 GC：这一帧收尾时堆读数比上一次回落超过阈值（仅 Chromium 等能读到 `performance.memory` 的环境）。 */
  gc: boolean
}

export type FrameRecord = Readonly<MutableFrameRecord>

export function newFrameRecord(): MutableFrameRecord {
  return { frameMs: 0, atMs: 0, totalMs: 0, judgementMs: 0, pixiMs: 0, restMs: 0, hudMs: 0, intervalMs: Number.NaN, gc: false }
}

/** 预先分配的环形缓冲（按列存）。写入与 `readInto` 都不分配对象；`at` 才建一个对象（给测试与钩子用）。 */
export class FrameRing {
  readonly capacity: number
  private readonly frameMs: Float64Array
  private readonly atMs: Float64Array
  private readonly totalMs: Float64Array
  private readonly judgementMs: Float64Array
  private readonly pixiMs: Float64Array
  private readonly restMs: Float64Array
  private readonly hudMs: Float64Array
  private readonly intervalMs: Float64Array
  private readonly gc: Uint8Array
  private head = 0
  private filled = 0
  private pushed = 0

  constructor(capacity: number) {
    this.capacity = capacity
    this.frameMs = new Float64Array(capacity)
    this.atMs = new Float64Array(capacity)
    this.totalMs = new Float64Array(capacity)
    this.judgementMs = new Float64Array(capacity)
    this.pixiMs = new Float64Array(capacity)
    this.restMs = new Float64Array(capacity)
    this.hudMs = new Float64Array(capacity)
    this.intervalMs = new Float64Array(capacity)
    this.gc = new Uint8Array(capacity)
  }

  /** 当前保存的帧数（≤ 容量）。 */
  get length(): number {
    return this.filled
  }

  /** 从开始到现在一共写过多少帧（单调递增，清空之后也不回落）。 */
  get written(): number {
    return this.pushed
  }

  /** 清掉内容（容量不变）。`written` 不回落：画布记下的游标仍然有效。 */
  clear(): void {
    this.head = 0
    this.filled = 0
  }

  push(r: FrameRecord): void {
    const i = this.head
    this.frameMs[i] = r.frameMs
    this.atMs[i] = r.atMs
    this.totalMs[i] = r.totalMs
    this.judgementMs[i] = r.judgementMs
    this.pixiMs[i] = r.pixiMs
    this.restMs[i] = r.restMs
    this.hudMs[i] = r.hudMs
    this.intervalMs[i] = r.intervalMs
    this.gc[i] = r.gc ? 1 : 0
    this.head = (i + 1) % this.capacity
    if (this.filled < this.capacity) this.filled++
    this.pushed++
  }

  /** 第 `age` 帧（0 为最新）读进 `out`。`age` 必须小于 `length`。 */
  readInto(age: number, out: MutableFrameRecord): void {
    const i = (((this.head - 1 - age) % this.capacity) + this.capacity) % this.capacity
    out.frameMs = this.frameMs[i]!
    out.atMs = this.atMs[i]!
    out.totalMs = this.totalMs[i]!
    out.judgementMs = this.judgementMs[i]!
    out.pixiMs = this.pixiMs[i]!
    out.restMs = this.restMs[i]!
    out.hudMs = this.hudMs[i]!
    out.intervalMs = this.intervalMs[i]!
    out.gc = this.gc[i] === 1
  }

  /** 第 `age` 帧（0 为最新）。每次建一个对象，热路径用 `readInto`。 */
  at(age: number): FrameRecord {
    const out = newFrameRecord()
    this.readInto(age, out)
    return out
  }
}

/** 注入的时钟与堆读数。生产环境是 `performance.now()` 与 `performance.memory`，测试里是假的。 */
export interface FrameStatisticsClock {
  now(): number
  /** 读不到堆（非 Chromium）时返回 null。 */
  heapBytes(): number | null
}

export interface FrameStatisticsOptions {
  /** 环形缓冲的帧数。默认 1024（144 Hz 下约 7 秒）。 */
  readonly capacity?: number
  /** 堆读数回落超过这么多字节，记为一次近似 GC。默认 256 KiB。 */
  readonly gcDropBytes?: number
  /** 两次读堆之间至少间隔多少毫秒（读堆不要每帧做）。默认 100。 */
  readonly heapSampleIntervalMs?: number
}

export type FrameCheckpointName = 'judgement' | 'pixi'

const DEFAULT_CAPACITY = 1024
const DEFAULT_GC_DROP_BYTES = 256 * 1024
const DEFAULT_HEAP_SAMPLE_INTERVAL_MS = 100

/**
 * 帧统计的记录器。游玩屏的帧循环调用：`begin(rafTime)` → `checkpoint('judgement')` → `checkpoint('pixi')` → `seal()`。
 * `seal()` 记下循环结束的时刻，并在 microtask 里收尾（此时 Svelte 本帧的 DOM 刷新已经跑完）。收尾的帧先放在待定位置，
 * 等下一帧的 `begin` 带来它的时长，才写进环形缓冲。
 *
 * 不变量：
 *   · 关闭（`enabled` 为假）时四个入口都第一行返回，时钟与堆都不被读。
 *   · 开关真正切换时清空：窗口、环、待定的帧、堆读数的基线、开销统计。Minimal 与 Full 之间切换（true → true）不清空。
 *   · 一帧只有 `begin` 到 `finish` 之间是打开的；同一帧未收尾又来了 `begin`（异常路径）就丢弃未收尾的那一帧。
 */
export class FrameStatisticsRecorder {
  private readonly clock: FrameStatisticsClock
  private readonly gcDropBytes: number
  private readonly heapSampleIntervalMs: number
  private readonly frames: FrameRing
  private readonly refreshEstimator = new RefreshPeriodEstimator()
  /** 收尾了、还在等下一帧带来时长的那一帧。 */
  private readonly pending: MutableFrameRecord = newFrameRecord()
  /** 收尾用的 microtask：建一次，每帧 `seal` 排的都是它。 */
  private readonly finishTask: () => void
  private isEnabled = false
  private isOpen = false
  private hasPending = false
  private tBegin = 0
  private tFrameMs = 0
  private tJudgement = 0
  private tPixi = 0
  private tLoopEnd = 0
  private lastHeapAtMs = Number.NEGATIVE_INFINITY
  private lastHeapBytes: number | null = null
  private heapSupported: boolean | null = null
  private costSumMs = 0
  private costTicks = 0

  constructor(clock: FrameStatisticsClock, options: FrameStatisticsOptions = {}) {
    this.clock = clock
    this.gcDropBytes = options.gcDropBytes ?? DEFAULT_GC_DROP_BYTES
    this.heapSampleIntervalMs = options.heapSampleIntervalMs ?? DEFAULT_HEAP_SAMPLE_INTERVAL_MS
    this.frames = new FrameRing(options.capacity ?? DEFAULT_CAPACITY)
    this.finishTask = () => this.finish()
  }

  get enabled(): boolean {
    return this.isEnabled
  }

  /** 开关。真正切换时清空；同一个值再设一次什么也不做（Minimal ↔ Full 不走这里的清空）。 */
  set enabled(value: boolean) {
    if (value === this.isEnabled) return
    this.isEnabled = value
    this.isOpen = false
    this.hasPending = false
    this.refreshEstimator.clear()
    this.frames.clear()
    this.lastHeapAtMs = Number.NEGATIVE_INFINITY
    this.lastHeapBytes = null
    this.costSumMs = 0
    this.costTicks = 0
  }

  /** 是否有一帧正打开着（`begin` 之后、收尾之前）。 */
  get open(): boolean {
    return this.isOpen
  }

  get ring(): FrameRing {
    return this.frames
  }

  get refresh(): RefreshPeriodEstimator {
    return this.refreshEstimator
  }

  /** 读到过堆读数才为真；没读到过（非 Chromium）时界面上不显示 GC 一项。 */
  get gcAvailable(): boolean {
    return this.heapSupported === true
  }

  /**
   * 开始一帧。`rafTimeMs` 是这一帧 rAF 回调的时间戳：它既结束上一帧的时长（上一帧的时长 = 这个时间戳 − 上一帧的），
   * 也是本帧的时间戳。返回是否真的开了一帧。
   */
  begin(rafTimeMs: number): boolean {
    if (!this.isEnabled) return false
    const t = this.clock.now()
    const dt = this.refreshEstimator.push(rafTimeMs)
    if (this.hasPending) {
      this.pending.intervalMs = dt
      this.frames.push(this.pending)
      this.hasPending = false
    }
    this.tFrameMs = rafTimeMs
    this.tBegin = t
    this.isOpen = true
    this.costSumMs += this.clock.now() - t
    return true
  }

  checkpoint(name: FrameCheckpointName): void {
    if (!this.isOpen) return
    const t = this.clock.now()
    if (name === 'judgement') this.tJudgement = t
    else this.tPixi = t
    this.costSumMs += this.clock.now() - t
  }

  /** 循环结束：记下循环结束的时刻，收尾排到 microtask 里（排在本帧的 Svelte DOM 刷新之后）。 */
  seal(): void {
    if (!this.isOpen) return
    const t = this.clock.now()
    this.tLoopEnd = t
    queueMicrotask(this.finishTask)
    this.costSumMs += this.clock.now() - t
  }

  /** 收尾：算四段与 GC 标记，放进待定位置。没有打开的帧时什么也不做。 */
  finish(): void {
    if (!this.isOpen) return
    const t = this.clock.now()
    this.isOpen = false
    const p = this.pending
    p.frameMs = this.tFrameMs
    p.atMs = t
    segmentInto(p, this.tBegin, this.tJudgement, this.tPixi, this.tLoopEnd, t)
    p.gc = this.sampleGc(t)
    this.hasPending = true
    this.costSumMs += this.clock.now() - t
  }

  /** 叠层的一次回调耗时（ms）：浮层的 tick 上报。 */
  noteOverlayTick(ms: number): void {
    this.costSumMs += ms
    this.costTicks++
  }

  /**
   * 叠层每次回调的脚本侧平均耗时（ms）：浮层的回调，加上记录器各入口（含收尾里的堆读数）的耗时，除以回调次数。
   * 不含合成与光栅化（那些在浏览器的合成线程与 GPU 上，JS 量不到）。
   */
  overlayCostMs(): number {
    return this.costTicks === 0 ? 0 : this.costSumMs / this.costTicks
  }

  private sampleGc(nowMs: number): boolean {
    if (this.heapSupported === false) return false
    if (nowMs - this.lastHeapAtMs < this.heapSampleIntervalMs) return false
    this.lastHeapAtMs = nowMs
    // 每次都重新取 `performance.memory`：它的读数会变，缓存的引用读出来是死的。
    const bytes = this.clock.heapBytes()
    if (bytes === null) {
      this.heapSupported = false
      this.lastHeapBytes = null
      return false
    }
    this.heapSupported = true
    const prev = this.lastHeapBytes
    this.lastHeapBytes = bytes
    return prev !== null && prev - bytes >= this.gcDropBytes
  }
}

export interface FrameSummary {
  readonly count: number
  readonly p50Ms: number
  readonly p95Ms: number
  readonly p99Ms: number
  readonly averageMs: number
  /** 脚本超周期占比：脚本耗时（判定到收尾）超过刷新周期的帧，占窗口内帧数的比例；没有周期时为 null。 */
  readonly scriptOverPeriodRatio: number | null
  /** 进掉帧分母的帧数（时长有限，且不是断开）。 */
  readonly intervalCount: number
  /** 掉帧的帧数（时长超过 1.5 倍刷新周期）。 */
  readonly droppedCount: number
  /** 掉帧占比（rAF 时长口径）：掉帧帧数 / 进分母的帧数；没有周期或没有可计的帧时为 null。 */
  readonly droppedRatio: number | null
}

/**
 * 窗口统计：从最新帧往回取 `windowMs` 之内的帧。排序用的缓冲预先分配，统计过程不分配帧对象
 * （只分配返回的统计对象，它只在 250 ms 的文字刷新与钩子读取时才会被建）。
 */
export class WindowSummarizer {
  private readonly totals: Float64Array
  private readonly rec: MutableFrameRecord = newFrameRecord()

  constructor(capacity: number) {
    this.totals = new Float64Array(capacity)
  }

  summarize(ring: FrameRing, windowMs: number, periodMs: number | null): FrameSummary {
    if (ring.length === 0) return summaryOfNothing()
    ring.readInto(0, this.rec)
    const newest = this.rec.atMs
    const cap = this.totals.length
    let n = 0
    let sum = 0
    let scriptOver = 0
    let intervalCount = 0
    let dropped = 0
    for (let age = 0; age < ring.length && n < cap; age++) {
      ring.readInto(age, this.rec)
      if (newest - this.rec.atMs > windowMs) break
      const total = this.rec.totalMs
      this.totals[n++] = total
      sum += total
      if (periodMs !== null && total > periodMs) scriptOver++
      if (isCountedInterval(this.rec.intervalMs)) {
        intervalCount++
        if (isDroppedFrame(this.rec.intervalMs, periodMs)) dropped++
      }
    }
    if (n === 0) return summaryOfNothing()
    // 原地排序：窗口之外的位置填 Infinity，前 n 个就是升序的。
    this.totals.fill(Number.POSITIVE_INFINITY, n)
    this.totals.sort()
    return {
      count: n,
      p50Ms: percentile(this.totals, 50, n),
      p95Ms: percentile(this.totals, 95, n),
      p99Ms: percentile(this.totals, 99, n),
      averageMs: sum / n,
      scriptOverPeriodRatio: periodMs === null ? null : scriptOver / n,
      intervalCount,
      droppedCount: dropped,
      droppedRatio: periodMs === null || intervalCount === 0 ? null : dropped / intervalCount,
    }
  }
}

function summaryOfNothing(): FrameSummary {
  return {
    count: 0,
    p50Ms: Number.NaN,
    p95Ms: Number.NaN,
    p99Ms: Number.NaN,
    averageMs: Number.NaN,
    scriptOverPeriodRatio: null,
    intervalCount: 0,
    droppedCount: 0,
    droppedRatio: null,
  }
}
