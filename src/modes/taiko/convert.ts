// Converts a parsed Beatmap (mode-agnostic HitObject[]) into taiko's own gameplay object model.
//
// don/kat classification and "big"/finisher detection are the standard osu!taiko convention
// (task brief + confirmed against docs/FORMATS.md §1.3 LegacyHitSoundType bits):
//   - hitSound bit0 Normal only            -> don (centre/red)
//   - hitSound bit1 Whistle or bit3 Clap   -> kat (rim/blue)
//   - hitSound bit2 Finish                 -> "big"/finisher note
//
// Slider -> drumroll, Spinner -> shake-to-fill. Scroll velocity reuses the documented slider
// velocity primitive (docs/FORMATS.md §1.2: pixelsPerBeat = SliderMultiplier*100*SV, velocity =
// pixelsPerBeat/beatLength) — taiko has no AR/scroll-speed formula in docs/ALGORITHMS.md (taiko
// scroll is not judgement-relevant, purely visual), so this is a reasonable and clearly-flagged
// re-use of the one velocity formula the spec docs do give us, not a verbatim taiko-specific port.

import type { Beatmap, HitObject, HitSoundFlags, Slider } from '../../beatmap/types'
import type { TaikoBarLine, TaikoDrumroll, TaikoHit, TaikoHitType, TaikoObject, TaikoSpinner } from './types'

/** Visual scroll-speed tuning knob — see file header note on why this isn't a source-verified constant. */
const TAIKO_SCROLL_PIXELS_PER_BEAT_BASE = 100

function classifyHitType(hitSound: HitSoundFlags): TaikoHitType {
  return hitSound.whistle || hitSound.clap ? 'kat' : 'don'
}

function beatLengthAt(beatmap: Beatmap, time: number): number {
  let beatLength = 500 // fallback ~120 BPM if the map somehow has no uninherited point yet
  for (const tp of beatmap.timingPoints) {
    if (!tp.uninherited) continue
    if (tp.time > time) break
    beatLength = tp.beatLength
  }
  return beatLength > 0 ? beatLength : 500
}

function sliderVelocityMultiplierAt(beatmap: Beatmap, time: number): number {
  let sv = 1
  for (const tp of beatmap.timingPoints) {
    if (tp.time > time) break
    sv = tp.sliderVelocityMultiplier
  }
  return sv
}

function scrollPxPerMsAt(beatmap: Beatmap, time: number): number {
  const beatLength = beatLengthAt(beatmap, time)
  const sv = sliderVelocityMultiplierAt(beatmap, time)
  const pixelsPerBeat = beatmap.difficulty.sliderMultiplier * TAIKO_SCROLL_PIXELS_PER_BEAT_BASE * sv
  return pixelsPerBeat / beatLength
}

function sliderDurationMs(beatmap: Beatmap, slider: Slider): number {
  const beatLength = beatLengthAt(beatmap, slider.time)
  const sv = sliderVelocityMultiplierAt(beatmap, slider.time)
  const velocity = (beatmap.difficulty.sliderMultiplier * 100 * sv) / beatLength // osu!px / ms
  if (velocity <= 0) return 0
  return (slider.length / velocity) * slider.slides
}

/**
 * Number of tap opportunities across a drumroll's duration. Ported concept (not exact formula —
 * ALGORITHMS.md doesn't specify taiko drumroll tick density): reuse the beatmap's SliderTickRate
 * the same way regular slider ticks are spaced (beatLength / tickRate), clamped to a sane range.
 */
function drumrollTickCount(beatmap: Beatmap, startTime: number, durationMs: number): number {
  const beatLength = beatLengthAt(beatmap, startTime)
  const tickRate = Math.max(0.5, beatmap.difficulty.sliderTickRate)
  const interval = Math.max(30, beatLength / tickRate)
  return Math.max(0, Math.min(1000, Math.floor(durationMs / interval)))
}

/**
 * Hits/sec required to fill a spinner. Not sourced from ALGORITHMS.md (taiko spinner requirement
 * counts aren't covered there) — a documented, tunable approximation: scales 5..7.5 hits/sec with OD.
 */
function computeSpinnerRequiredHits(durationMs: number, overallDifficulty: number): number {
  const hitsPerSecond = 5 + (overallDifficulty / 10) * 2.5
  return Math.max(4, Math.round((durationMs / 1000) * hitsPerSecond))
}

