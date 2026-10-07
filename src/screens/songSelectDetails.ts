// 43d: display-only projection of the selected local difficulty. Fixed reference: pinned-b11b274d.
// BeatmapTitleWedge.cs:265-284 (length/BPM), Beatmap.cs:80-115 (most common beat length),
// IBeatmap.cs:157-162,179,189-207 (playable bounds/drain), Ruleset.cs:427-435 and mode overrides.
import type { Beatmap, HitObject, RulesetId } from '../beatmap/types.ts'
import { computeSliderGeometry } from '../beatmap/sliderPath.ts'
import { DEFAULT_BEAT_LENGTH } from '../beatmap/controlPoints.ts'
import { convertTaikoBeatmap } from '../modes/taiko/convert.ts'
import { totalColumnsFromCircleSize } from '../modes/mania/columns.ts'
import type { DifficultyStats } from './songSelectMods.ts'

export interface SongSelectDetailsSnapshot {
  source: string
  tags: readonly string[]
  lengthMs: number
  drainLengthMs: number
  bpmMin: number | null
  bpmMax: number | null
  bpmCommon: number | null
  objectStats: readonly { label: string; value: number }[]
}

/** C# Math.Round(double), including midpoint-to-even. */
export function roundDisplayValue(value: number): number {
  const floor = Math.floor(value)
  const remainder = value - floor
  if (remainder < 0.5) return floor
  if (remainder > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

export function formatSongLength(milliseconds: number, rate = 1): string {
  const seconds = roundDisplayValue(milliseconds / 1000 / rate)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function formatSongBpm(snapshot: SongSelectDetailsSnapshot, rate = 1): string {
  if (snapshot.bpmMin === null || snapshot.bpmMax === null || snapshot.bpmCommon === null) return '—'
  const low = roundDisplayValue(snapshot.bpmMin * rate)
  const high = roundDisplayValue(snapshot.bpmMax * rate)
  const common = roundDisplayValue(snapshot.bpmCommon * rate)
  return low === high ? `${low}` : `${low}–${high}（主要 ${common}）`
}

function objectEnd(beatmap: Beatmap, object: HitObject): number {
  if (object.kind === 'maniaHold' || object.kind === 'spinner') return object.endTime
  if (object.kind !== 'slider') return object.time
  // Same native osu/catch legacy slider timing as the existing object model; no ticks/stacking needed.
  const distance = computeSliderGeometry(object.controlPoints, object.expectedDistance).distance
  const timing = beatmap.controlPoints.timingPointAt(object.time)
  const sv = beatmap.controlPoints.difficultyPointAt(object.time).sliderVelocity
  const svBeatLength = -100 / sv
  const multiplier = svBeatLength < 0 ? Math.min(1000, Math.max(10, Math.fround(-svBeatLength))) / 100 : 1
  const velocity = 100 * beatmap.difficulty.sliderMultiplier / (timing.beatLength * multiplier)
  const spans = Math.abs(distance) < 1e-7 ? 1 : Math.max(1, object.slides)
  return velocity > 0 && Number.isFinite(velocity) ? object.time + spans * distance / velocity : object.time
}

export function buildSongSelectDetails(beatmap: Beatmap): SongSelectDetailsSnapshot {
  const mode = beatmap.general.mode
  let starts: readonly number[] = beatmap.hitObjects.map((object) => object.time)
  let ends: readonly number[] = mode === 'taiko' ? [] : beatmap.hitObjects.map((object) => objectEnd(beatmap, object))
  let statistics: readonly { label: string; value: number }[]
  const count = (kind: HitObject['kind']) => beatmap.hitObjects.filter((object) => object.kind === kind).length
  if (mode === 'taiko') {
    const converted = convertTaikoBeatmap(beatmap).objects
    starts = converted.map((object) => object.time)
    ends = converted.map((object) => object.kind === 'hit' ? object.time : object.endTime)
    statistics = [
      { label: '打击', value: converted.filter((object) => object.kind === 'hit').length },
      { label: '鼓卷', value: converted.filter((object) => object.kind === 'drumroll').length },
      { label: '摇铃', value: converted.filter((object) => object.kind === 'swell').length },
    ]
  } else if (mode === 'mania') {
    statistics = [{ label: '音符', value: count('circle') }, { label: '长条', value: count('maniaHold') }]
  } else if (mode === 'catch') {
    // Official CatchBeatmap.GetStatistics counts top-level Fruit/JuiceStream/BananaShower.
    statistics = [{ label: '水果', value: count('circle') }, { label: '果汁流', value: count('slider') }, { label: '香蕉雨', value: count('spinner') }]
  } else {
    statistics = [{ label: '圆圈', value: count('circle') }, { label: '滑条', value: count('slider') }, { label: '转盘', value: count('spinner') }]
  }
  const lastTime = ends.reduce((maximum, time) => Math.max(maximum, time), starts[0] ?? 0)
  const lengthMs = Math.max(0, lastTime - (starts[0] ?? 0))
  const breaks = beatmap.breaks.reduce((total, period) => total + Math.max(0, period.endTime - period.startTime), 0)
  const timings = beatmap.timingPoints
  const lastPlayableTime = ends.length ? lastTime : timings[timings.length - 1]?.time ?? 0
  const durations = new Map<number, number>()
  for (let i = 0; i < timings.length; i++) {
    const point = timings[i]
    const key = roundDisplayValue(point.beatLength * 1000) / 1000
    const start = i === 0 ? 0 : point.time
    const end = timings[i + 1]?.time ?? lastPlayableTime
    const duration = point.time > lastPlayableTime ? 0 : end - start
    durations.set(key, (durations.get(key) ?? 0) + duration)
  }
  let commonLength = DEFAULT_BEAT_LENGTH
  let longestDuration = -Infinity
  for (const [beatLength, duration] of durations) {
    if (duration > longestDuration && beatLength > 0) {
      commonLength = beatLength
      longestDuration = duration
    }
  }
  if (timings.length) {
    const rawMin = timings.reduce((minimum, point) => Math.min(minimum, point.beatLength), Infinity)
    const rawMax = timings.reduce((maximum, point) => Math.max(maximum, point.beatLength), -Infinity)
    commonLength = Math.min(rawMax, Math.max(rawMin, commonLength))
  }
  const bpms = timings.filter((point) => point.beatLength > 0).map((point) => 60000 / point.beatLength)
  return {
    source: beatmap.metadata.source,
    tags: [...beatmap.metadata.tags],
    lengthMs,
    drainLengthMs: Math.max(0, lengthMs - breaks),
    bpmMin: bpms.length ? bpms.reduce((a, b) => Math.min(a, b)) : null,
    bpmMax: bpms.length ? bpms.reduce((a, b) => Math.max(a, b)) : null,
    bpmCommon: bpms.length ? 60000 / commonLength : null,
    objectStats: statistics,
  }
}

export function songSelectDisplayAttributes(mode: RulesetId, raw: DifficultyStats, adjusted: DifficultyStats, mods: readonly string[]): readonly { label: string; value: number; original: number; maximum: number }[] {
  const attribute = (label: string, value: number, original: number, maximum = 10) => ({ label, value, original, maximum })
  if (mode === 'taiko') {
    // TaikoRuleset.cs:330; existing applyModsToBeatmap.ts uses the same HR/EZ sliderMultiplier factors.
    const speed = mods.includes('HR') ? 1.4 * 4 / 3 : mods.includes('EZ') ? 0.8 : 1
    return [attribute('OD', adjusted.od, raw.od), attribute('HP', adjusted.hp, raw.hp), attribute('SS', speed, 1, 4)]
  }
  if (mode === 'mania') {
    const keys = totalColumnsFromCircleSize(raw.cs)
    return [attribute('KC', keys, keys, 18), attribute('OD', adjusted.od, raw.od), attribute('HP', adjusted.hp, raw.hp)]
  }
  return [
    attribute('CS', adjusted.cs, raw.cs),
    attribute('AR', adjusted.ar, raw.ar),
    ...(mode === 'catch' ? [] : [attribute('OD', adjusted.od, raw.od)]),
    attribute('HP', adjusted.hp, raw.hp),
  ]
}
