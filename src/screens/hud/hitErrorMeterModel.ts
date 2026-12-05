// 07b：判定误差条（官方 `BarHitErrorMeter.cs`，`pinned-b11b274d`）的模型：判定窗清单、色条高度、线条的位置与寿命、浮动平均。
// 画面在 `HitErrorMeter.svelte`；这里是纯逻辑，时间由调用方传（毫秒），不读时钟。

import { odToHitWindows } from '../../difficulty/difficultyRanges.ts'
import { odToManiaHitWindows } from '../../modes/mania/hitWindows.ts'
import { odToTaikoHitWindows } from '../../modes/taiko/hitWindows.ts'
import { defaultHealthIncreaseFor, HitResult, isHit } from '../../scoring/hitResult.ts'
import type { HudMode } from './hudLayout.ts'

export interface MeterWindow {
  readonly result: HitResult
  readonly lengthMs: number
}

/**
 * 官方 `HitWindows.GetAllAvailableWindows().Where(w => w.result.IsHit())`（`BarHitErrorMeter.cs:90`）：从低到高的各个命中档与各自的单侧窗。
 * 来源是各模式自己的判定窗函数（与各 `Ruleset.loadBeatmap` 用的同一批）：osu `odToHitWindows`、taiko `odToTaikoHitWindows`、mania `odToManiaHitWindows`（带 HR / 速率乘数）。
 * catch 的物件没有判定窗，官方用 `EmptyHitWindows`（允许所有档、窗恒为 0，`HitWindows.cs:111-118`）⇒ 五档、窗 0。
 */
export function hitWindowsForMeter(mode: HudMode, overallDifficulty: number, mania?: { difficultyMultiplier: number; speedMultiplier: number }): MeterWindow[] {
  switch (mode) {
    case 'osu': {
      const w = odToHitWindows(overallDifficulty)
      return [
        { result: HitResult.Meh, lengthMs: w.meh },
        { result: HitResult.Ok, lengthMs: w.ok },
        { result: HitResult.Great, lengthMs: w.great },
      ]
    }
    case 'taiko': {
      const w = odToTaikoHitWindows(overallDifficulty)
      return [
        { result: HitResult.Ok, lengthMs: w.ok },
        { result: HitResult.Great, lengthMs: w.great },
      ]
    }
    case 'mania': {
      const w = odToManiaHitWindows(overallDifficulty, mania?.difficultyMultiplier ?? 1, mania?.speedMultiplier ?? 1)
      return [
        { result: HitResult.Meh, lengthMs: w.meh },
        { result: HitResult.Ok, lengthMs: w.ok },
        { result: HitResult.Good, lengthMs: w.good },
        { result: HitResult.Great, lengthMs: w.great },
        { result: HitResult.Perfect, lengthMs: w.perfect },
      ]
    }
    case 'catch':
      return [HitResult.Meh, HitResult.Ok, HitResult.Good, HitResult.Great, HitResult.Perfect].map((result) => ({ result, lengthMs: 0 }))
  }
}

/** 最大窗：第一档的窗，至少 1（`BarHitErrorMeter.cs:345`，避免除零）。 */
export function maxWindowMs(windows: readonly MeterWindow[]): number {
  return Math.max(1, windows[0]?.lengthMs ?? 0)
}

export interface ColourBarSpec {
  readonly result: HitResult
  /** 相对一半色条列的高度（`:351`）。 */
  readonly height: number
  /** 只有第一条（最大的窗）带渐变：高度的最后 20% 渐隐（`:362-386`）。 */
  readonly gradient: boolean
}

export function colourBarSpecs(windows: readonly MeterWindow[]): ColourBarSpec[] {
  const max = maxWindowMs(windows)
  return windows.map((w, i) => ({ result: w.result, height: w.lengthMs / max, gradient: i === 0 }))
}

/** `getRelativeJudgementPosition`（`:435`）：clamp((偏差 / 最大窗 + 1) / 2, 0, 1)。0 = 最早、1 = 最晚。 */
export function relativePosition(offsetMs: number, maxWindow: number): number {
  return Math.min(Math.max((offsetMs / Math.max(1, maxWindow) + 1) / 2, 0), 1)
}

