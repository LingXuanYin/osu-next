// 44 段 A：界面音效层的核心（不依赖 DOM 与 Web Audio，输出端注入）。
//
// 做三件事：
//   1. 触发入口：`play`（一次性）、`startLoop`（循环，暂停层 / 失败层用）、`playHover` / `playClick`（H 表两个基础件的判定）。
//      每次触发都记进事件日志（端到端经 `window.__owUiSounds` 只读，见 `uiSounds.ts`）：日志记的是「被要求播放」，
//      `audible` 标出这次有没有真的交给输出端（effect 音量为 0、音频上下文还没起来时为假）。
//   2. 节流：全局悬停时间戳（官方 `SessionStatics.LastHoverSoundPlaybackTime`）、通用 `gate`（各处自己的 20 / 30 / 40 ms 时间戳）。
//   3. 随机：音高随机经注入的 `rng`，单测可钉死。
//
// 行特有的公式（转盘音高、列进场音量、延迟等）放在接线那一段自己的文件里，不进这里；这里只给通用入口。

import { HOVER_PITCH_VARIATION, CLICK_PITCH_VARIATION, clickOutcome, enoughTimePassed, hoverOutcome, randomPitch } from './uiSoundRules.ts'
import type { HoverSet, UiSampleId } from './uiSamples.ts'

export interface UiSoundRequest {
  readonly sample: UiSampleId
  /** 播放速率倍率（官方 `Frequency`），缺省 1。 */
  readonly pitch?: number
  /** 音量（官方 `Volume`），缺省 1。 */
  readonly volume?: number
  /** 声像 −1..1（官方 `Balance`），缺省 0。 */
  readonly pan?: number
  /** 延迟多久后开始播（毫秒，官方 `Scheduler.AddDelayed`），缺省 0。触发日志记的是被要求的这一刻。 */
  readonly delayMs?: number
  /** 触发来源标记（端到端按它区分是哪个控件），缺省空串。 */
  readonly tag?: string
}

export interface ResolvedUiSound {
  readonly sample: UiSampleId
  readonly pitch: number
  readonly volume: number
  readonly pan: number
  readonly delayMs: number
}

export interface UiLoopVoice {
  setVolume(volume: number): void
  stop(): void
}

/** 输出端起播的一次性音的句柄：只能停（47a，官方 `PoolableSkinnableSample.Stop()`）。 */
export interface UiOneShotVoice {
  stop(): void
}

export interface UiSoundOutput {
  /** 现在能不能出声：effect 音量大于 0、音频上下文已在运行。不能时 hub 只记日志，不调用 `play` / `startLoop`。 */
  canPlay(): boolean
  /** 返回这次起播的句柄；不关心停止的输出端可以什么都不返回，hub 对它的 `stop` 是空操作。
   *  `tag` 是触发来源（缺省空串）：#198「对齐 stable」时输出端按样本与来源认出该播皮肤里的哪个文件（`stableUiSampleMap.ts`）。 */
  play(request: ResolvedUiSound, tag: string): UiOneShotVoice | void
  startLoop(sample: UiSampleId, volume: number): UiLoopVoice
}

export type UiSoundEventKind = 'play' | 'playStop' | 'loopStart' | 'loopGain' | 'loopStop'

export interface UiSoundEvent {
  /** 自增序号（不会因清空而回退）。 */
  readonly seq: number
  readonly kind: UiSoundEventKind
  readonly sample: UiSampleId
  readonly pitch: number
  readonly volume: number
  readonly pan: number
  readonly delayMs: number
  readonly tag: string
  /** 触发那一刻的时钟读数（毫秒，与 hub 的时钟同一个）。 */
  readonly atMs: number
  /** 这次有没有真的交给输出端。 */
  readonly audible: boolean
}

export interface UiLoopHandle {
  setVolume(volume: number): void
  stop(): void
}

/** `play` 返回的句柄：停掉这一次起播的音。重复调用只生效一次；输出端当时不可播（或没给句柄）时是空操作。 */
export interface UiOneShotHandle {
  stop(): void
}

/** 一个「上次播放时间」的记录：官方各处自己的 `lastPlaybackTime` / `audioFeedbackLastPlaybackTime` 的对应物。 */
export class TimestampGate {
  #last: number | null = null

  get last(): number | null {
    return this.#last
  }

  passes(nowMs: number, thresholdMs: number, inclusive: boolean): boolean {
    return enoughTimePassed(this.#last, nowMs, thresholdMs, inclusive)
  }

  mark(nowMs: number): void {
    this.#last = nowMs
  }
}

export interface UiGate {
  /** 距上次通过够久就通过并记下此刻，返回 true；否则返回 false，不顺延。 */
  attempt(): boolean
}

/** 日志上限：端到端用例只关心最近的几条，长时间运行不能无限涨。 */
const MAX_EVENTS = 500

export class UiSoundHub {
  readonly #output: UiSoundOutput
  readonly #clock: () => number
  readonly #rng: () => number
  /** 全局悬停时间戳（官方 `LastHoverSoundPlaybackTime`）：悬停音、E11 设置提示条、E14 mod 开关共用。 */
  readonly hoverStamp = new TimestampGate()
  #events: UiSoundEvent[] = []
  #seq = 0
  #started = 0