export interface ConvertedTaikoBeatmap {
  objects: TaikoObject[]
  /** Total hit-object count (notes + drumrolls + spinners), used by AccumulatingHealthProcessor. */
  hitObjectCount: number
  /** Purely-visual bar line markers -- see generateBarLines() below and types.ts's TaikoBarLine doc. */
  barLines: TaikoBarLine[]
}

function objectEndTime(obj: TaikoObject): number {
  return obj.kind === 'hit' ? obj.time : obj.endTime
}

/**
 * Bar line time markers, one per full measure (not per beat) -- mirrors ppy/osu's
 * BarLineGenerator.cs, confirmed live against the algorithm it uses (verified via
 * https://github.com/ppy/osu/issues/9919, which quotes BarLineGenerator's own expression while
 * discussing why the grouping can look arbitrary -- that "every-N-measures" major grouping is
 * official behaviour, not a bug this port should improve on):
 *   - lines are spaced `beatLength * meter` apart (one per measure), not `beatLength` apart
 *   - `major` = `barIndex % meter === 0`, with barIndex counting measures since the *current*
 *     uninherited timing point and resetting to 0 at the next one
 *   - `omitFirstBarLine` (a documented per-timing-point flag, e.g. for a pickup/anacrusis measure)
 *     skips drawing the line exactly at a section's own start time, without disturbing the modulo
 *     count for the lines after it
 * Runs until `endTime` (the last hit object's own end, +lookahead handled by the caller) for the
 * final section, or the next uninherited point's time for every earlier one.
 */
function generateBarLines(beatmap: Beatmap, endTime: number): TaikoBarLine[] {
  const lines: TaikoBarLine[] = []
  const uninherited = beatmap.timingPoints.filter((tp) => tp.uninherited).sort((a, b) => a.time - b.time)
  for (let i = 0; i < uninherited.length; i++) {
    const tp = uninherited[i]
    const sectionEnd = i + 1 < uninherited.length ? uninherited[i + 1].time : endTime
    const meter = Math.max(1, Math.floor(tp.meter) || 4)
    const barLength = tp.beatLength * meter
    if (barLength <= 0) continue
    let barIndex = 0
    for (let t = tp.time; t < sectionEnd; t += barLength) {
      if (!(barIndex === 0 && tp.omitFirstBarLine)) {
        lines.push({ time: t, major: barIndex % meter === 0, pxPerMs: scrollPxPerMsAt(beatmap, t) })
      }
      barIndex++
    }
  }
  return lines
}

export function convertTaikoBeatmap(beatmap: Beatmap): ConvertedTaikoBeatmap {
  const objects: TaikoObject[] = []
  const overallDifficulty = beatmap.difficulty.overallDifficulty

  for (const ho of beatmap.hitObjects as HitObject[]) {
    if (ho.kind === 'circle') {
      const hit: TaikoHit = {
        kind: 'hit',
        time: ho.time,
        pxPerMs: scrollPxPerMsAt(beatmap, ho.time),
        hitType: classifyHitType(ho.hitSound),
        big: ho.hitSound.finish,
        judged: false,
        result: null,
        strong: false,
      }
      objects.push(hit)
    } else if (ho.kind === 'slider') {
      const durationMs = sliderDurationMs(beatmap, ho)
      const endTime = ho.time + durationMs
      const drumroll: TaikoDrumroll = {
        kind: 'drumroll',
        time: ho.time,
        pxPerMs: scrollPxPerMsAt(beatmap, ho.time),
        endTime,
        big: ho.hitSound.finish,
        totalTicks: drumrollTickCount(beatmap, ho.time, durationMs),
        ticksHit: 0,
        finalized: false,
      }
      objects.push(drumroll)
    } else if (ho.kind === 'spinner') {
      const durationMs = ho.endTime - ho.time
      const spinner: TaikoSpinner = {
        kind: 'spinner',
        time: ho.time,
        pxPerMs: scrollPxPerMsAt(beatmap, ho.time),
        endTime: ho.endTime,
        requiredHits: computeSpinnerRequiredHits(durationMs, overallDifficulty),
        hitsSoFar: 0,
        lastHitType: null,
        finalized: false,
      }
      objects.push(spinner)
    }
    // maniaHold objects are not expected in a taiko-mode beatmap; ignored defensively if present.
  }

  objects.sort((a, b) => a.time - b.time)

  let endTime = 0
  for (const obj of objects) endTime = Math.max(endTime, objectEndTime(obj))
  const barLines = generateBarLines(beatmap, endTime)

  return { objects, hitObjectCount: objects.length, barLines }
}