/** `OnNewJudgement` 的过滤（`:402-406`）：命中（Meh–Perfect）且物件有判定窗；tick、bonus、miss、无判定窗的不画。 */
export function isMeterJudgement(event: { result: HitResult; hasHitWindows: boolean }): boolean {
  return event.hasHitWindows && event.result >= HitResult.Meh && event.result <= HitResult.Perfect
}

/** `JudgementLine.PrepareForUse`（`:472-473`）：淡入 100 ms，然后淡出 5000 ms。 */
export const LINE_FADE_IN_MS = 100
export const LINE_FADE_OUT_MS = 5000
const MAX_CONCURRENT = 50
const QUICK_FADE_MS = 100
/**
 * 屏上完整（不快淡）的线的稳态条数：`Count > 50` 时才快淡一条、再建一条，所以稳态是 50 + 1。
 * 327：追帧中攒下的可显示判定只留最后这么多（`JudgementRing`），追上那一帧一次建成线，与逐个判定到来时的稳态一致。
 */
export const FULL_LINE_CAP = MAX_CONCURRENT + 1

export interface MeterLine {
  readonly id: number
  readonly result: HitResult
  /** 0–1，从上（早）到下（晚）。 */
  readonly y: number
  readonly startMs: number
  /** 这条线结束（移除）的时刻；被挤掉的线会被改成 `现在 + 100`。 */
  endMs: number
  /** 被挤掉的那一刻（`BarHitErrorMeter.cs:417-418`）；没被挤掉是 undefined。挤掉之后宽度冻结，透明度 100 ms 内线性淡到 0。 */
  evictedMs?: number
}

export class HitErrorMeterModel {
  readonly maxWindow: number
  lines: MeterLine[] = []
  /** 浮动平均偏差（ms）：`floatingAverage × 0.9 + 偏差 × 0.1`（`:431`）。 */
  average = 0
  private nextId = 1

  constructor(windows: readonly MeterWindow[]) {
    this.maxWindow = maxWindowMs(windows)
  }

  /** 浮动平均（`OnNewJudgement` 的 `floatingAverage`，`:431`）：每个可显示的判定都要走一遍，追帧中也是；只动平均，不建线。 */
  noteAverage(offsetMs: number): void {
    this.average = this.average * 0.9 + offsetMs * 0.1
  }

  push(offsetMs: number, result: HitResult, nowMs: number): MeterLine {
    this.noteAverage(offsetMs)
    return this.pushLine(offsetMs, result, nowMs)
  }

  /** 建一条线（`:408-428`）：已经有 50 条以上时，把第一条「还要活很久」的改成 100 ms 内淡出；不动平均。 */
  pushLine(offsetMs: number, result: HitResult, nowMs: number): MeterLine {
    if (this.lines.length > MAX_CONCURRENT) {
      // 「还要活 > 100 × 1.1 ms」的第一条（`:413`）：已经在快淡的不再选。
      const old = this.lines.find((l) => l.endMs > nowMs + QUICK_FADE_MS * 1.1)
      if (old) {
        old.endMs = nowMs + QUICK_FADE_MS
        old.evictedMs = nowMs
      }
    }
    const line: MeterLine = { id: this.nextId++, result, y: relativePosition(offsetMs, this.maxWindow), startMs: nowMs, endMs: nowMs + LINE_FADE_IN_MS + LINE_FADE_OUT_MS }
    this.lines.push(line)
    return line
  }

  /** 去掉已经结束的线。 */
  prune(nowMs: number): void {
    this.lines = this.lines.filter((l) => l.endMs > nowMs)
  }

  /** `HitErrorMeter.Clear`（seek 时）：只清线，平均不动（`BarHitErrorMeter.cs:489-494`）。 */
  clear(): void {
    this.lines = []
  }
}

