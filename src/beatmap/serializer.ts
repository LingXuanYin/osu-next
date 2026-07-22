// Serializer for the .osu text beatmap format (format v14) — the write-side counterpart to
// parser.ts. Field names/order/encodings are kept in exact symmetry with parser.ts's decode
// logic (docs/FORMATS.md Part 1 is the ground truth both sides are checked against); see that
// file for the bit-layout/field-syntax citations this mirrors.

import type {
  Beatmap, HitObject, HitSample, HitSoundFlags, SampleSetName, SliderCurveType, TimingPoint,
} from './types'

const MODE_TO_ID: Record<Beatmap['general']['mode'], number> = { osu: 0, taiko: 1, catch: 2, mania: 3 }

const SAMPLE_SET_INDEX: Record<SampleSetName, number> = { None: 0, Normal: 1, Soft: 2, Drum: 3 }
function sampleSetIndex(name: SampleSetName): number { return SAMPLE_SET_INDEX[name] ?? 0 }

const CURVE_LETTER: Record<SliderCurveType, string> = {
  bezier: 'B', centripetalCatmullRom: 'C', linear: 'L', perfectCircle: 'P',
}

// JS's default number->string conversion always produces the shortest decimal string that
// round-trips back to the exact same float via Number(...) (and correctly handles "NaN", which
// docs/FORMATS.md §1.2 notes is a legitimate value for an inherited timing point's beatLength) —
// so plain String(n) is already the correct, symmetric encoding for every decimal field here.
function dec(n: number): string { return String(n) }
function int(n: number): string { return String(Math.round(n)) }

function bool01(b: boolean): string { return b ? '1' : '0' }

function hitSoundFlagsToInt(f: HitSoundFlags): number {
  return (f.normal ? 1 : 0) | (f.whistle ? 2 : 0) | (f.finish ? 4 : 0) | (f.clap ? 8 : 0)
}

function hitSampleField(s: HitSample): string {
  return `${sampleSetIndex(s.normalSet)}:${sampleSetIndex(s.additionSet)}:${int(s.index)}:${int(s.volume)}:${s.filename}`
}

function objectTypeByte(kindBit: number, newCombo: boolean, comboColourSkip: number): number {
  return kindBit | (newCombo ? 4 : 0) | ((Math.round(comboColourSkip) & 0b111) << 4)
}

function serializeGeneral(g: Beatmap['general']): string[] {
  return [
    '[General]',
    `AudioFilename: ${g.audioFilename}`,
    `AudioLeadIn: ${int(g.audioLeadIn)}`,
    `PreviewTime: ${int(g.previewTime)}`,
    `Countdown: ${int(g.countdown)}`,
    `SampleSet: ${g.sampleSet}`,
    `StackLeniency: ${dec(g.stackLeniency)}`,
    `Mode: ${MODE_TO_ID[g.mode]}`,
    `LetterboxInBreaks: ${bool01(g.letterboxInBreaks)}`,
    `WidescreenStoryboard: ${bool01(g.widescreenStoryboard)}`,
  ]
}

function serializeEditor(e: Beatmap['editor']): string[] {
  const lines = ['[Editor]']
  // Omitted entirely when empty rather than writing "Bookmarks:" — see serializer's round-trip
  // notes: parseEditor's `(map.get('Bookmarks') ?? '').split(',').map(Number)` turns *either* a
  // missing key *or* an explicit empty value into `[0]` (`Number('') === 0`), never back into
  // `[]`. That parser-side asymmetry is unavoidable from here; flagged, not worked around.
  if (e.bookmarks.length > 0) lines.push(`Bookmarks: ${e.bookmarks.map(int).join(',')}`)
  lines.push(`DistanceSpacing: ${dec(e.distanceSpacing)}`)
  lines.push(`BeatDivisor: ${int(e.beatDivisor)}`)
  lines.push(`GridSize: ${int(e.gridSize)}`)
  lines.push(`TimelineZoom: ${dec(e.timelineZoom)}`)
  return lines
}

function serializeMetadata(m: Beatmap['metadata']): string[] {
  return [
    '[Metadata]',
    `Title:${m.title}`,
    `TitleUnicode:${m.titleUnicode}`,
    `Artist:${m.artist}`,
    `ArtistUnicode:${m.artistUnicode}`,
    `Creator:${m.creator}`,
    `Version:${m.version}`,
    `Source:${m.source}`,
    `Tags:${m.tags.join(' ')}`,
    `BeatmapID:${int(m.beatmapId)}`,
    `BeatmapSetID:${int(m.beatmapSetId)}`,
  ]
}

