// #160: the shared pre-processing of every arcade converter. `extractRhythm` turns the objects of any source mode
// (osu!, taiko, catch, mania) into one list of rhythm events; each arcade mode then builds its own objects from them.
//
// Read-only use of existing pure functions: `sliderDurationMs` (slider / drum roll / juice stream length),
// `computeSliderGeometry` + `positionAtProgress` (slider path samples), `ControlPointInfo.timingPointAt` (beat length) and
// the mania column mapping (`columnFromX`, `effectiveTotalColumnsFromCircleSize`). None of them is changed.
//
// Determinism: a pure function of the beatmap; output sorted by time, ties keep the source object order.

import type { Beatmap, HitObject, HitSample, RulesetId } from '../../beatmap/types.ts'
import { sliderDurationMs } from '../../beatmap/parser.ts'
import { computeSliderGeometry, positionAtProgress } from '../../beatmap/sliderPath.ts'
import { columnFromX, effectiveTotalColumnsFromCircleSize } from '../../modes/mania/columns.ts'

export type RhythmKind = 'tap' | 'span' | 'spin'
export type RhythmAccent = 'normal' | 'whistle' | 'finish' | 'clap'

export interface RhythmPoint {
  readonly x: number
  readonly y: number
}

export interface RhythmEvent {
  readonly time: number
  /** Equals `time` for taps. */
  readonly endTime: number
  /** `span`: slider / hold note / drum roll / juice stream; `spin`: spinner / swell / banana shower. */
  readonly kind: RhythmKind
  readonly source: RulesetId
  /** osu! pixels (0..512, 0..384). Mania sources use the column centre for `x`. */
  readonly x: number
  readonly y: number
  /** Only mania sources have a column. */
  readonly column: number | null
  /** Slider repeat count (`slides`); 1 for everything else. */
  readonly spanCount: number
  /** Absolute osu!-pixel samples along a slider path; only when `samplePaths` is on, otherwise `null`. */
  readonly path: readonly RhythmPoint[] | null
  /** From the head samples; taiko rim / centre / strong are expressed through it as well. */
  readonly accent: RhythmAccent
  readonly newCombo: boolean
  /** Beat length of the timing point in effect at `time`. */
  readonly beatLength: number
  readonly samples: readonly HitSample[]
}

export interface ExtractRhythmOptions {
  /** Sample slider paths into `RhythmEvent.path` (costs a geometry pass per slider). Default off. */
  readonly samplePaths?: boolean
}

/** Official osu! sliders use OptimiseCatmull; legacy conversions (taiko, catch, mania sliders) do not. */
function optimiseCatmullFor(beatmap: Beatmap): boolean {
  return beatmap.general.mode === 'osu'
}

/** End time of a source object (slider: start plus the whole travel; spinner and hold: `endTime`; circle: start). */
export function objectEndTime(beatmap: Beatmap, o: HitObject): number {
  switch (o.kind) {
    case 'slider':
      return o.time + sliderDurationMs(beatmap, o, { optimiseCatmull: optimiseCatmullFor(beatmap) })
    case 'spinner':
    case 'maniaHold':
      return o.endTime
    default:
      return o.time
  }
}

function accentOf(samples: readonly HitSample[]): RhythmAccent {
  let whistle = false
  let clap = false
  for (const s of samples) {
    if (s.name === 'hitfinish') return 'finish'
    if (s.name === 'hitclap') clap = true
    else if (s.name === 'hitwhistle') whistle = true
  }
  if (clap) return 'clap'
  return whistle ? 'whistle' : 'normal'
}

const PATH_SPACING = 8
const PATH_MAX_POINTS = 64

function samplePath(beatmap: Beatmap, o: Extract<HitObject, { kind: 'slider' }>): RhythmPoint[] {
  const geometry = computeSliderGeometry(o.controlPoints, o.expectedDistance, { optimiseCatmull: optimiseCatmullFor(beatmap) })
  const count = Math.min(PATH_MAX_POINTS, Math.max(2, Math.ceil(geometry.distance / PATH_SPACING) + 1))
  const points: RhythmPoint[] = []
  for (let i = 0; i < count; i++) {
    const p = positionAtProgress(geometry, i / (count - 1))
    points.push({ x: o.x + p.x, y: o.y + p.y })
  }
  return points
}

export function extractRhythm(beatmap: Beatmap, options: ExtractRhythmOptions = {}): RhythmEvent[] {
  const source = beatmap.general.mode
  const maniaColumns = source === 'mania' ? effectiveTotalColumnsFromCircleSize(beatmap.difficulty.circleSize) : 0
  const indexed = beatmap.hitObjects.map((o, index) => {
    const column = source === 'mania' ? columnFromX(o.x, maniaColumns) : null
    const kind: RhythmKind = o.kind === 'circle' ? 'tap' : o.kind === 'spinner' ? 'spin' : 'span'
    const event: RhythmEvent = {
      time: o.time,
      endTime: objectEndTime(beatmap, o),
      kind,
      source,
      x: column === null ? o.x : ((column + 0.5) * 512) / maniaColumns,
      y: o.y,
      column,
      spanCount: o.kind === 'slider' ? o.slides : 1,
      path: options.samplePaths === true && o.kind === 'slider' ? samplePath(beatmap, o) : null,
      accent: accentOf(o.samples),
      newCombo: o.newCombo,
      beatLength: beatmap.controlPoints.timingPointAt(o.time).beatLength,
      samples: o.samples,
    }
    return { event, index }
  })
  indexed.sort((a, b) => a.event.time - b.event.time || a.index - b.index)
  return indexed.map((e) => e.event)
}
