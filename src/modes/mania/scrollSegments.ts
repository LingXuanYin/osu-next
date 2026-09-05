// osu!mania per-timing-point scroll speed (green-line SV) integration — PARITY.md #9.
//
// Official mania scroll speed is not a constant px/ms: each control point contributes a local
// Multiplier, and the on-screen position is a *virtual time* obtained by integrating that
// Multiplier over real time (osu.Game/Rulesets/UI/Scrolling/Algorithms/SequentialScrollAlgorithm.cs).
// The two building blocks ported here:
//
//   Multiplier(controlPoint) = ScrollSpeed(controlPoint) * mostCommonBeatLength / BeatLength(controlPoint)
//
// where ScrollSpeed is the governing green line's EffectControlPoint.ScrollSpeed (clamped to
// [0.01, 10] — EffectControlPoint.cs's ScrollSpeedBindable; NOT the [0.1, 10] range
// DifficultyControlPoint.SliderVelocityBindable uses for slider velocity, which is what
// beatmap/stacking.ts's governingTiming() and friends clamp to — a red line resets ScrollSpeed
// back to 1, matching LegacyBeatmapDecoder's one-EffectControlPoint-per-line-of-the-file model),
// BeatLength is the governing red line's ms-per-beat (clamped to [6, 60000] —
// TimingControlPoint.BeatLengthBindable — a red-line BPM change scales mania scroll speed too,
// this is real official behaviour, not something this module invents), and mostCommonBeatLength is
// Beatmap.GetMostCommonBeatLength() — see that function below for its own citation.
//
// (DrawableManiaRuleset.load() forces every control point's Velocity to 1 and folds
// SliderMultiplier into BaseBeatLength in a way that exactly cancels the base class's own
// SliderMultiplier division — net effect: SliderMultiplier has zero influence on mania scroll
// speed. ManiaRuleset.ts's loadBeatmap() must NOT divide by it; see that file's own comment.)
//
// SequentialScrollAlgorithm turns the resulting Multiplier(t) step function into a piecewise-linear
// cumulative "virtual time" curve — this file's cumulativeMs prefix sum — so that
// judgementLine-relative distance is (virtual time of the note) minus (virtual time now), scaled by
// one constant px/ms rate (ManiaRuleset.ts's pixelsPerMs, from PARITY.md #4/MSCROLL, is otherwise
// untouched). Judgement timing never touches this file — HitWindows only ever compare real ms.
//
// Pure, no pixi/DOM dependency — safe to unit-test directly under Node (tests/mania-scroll-
// segments.spec.ts).

import type { Beatmap, TimingPoint } from '../../beatmap/types'

export interface ScrollSegment {
  /** Real ms — the governing control point's own time. */
  time: number
  /** Multiplier(t) in effect from this control point until the next one (or forever, for the last). */
  multiplier: number
  /** Virtual-time prefix sum at this control point's `time` (see virtualTimeAt). */
  cumulativeMs: number
}

const DEFAULT_BEAT_LENGTH = 1000 // TimingControlPoint.DEFAULT_BEAT_LENGTH
const MIN_BEAT_LENGTH = 6
const MAX_BEAT_LENGTH = 60000 // TimingControlPoint.BeatLengthBindable
const MIN_SCROLL_SPEED = 0.01
const MAX_SCROLL_SPEED = 10 // EffectControlPoint.ScrollSpeedBindable — NOT the [0.1,10] slider-velocity range

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x))
}

/** Beatmap.GetLastObjectTime()-equivalent: the last playable time in the map, i.e. the latest
 *  hit-object end time (a mania hold's `endTime`; a tap's own `time`), or — for an (unusual) empty
 *  beatmap — the last timing point's own time, or 0 if there's neither. Only `circle`/`maniaHold`
 *  are expected in a mania beatmap (see buildNotes' own defensive skip of anything else). */
function lastObjectTime(beatmap: Beatmap): number {
  let last = 0
  let any = false
  for (const ho of beatmap.hitObjects) {
    const end = ho.kind === 'maniaHold' ? ho.endTime : ho.time
    if (!any || end > last) last = end
    any = true
  }
  if (any) return last
  const points = beatmap.timingPoints
  return points.length > 0 ? points[points.length - 1].time : 0
}

/** Port of Beatmap.GetMostCommonBeatLength(): weight each red line's beatLength by how long it
 *  governs (real ms until the next red line — the LAST red line, having no "next", extends to the
 *  beatmap's last playable time (`lastObjectTime`), NOT a weight of 0 — a common real-world shape is
 *  a short intro red line followed by one red line covering the entire rest of the map, and giving
 *  that final, dominant line zero weight would let the short intro line win the vote instead),
 *  round to 1e-3ms buckets (`Math.round(beatLength * 1000) / 1000`) so beat lengths that are
 *  extremely close but not bit-identical still merge, then take the bucket with the largest total
 *  weight (ties broken by the smaller beatLength, matching official's `.ThenBy(beatLength)`).
 *  Finally clamp that result to the full [min, max] range of every red line's own beatLength in the
 *  map, so a single stray red line can never pull the result outside the map's actual BPM range.
 *  Only uninherited (red) points participate — green lines don't have a beatLength of their own.
 *  Falls back to DEFAULT_BEAT_LENGTH (1000) when the map has no red lines at all.
 *  https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Beatmaps/Beatmap.cs */
