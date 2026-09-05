// Parser for the .osu text beatmap format (targeting format v14).
// Cross-check against docs/FORMATS.md once research lands; field set below reflects
// the stable, long-documented .osu format shared across stable/lazer.

import type {
  Beatmap, DifficultySection, EditorSection, GeneralSection, HitCircle, HitObject,
  HitSample, HitSoundFlags, ManiaHold, MetadataSection, RulesetId, SampleSetName,
  Slider, SliderControlPoint, SliderCurveType, Spinner, TimingPoint,
} from './types'

const SAMPLE_SET_NAMES: SampleSetName[] = ['None', 'Normal', 'Soft', 'Drum']
function sampleSetFromIndex(n: number): SampleSetName { return SAMPLE_SET_NAMES[n] ?? 'None' }

const RULESET_BY_MODE: Record<string, RulesetId> = { '0': 'osu', '1': 'taiko', '2': 'catch', '3': 'mania' }

function splitSections(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>()
  let current: string[] | null = null
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('//')) continue
    const sectionMatch = line.match(/^\[(\w+)\]$/)
    if (sectionMatch) {
      current = []
      sections.set(sectionMatch[1], current)
      continue
    }
    current?.push(line)
  }
  return sections
}

function parseKeyValue(lines: string[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const line of lines) {
    const idx = line.indexOf(':')
    if (idx === -1) continue
    map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim())
  }
  return map
}

function num(map: Map<string, string>, key: string, fallback: number): number {
  const v = map.get(key)
  if (v === undefined) return fallback
  const parsed = Number(v)
  return Number.isFinite(parsed) ? parsed : fallback
}
function str(map: Map<string, string>, key: string, fallback = ''): string { return map.get(key) ?? fallback }
function bool(map: Map<string, string>, key: string, fallback = false): boolean {
  const v = map.get(key)
  if (v === undefined) return fallback
  return v === '1' || v.toLowerCase() === 'true'
}

function parseGeneral(lines: string[] | undefined): GeneralSection {
  const map = parseKeyValue(lines ?? [])
  return {
    audioFilename: str(map, 'AudioFilename'),
    audioLeadIn: num(map, 'AudioLeadIn', 0),
    previewTime: num(map, 'PreviewTime', -1),
    countdown: num(map, 'Countdown', 1),
    sampleSet: (str(map, 'SampleSet', 'Normal') as SampleSetName),
    stackLeniency: num(map, 'StackLeniency', 0.7),
    mode: RULESET_BY_MODE[str(map, 'Mode', '0')] ?? 'osu',
    letterboxInBreaks: bool(map, 'LetterboxInBreaks', false),
    widescreenStoryboard: bool(map, 'WidescreenStoryboard', false),
  }
}

function parseEditor(lines: string[] | undefined): EditorSection {
  const map = parseKeyValue(lines ?? [])
  return {
    bookmarks: (map.get('Bookmarks') ?? '').split(',').map((s) => s.trim()).filter(Boolean).map(Number).filter((n) => Number.isFinite(n)),
    distanceSpacing: num(map, 'DistanceSpacing', 1),
    beatDivisor: num(map, 'BeatDivisor', 4),
    gridSize: num(map, 'GridSize', 4),
    timelineZoom: num(map, 'TimelineZoom', 1),
  }
}

