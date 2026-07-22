// Results-screen hit error statistics (PARITY #19 — 结算页判定分布图 + Unstable Rate). Pure
// functions only, no Svelte/DOM: Results.svelte is the sole rendering consumer, and
// tests/gameplay-hiterror.spec.ts imports these directly to check known offset sequences against
// hand-computed expectations, independent of anything rendered.
//
// Ports two small pieces of official osu!lazer scoring/ranking code:
//   - `osu.Game/Rulesets/Scoring/HitEventExtensions.cs` — `AffectsUnstableRate`,
//     `CalculateUnstableRate`, `CalculateAverageHitError`.
//   - `osu.Game/Screens/Ranking/Statistics/HitEventTimingDistributionGraph.cs` — the binning.
//
// ---- What "counts" here, and why there's no separate filter flag on HitEvent itself ----------
// Official `AffectsUnstableRate` is `hitObject.HitWindows != HitWindows.Empty && result.IsHit()`
// — drop anything without a real timing window, then drop Miss (`IsHit()` is false for
// None/IgnoreMiss/Miss/SmallTickMiss/LargeTickMiss/ComboBreak). The object-type half of that (miss
// aside) is already enforced upstream, at the *recording* site, by every ruleset — mirroring how
// each official `XRuleset.CreateStatisticsForScore` pre-filters `score.HitEvents` by object type
// before handing it to `HitEventTimingDistributionGraph`/`UnstableRate`/`AverageHitError`:
//   - `OsuRuleset.onWholeResultJudged` only pushes for `circleHead`/`sliderHead` — sliderTail,
//     slider ticks/repeats, and spinners never reach `hitEvents` at all (see that method's own
//     doc), matching official `HitEvents.Where(e => e.HitObject is HitCircle && !(... is
//     SliderTailCircle))`.
//   - `TaikoRuleset.applyHitJudgement` is the only push site and it's `TaikoHit`-only — drumrolls
//     and swells never call it, matching official `HitEvents.Where(e => e.HitObject is Hit)`.
//   - `ManiaRuleset.recordHitEvent` is called for every note event (tap, hold head, hold tail)
//     unfiltered, matching official mania's lack of any object-type filter.
//   - `CatchRuleset` never pushes to `hitEvents` at all (`CatchHitObject.CreateHitWindows() =>
//     HitWindows.Empty` — no real timing window exists in that mode, official or otherwise).
// So the only filter these functions need to apply themselves is the Miss exclusion.
import type { HitEvent, JudgementResult } from '../modes/shared/Ruleset'

function timedNonMiss(events: readonly HitEvent[]): readonly HitEvent[] {
  return events.filter((e) => e.result !== 'miss')
}

/** `HitEventTimingDistributionGraph.timing_distribution_bins` — bins on *each side* of centre. */
export const TIMING_DISTRIBUTION_BINS = 50
/** Centre bin plus 50 either side. */
export const TOTAL_BINS = TIMING_DISTRIBUTION_BINS * 2 + 1
/** Index of the "perfectly on time" bin within `HitDistribution.bins`. */
export const CENTRE_BIN_INDEX = TIMING_DISTRIBUTION_BINS

/** `Math.Max(1, Math.Ceiling(maxAbsTimeOffset / 50))`. An empty/all-zero input yields the
 *  divide-by-zero-safe floor of `1` — harmless, since bin size is only ever used as a divisor and
 *  there's nothing to divide when there's no data. */
export function computeBinSize(offsetsMs: readonly number[]): number {
  let maxAbs = 0
  for (const o of offsetsMs) {
    const a = Math.abs(o)
    if (a > maxAbs) maxAbs = a
  }
  return Math.max(1, Math.ceil(maxAbs / TIMING_DISTRIBUTION_BINS))
}

export interface HitDistribution {
  binSize: number
  /** `TOTAL_BINS` entries, centre at `CENTRE_BIN_INDEX`; each is a per-judgement-tier count for
   *  that bin. Miss is never a key here — it never reaches this histogram at all (see this file's
   *  header), matching official `HitEventTimingDistributionGraph`'s complete absence of a Miss
   *  column/bar. */
  bins: Partial<Record<JudgementResult, number>>[]
  /** Tallest single bin's *stacked* total (sum across tiers in that bin), for normalising bar
   *  heights. `0` when every bin is empty (no participating events at all). */
  maxCount: number
}