/** 数据流里需要的判定字段（`HitEvent` 的子集，结构类型）。 */
export interface FeedEvent {
  readonly timeOffsetMs: number
  readonly result: HitResult
  readonly hasHitWindows: boolean
}

/** 追帧中攒下的可显示判定（`JudgementRing` 的一项）。 */
export interface PendingJudgement {
  readonly timeOffsetMs: number
  readonly result: HitResult
}

/** 只留最近 `capacity` 条的环形缓冲，不碰 DOM：追帧中判定攒在这里，追上那一帧一次取出。 */
export class JudgementRing {
  private readonly items: PendingJudgement[] = []
  readonly capacity: number

  constructor(capacity: number = FULL_LINE_CAP) {
    this.capacity = capacity
  }

  get size(): number {
    return this.items.length
  }

  add(item: PendingJudgement): void {
    this.items.push(item)
    if (this.items.length > this.capacity) this.items.shift()
  }

  /** 按加入的顺序全部取出，然后清空。 */
  drain(): PendingJudgement[] {
    return this.items.splice(0, this.items.length)
  }

  clear(): void {
    this.items.length = 0
  }
}

/**
 * 误差条的数据流（`ArgonHud` 里 `$effect` 的那段逻辑，抽成纯函数，便于单测）。
 *
 * - 每个新判定：可显示的先更新平均（逐条，追帧中也是），再进缓冲；命中 / 失误的计数照常逐条加（`ArgonHud` 的 `missCount` / `hitCount`）。
 * - 不在追帧中（`catchingUp` 为假）：缓冲里的判定按加入的顺序一条条建成线，然后清空。追上的那一帧就是这一次。
 * - 倒带（判定列表变短）：清线与缓冲，平均不动（官方 `Clear` 不动 `floatingAverage`）。
 * - seek：调用方在 seek 时调 `clear()`（官方 `GameplayClockContainer.OnSeek += Clear`，`HitErrorMeter.cs:45-46`，前跳与往回跳都清）。
 */
export class HitErrorFeed {
  readonly meter: HitErrorMeterModel
  private readonly ring = new JudgementRing(FULL_LINE_CAP)
  private seen = 0
  private missTotal = 0
  private hitTotal = 0
  private revertTotal = 0

  constructor(windows: readonly MeterWindow[]) {
    this.meter = new HitErrorMeterModel(windows)
  }

  /** 失误计数（判定为失误、且会扣血的）：逐条累加，倒带不减。 */
  get misses(): number {
    return this.missTotal
  }

  /** #121：倒带（判定列表变短）的次数。血条据此收掉失误显示（`revertHealthDisplay`）。 */
  get reverts(): number {
    return this.revertTotal
  }

  /** 命中计数：逐条累加，倒带不减。 */
  get hits(): number {
    return this.hitTotal
  }

  /** 处理到 `events.length` 为止的新判定。返回线或平均有没有变。 */
  feed(events: readonly FeedEvent[], nowMs: number, catchingUp: boolean): boolean {
    let changed = false
    if (events.length < this.seen) {
      this.revertTotal++
      this.clear()
      this.seen = events.length
      changed = true
    }
    for (; this.seen < events.length; this.seen++) {
      const e = events[this.seen]!
      if (!isHit(e.result) && defaultHealthIncreaseFor(e.result) < 0) this.missTotal++
      if (isHit(e.result)) this.hitTotal++
      if (isMeterJudgement(e)) {
        this.meter.noteAverage(e.timeOffsetMs)
        this.ring.add({ timeOffsetMs: e.timeOffsetMs, result: e.result })
        changed = true
      }
    }
    if (!catchingUp && this.ring.size > 0) {
      for (const j of this.ring.drain()) this.meter.pushLine(j.timeOffsetMs, j.result, nowMs)
      changed = true
    }
    const before = this.meter.lines.length
    this.meter.prune(nowMs)
    if (this.meter.lines.length !== before) changed = true
    return changed
  }

  /** seek：清线与攒着的判定；平均不动。 */
  clear(): void {
    this.meter.clear()
    this.ring.clear()
  }
}
