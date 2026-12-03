// #17 PR-B：结算页数据带里的命中偏差刻度条（G1「gauge」）：一条斜切的横轨，标出 300 判定窗、±1σ 色块（评级色）、±2σ 淡带、平均偏差的指针，
// 旁边是大号的 UR。纯函数，组件（`DeviationGauge.svelte`）只把这里的 0..1 位置换成像素。
//
// 数从哪来：UR 与平均偏差照官方 `HitEventExtensions`（本仓 `scoring/unstableRate.ts`：UR 逐事件除以游玩速率、平均偏差不除），
// 所以条上写的两个数与展开统计里的 `results-unstable-rate` / `results-average-error` 是同一个值。
// 位置统一用真实时间（毫秒 ÷ 游玩速率）：σ = UR / 10 本来就是；指针取 平均偏差 ÷ 速率，判定窗取 谱面时间的窗 ÷ 速率（DT 下窗在真实时间里变窄，与偏差同一把尺）。
// 不开变速 mod 时两种口径完全相同。
//
// 刻度的半幅（`domainMs`）随判定窗走：2.5 倍窗宽、取整到 10 ms（窗占轨长的 40%，任何 OD 下看到的「窗 vs 色块」比例都一样）；不知道窗时按偏差自己定，至少 ±50。
// 落在刻度外的部分钉在轨的两端，并标出被钉住（`clamped*`），组件在那一端画一个缺口箭头，不画到轨外。

import type { HitEvent } from '../../scoring/hitEvent.ts'
import { affectsUnstableRate, calculateAverageHitError, computeUnstableRate } from '../../scoring/unstableRate.ts'

export interface GaugeSpan {
  /** 轨上的起止（0 = 最早端，1 = 最晚端）。 */
  readonly from: number
  readonly to: number
  /** 这一端超出刻度、被钉在轨端。 */
  readonly clampedFrom: boolean
  readonly clampedTo: boolean
}

export interface GaugeTick {
  readonly ms: number
  readonly at: number
  readonly kind: 'edge' | 'window' | 'zero'
}

export interface GaugeModel {
  /** 计入统计的命中数（有判定窗且命中）。0 时下面的读数都是 `null`。 */
  readonly hits: number
  /** UR（官方口径）。 */
  readonly ur: number | null
  /** 平均偏差（官方口径，正 = 偏晚）。 */
  readonly meanMs: number | null
  /** 真实时间里的判定窗半宽（ms）；不知道时 `null`。 */
  readonly windowMs: number | null
  /** 刻度半幅（ms，真实时间）。 */
  readonly domainMs: number
  readonly ticks: readonly GaugeTick[]
  readonly windowBand: GaugeSpan | null
  /** ±1σ 与 ±2σ（以平均偏差为中心）。 */
  readonly sigma: GaugeSpan | null
  readonly sigma2: GaugeSpan | null
  /** 平均偏差的指针。`clamped`：−1 钉在最早端，1 钉在最晚端，0 在轨内。 */
  readonly needle: { readonly at: number; readonly clamped: -1 | 0 | 1 } | null
}

const MIN_DOMAIN_MS = 30
const FALLBACK_DOMAIN_MS = 50
const WINDOW_TO_DOMAIN = 2.5

const ceil10 = (ms: number): number => Math.ceil(ms / 10 - 1e-9) * 10

/** 刻度半幅：有判定窗时 2.5 倍窗宽取整到 10；没有时按 |平均| + 2.5σ，至少 ±50。 */
export function gaugeDomainMs(windowMs: number | null, meanMs: number | null, sdMs: number | null): number {
  if (windowMs !== null && Number.isFinite(windowMs) && windowMs > 0) return Math.max(MIN_DOMAIN_MS, ceil10(windowMs * WINDOW_TO_DOMAIN))
  if (meanMs === null || sdMs === null || !Number.isFinite(meanMs) || !Number.isFinite(sdMs)) return FALLBACK_DOMAIN_MS
  return Math.max(FALLBACK_DOMAIN_MS, ceil10(Math.abs(meanMs) + 2.5 * sdMs))
}

function position(ms: number, domain: number): { at: number; clamped: -1 | 0 | 1 } {
  if (ms <= -domain) return { at: 0, clamped: ms < -domain ? -1 : 0 }
  if (ms >= domain) return { at: 1, clamped: ms > domain ? 1 : 0 }
  return { at: (ms + domain) / (2 * domain), clamped: 0 }
}

function span(fromMs: number, toMs: number, domain: number): GaugeSpan {
  const a = position(fromMs, domain)
  const b = position(toMs, domain)
  return { from: a.at, to: b.at, clampedFrom: a.clamped !== 0, clampedTo: b.clamped !== 0 }
}

/**
 * 刻度条的模型。`greatWindowMs` 是谱面时间里 300（Great）判定窗的半宽（`resultsTimingWindow.ts` 按模式与 mods 算）；catch、详情页没有谱面时传 `null`。
 */
export function deviationGauge(events: readonly HitEvent[], greatWindowMs: number | null): GaugeModel {
  const timed = events.filter(affectsUnstableRate)
  const rate = timed.length > 0 ? timed.reduce((sum, e) => sum + e.gameplayRate, 0) / timed.length : 1
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1
  const windowMs = greatWindowMs !== null && Number.isFinite(greatWindowMs) && greatWindowMs > 0 ? greatWindowMs / safeRate : null
  const ur = timed.length > 0 ? computeUnstableRate(timed) : null
  const meanMs = timed.length > 0 ? calculateAverageHitError(timed) : null
  const sdMs = ur === null ? null : ur / 10
  const meanReal = meanMs === null ? null : meanMs / safeRate
  const domainMs = gaugeDomainMs(windowMs, meanReal, sdMs)

  const ticks: GaugeTick[] = [{ ms: -domainMs, at: 0, kind: 'edge' }]
  if (windowMs !== null && windowMs < domainMs) {
    ticks.push({ ms: -windowMs, at: position(-windowMs, domainMs).at, kind: 'window' })
  }
  ticks.push({ ms: 0, at: 0.5, kind: 'zero' })
  if (windowMs !== null && windowMs < domainMs) {
    ticks.push({ ms: windowMs, at: position(windowMs, domainMs).at, kind: 'window' })
  }
  ticks.push({ ms: domainMs, at: 1, kind: 'edge' })

  const centred = meanReal !== null && sdMs !== null && Number.isFinite(meanReal) && Number.isFinite(sdMs)
  return {
    hits: timed.length,
    ur,
    meanMs,
    windowMs,
    domainMs,
    ticks,
    windowBand: windowMs === null ? null : span(-windowMs, windowMs, domainMs),
    sigma: centred ? span(meanReal - sdMs, meanReal + sdMs, domainMs) : null,
    sigma2: centred ? span(meanReal - 2 * sdMs, meanReal + 2 * sdMs, domainMs) : null,
    needle: centred ? position(meanReal, domainMs) : null,
  }
}
