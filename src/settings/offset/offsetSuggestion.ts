// 建议偏移：每局一个点、会话内的历史、建议值与采纳（09b 甲段，票面裁定 2）。纯函数 + 一个会话级仓库，
// 不 import Svelte、Pixi。出处：官方 `osu.Game/Configuration/SessionAverageHitErrorTracker.cs`（pinned-b11b274d）、
// `AudioOffsetAdjustControl.cs`，以及本仓的 `HitEvent`（src/scoring/hitEvent.ts）与 `affectsUnstableRate`（src/scoring/unstableRate.ts）。
//
// 调用方契约：只把玩家自己的实况局交进来（官方只有玩家自己的局写「上一局」，SubmittingPlayer.cs:240-244；
// 本仓的回放与 autoplay 局是 App.svelte 里 `kind !== 'live'` 的，不交）。`globalOffsetMs` 用这一局开始时的值。

import type { HitEvent } from '../../scoring/hitEvent.ts'
import { affectsUnstableRate } from '../../scoring/unstableRate.ts'
import { EXPANDED_RATE_EXCLUSION_GROUP } from '../../mods/rateModDefs.ts'
import { medianOf, offsetTickPosition, roundHalfEven, settleOffsetMs } from './offsetMath.ts'

/**
 * 被排除的 mod 表，两部分，分别登记来源：
 *  - 变速类：DT、HT、NC、DC、WU、WD、AS。本仓的定义是 `rateModDefs.ts` 的 `EXPANDED_RATE_EXCLUSION_GROUP`（:81），
 *    与 `modScoreMultiplier.ts` 里的变速分支一致。官方不排（它们不覆写 UserPlayable，也不实现 IHasNoTimedInputs），
 *    这是 spec 370「不受计时类 mod 干扰」加的，登记为对官方的偏离（票面 D4）。
 *  - 官方的两类（不可游玩、没有计时输入，`SessionAverageHitErrorTracker.cs:40`）：**本仓没有对应的 mod，所以这一部分是空的**
 *    （票面「甲段审查」裁定 1）。不可游玩的只有 ModAutoplay（AT）、ModScoreV2、UnknownMod；没有计时输入的只有 `OsuModRelax`（RX，
 *    `OsuModRelax.cs:21` 实现 IHasNoTimedInputs）。本仓的 mod 目录里都没有。AP 不在其中：官方 `OsuModAutopilot.cs:19-22`
 *    是 UserPlayable 默认 true、不实现 IHasNoTimedInputs，官方 tracker 也不排它，AP 的局照常取点。
 *    以后本仓加了 RX 一类的 mod，把它的 acronym 加进这个数组。
 */
export const UNTIMED_CLASS_MOD_ACRONYMS: readonly string[] = []
export const SPEED_CHANGING_MOD_ACRONYMS: readonly string[] = EXPANDED_RATE_EXCLUSION_GROUP

const EXCLUDED_MOD_ACRONYMS: ReadonlySet<string> = new Set([...UNTIMED_CLASS_MOD_ACRONYMS, ...SPEED_CHANGING_MOD_ACRONYMS])

/** 这一局的 mod 里有没有被排除的；有就返回第一个，没有返回 null。 */
export function excludedModFor(mods: readonly string[]): string | null {
  for (const mod of mods) if (EXCLUDED_MOD_ACRONYMS.has(mod)) return mod
  return null
}

/** 一局交进来的输入。 */
export interface OffsetPlayInput {
  /** 这一局的全部判定事件（含 miss）。样本门数的是它们的个数。 */
  readonly hitEvents: readonly HitEvent[]
  /** 这一局选中的 mod acronym，如 `['HR', 'DT']`。 */
  readonly mods: readonly string[]
  /** 这一局开始时的全局偏移（官方符号）。 */
  readonly globalOffsetMs: number
}

/** 一个点：官方 `SessionAverageHitErrorTracker.DataPoint`（:59-71）。 */
export interface OffsetPoint {
  /** 这一局的命中误差中位数（谱面 ms，晚为正）。官方 `DataPoint.AverageHitError`。 */
  readonly medianHitErrorMs: number
  /** 这一局开始时的全局偏移。官方 `DataPoint.GlobalAudioOffset`（:62、:66-69）。 */
  readonly globalOffsetMs: number
  /** o − 中位数，未取整。官方 `DataPoint.SuggestedGlobalAudioOffset`（SessionAverageHitErrorTracker.cs:64）。 */
  readonly suggestedOffsetMs: number
}

/** 一局的判定结果：取，或不取并给原因。 */
export type OffsetPointDecision =
  | { readonly taken: true; readonly point: OffsetPoint }
  | { readonly taken: false; readonly reason: 'excluded-mod'; readonly mod: string }
  | { readonly taken: false; readonly reason: 'too-few-events'; readonly eventCount: number }
  | { readonly taken: false; readonly reason: 'no-hit-median' }

/**
 * 样本门：这一局的全部判定事件要达到 50 个。官方 `SessionAverageHitErrorTracker.cs:43`（`HitEvents.Count < 50`，计全部条目）。
 * 票面裁定 2 明确不用 `BeatmapOffsetControl.cs:264` 的口径（只数 AffectsUnstableRate）。第一阶段 F-3。
 */
