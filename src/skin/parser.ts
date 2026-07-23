// skin.ini text parser — produces a typed SkinManifest.
// Format reference: docs/FORMATS.md Part 3 ("skin.ini Skin Format"), cross-checked against
// docs/research/osz-and-skin-format.md §2. Only five section headers are valid:
// [General], [Colours], [Fonts], [CatchTheBeat], [Mania] (note: CursorRotate lives in
// [General], it is NOT its own section — a common misconception the spec explicitly corrects).
// [Mania] may repeat, once per key-count block the skin customizes (each block re-declares
// its own `Keys: N`), so it is parsed into a Keys-keyed record rather than a single object.
//
// Line-parsing rules are assumed to follow the same LegacyDecoder family conventions documented
// for .osu in FORMATS.md §1.0 (blank/`//`-comment lines skipped, trailing whitespace trimmed,
// `key: value` split on the first `:`), mirrored here from beatmap/parser.ts's proven approach —
// the skin.ini wiki page doesn't restate these low-level rules itself since it assumes the same
// decoder base class.

export interface SkinColour {
  r: number
  g: number
  b: number
  /** Defaults to 255 (opaque) when the file omits the 4th component — FORMATS.md §3.1. */
  a: number
}

export interface SkinGeneralConfig {
  name: string
  author: string
  /** Raw version string: "1.0" .. "2.7", or "latest". Kept as text, not parsed to a number. */
  version: string
  animationFramerate: number
  allowSliderBallTint: boolean
  comboBurstRandom: boolean
  cursorCentre: boolean
  cursorExpand: boolean
  cursorRotate: boolean
  cursorTrailRotate: boolean
  customComboBurstSounds: number[]
  hitCircleOverlayAboveNumber: boolean
  layeredHitSounds: boolean
  sliderBallFlip: boolean
  spinnerFadePlayfield: boolean
  spinnerFrequencyModulate: boolean
  spinnerNoBlink: boolean
}

export interface SkinColoursConfig {
  /** Combo1..Combo8 in file order, compacted (only the ones actually present in the file). */
  comboColours: SkinColour[]
  inputOverlayText?: SkinColour
  menuGlow?: SkinColour
  sliderBall?: SkinColour
  sliderBorder?: SkinColour
  sliderTrackOverride?: SkinColour
  songSelectActiveText?: SkinColour
  songSelectInactiveText?: SkinColour
  spinnerBackground?: SkinColour
  starBreakAdditive?: SkinColour
}

export interface SkinFontsConfig {
  hitCirclePrefix: string
  hitCircleOverlap: number
  scorePrefix: string
  scoreOverlap: number
  comboPrefix: string
  comboOverlap: number
}

export interface SkinCatchTheBeatConfig {
  hyperDash?: SkinColour
  hyperDashFruit?: SkinColour
  hyperDashAfterImage?: SkinColour
}

/** One [Mania] block (one per customized key-count). FORMATS.md §3.5 — full stage layout,
 *  per-column colours, and per-column/per-note-state image filenames. Arrays below are always
 *  0-indexed by column (array[0] = column 1), but the underlying skin.ini keys they're read from
 *  differ: Colour1/ColourLight1 (1-indexed) for colours, vs KeyImage0/NoteImage0 (0-indexed) for
 *  images — see LegacySkin.cs GetManiaSkinConfig. */
export interface SkinManiaConfig {
  keys: number
  columnStart?: number
  columnWidth: number[]
  columnSpacing: number[]
  columnLineWidth: number[]
  hitPosition?: number
  lightPosition?: number
  scorePosition?: number
  comboPosition?: number
  upsideDown: boolean
  specialStyle: number
  keysUnderNotes: boolean
  lightFramePerSecond?: number
  noteBodyStyle?: number
  widthForNoteHeightScale?: number
  colour: Array<SkinColour | undefined>
  colourLight: Array<SkinColour | undefined>
  colourColumnLine?: SkinColour
  keyImage: Array<string | undefined>
  keyImageD: Array<string | undefined>
  noteImage: Array<string | undefined>
  noteImageH: Array<string | undefined>
  noteImageL: Array<string | undefined>
  noteImageT: Array<string | undefined>
  stageLeft?: string
  stageRight?: string
  stageBottom?: string
  stageHint?: string
  stageLight?: string
  lightingN?: string
  lightingL?: string
  warningArrow?: string
  hitTexture: Partial<Record<'0' | '50' | '100' | '200' | '300' | '300g', string>>
}