function parseMetadata(lines: string[] | undefined): MetadataSection {
  const map = parseKeyValue(lines ?? [])
  return {
    title: str(map, 'Title'),
    titleUnicode: str(map, 'TitleUnicode', str(map, 'Title')),
    artist: str(map, 'Artist'),
    artistUnicode: str(map, 'ArtistUnicode', str(map, 'Artist')),
    creator: str(map, 'Creator'),
    version: str(map, 'Version'),
    source: str(map, 'Source'),
    tags: str(map, 'Tags').split(/\s+/).filter(Boolean),
    beatmapId: num(map, 'BeatmapID', -1),
    beatmapSetId: num(map, 'BeatmapSetID', -1),
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

// osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs applyDifficultyRestrictions: every difficulty
// setting is clamped to a fixed range after parsing, with mania's CircleSize (repurposed as key
// count) using [1, 18] instead of the usual [0, 10].
function parseDifficulty(lines: string[] | undefined, mode: RulesetId): DifficultySection {
  const map = parseKeyValue(lines ?? [])
  const [csMin, csMax] = mode === 'mania' ? [1, 18] : [0, 10]
  return {
    hpDrainRate: clamp(num(map, 'HPDrainRate', 5), 0, 10),
    circleSize: clamp(num(map, 'CircleSize', 5), csMin, csMax),
    overallDifficulty: clamp(num(map, 'OverallDifficulty', 5), 0, 10),
    approachRate: clamp(num(map, 'ApproachRate', num(map, 'OverallDifficulty', 5)), 0, 10),
    sliderMultiplier: clamp(num(map, 'SliderMultiplier', 1.4), 0.4, 3.6),
    sliderTickRate: clamp(num(map, 'SliderTickRate', 1), 0.5, 8),
  }
}

// Known video container extensions (osu.Game.Utils.SupportedExtensions.VIDEO_EXTENSIONS). A `1`/
// `Video`-typed event is only treated as a real video if its extension is in this set; otherwise a
// numeric `1`-typed event is re-interpreted as a background image (an old-map quirk osu!stable and
// LegacyStoryboardDecoder both honour — see the source comment referencing ppy/osu#22829).
const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.avi', '.flv', '.mpg', '.wmv', '.m4v']

function fileExtension(path: string): string {
  const dot = path.lastIndexOf('.')
  return dot === -1 ? '' : path.slice(dot).toLowerCase()
}

interface EventsResult {
  backgroundFile: string | null
  breaks: Array<{ start: number; end: number }>
  videoFile: string | null
  videoOffsetMs: number
  hasStoryboard: boolean
}

// NOTE: `lines` here come from splitSections(), which has already trimmed each line — so leading
// whitespace (storyboard command depth) is gone. That's fine for the fields we extract (Background
// / Video / Break are all depth-0 events, and hasStoryboard only needs to spot depth-0 Sprite /
// Animation / Sample headers). Full storyboard parsing needs the RAW indented [Events] lines and
// lives in src/storyboard/parseStoryboard.ts, not here.
function parseEvents(lines: string[] | undefined): EventsResult {
  let backgroundFile: string | null = null
  let videoFile: string | null = null
  let videoOffsetMs = 0
  let hasStoryboard = false
  const breaks: Array<{ start: number; end: number }> = []
  for (const line of lines ?? []) {
    const parts = line.split(',')
    if (parts[0] === '0' && parts[1] === '0') {
      backgroundFile = parts[2]?.replace(/^"|"$/g, '') ?? null
    } else if (parts[0] === '2' || parts[0].toLowerCase() === 'break') {
      breaks.push({ start: Number(parts[1]), end: Number(parts[2]) })
    } else if (parts[0] === 'Video' || parts[0] === '1') {
      // Video|1,startOffset,"file"[,x,y] — LegacyStoryboardDecoder reads split[1]=offset and
      // split[2]=path only (x/y are read for Background, never for Video).
      const path = (parts[2] ?? '').replace(/^"+|"+$/g, '')
      if (VIDEO_EXTENSIONS.includes(fileExtension(path))) {
        videoFile = path
        const offset = Number(parts[1])
        videoOffsetMs = Number.isFinite(offset) ? offset : 0
      } else if (parts[0] === '1' && path && backgroundFile === null) {
        // `1`-typed but not a recognised video: treat as a background image.
        backgroundFile = path
      }
    } else if (
      parts[0] === 'Sprite' || parts[0] === '4'
      || parts[0] === 'Animation' || parts[0] === '6'
      || parts[0] === 'Sample' || parts[0] === '5'
    ) {
      hasStoryboard = true
    }
  }
  return { backgroundFile, breaks, videoFile, videoOffsetMs, hasStoryboard }
}

function parseTimingPoints(lines: string[] | undefined): TimingPoint[] {
  const points: TimingPoint[] = []
  for (const line of lines ?? []) {
    const parts = line.split(',')
    if (parts.length < 2) continue
    const beatLength = Number(parts[1])
    const uninherited = (parts[6] ?? '1') !== '0'
    const effects = Number(parts[7] ?? 0)
    points.push({
      time: Number(parts[0]),
      beatLength,
      meter: Number(parts[2] ?? 4),
      sampleSet: sampleSetFromIndex(Number(parts[3] ?? 0)),
      sampleIndex: Number(parts[4] ?? 0),
      volume: Number(parts[5] ?? 100),
      uninherited,
      kiai: (effects & 1) !== 0,
      omitFirstBarLine: (effects & 8) !== 0,
      sliderVelocityMultiplier: uninherited ? 1 : (beatLength < 0 ? 100 / -beatLength : 1),
    })
  }
  return points
}

const CURVE_TYPE_BY_LETTER: Record<string, SliderCurveType> = {
  B: 'bezier', C: 'centripetalCatmullRom', L: 'linear', P: 'perfectCircle',
}

function parseHitSound(flags: number): HitSoundFlags {
  return { normal: (flags & 1) !== 0, whistle: (flags & 2) !== 0, finish: (flags & 4) !== 0, clap: (flags & 8) !== 0 }
}

// volume 0 is a real wire-format value meaning "inherit the governing timing point's volume"
// (docs/FORMATS.md §1.3) — it must NOT be overwritten with a hardcoded fallback here; resolving
// it to an actual playback gain is a downstream concern for whoever reads HitSample.volume,
// same as SV resolution in beatmap/stacking.ts's governingTiming().
function parseHitSample(raw: string | undefined): HitSample {
  // Defensive: coerce to string if caller passed a number (can happen with malformed .osu files)
  const rawStr = raw == null ? undefined : String(raw)
  const parts = (rawStr ?? '0:0:0:0:').split(':')
  return {
    normalSet: sampleSetFromIndex(Number(parts[0] ?? 0)),
    additionSet: sampleSetFromIndex(Number(parts[1] ?? 0)),
    index: Number(parts[2] ?? 0),
    volume: Number(parts[3] ?? 0),
    filename: parts[4] ?? '',
  }
}

function parseHitObjects(lines: string[] | undefined): HitObject[] {
  const objects: HitObject[] = []
  for (const line of lines ?? []) {
    const parts = line.split(',')
    if (parts.length < 5) continue
    const x = Number(parts[0])
    const y = Number(parts[1])
    const time = Number(parts[2])
    const type = Number(parts[3])
    const hitSoundFlags = Number(parts[4])
    const isSlider = (type & 2) !== 0
    const isSpinner = (type & 8) !== 0
    const isManiaHold = (type & 128) !== 0

    const base = {
      x, y, time,
      newCombo: (type & 4) !== 0,
      comboColourSkip: (type >> 4) & 0b111,
      hitSound: parseHitSound(hitSoundFlags),
    }

    if (isSlider) {
      const [curveSpec, ...pathParts] = parts[5].split('|')
      const controlPoints: SliderControlPoint[] = [{ x, y }, ...pathParts.map((p) => {
        const [px, py] = p.split(':').map(Number)
        return { x: px, y: py }
      })]
      const slides = Number(parts[6] ?? 1)
      const length = Number(parts[7] ?? 0)
      const edgeSoundsRaw = (parts[8] ?? '').split('|').filter(Boolean)
      const edgeSetsRaw = (parts[9] ?? '').split('|').filter(Boolean)
      const edgeSounds = edgeSoundsRaw.length > 0
        ? edgeSoundsRaw.map((s) => parseHitSound(Number(s)))
        : Array.from({ length: slides + 1 }, () => parseHitSound(hitSoundFlags))
      const edgeSamples = edgeSetsRaw.length > 0
        ? edgeSetsRaw.map((s) => {
          const [n, a] = s.split(':').map(Number)
          return { normalSet: sampleSetFromIndex(n), additionSet: sampleSetFromIndex(a) }
        })
        : Array.from({ length: slides + 1 }, () => ({ normalSet: 'None' as SampleSetName, additionSet: 'None' as SampleSetName }))
      const lastField = parts[10]
      const slider: Slider = {
        ...base, kind: 'slider',
        curveType: CURVE_TYPE_BY_LETTER[curveSpec] ?? 'bezier',
        controlPoints, slides, length, edgeSounds, edgeSamples,
        samples: parseHitSample(lastField),
      }
      objects.push(slider)
    } else if (isSpinner) {
      const endTime = Number(parts[5])
      const spinner: Spinner = { ...base, kind: 'spinner', endTime, samples: parseHitSample(parts[6]) }
      objects.push(spinner)
    } else if (isManiaHold) {
      // Official ConvertHitObjectParser.cs splits on EVERY ':' then rejoins everything past the
      // first piece back with ':' as the sample spec (`ss[0]` is endTime, `Join(':', ss.Skip(1))` is
      // the rest) — NOT a 2-limit split, which in JS just drops the 3rd+ colon-delimited fields
      // instead of rejoining them.
      const [endTimeStr, ...sampleParts] = (parts[5] ?? '').split(':')
      const hold: ManiaHold = { ...base, kind: 'maniaHold', endTime: Number(endTimeStr), samples: parseHitSample(sampleParts.join(':')) }
      objects.push(hold)
    } else {
      const circle: HitCircle = { ...base, kind: 'circle', samples: parseHitSample(parts[5]) }
      objects.push(circle)
    }
  }
  return objects
}

// osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs postProcessBreaks: the first hit object whose
// start time is strictly after a break's end time has NewCombo forced on, regardless of its own
// combo bit in the file (a new combo always starts right after resuming from a break).
function postProcessBreaks(hitObjects: HitObject[], breaks: Array<{ start: number; end: number }>): void {
  for (const b of breaks) {
    const next = hitObjects.find((h) => h.time > b.end)
    if (next) next.newCombo = true
  }
}

export function parseBeatmap(text: string): Beatmap {
  const headerMatch = text.match(/^osu file format v(\d+)/m)
  const formatVersion = headerMatch ? Number(headerMatch[1]) : 14
  const sections = splitSections(text)
  const { backgroundFile, breaks, videoFile, videoOffsetMs, hasStoryboard } = parseEvents(sections.get('Events'))

  const comboColours: Array<{ r: number; g: number; b: number }> = []
  const colourMap = parseKeyValue(sections.get('Colours') ?? [])
  for (const [key, value] of colourMap) {
    if (!key.startsWith('Combo')) continue
    const [r, g, b] = value.split(',').map(Number)
    comboColours.push({ r, g, b })
  }

  const general = parseGeneral(sections.get('General'))
  const hitObjects = parseHitObjects(sections.get('HitObjects'))
  postProcessBreaks(hitObjects, breaks)

  return {
    formatVersion,
    general,
    editor: parseEditor(sections.get('Editor')),
    metadata: parseMetadata(sections.get('Metadata')),
    difficulty: parseDifficulty(sections.get('Difficulty'), general.mode),
    timingPoints: parseTimingPoints(sections.get('TimingPoints')),
    hitObjects,
    backgroundFile,
    breaks,
    comboColours,
    videoFile,
    videoOffsetMs,
    hasStoryboard,
  }
}