export const OFFSET_SAMPLE_MIN_EVENTS = 50

/** 历史上限：官方 `SessionAverageHitErrorTracker.cs:50-51`（满了删第 0 个）。 */
export const OFFSET_HISTORY_LIMIT = 50

/** 刻度透明度的衰减：官方 `AudioOffsetAdjustControl.cs:122`（每加一个点，已有刻度 Alpha *= 0.95）。 */
export const OFFSET_TICK_FADE = 0.95

/**
 * 判定一局能不能取点。顺序与官方一致（SessionAverageHitErrorTracker.cs:40、:43、:46-47）：
 * 先看 mod，再看样本门，最后看中位数。
 * 中位数只取 `affectsUnstableRate` 的事件（有判定窗、判为命中；官方 HitEventExtensions.cs:94-95）。
 * 点 = (这一局开始时的 o, 中位数)，建议 s = o − 中位数（SessionAverageHitErrorTracker.cs:53-54、:64）。
 */
export function decideOffsetPoint(input: OffsetPlayInput): OffsetPointDecision {
  const excludedMod = excludedModFor(input.mods)
  if (excludedMod !== null) return { taken: false, reason: 'excluded-mod', mod: excludedMod }
  if (input.hitEvents.length < OFFSET_SAMPLE_MIN_EVENTS) {
    return { taken: false, reason: 'too-few-events', eventCount: input.hitEvents.length }
  }
  const median = medianOf(input.hitEvents.filter(affectsUnstableRate).map((e) => e.timeOffsetMs))
  if (median === null) return { taken: false, reason: 'no-hit-median' }
  return {
    taken: true,
    point: {
      medianHitErrorMs: median,
      globalOffsetMs: input.globalOffsetMs,
      suggestedOffsetMs: input.globalOffsetMs - median,
    },
  }
}

/** 刻度：一个点在滑条上的位置与透明度。 */
export interface OffsetTick {
  readonly point: OffsetPoint
  /** 0..1，滑条轨道上的位置（`offsetTickPosition`）。 */
  readonly position: number
  /** 透明度：最新的点为 1，之后每加一个点乘 0.95（`OFFSET_TICK_FADE`）。 */
  readonly alpha: number
}

/** 会话级仓库。只存在内存里：刷新即清，与官方关掉游戏即清一致（SessionAverageHitErrorTracker.cs:20-21，无写盘代码）。 */
export interface OffsetSuggestionStore {
  /** 记一局。取到点就入历史（满了丢最早的），不取时历史不变。返回判定结果。 */
  recordPlay(input: OffsetPlayInput): OffsetPointDecision
  /** 历史点，旧到新。 */
  points(): readonly OffsetPoint[]
  /**
   * 建议值：所有点的建议 s_i 取算术平均，再 `Math.Round`（中点取偶）；没有点就是 null。
   * 官方 `AudioOffsetAdjustControl.cs:152`。这里返回未夹紧的值（官方显示的也是它）。
   */
  suggestion(): number | null
  /** 刻度，旧到新。 */
  ticks(): readonly OffsetTick[]
  /**
   * 采纳：返回要写进设置的值（建议值经 `settleOffsetMs`），并清空历史。没有建议时返回 null，历史也清空。
   * 官方 `AudioOffsetAdjustControl.cs:95-100`：写入 `current`，然后 `ClearHistory()`。
   * 不自动生效：这里只返回值，写不写由设置页的按钮决定（spec 371）。
   */
  adopt(): number | null
  /** 清空历史（官方 `SessionAverageHitErrorTracker.cs:57`）。 */
  clear(): void
}

/** 工厂：每次调用得到一个互不相干的仓库（单测用它）。 */
export function createOffsetSuggestionStore(): OffsetSuggestionStore {
  let history: OffsetPoint[] = []

  const suggestion = (): number | null => {
    if (history.length === 0) return null
    const sum = history.reduce((acc, p) => acc + p.suggestedOffsetMs, 0)
    return roundHalfEven(sum / history.length)
  }
  const clear = (): void => {
    history = []
  }

  return {
    recordPlay(input) {
      const decision = decideOffsetPoint(input)
      if (decision.taken) {
        if (history.length >= OFFSET_HISTORY_LIMIT) history = history.slice(1)
        history = [...history, decision.point]
      }
      return decision
    },
    points() {
      return history
    },
    suggestion,
    ticks() {
      const n = history.length
      return history.map((point, i) => ({
        point,
        position: offsetTickPosition(point.suggestedOffsetMs),
        alpha: OFFSET_TICK_FADE ** (n - 1 - i),
      }))
    },
    adopt() {
      const suggested = suggestion()
      clear()
      return suggested === null ? null : settleOffsetMs(suggested)
    },
    clear,
  }
}

/** 会话单例：全站共用的那一个仓库。 */
export const offsetSuggestionStore: OffsetSuggestionStore = createOffsetSuggestionStore()