export interface SkinManifest {
  general: SkinGeneralConfig
  colours: SkinColoursConfig
  fonts: SkinFontsConfig
  catchTheBeat: SkinCatchTheBeatConfig
  /** Keyed by key-count as a decimal string (e.g. "4", "7"). */
  mania: Record<string, SkinManiaConfig>
  /** Escape hatch: every key/value pair as literally written, for anything not modeled above. */
  raw: {
    general: Record<string, string>
    colours: Record<string, string>
    fonts: Record<string, string>
    catchTheBeat: Record<string, string>
    mania: Record<string, Record<string, string>>
  }
}

interface SkinSections {
  general: string[]
  colours: string[]
  fonts: string[]
  catchTheBeat: string[]
  maniaBlocks: string[][]
}

function splitSkinSections(text: string): SkinSections {
  const general: string[] = []
  const colours: string[] = []
  const fonts: string[] = []
  const catchTheBeat: string[] = []
  const maniaBlocks: string[][] = []
  let current: string[] | null = null

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('//')) continue
    const sectionMatch = line.match(/^\[(\w+)\]$/)
    if (sectionMatch) {
      const name = sectionMatch[1].toLowerCase()
      if (name === 'mania') {
        current = []
        maniaBlocks.push(current)
      } else if (name === 'general') current = general
      else if (name === 'colours') current = colours
      else if (name === 'fonts') current = fonts
      else if (name === 'catchthebeat') current = catchTheBeat
      else current = null // unrecognized section header — ignore its body
      continue
    }
    current?.push(line)
  }

  return { general, colours, fonts, catchTheBeat, maniaBlocks }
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

function toRecord(map: Map<string, string>): Record<string, string> {
  return Object.fromEntries(map)
}

function str(map: Map<string, string>, key: string, fallback = ''): string {
  return map.get(key) ?? fallback
}

function num(map: Map<string, string>, key: string, fallback: number): number {
  const v = map.get(key)
  if (v === undefined) return fallback
  const parsed = Number(v)
  return Number.isFinite(parsed) ? parsed : fallback
}

function optionalNum(map: Map<string, string>, key: string): number | undefined {
  const v = map.get(key)
  if (v === undefined) return undefined
  const parsed = Number(v)
  return Number.isFinite(parsed) ? parsed : undefined
}

function numList(map: Map<string, string>, key: string): number[] {
  const raw = map.get(key)
  if (!raw) return []
  return raw.split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n))
}

function bool(map: Map<string, string>, key: string, fallback: boolean): boolean {
  const v = map.get(key)
  if (v === undefined) return fallback
  return v === '1' || v.toLowerCase() === 'true'
}

function parseColour(raw: string | undefined): SkinColour | undefined {
  if (raw === undefined) return undefined
  const parts = raw.split(',').map((p) => Number(p.trim()))
  if (parts.length < 3 || parts.slice(0, 4).some((n) => !Number.isFinite(n))) return undefined
  const [r, g, b, a] = parts
  return { r, g, b, a: a ?? 255 }
}

