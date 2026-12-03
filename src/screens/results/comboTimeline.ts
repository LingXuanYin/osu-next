// #17 PR-B：结算页数据带里的「全曲连击条」：把整首歌按时间铺成一条斜切的轨，连击断开的地方切开、标一道红线，最长的那一段用评级色，
// 失败的局在失败时刻收住，后面没打的部分画空心；谱面里的休息段在条上压暗一截（休息不断连击，所以不切开）。纯函数，组件只画。
//
// 连击语义照官方 `HitResultExtensions`（本仓 `scoring/hitResult.ts`）：`increasesCombo` 的判定 +1，`breaksCombo` 的判定清零（miss、tick miss、长条中途松手）。
// 判定的时刻取它的物件结束时间（`HitEvent.endTimeMs`，谱面时间）；有事件缺这个值（旧的构造点）时整条退回按序号均分，不画休息段。

import { breaksCombo, increasesCombo, HitResult, affectsCombo } from '../../scoring/hitResult.ts'
import type { HitEvent } from '../../scoring/hitEvent.ts'

export interface MapTimeline {
  /** 第一个物件的开始、最后一个物件的结束（谱面时间，ms）。 */
  readonly startMs: number
  readonly endMs: number
  /** 谱面的休息段（`[Events]` 的 Break）。 */
  readonly breaks: readonly { readonly startMs: number; readonly endMs: number }[]
}

export interface ComboRun {
  /** 条上的起止（0..1）。 */
  readonly from: number
  readonly to: number
  readonly combo: number
  /** 最长的一段（同长取最早）；整局连击为 0 时没有。 */
  readonly best: boolean
}

export interface ComboBreakMark {
  readonly at: number
  readonly timeMs: number | null
  /** `miss` = 物件本身的 Miss；`tick` = 其余断连（滑条 tick miss、长条中途松手等）。 */
  readonly kind: 'miss' | 'tick'
}

export interface ComboTimeline {
  /** 时间轴是否按真实时刻铺（否则按序号均分）。 */
  readonly timeBased: boolean
  /** 轴两端的谱面时间（ms），按序号均分时为 `null`。 */
  readonly startMs: number | null
  readonly endMs: number | null
  readonly runs: readonly ComboRun[]
  readonly breaks: readonly ComboBreakMark[]
  /** 失败的时刻在条上的位置；没失败为 `null`。 */
  readonly failAt: number | null
  /** 谱面休息段在条上的位置。 */
  readonly pauses: readonly { readonly from: number; readonly to: number }[]
  readonly bestCombo: number
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)

/**
 * 全曲连击条的模型。`map` 缺省（详情页没有谱面）或无效时按序号均分；`failTimeMs` 是 `ModeRulesetScoreState.failTimeMs`（失败的那次判定被处理时的谱面时刻）。
 */
export function comboTimeline(events: readonly HitEvent[], map: MapTimeline | null, failTimeMs: number | null): ComboTimeline {
  const combo = events.filter((e) => affectsCombo(e.result))
  const hasTimes = combo.every((e) => typeof e.endTimeMs === 'number' && Number.isFinite(e.endTimeMs))
  const mapOk = map !== null && Number.isFinite(map.startMs) && Number.isFinite(map.endMs)
  const failed = failTimeMs !== null

  let timeBased = hasTimes && (mapOk || combo.length > 0)
  let startMs = 0
  let endMs = 0
  if (timeBased) {
    // 循环取极值：`Math.min(...times)` 的展开参数在事件数过十万级时会抛 RangeError。
    startMs = mapOk ? map.startMs : Number.POSITIVE_INFINITY
    endMs = mapOk ? map.endMs : Number.NEGATIVE_INFINITY
    for (const e of combo) {
      const x = e.endTimeMs as number
      if (x < startMs) startMs = x
      if (x > endMs) endMs = x
    }
    if (failed && Number.isFinite(failTimeMs) && failTimeMs > endMs) endMs = failTimeMs
    if (!(endMs > startMs)) timeBased = false
  }

  const ordered = timeBased ? combo.map((e, i) => ({ e, i })).sort((a, b) => (a.e.endTimeMs as number) - (b.e.endTimeMs as number) || a.i - b.i).map((x) => x.e) : combo
  const at = (e: HitEvent, i: number): number => (timeBased ? clamp01(((e.endTimeMs as number) - startMs) / (endMs - startMs)) : (i + 0.5) / Math.max(1, ordered.length))
  const failAt = !failed ? null : timeBased && Number.isFinite(failTimeMs) ? clamp01((failTimeMs - startMs) / (endMs - startMs)) : 1

  const runs: { from: number; to: number; combo: number }[] = []
  const breaks: ComboBreakMark[] = []
  let runStart = 0
  let count = 0
  ordered.forEach((e, i) => {
    if (increasesCombo(e.result)) {
      count++
      return
    }
    if (!breaksCombo(e.result)) return
    const x = at(e, i)
    runs.push({ from: runStart, to: x, combo: count })
    breaks.push({ at: x, timeMs: timeBased ? (e.endTimeMs as number) : null, kind: e.result === HitResult.Miss ? 'miss' : 'tick' })
    runStart = x
    count = 0
  })
  runs.push({ from: runStart, to: Math.max(runStart, failAt ?? 1), combo: count })

  const kept = runs.filter((r) => r.to > r.from || r.combo > 0)
  const bestCombo = kept.reduce((m, r) => Math.max(m, r.combo), 0)
  const bestIndex = bestCombo > 0 ? kept.findIndex((r) => r.combo === bestCombo) : -1

  const pauses =
    timeBased && mapOk
      ? map.breaks
          .filter((b) => Number.isFinite(b.startMs) && Number.isFinite(b.endMs) && b.endMs > b.startMs)
          .map((b) => ({ from: clamp01((b.startMs - startMs) / (endMs - startMs)), to: clamp01((b.endMs - startMs) / (endMs - startMs)) }))
          .filter((p) => p.to > p.from)
      : []

  return {
    timeBased,
    startMs: timeBased ? startMs : null,
    endMs: timeBased ? endMs : null,
    runs: kept.map((r, i) => ({ ...r, best: i === bestIndex })),
    breaks,
    failAt,
    pauses,
    bestCombo,
  }
}

/** 谱面时间 → `m:ss`（向下取整到秒；负数按 0）。 */
export function formatSongTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * 从谱面摘出连击条要的时间轴：第一个物件的时刻到最后一个物件的结束（有 `endTime` 的物件取它，滑条取起点；滑条的判定时刻比起点晚，
 * `comboTimeline` 会把轴伸到最晚的判定），外加谱面的休息段。没有物件时为 `null`。
 */
export function mapTimelineOf(
  hitObjects: readonly { readonly time: number; readonly endTime?: number }[],
  breaks: readonly { readonly startTime: number; readonly endTime: number }[],
): MapTimeline | null {
  if (hitObjects.length === 0) return null
  let startMs = Number.POSITIVE_INFINITY
  let endMs = Number.NEGATIVE_INFINITY
  for (const o of hitObjects) {
    startMs = Math.min(startMs, o.time)
    endMs = Math.max(endMs, o.endTime ?? o.time)
  }
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null
  return { startMs, endMs, breaks: breaks.map((b) => ({ startMs: b.startTime, endMs: b.endTime })) }
}
