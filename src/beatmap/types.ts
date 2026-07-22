// osu! beatmap (.osu, format v14) data model.
// Field names mirror the official format so parser/serializer stay a direct mapping.

export type RulesetId = 'osu' | 'taiko' | 'catch' | 'mania'

export interface GeneralSection {
  audioFilename: string
  audioLeadIn: number
  previewTime: number
  countdown: number
  sampleSet: SampleSetName
  stackLeniency: number
  mode: RulesetId
  letterboxInBreaks: boolean
  widescreenStoryboard: boolean
}

export interface MetadataSection {
  title: string
  titleUnicode: string
  artist: string
  artistUnicode: string
  creator: string
  version: string
  source: string
  tags: string[]
  beatmapId: number
  beatmapSetId: number
}

export interface DifficultySection {
  hpDrainRate: number
  circleSize: number
  overallDifficulty: number
  approachRate: number
  sliderMultiplier: number
  sliderTickRate: number
}

export interface EditorSection {
  bookmarks: number[]
  distanceSpacing: number
  beatDivisor: number
  gridSize: number
  timelineZoom: number
}

export type SampleSetName = 'None' | 'Normal' | 'Soft' | 'Drum'

export interface TimingPoint {
  time: number
  /** Ms per beat for uninherited points; for inherited (SV) points this is the raw negative value used to derive sliderVelocityMultiplier. */
  beatLength: number
  meter: number
  sampleSet: SampleSetName
  sampleIndex: number
  volume: number
  uninherited: boolean
  kiai: boolean
  omitFirstBarLine: boolean
  /** 1.0 for uninherited points; 100/-beatLength for inherited points. */
  sliderVelocityMultiplier: number
}

export interface HitSample {
  normalSet: SampleSetName
  additionSet: SampleSetName
  index: number
  volume: number
  filename: string
}

export interface HitObjectBase {
  x: number
  y: number
  time: number
  newCombo: boolean
  comboColourSkip: number
  hitSound: HitSoundFlags
  samples: HitSample
}

export interface HitSoundFlags {
  normal: boolean
  whistle: boolean
  finish: boolean
  clap: boolean
}

export interface HitCircle extends HitObjectBase {
  kind: 'circle'
}

export type SliderCurveType = 'bezier' | 'centripetalCatmullRom' | 'linear' | 'perfectCircle'

export interface SliderControlPoint {
  x: number
  y: number
}

export interface Slider extends HitObjectBase {
  kind: 'slider'
  curveType: SliderCurveType
  controlPoints: SliderControlPoint[]
  slides: number
  /** Path length in osu!pixels, authoritative over the raw control-point geometry. */
  length: number
  edgeSounds: HitSoundFlags[]
  edgeSamples: Array<{ normalSet: SampleSetName; additionSet: SampleSetName }>
}

export interface Spinner extends HitObjectBase {
  kind: 'spinner'
  endTime: number
}

export interface ManiaHold extends HitObjectBase {
  kind: 'maniaHold'
  endTime: number
}

export type HitObject = HitCircle | Slider | Spinner | ManiaHold

export interface Beatmap {
  formatVersion: number
  general: GeneralSection
  editor: EditorSection
  metadata: MetadataSection
  difficulty: DifficultySection
  timingPoints: TimingPoint[]
  hitObjects: HitObject[]
  backgroundFile: string | null
  breaks: Array<{ start: number; end: number }>
  comboColours: Array<{ r: number; g: number; b: number }>
  /** Background video filename from the `[Events]` `Video` event, or `null` if the map has no
   *  video. Quote-stripped and forward-slash-normalised, matching LegacyStoryboardDecoder's
   *  `CleanFilename`. Optional so hand-built beatmaps (editor blanks) needn't set it. */
  videoFile?: string | null
  /** Start offset (ms) for the background video (the `Video` event's second field). `0` when
   *  there is no video; may legitimately be negative. */
  videoOffsetMs?: number
  /** `true` when the `.osu`'s own `[Events]` section embeds storyboard elements (Sprite /
   *  Animation / Sample). This does NOT account for a sibling `.osb` file — scan the archive for
   *  a `.osb` separately (see src/storyboard/parseStoryboard.ts). */
  hasStoryboard?: boolean
}

/** A loaded .osz: every file's raw bytes, keyed by archive-relative filename. */
export interface BeatmapArchive {
  files: Map<string, Uint8Array>
  /** Parsed .osu difficulties found in the archive, filename -> parsed beatmap. */
  difficulties: Map<string, Beatmap>
}