function parseGeneral(lines: string[]): SkinGeneralConfig {
  const map = parseKeyValue(lines)
  return {
    name: str(map, 'Name', 'Unknown'),
    author: str(map, 'Author', ''),
    version: str(map, 'Version', '1.0'),
    animationFramerate: num(map, 'AnimationFramerate', -1),
    allowSliderBallTint: bool(map, 'AllowSliderBallTint', false),
    comboBurstRandom: bool(map, 'ComboBurstRandom', false),
    cursorCentre: bool(map, 'CursorCentre', true),
    cursorExpand: bool(map, 'CursorExpand', true),
    cursorRotate: bool(map, 'CursorRotate', true),
    cursorTrailRotate: bool(map, 'CursorTrailRotate', true),
    customComboBurstSounds: numList(map, 'CustomComboBurstSounds'),
    // Legacy misspelling `HitCircleOverlayAboveNumer` is honored for back-compat (FORMATS.md §3.2).
    hitCircleOverlayAboveNumber: bool(map, 'HitCircleOverlayAboveNumber', bool(map, 'HitCircleOverlayAboveNumer', true)),
    layeredHitSounds: bool(map, 'LayeredHitSounds', true),
    sliderBallFlip: bool(map, 'SliderBallFlip', true),
    spinnerFadePlayfield: bool(map, 'SpinnerFadePlayfield', false),
    spinnerFrequencyModulate: bool(map, 'SpinnerFrequencyModulate', true),
    spinnerNoBlink: bool(map, 'SpinnerNoBlink', false),
  }
}

function parseColours(lines: string[]): SkinColoursConfig {
  const map = parseKeyValue(lines)
  const comboColours: SkinColour[] = []
  for (let i = 1; i <= 8; i++) {
    const c = parseColour(map.get(`Combo${i}`))
    if (c) comboColours.push(c)
  }
  return {
    comboColours,
    inputOverlayText: parseColour(map.get('InputOverlayText')),
    menuGlow: parseColour(map.get('MenuGlow')),
    sliderBall: parseColour(map.get('SliderBall')),
    sliderBorder: parseColour(map.get('SliderBorder')),
    sliderTrackOverride: parseColour(map.get('SliderTrackOverride')),
    songSelectActiveText: parseColour(map.get('SongSelectActiveText')),
    songSelectInactiveText: parseColour(map.get('SongSelectInactiveText')),
    spinnerBackground: parseColour(map.get('SpinnerBackground')),
    starBreakAdditive: parseColour(map.get('StarBreakAdditive')),
  }
}

function parseFonts(lines: string[]): SkinFontsConfig {
  const map = parseKeyValue(lines)
  return {
    hitCirclePrefix: str(map, 'HitCirclePrefix', 'default'),
    hitCircleOverlap: num(map, 'HitCircleOverlap', -2),
    scorePrefix: str(map, 'ScorePrefix', 'score'),
    scoreOverlap: num(map, 'ScoreOverlap', 0),
    comboPrefix: str(map, 'ComboPrefix', str(map, 'ScorePrefix', 'score')),
    comboOverlap: num(map, 'ComboOverlap', 0),
  }
}

function parseCatchTheBeat(lines: string[]): SkinCatchTheBeatConfig {
  const map = parseKeyValue(lines)
  const hyperDash = parseColour(map.get('HyperDash'))
  return {
    hyperDash,
    hyperDashFruit: parseColour(map.get('HyperDashFruit')) ?? hyperDash,
    hyperDashAfterImage: parseColour(map.get('HyperDashAfterImage')) ?? hyperDash,
  }
}

function indexedColours(map: Map<string, string>, prefix: string, keys: number): Array<SkinColour | undefined> {
  const arr: Array<SkinColour | undefined> = []
  for (let i = 1; i <= keys; i++) arr.push(parseColour(map.get(`${prefix}${i}`)))
  return arr
}

/** Image-key lookups (NoteImage-N and KeyImage-N) are 0-indexed per column, unlike the 1-indexed
 *  Colour-N / ColourLight-N keys — see LegacySkin.cs GetManiaSkinConfig (NoteImage/KeyImage use
 *  `ColumnIndex` directly, while colours use `ColumnIndex + 1`). */
function indexedStrings(map: Map<string, string>, prefix: string, keys: number, suffix = ''): Array<string | undefined> {
  const arr: Array<string | undefined> = []
  for (let i = 0; i < keys; i++) arr.push(map.get(`${prefix}${i}${suffix}`))
  return arr
}