function mostCommonBeatLength(beatmap: Beatmap): number {
  const redLines = beatmap.timingPoints
    .filter((tp) => tp.uninherited)
    .slice()
    .sort((a, b) => a.time - b.time)
  if (redLines.length === 0) return DEFAULT_BEAT_LENGTH

  const lastTime = lastObjectTime(beatmap)
  const weightByBucket = new Map<number, number>()
  for (let i = 0; i < redLines.length; i++) {
    const bucket = Math.round(redLines[i].beatLength * 1000) / 1000
    // A red line that starts after the beatmap's last playable time contributes nothing (official:
    // `if (t.Time > lastTime) return (beatLength, 0)`) — it never actually governs any real note.
    if (redLines[i].time > lastTime) {
      weightByBucket.set(bucket, weightByBucket.get(bucket) ?? 0)
      continue
    }
    // Stable-compat: the first red line is treated as governing from t=0, not its own `time`.
    const start = i === 0 ? 0 : redLines[i].time
    const end = i + 1 < redLines.length ? redLines[i + 1].time : lastTime
    const weight = Math.max(0, end - start)
    weightByBucket.set(bucket, (weightByBucket.get(bucket) ?? 0) + weight)
  }

  let bestBucket = redLines[0].beatLength
  let bestWeight = -Infinity
  for (const [bucket, weight] of weightByBucket) {
    if (weight > bestWeight || (weight === bestWeight && bucket < bestBucket)) {
      bestBucket = bucket
      bestWeight = weight
    }
  }

  const beatLengths = redLines.map((tp) => tp.beatLength)
  return clamp(bestBucket, Math.min(...beatLengths), Math.max(...beatLengths))
}

/** Builds the piecewise-linear real-ms -> virtual-ms mapping for one beatmap. One ScrollSegment per
 *  control point (red or green), sorted by time; always has at least one entry (a beatmap with no
 *  control points at all gets a single identity segment at t=0, matching "no SV" behaviour).
 *  `virtualTimeAt` is the query side of this — call this once per beatmap load, that once per
 *  frame. */
export function buildScrollSegments(beatmap: Beatmap): ScrollSegment[] {
  const commonBeatLength = mostCommonBeatLength(beatmap)
  const points: TimingPoint[] = beatmap.timingPoints.slice().sort((a, b) => a.time - b.time)

  if (points.length === 0) return [{ time: 0, multiplier: 1, cumulativeMs: 0 }]

  let currentBeatLength = DEFAULT_BEAT_LENGTH
  let currentScrollSpeed = 1
  const segments: ScrollSegment[] = []
  for (const tp of points) {
    if (tp.uninherited) {
      currentBeatLength = clamp(tp.beatLength, MIN_BEAT_LENGTH, MAX_BEAT_LENGTH)
      currentScrollSpeed = 1 // a red line resets ScrollSpeed back to 1, same as official
    } else {
      currentScrollSpeed = clamp(tp.sliderVelocityMultiplier, MIN_SCROLL_SPEED, MAX_SCROLL_SPEED)
    }
    segments.push({ time: tp.time, multiplier: currentScrollSpeed * commonBeatLength / currentBeatLength, cumulativeMs: 0 })
  }

  // Prefix-sum the virtual-time curve: segments[0] anchors virtual==real at the very first control
  // point, every following point accumulates (real-ms elapsed since the previous point) x (the
  // multiplier that was in effect over that span, i.e. the *previous* segment's).
  segments[0].cumulativeMs = segments[0].time
  for (let i = 1; i < segments.length; i++) {
    segments[i].cumulativeMs = segments[i - 1].cumulativeMs + (segments[i].time - segments[i - 1].time) * segments[i - 1].multiplier
  }

  return segments
}

/** Real ms -> virtual ms, per the piecewise-linear curve `segments` describes. Binary-searches for
 *  the governing segment, then linearly interpolates/extrapolates from it. `t` before the first
 *  segment or after the last one extrapolates using that boundary segment's own multiplier (a
 *  beatmap's SV never "runs out" — the first/last control point's rate is assumed to extend to
 *  ±infinity, matching how a note can spawn/fall before the map's first timing point or after its
 *  last one). */
export function virtualTimeAt(segments: ScrollSegment[], t: number): number {
  const first = segments[0]
  if (t <= first.time) return first.cumulativeMs + (t - first.time) * first.multiplier

  const last = segments[segments.length - 1]
  if (t >= last.time) return last.cumulativeMs + (t - last.time) * last.multiplier

  let lo = 0
  let hi = segments.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (segments[mid].time <= t) lo = mid
    else hi = mid - 1
  }
  const seg = segments[lo]
  return seg.cumulativeMs + (t - seg.time) * seg.multiplier
}