/** `HitEventTimingDistributionGraph.updateDisplay`'s binning: each event's `offsetMs / binSize`
 *  rounds to the nearest integer bin offset from centre; `index = CENTRE_BIN_INDEX + that`,
 *  dropped if it falls outside `[0, TOTAL_BINS)`. Exact `.5` midpoints alternate between rounding
 *  up and down — a local toggle, flipped every time a midpoint is hit, walked in judged order
 *  (the array's own push order) — rather than always resolving the same way, so that events
 *  sitting exactly on a bin boundary don't all pile onto the same side and visibly skew the
 *  histogram whenever `binSize` divides evenly into every offset. */
export function buildDistributionBins(events: readonly HitEvent[]): HitDistribution {
  const timed = timedNonMiss(events)
  const binSize = computeBinSize(timed.map((e) => e.offsetMs))
  const bins: Partial<Record<JudgementResult, number>>[] = Array.from({ length: TOTAL_BINS }, () => ({}))

  let roundUp = true
  for (const e of timed) {
    const raw = e.offsetMs / binSize
    const floor = Math.floor(raw)
    const frac = raw - floor
    let rounded: number
    if (Math.abs(frac - 0.5) < 1e-9) {
      rounded = roundUp ? floor + 1 : floor
      roundUp = !roundUp
    } else {
      // Never itself a .5 case past this point, so JS's own Math.round (nearest, no tie to break)
      // is unambiguous here regardless of sign.
      rounded = Math.round(raw)
    }
    const index = CENTRE_BIN_INDEX + rounded
    // Outside the plotted range — dropped, not clamped, mirroring official's own range check. In
    // practice this never fires here: `binSize` is derived from this same batch's own largest
    // |offsetMs| (see computeBinSize), so every event's |offsetMs|/binSize is bounded by
    // maxAbs/binSize <= 50, structurally in-range. Official's version of this check exists because
    // its `binOffset` also folds in an interactive "preview offset" the user can drag to shift the
    // plot independently of binSize — a feature this project doesn't have — so the branch is
    // dead-but-correct here rather than provably unreachable in general.
    if (index < 0 || index >= TOTAL_BINS) continue
    const bin = bins[index]
    bin[e.result] = (bin[e.result] ?? 0) + 1
  }

  let maxCount = 0
  for (const bin of bins) {
    let total = 0
    for (const key in bin) total += bin[key as JudgementResult] ?? 0
    if (total > maxCount) maxCount = total
  }

  return { binSize, bins, maxCount }
}

/** `HitEventExtensions.CalculateAverageHitError` — arithmetic mean of the timing-bearing, non-miss
 *  offsets (no `GameplayRate` normalisation, unlike `computeUnstableRate` below — official doesn't
 *  apply one here either). `null` (not `0`) when there's nothing to average, matching how the
 *  results screen actually presents "no data" (official `AverageHitError.DisplayValue` falls back
 *  to "(not available)" rather than a misleading "0.00 ms"). */
export function computeAverageHitError(events: readonly HitEvent[]): number | null {
  const timed = timedNonMiss(events)
  if (timed.length === 0) return null
  let sum = 0
  for (const e of timed) sum += e.offsetMs
  return sum / timed.length
}

/** `HitEventExtensions.CalculateUnstableRate` — `10 * populationStdDev(offsets)`: the sum of
 *  squared deviations is divided by `n`, not `n - 1`. Official code accumulates this with a
 *  Welford online pass (mean/variance updated incrementally per judgement, needed for the HUD's
 *  live O(1) updates during play — see `UnstableRateCounter`, not in scope for this results-screen
 *  statistic); this is a plain two-pass computation (mean first, then variance) instead, since this
 *  is computed once, after the play has already ended, over a fixed array — the two are
 *  numerically equivalent for static data, and Welford's whole advantage (not revisiting the array
 *  on every new sample) doesn't apply to a one-shot batch calculation.
 *
 *  Returns `null` (not the raw formula's `0`) when there's no participating sample — matching how
 *  the results screen actually presents this (official `UnstableRate.DisplayValue` shows
 *  "(not available)"; a bare `0` would misleadingly read as a suspiciously perfect play instead of
 *  "no data"). */
export function computeUnstableRate(events: readonly HitEvent[]): number | null {
  const timed = timedNonMiss(events)
  if (timed.length === 0) return null
  let sum = 0
  for (const e of timed) sum += e.offsetMs
  const mean = sum / timed.length
  let sumSquares = 0
  for (const e of timed) sumSquares += (e.offsetMs - mean) ** 2
  const variance = sumSquares / timed.length
  return 10 * Math.sqrt(variance)
}