function parseManiaBlock(lines: string[]): SkinManiaConfig | null {
  const map = parseKeyValue(lines)
  const keys = num(map, 'Keys', NaN)
  if (!Number.isFinite(keys) || keys <= 0) return null
  return {
    keys,
    columnStart: optionalNum(map, 'ColumnStart'),
    columnWidth: numList(map, 'ColumnWidth'),
    columnSpacing: numList(map, 'ColumnSpacing'),
    columnLineWidth: numList(map, 'ColumnLineWidth'),
    hitPosition: optionalNum(map, 'HitPosition'),
    lightPosition: optionalNum(map, 'LightPosition'),
    scorePosition: optionalNum(map, 'ScorePosition'),
    comboPosition: optionalNum(map, 'ComboPosition'),
    upsideDown: bool(map, 'UpsideDown', false),
    specialStyle: num(map, 'SpecialStyle', 0),
    keysUnderNotes: bool(map, 'KeysUnderNotes', false),
    lightFramePerSecond: optionalNum(map, 'LightFramePerSecond'),
    noteBodyStyle: optionalNum(map, 'NoteBodyStyle'),
    widthForNoteHeightScale: optionalNum(map, 'WidthForNoteHeightScale'),
    colour: indexedColours(map, 'Colour', keys),
    colourLight: indexedColours(map, 'ColourLight', keys),
    colourColumnLine: parseColour(map.get('ColourColumnLine')),
    keyImage: indexedStrings(map, 'KeyImage', keys),
    keyImageD: indexedStrings(map, 'KeyImage', keys, 'D'),
    noteImage: indexedStrings(map, 'NoteImage', keys),
    noteImageH: indexedStrings(map, 'NoteImage', keys, 'H'),
    noteImageL: indexedStrings(map, 'NoteImage', keys, 'L'),
    noteImageT: indexedStrings(map, 'NoteImage', keys, 'T'),
    stageLeft: map.get('StageLeft'),
    stageRight: map.get('StageRight'),
    stageBottom: map.get('StageBottom'),
    stageHint: map.get('StageHint'),
    stageLight: map.get('StageLight'),
    lightingN: map.get('LightingN'),
    lightingL: map.get('LightingL'),
    warningArrow: map.get('WarningArrow'),
    hitTexture: {
      '0': map.get('Hit0'),
      '50': map.get('Hit50'),
      '100': map.get('Hit100'),
      '200': map.get('Hit200'),
      '300': map.get('Hit300'),
      '300g': map.get('Hit300g'),
    },
  }
}

/** Parses skin.ini text into a typed SkinManifest. `Version` defaults to "1.0" here (a skin.ini
 *  that exists but omits the key) — use {@link defaultSkinManifest} for the "no skin.ini file at
 *  all" case, which defaults to "latest" per FORMATS.md §3.2. */
const BOM = String.fromCharCode(0xfeff)

export function parseSkinIni(text: string): SkinManifest {
  const clean = text.startsWith(BOM) ? text.slice(1) : text // strip a possible UTF-8 BOM
  const sections = splitSkinSections(clean)

  const maniaMap: Record<string, SkinManiaConfig> = {}
  const maniaRaw: Record<string, Record<string, string>> = {}
  for (const block of sections.maniaBlocks) {
    const parsed = parseManiaBlock(block)
    if (parsed) {
      maniaMap[String(parsed.keys)] = parsed
      maniaRaw[String(parsed.keys)] = toRecord(parseKeyValue(block))
    }
  }

  return {
    general: parseGeneral(sections.general),
    colours: parseColours(sections.colours),
    fonts: parseFonts(sections.fonts),
    catchTheBeat: parseCatchTheBeat(sections.catchTheBeat),
    mania: maniaMap,
    raw: {
      general: toRecord(parseKeyValue(sections.general)),
      colours: toRecord(parseKeyValue(sections.colours)),
      fonts: toRecord(parseKeyValue(sections.fonts)),
      catchTheBeat: toRecord(parseKeyValue(sections.catchTheBeat)),
      mania: maniaRaw,
    },
  }
}

/** Manifest to use for a skin layer that has no skin.ini file at all — every default matches
 *  {@link parseSkinIni}'s except `general.version`, which is "latest" rather than "1.0"
 *  (FORMATS.md §3.2: "`latest` ... is what's used automatically when a folder has no skin.ini"). */
export function defaultSkinManifest(): SkinManifest {
  const manifest = parseSkinIni('')
  manifest.general.version = 'latest'
  return manifest
}
