// Note-density samples for a beatmap: object count per time bucket across its playable span, lightly
// smoothed. Shared by SongSelect's music visualiser and App's gameplay transition so both feed the
// exact same density ridge into <MusicVisualizer> (its `density` prop). This is raw object density
// (cheap and honest), NOT a strain/difficulty curve — see SongSelect's own note-density comment for
// the rationale. Extracted from what used to be SongSelect.densityPathFor's private `smoothed` array
// so there is one source of truth rather than two copies drifting apart.
import type { Beatmap } from '../beatmap/types'

const DENSITY_BINS = 60

/** First object time → last object's end (spinners/holds run past their start), clamped so start<=end. */
function beatmapSpan(beatmap: Beatmap): { start: number; end: number } {
  const objects = beatmap.hitObjects
  if (objects.length === 0) return { start: 0, end: 0 }
  const last = objects[objects.length - 1]
  const end = last.kind === 'spinner' || last.kind === 'maniaHold' ? last.endTime : last.time
  return { start: objects[0].time, end: Math.max(objects[0].time, end) }
}

/** `DENSITY_BINS` smoothed object-count buckets, or `[]` for a map with too few objects / zero span.
 *  Un-normalised (raw smoothed counts) — <MusicVisualizer> normalises + resamples internally, so
 *  callers pass this straight through without any further processing. */
export function densitySamplesFor(beatmap: Beatmap): number[] {
  const objects = beatmap.hitObjects
  if (objects.length < 2) return []
  const { start, end } = beatmapSpan(beatmap)
  const span = end - start
  if (span <= 0) return []
  const counts = new Array<number>(DENSITY_BINS).fill(0)
  for (const o of objects) {
    const idx = Math.min(DENSITY_BINS - 1, Math.max(0, Math.floor(((o.time - start) / span) * DENSITY_BINS)))
    counts[idx]++
  }
  return counts.map((_, i) => {
    const prev = counts[i - 1] ?? counts[i]
    const next = counts[i + 1] ?? counts[i]
    return (prev + counts[i] * 2 + next) / 4
  })
}
