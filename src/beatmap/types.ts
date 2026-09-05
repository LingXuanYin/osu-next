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

/** Cheap, always-resident summary of one difficulty — every field song-select/menu-queue/history
 *  need to list, sort, filter and render a row WITHOUT the difficulty's (potentially huge)
 *  `hitObjects` array in memory. Mirrors storage/db.ts's `StoredDifficultyMeta` (kept as a subset
 *  of this shape — see that type's own doc) plus two fields that only this in-memory, per-session
 *  shape needs: `backgroundFile` (thumbnail/background extraction) and `beatmapId` (
 *  GameplayBackground's storyboard-events lookup). */
export interface DifficultyMeta {
  difficultyFilename: string
  title: string
  titleUnicode: string
  artist: string
  artistUnicode: string
  creator: string
  version: string
  tags: string[]
  mode: RulesetId
  cs: number
  ar: number
  od: number
  hp: number
  bpmMin: number
  bpmMax: number
  lengthMs: number
  /** Precomputed `current`-calculator, no-mod star rating — computed once at import/browse time
   *  while the full beatmap was briefly in scope, so browsing/sorting never needs a parse. */
  starRating: number
  hasStoryboard: boolean
  hasVideo: boolean
  audioFilename: string
  previewTime: number
  backgroundFile: string | null
  beatmapId: number | null
}

/** A lazy handle to one archive difficulty: its cheap `meta` is always resident, its full
 *  `Beatmap` (incl. `hitObjects`) is only parsed on demand via `load()`.
 *
 *  2026-07 OOM fix: `BeatmapArchive.difficulties` used to map straight to fully-parsed `Beatmap`s,
 *  so opening/browsing an archive kept EVERY difficulty's `hitObjects` resident at once — for a
 *  set whose difficulties are each tens of thousands of objects (the reported worst case: a single
 *  61,909-object difficulty, 7 such difficulties in one set) that summed to an OOM. `load()` lets a
 *  caller that only needs list/sort/filter fields read `meta` for free, and pay the parse cost only
 *  for the ONE difficulty it's actually about to show/play — see osz.ts's `buildDifficultyMeta`/
 *  `reparseOne` for how handles are built.
 *
 *  Deliberately NOT memoized here: every `load()` call re-parses from the archive's already-resident
 *  raw bytes. A caller that needs the result to outlive one interaction (the focused difficulty,
 *  gameplay, the editor, jukebox playback) holds onto the returned `Beatmap` itself in its own
 *  state, exactly like it already holds any other loaded value — see SongSelect.svelte's `focused`
 *  state for the pattern. */
export interface DifficultyHandle {
  meta: DifficultyMeta
  load(): Promise<Beatmap>
}

/** A loaded .osz: every file's raw bytes, keyed by archive-relative filename. */
export interface BeatmapArchive {
  files: Map<string, Uint8Array>
  /** Difficulties found in the archive, filename -> lazy handle (see `DifficultyHandle`). Every
   *  handle's `meta` is parsed already; call `.load()` to get the full `Beatmap`. */
  difficulties: Map<string, DifficultyHandle>
}
