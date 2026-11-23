// 帧统计（Ctrl+F11）的采样与统计：纯逻辑，不碰 DOM，时钟与堆读数都是注入的（`node --test` 里用假时钟）。
//
// 官方出处（`osu.Framework`，`pinned-framework-2026.629.0`）：
//   · 三态循环：`Game.cs:423-437`（None → Minimal → Full → None）。
//   · 单帧柱：`Graphics/Performance/FrameStatisticsDisplay.cs`，量程 `visible_ms_range = 20`（scale = HEIGHT / 20，即 5 px/ms），
//     超过瞄准时间的区段用全亮度、以内的乘 0.8（`addArea` 的 `acceptableRange`），GC 标记是 3×3 的方块（`GCBox`）。
//   · 数字读数：`Graphics/Performance/FrameTimeDisplay.cs`，`{fps}fps ({平均耗时}ms ±{抖动}ms)`，10 Hz 刷新。
//
// 本仓的约定（见票 333 的 brief）：
//   · 分段按浏览器主线程一帧实际做的事划分：判定推进（judgement）、Pixi 绘制提交（pixi）、帧内其余（rest）、HUD/DOM（hud）。
//     HUD/DOM 是游玩屏帧循环结束之后、Svelte 微任务里的 DOM 刷新，由 microtask 收尾量得，不强制同步刷新（不改产品时序）。
//   · 刷新周期只从 rAF 回调的时间戳推：相邻差取低分位（p10），丢帧造成的两倍间隔不会抬高它。不用 MessageChannel 之类的回调时刻算帧间隔。
//   · 关闭时零开销：`enabled` 为假时 `begin` / `checkpoint` / `seal` 第一行就返回，不读时钟、不建闭包、不记帧。

export type FrameStatisticsMode = 'off' | 'minimal' | 'full'

/** Ctrl+F11 的三态循环（官方 `Game.cs:423-437` 同序）。 */
export function nextFrameStatisticsMode(mode: FrameStatisticsMode): FrameStatisticsMode {
  if (mode === 'off') return 'minimal'
  if (mode === 'minimal') return 'full'
  return 'off'
}

/** 一帧的四个检查点（同一时钟，毫秒）：开始、判定推进结束、Pixi 提交结束、游玩屏帧循环结束、收尾（DOM 刷新之后）。 */
export interface FrameCheckpoints {
  readonly begin: number
  readonly judgement: number
  readonly pixi: number
  readonly loopEnd: number
  readonly flush: number
}

export interface FrameSegments {
  readonly totalMs: number
  readonly judgementMs: number
  readonly pixiMs: number
  readonly restMs: number
  readonly hudMs: number
}

/** 检查点相减得到四段；四段加起来正好是总耗时。 */
export function segmentFrame(c: FrameCheckpoints): FrameSegments {
  return {
    totalMs: c.flush - c.begin,
    judgementMs: c.judgement - c.begin,
    pixiMs: c.pixi - c.judgement,
    restMs: c.loopEnd - c.pixi,
    hudMs: c.flush - c.loopEnd,
  }
}

const INTERVAL_WINDOW = 120
/** 相邻 rAF 间隔低于此值视为重复或乱序的时间戳，不计。 */
const MIN_INTERVAL_MS = 1
/** 高于此值视为停顿（切后台、加载、断开的循环），不计。 */
const MAX_INTERVAL_MS = 250
const MIN_PERIOD_SAMPLES = 8
/** 低分位：丢帧的两倍间隔落在高侧，取 p10 就不会被它们抬高。 */
const PERIOD_PERCENTILE = 10

/** 最近最大值法（nearest-rank）的分位数。`sorted` 必须是升序；空数组返回 NaN。 */
export function percentile(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length
  if (n === 0) return Number.NaN
  const rank = Math.min(n, Math.max(1, Math.ceil((p / 100) * n)))
  return sorted[rank - 1]!
}

/** 由 rAF 时间戳估计刷新周期（ms）、帧率与抖动。窗口是最近 120 个有效间隔。 */
export class RefreshPeriodEstimator {
  private readonly buf: Float64Array
  private head = 0
  private size = 0
  private lastRafMs: number | null = null