function serializeDifficulty(d: Beatmap['difficulty']): string[] {
  return [
    '[Difficulty]',
    `HPDrainRate:${dec(d.hpDrainRate)}`,
    `CircleSize:${dec(d.circleSize)}`,
    `OverallDifficulty:${dec(d.overallDifficulty)}`,
    `ApproachRate:${dec(d.approachRate)}`,
    `SliderMultiplier:${dec(d.sliderMultiplier)}`,
    `SliderTickRate:${dec(d.sliderTickRate)}`,
  ]
}

// hasStoryboard is intentionally NOT re-emitted here: the Beatmap model keeps only the flag, not
// the embedded storyboard AST (that lives in src/storyboard/), so a parse→serialize round-trip of
// a map with an inline storyboard drops the storyboard entirely — same as before this field
// existed. videoFile/videoOffsetMs, by contrast, are fully round-tripped.
function serializeEvents(beatmap: Beatmap): string[] {
  const lines = ['[Events]']
  if (beatmap.backgroundFile) lines.push(`0,0,"${beatmap.backgroundFile}",0,0`)
  if (beatmap.videoFile) lines.push(`Video,${int(beatmap.videoOffsetMs ?? 0)},"${beatmap.videoFile}"`)
  for (const b of beatmap.breaks) lines.push(`2,${int(b.start)},${int(b.end)}`)
  return lines
}

function serializeTimingPoint(tp: TimingPoint): string {
  const effects = (tp.kiai ? 1 : 0) | (tp.omitFirstBarLine ? 8 : 0)
  return [
    int(tp.time), dec(tp.beatLength), int(tp.meter), sampleSetIndex(tp.sampleSet), int(tp.sampleIndex),
    int(tp.volume), tp.uninherited ? 1 : 0, effects,
  ].join(',')
}

function serializeHitObject(ho: HitObject): string {
  const x = int(ho.x)
  const y = int(ho.y)
  const time = int(ho.time)
  const hitSound = hitSoundFlagsToInt(ho.hitSound)

  if (ho.kind === 'circle') {
    const type = objectTypeByte(1, ho.newCombo, ho.comboColourSkip)
    return [x, y, time, type, hitSound, hitSampleField(ho.samples)].join(',')
  }

  if (ho.kind === 'slider') {
    const type = objectTypeByte(2, ho.newCombo, ho.comboColourSkip)
    const path = [CURVE_LETTER[ho.curveType], ...ho.controlPoints.slice(1).map((p) => `${int(p.x)}:${int(p.y)}`)].join('|')
    const edgeSounds = ho.edgeSounds.map(hitSoundFlagsToInt).join('|')
    const edgeSamples = ho.edgeSamples.map((s) => `${sampleSetIndex(s.normalSet)}:${sampleSetIndex(s.additionSet)}`).join('|')
    return [x, y, time, type, hitSound, path, int(ho.slides), dec(ho.length), edgeSounds, edgeSamples, hitSampleField(ho.samples)].join(',')
  }

  if (ho.kind === 'spinner') {
    const type = objectTypeByte(8, ho.newCombo, ho.comboColourSkip)
    return [x, y, time, type, hitSound, int(ho.endTime), hitSampleField(ho.samples)].join(',')
  }

  // maniaHold: endTime and hitSample are joined by ':' into a single comma-field (docs §1.3).
  const type = objectTypeByte(128, ho.newCombo, ho.comboColourSkip)
  return [x, y, time, type, hitSound, `${int(ho.endTime)}:${hitSampleField(ho.samples)}`].join(',')
}

function serializeColours(comboColours: Beatmap['comboColours']): string[] {
  if (comboColours.length === 0) return []
  const lines = ['[Colours]']
  comboColours.forEach((c, i) => lines.push(`Combo${i + 1} : ${int(c.r)},${int(c.g)},${int(c.b)}`))
  return lines
}

export function serializeBeatmap(beatmap: Beatmap): string {
  const lines: string[] = [`osu file format v${Math.round(beatmap.formatVersion)}`, '']

  lines.push(...serializeGeneral(beatmap.general), '')
  lines.push(...serializeEditor(beatmap.editor), '')
  lines.push(...serializeMetadata(beatmap.metadata), '')
  lines.push(...serializeDifficulty(beatmap.difficulty), '')
  lines.push(...serializeEvents(beatmap), '')

  lines.push('[TimingPoints]')
  for (const tp of beatmap.timingPoints) lines.push(serializeTimingPoint(tp))
  lines.push('')

  const colourLines = serializeColours(beatmap.comboColours)
  if (colourLines.length > 0) lines.push(...colourLines, '')

  lines.push('[HitObjects]')
  for (const ho of beatmap.hitObjects) lines.push(serializeHitObject(ho))
  lines.push('')

  return lines.join('\n')
}
