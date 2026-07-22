// Editor-only distance snap (阶段8 编辑器 #16). Pure functions ported from
// osu.Game/Rulesets/Edit/ComposerDistanceSnapProvider.cs + osu.Game/Screens/Edit/Compose/
// Components/CircularDistanceSnapGrid.cs — see the task spec's officialSourceCitations for the
// exact symbols. No UI/Pixi/EditorState here on purpose: OsuEditorCanvas.svelte is the only
// caller, and keeping this a standalone module makes the arithmetic testable without a browser.
//
// `governingTiming` duplicates beatmap/stacking.ts's private helper of the same name rather than
// importing it — this repo's convention (confirmed by TaikoEditorTimeline.svelte /
// CatchEditorCanvas.svelte / modes/osu/gameplayObjects.ts each re-deriving the same
// pixelsPerBeat = sliderMultiplier*100*SV formula locally) is that this handful-of-lines timing
// lookup is cheap enough to duplicate per module rather than factor out.

import type { Beatmap } from '../../beatmap/types'

export interface GoverningTiming {
  beatLength: number
  sliderVelocityMultiplier: number
}

/** The uninherited beatLength and inherited SV multiplier in effect at `time` (SV clamped to
 *  [0.1, 10], matching stacking.ts/classic.ts's existing clamp). Falls back to a 1000ms beat and
 *  SV=1 when the beatmap has no uninherited timing point at all (mirrors stacking.ts). */
export function governingTiming(beatmap: Beatmap, time: number): GoverningTiming {
  let beatLength = beatmap.timingPoints.find((tp) => tp.uninherited)?.beatLength ?? 1000
  let sliderVelocityMultiplier = 1
  for (const tp of beatmap.timingPoints) {
    if (tp.time > time) break
    if (tp.uninherited) {
      beatLength = tp.beatLength
      sliderVelocityMultiplier = 1
    } else {
      sliderVelocityMultiplier = Math.min(10, Math.max(0.1, tp.sliderVelocityMultiplier))
    }
  }
  return { beatLength, sliderVelocityMultiplier }
}

/** IBeatSnapProvider.GetBeatLengthAtTime: the beat length "pre-divided by BeatDivisor" — i.e. the
 *  osu!px-independent duration of one 1/divisor beat tick at `referenceTimeMs`. */
export function getBeatLengthAtDivisor(beatmap: Beatmap, referenceTimeMs: number, divisor: number): number {
  const { beatLength } = governingTiming(beatmap, referenceTimeMs)
  return beatLength / Math.max(1, divisor)
}

/**
 * ComposerDistanceSnapProvider.GetBeatSnapDistance: the osu!px distance one 1/divisor beat tick
 * covers at the given slider velocity. Deliberately does NOT depend on beatLength (dividing by
 * divisor and multiplying by SV*sliderMultiplier cancel it out — see the task spec's derivation)
 * and does NOT include DistanceSpacingMultiplier (osu!'s own UserControl separates that out;
 * callers wanting the on-screen ring spacing pass `svMultiplier * distanceSpacingMultiplier`,
 * see OsuEditorCanvas.svelte's effectiveSvMultiplier).
 */
export function getBeatSnapDistance(beatmap: Beatmap, divisor: number, svMultiplier = 1): number {
  return (beatmap.difficulty.sliderMultiplier * 100 * svMultiplier) / Math.max(1, divisor)
}

/** ComposerDistanceSnapProvider.DurationToDistance. */
export function durationToDistance(
  beatmap: Beatmap,
  durationMs: number,
  referenceTimeMs: number,
  divisor: number,
  svMultiplier = 1,
): number {
  const beatLengthAtDivisor = getBeatLengthAtDivisor(beatmap, referenceTimeMs, divisor)
  if (beatLengthAtDivisor <= 0) return 0
  return (durationMs / beatLengthAtDivisor) * getBeatSnapDistance(beatmap, divisor, svMultiplier)
}

/** ComposerDistanceSnapProvider.DistanceToDuration. */
export function distanceToDuration(
  beatmap: Beatmap,
  distance: number,
  referenceTimeMs: number,
  divisor: number,
  svMultiplier = 1,
): number {
  const beatSnapDistance = getBeatSnapDistance(beatmap, divisor, svMultiplier)
  if (beatSnapDistance <= 0) return 0
  return (distance / beatSnapDistance) * getBeatLengthAtDivisor(beatmap, referenceTimeMs, divisor)
}

/**
 * IBeatSnapProvider.SnapTime: rounds `timeMs` to the nearest 1/divisor-beat tick of whichever
 * uninherited timing point governs it (the last one at-or-before `timeMs`, or the first one if
 * `timeMs` precedes every timing point — the grid extends both directions from there). Falls back
 * to a plain integer round when the beatmap carries no uninherited timing point at all.
 */
export function snapTimeToDivisor(beatmap: Beatmap, timeMs: number, divisor: number): number {
  const points = beatmap.timingPoints.filter((tp) => tp.uninherited)
  if (points.length === 0) return Math.round(timeMs)
  let governing = points[0]
  for (const tp of points) {
    if (tp.time > timeMs) break
    governing = tp
  }
  const beatLength = governing.beatLength > 0 ? governing.beatLength : 1000
  const step = beatLength / Math.max(1, divisor)
  const offset = timeMs - governing.time
  return governing.time + Math.round(offset / step) * step
}

/**
 * ComposerDistanceSnapProvider.FindSnappedDistance: converts a raw candidate distance from
 * `referenceTimeMs` into the nearest distance whose corresponding duration lands exactly on a
 * 1/divisor beat tick. Rounding a duration up to the *next* tick would place the new object at a
 * time that hasn't "happened" yet relative to the raw candidate (snapTimeToDivisor rounds to
 * nearest, not down) — GetBeatLengthAtTime's citation confirms it's pre-divided by `divisor`, so
 * stepping back by exactly one tick (not a whole beat) is the correct correction.
 */
export function findSnappedDistance(
  beatmap: Beatmap,
  distance: number,
  referenceTimeMs: number,
  divisor: number,
  svMultiplier = 1,
): number {
  const actualDuration = distanceToDuration(beatmap, distance, referenceTimeMs, divisor, svMultiplier)
  let snappedTime = snapTimeToDivisor(beatmap, referenceTimeMs + actualDuration, divisor)
  const step = getBeatLengthAtDivisor(beatmap, referenceTimeMs, divisor)
  if (snappedTime > referenceTimeMs + actualDuration + 1) snappedTime -= step
  return durationToDistance(beatmap, snappedTime - referenceTimeMs, referenceTimeMs, divisor, svMultiplier)
}

/**
 * CircularDistanceSnapGrid.GetSnappedPosition's bias: FindSnappedDistance alone rounds a candidate
 * distance to whichever tick's *duration* is nearest, which in practice reads as "round down" from
 * the cursor's raw distance (SnapTime's rounding is centred on the tick, not on the gap between
 * ticks). Adding half a tick before calling findSnappedDistance re-centres that rounding on the gap
 * ("round to nearest ring" instead of "round down to the ring at-or-before"), and flooring at one
 * tick matches "never snap towards zero" — a barely-moved cursor still places at ring 1, not on top
 * of the reference object.
 */
export function biasForNearestRing(rawDistance: number, tickDistance: number): number {
  if (tickDistance <= 0) return rawDistance
  return Math.max(tickDistance, rawDistance + tickDistance / 2)
}