  constructor(output: UiSoundOutput, clock: () => number, rng: () => number = Math.random) {
    this.#output = output
    this.#clock = clock
    this.#rng = rng
  }

  now(): number {
    return this.#clock()
  }

  random(): number {
    return this.#rng()
  }

  events(): readonly UiSoundEvent[] {
    return this.#events
  }

  startedCount(): number {
    return this.#started
  }

  clearEvents(): void {
    this.#events = []
    this.#started = 0
  }

  #log(kind: UiSoundEventKind, sample: UiSampleId, v: { pitch: number; volume: number; pan: number; delayMs: number; tag: string }, audible: boolean): void {
    this.#events.push({ seq: ++this.#seq, kind, sample, ...v, atMs: this.#clock(), audible })
    if (this.#events.length > MAX_EVENTS) this.#events.splice(0, this.#events.length - MAX_EVENTS)
  }

  /**
   * 一次性播放。返回的句柄能停掉这一次起播的音（官方离开屏幕时停掌声，`ResultsScreen.OnExiting`）；大多数调用方不关心，直接忽略返回值。
   * 停止也记一条 `playStop`（带起播那次的样本与来源标记），`audible` 为这次起播有没有交给输出端。
   */
  play(request: UiSoundRequest): UiOneShotHandle {
    const resolved: ResolvedUiSound = {
      sample: request.sample,
      pitch: request.pitch ?? 1,
      volume: request.volume ?? 1,
      pan: request.pan ?? 0,
      delayMs: request.delayMs ?? 0,
    }
    const tag = request.tag ?? ''
    const audible = this.#output.canPlay()
    this.#log('play', request.sample, { ...resolved, tag }, audible)
    let voice: UiOneShotVoice | null = null
    if (audible) {
      this.#started += 1
      voice = this.#output.play(resolved, tag) ?? null
    }
    let stopped = false
    return {
      stop: () => {
        if (stopped) return
        stopped = true
        this.#log('playStop', request.sample, { ...resolved, volume: 0, tag }, audible)
        voice?.stop()
      },
    }
  }

  /** 循环播放（暂停层 / 失败层的底噪）。返回的句柄调音量与停止；开始时输出端不可播则整个循环不创建，之后的调用只记日志。 */
  startLoop(sample: UiSampleId, options?: { volume?: number; tag?: string }): UiLoopHandle {
    const tag = options?.tag ?? ''
    const base = { pitch: 1, pan: 0, delayMs: 0, tag }
    const initial = options?.volume ?? 1
    const audible = this.#output.canPlay()
    this.#log('loopStart', sample, { ...base, volume: initial }, audible)
    const voice = audible ? this.#output.startLoop(sample, initial) : null
    if (voice) this.#started += 1
    return {
      setVolume: (volume) => {
        this.#log('loopGain', sample, { ...base, volume }, voice !== null)
        voice?.setVolume(volume)
      },
      stop: () => {
        this.#log('loopStop', sample, { ...base, volume: 0 }, voice !== null)
        voice?.stop()
      },
    }
  }

  /**
   * 通用节流时间戳：`attempt()` 距上次通过 ≥（`inclusive`）或 >（不 inclusive）`thresholdMs` 才通过，通过即记下此刻。
   * 一处官方时间戳对应一个 `gate`（例如通知的弹出与关闭共用一个，轮播遍历一个）。
   */
  gate(thresholdMs: number, inclusive = true): UiGate {
    const stamp = new TimestampGate()
    return {
      attempt: () => {
        const now = this.#clock()
        if (!stamp.passes(now, thresholdMs, inclusive)) return false
        stamp.mark(now)
        return true
      },
    }
  }

  /**
   * 与悬停音共用全局悬停时间戳的检查（E11 设置提示条 20 ms、E14 mod 开关 30 ms）：够久就通过并更新时间戳，返回 true；
   * 不够久返回 false，不更新。
   */
  useHoverStamp(thresholdMs: number, inclusive = true): boolean {
    const now = this.#clock()
    if (!this.hoverStamp.passes(now, thresholdMs, inclusive)) return false
    this.hoverStamp.mark(now)
    return true
  }

  /** H 表悬停：判定见 `hoverOutcome`，音高随机 ±2%。 */
  playHover(set: HoverSet, options: { buttonsPressed: boolean; enabled: boolean; tag?: string }): void {
    const now = this.#clock()
    const outcome = hoverOutcome({ buttonsPressed: options.buttonsPressed, enabled: options.enabled, lastPlaybackMs: this.hoverStamp.last, nowMs: now })
    if (outcome.markTimestamp) this.hoverStamp.mark(now)
    if (outcome.play) this.play({ sample: `hover:${set}`, pitch: randomPitch(HOVER_PITCH_VARIATION, this.#rng), tag: options.tag })
  }

  /** H 表点击：判定见 `clickOutcome`，音高随机 ±1%，没有时间戳。 */
  playClick(set: HoverSet, options: { button: number; enabled: boolean; buttons?: readonly number[]; tag?: string }): void {
    const outcome = clickOutcome({ button: options.button, enabled: options.enabled, buttons: options.buttons })
    if (outcome === null) return
    this.play({ sample: outcome === 'select' ? `select:${set}` : 'selectDisabled', pitch: randomPitch(CLICK_PITCH_VARIATION, this.#rng), tag: options.tag })
  }
}