  constructor(windowSize = INTERVAL_WINDOW) {
    this.buf = new Float64Array(windowSize)
  }

  /** 一次 rAF 回调收到的时间戳（回调的第一个参数，同一帧里所有回调共用这个值）。 */
  push(rafTimeMs: number): void {
    const prev = this.lastRafMs
    this.lastRafMs = rafTimeMs
    if (prev === null) return
    const dt = rafTimeMs - prev
    if (dt < MIN_INTERVAL_MS || dt > MAX_INTERVAL_MS) return
    this.buf[this.head] = dt
    this.head = (this.head + 1) % this.buf.length
    if (this.size < this.buf.length) this.size++
  }

  /** 当前刷新周期（ms）：窗口内相邻间隔的 p10。样本不足（< 8）时为 null，此时不画预算线。 */
  periodMs(): number | null {
    if (this.size < MIN_PERIOD_SAMPLES) return null
    return percentile(this.sortedIntervals(), PERIOD_PERCENTILE)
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

  /** 忘掉上一次的时间戳（重新开始采样时用），窗口里已有的间隔保留。 */
  restart(): void {
    this.lastRafMs = null
  }

  private sortedIntervals(): Float64Array {
    return this.buf.slice(0, this.size).sort()
  }
}

export interface FrameRecord {
  readonly atMs: number
  readonly totalMs: number
  readonly judgementMs: number
  readonly pixiMs: number
  readonly restMs: number
  readonly hudMs: number
  /** 近似 GC：这一帧收尾时堆读数比上一次回落超过阈值（仅 Chromium 等能读到 `performance.memory` 的环境）。 */
  readonly gc: boolean
}

/** 预先分配的环形缓冲（按列存），写入不分配对象；`at` 读出时才建一个对象。 */
export class FrameRing {
  readonly capacity: number
  private readonly atMs: Float64Array
  private readonly totalMs: Float64Array
  private readonly judgementMs: Float64Array
  private readonly pixiMs: Float64Array
  private readonly restMs: Float64Array
  private readonly hudMs: Float64Array
  private readonly gc: Uint8Array
  private head = 0
  private filled = 0
  private pushed = 0

  constructor(capacity: number) {
    this.capacity = capacity
    this.atMs = new Float64Array(capacity)
    this.totalMs = new Float64Array(capacity)
    this.judgementMs = new Float64Array(capacity)
    this.pixiMs = new Float64Array(capacity)
    this.restMs = new Float64Array(capacity)
    this.hudMs = new Float64Array(capacity)
    this.gc = new Uint8Array(capacity)
  }

  /** 当前保存的帧数（≤ 容量）。 */
  get length(): number {
    return this.filled
  }

  /** 从开始到现在一共写过多少帧（单调递增，覆盖之后也不回落）。 */
  get written(): number {
    return this.pushed
  }

  push(r: FrameRecord): void {
    const i = this.head
    this.atMs[i] = r.atMs
    this.totalMs[i] = r.totalMs
    this.judgementMs[i] = r.judgementMs
    this.pixiMs[i] = r.pixiMs
    this.restMs[i] = r.restMs
    this.hudMs[i] = r.hudMs
    this.gc[i] = r.gc ? 1 : 0
    this.head = (i + 1) % this.capacity
    if (this.filled < this.capacity) this.filled++
    this.pushed++
  }

  /** 第 `age` 帧，0 为最新。`age` 必须小于 `length`。 */
  at(age: number): FrameRecord {
    const i = (((this.head - 1 - age) % this.capacity) + this.capacity) % this.capacity
    return {
      atMs: this.atMs[i]!,
      totalMs: this.totalMs[i]!,
      judgementMs: this.judgementMs[i]!,
      pixiMs: this.pixiMs[i]!,
      restMs: this.restMs[i]!,
      hudMs: this.hudMs[i]!,
      gc: this.gc[i] === 1,
    }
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
 * `seal()` 记下循环结束的时刻，并在 microtask 里收尾（此时 Svelte 本帧的 DOM 刷新已经跑完），把帧写进环形缓冲。
 *
 * 不变量：
 *   · 关闭（`enabled` 为假）时四个入口都第一行返回，时钟与堆都不被读。
 *   · 一帧只有 `begin` 到 `finish` 之间是打开的；同一帧未收尾又来了 `begin`（异常路径）就丢弃未收尾的那一帧。
 *   · 关闭时打开的帧被作废，不会在之后被收尾写进环。
 */
export class FrameStatisticsRecorder {
  private readonly clock: FrameStatisticsClock
  private readonly gcDropBytes: number
  private readonly heapSampleIntervalMs: number
  private readonly frames: FrameRing
  private readonly refreshEstimator = new RefreshPeriodEstimator()
  private isEnabled = false
  private isOpen = false
  private tBegin = 0
  private tJudgement = 0
  private tPixi = 0
  private tLoopEnd = 0
  private lastHeapAtMs = Number.NEGATIVE_INFINITY
  private lastHeapBytes: number | null = null
  private heapSupported: boolean | null = null

  constructor(clock: FrameStatisticsClock, options: FrameStatisticsOptions = {}) {
    this.clock = clock
    this.gcDropBytes = options.gcDropBytes ?? DEFAULT_GC_DROP_BYTES
    this.heapSampleIntervalMs = options.heapSampleIntervalMs ?? DEFAULT_HEAP_SAMPLE_INTERVAL_MS
    this.frames = new FrameRing(options.capacity ?? DEFAULT_CAPACITY)
  }

  get enabled(): boolean {
    return this.isEnabled
  }

  set enabled(value: boolean) {
    this.isEnabled = value
    if (!value) this.isOpen = false
    this.refreshEstimator.restart()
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

  /** 开始一帧。`rafTimeMs` 是这一帧 rAF 回调的时间戳，只用来估计刷新周期。返回是否真的开了一帧。 */
  begin(rafTimeMs: number): boolean {
    if (!this.isEnabled) return false
    this.refreshEstimator.push(rafTimeMs)
    this.tBegin = this.clock.now()
    this.isOpen = true
    return true
  }

  checkpoint(name: FrameCheckpointName): void {
    if (!this.isOpen) return
    const t = this.clock.now()
    if (name === 'judgement') this.tJudgement = t
    else this.tPixi = t
  }

  /** 循环结束：记下循环结束的时刻，收尾排到 microtask 里（排在本帧的 Svelte DOM 刷新之后）。 */
  seal(): void {
    if (!this.isOpen) return
    this.tLoopEnd = this.clock.now()
    queueMicrotask(() => this.finish())
  }

  /** 收尾：算四段与 GC 标记，写进环形缓冲。没有打开的帧时什么也不做。 */
  finish(): void {
    if (!this.isOpen) return
    this.isOpen = false
    const flush = this.clock.now()
    const s = segmentFrame({ begin: this.tBegin, judgement: this.tJudgement, pixi: this.tPixi, loopEnd: this.tLoopEnd, flush })
    this.frames.push({
      atMs: flush,
      totalMs: s.totalMs,
      judgementMs: s.judgementMs,
      pixiMs: s.pixiMs,
      restMs: s.restMs,
      hudMs: s.hudMs,
      gc: this.sampleGc(flush),
    })
  }

  private sampleGc(nowMs: number): boolean {
    if (this.heapSupported === false) return false
    if (nowMs - this.lastHeapAtMs < this.heapSampleIntervalMs) return false
    this.lastHeapAtMs = nowMs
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
  /** 超过周期的帧占比；没有周期时为 null。 */
  readonly overBudgetRatio: number | null
}

/** 一组单帧耗时的统计（p50 / p95 / p99、均值、超预算占比）。`totalsMs` 不被修改。 */
export function summarizeFrames(totalsMs: ArrayLike<number>, periodMs: number | null): FrameSummary {
  const n = totalsMs.length
  if (n === 0) {
    return { count: 0, p50Ms: Number.NaN, p95Ms: Number.NaN, p99Ms: Number.NaN, averageMs: Number.NaN, overBudgetRatio: null }
  }
  const sorted = Float64Array.from(totalsMs).sort()
  let sum = 0
  let over = 0
  for (let i = 0; i < n; i++) {
    const v = totalsMs[i]!
    sum += v
    if (periodMs !== null && v > periodMs) over++
  }
  return {
    count: n,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    averageMs: sum / n,
    overBudgetRatio: periodMs === null ? null : over / n,
  }
}
