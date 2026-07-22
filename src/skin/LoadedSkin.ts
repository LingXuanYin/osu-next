// Layered skin source: resolves element/sample names to lazily-created object URLs across an
// ordered stack of skin layers (highest priority first — typically beatmap-local skin, then the
// user's imported skin, then the bundled default skin), falling back per-element rather than
// per-skin. See docs/FORMATS.md Part 3 §3.6-3.8 and docs/research/osz-and-skin-format.md §2-3.
//
// This module owns *resolution*, not asset content: a layer with no files (or an entirely absent
// default-skin layer) simply never matches, so every lookup correctly falls through — the actual
// default CC0 asset set is a separate task (skin-default-assets).

import { defaultSkinManifest, parseSkinIni, type SkinColour, type SkinManifest } from './parser'
import type { SkinSource } from './types'

/** One layer's raw files, as produced by unzipping a .osk or lifting the skin-relevant subset
 *  out of a beatmap archive (mirrors beatmap/osz.ts's `BeatmapArchive.files` shape). */
export type SkinFileMap = Map<string, Uint8Array>

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg']
const AUDIO_EXTENSIONS = ['wav', 'mp3', 'ogg']

const DEFAULT_COMBO_COLOURS: SkinColour[] = [
  { r: 255, g: 192, b: 0, a: 255 },
  { r: 0, g: 202, b: 0, a: 255 },
  { r: 18, g: 124, b: 255, a: 255 },
  { r: 242, g: 24, b: 57, a: 255 },
]

// --- Documented filename-convention helpers (FORMATS.md §3.6/§3.7) -------------------------
//
// These build the *element name string* to hand to getTextureUrl/getSampleUrl; they don't do any
// lookup themselves, keeping the fixed SkinSource interface (single name -> URL) untouched while
// still centralizing the naming-convention knowledge in one place.

/** Animated element base names that do NOT take a hyphen before the frame index
 *  (e.g. "sliderb0.png", "sliderb1.png"). Every other family uses "-{n}" (FORMATS.md §3.6). */
const NON_HYPHENATED_ANIMATION_BASES: ReadonlySet<string> = new Set(['sliderb'])

/** Builds the frame-N element name for an animated element, honoring whichever numbering
 *  convention that element family uses. */
export function animationFrameElementName(baseName: string, frameIndex: number): string {
  return NON_HYPHENATED_ANIMATION_BASES.has(baseName) ? `${baseName}${frameIndex}` : `${baseName}-${frameIndex}`
}

/** Maps a digit-font glyph character to its filename token (FORMATS.md §3.6: `<Prefix>-N.png`
 *  scheme, where punctuation glyphs spell out as words rather than the literal character). */
export function digitGlyphToken(ch: string): string {
  switch (ch) {
    case ',': return 'comma'
    case '.': return 'dot'
    case '%': return 'percent'
    case 'x': case 'X': return 'x'
    default: return ch
  }
}

/** Builds a "<prefix>-<glyph>" digit/score-font element name (HitCirclePrefix/ScorePrefix/
 *  ComboPrefix families all share this convention). */
export function fontElementName(prefix: string, ch: string): string {
  return `${prefix}-${digitGlyphToken(ch)}`
}

export type SkinSampleSet = 'normal' | 'soft' | 'drum'
export type SkinHitType = 'normal' | 'whistle' | 'finish' | 'clap'

/** Builds a "<sampleset>-hit<type>[index]" sample name; the numeric suffix is omitted entirely
 *  for index 0 or 1 (FORMATS.md §1.3 hitSample field / §3.7 hitsound matrix). */
export function hitSoundSampleName(sampleSet: SkinSampleSet, hitType: SkinHitType, customIndex = 0): string {
  return `${sampleSet}-hit${hitType}${customIndex > 1 ? customIndex : ''}`
}

export type SkinManiaColumnLabel = number | 'S'

/** Builds a "mania-note<column>[part]" element name (part = H/L/T for long-note head/body/tail,
 *  omitted for a plain tappable note). FORMATS.md §3.6 osu!mania element filenames. */
export function maniaNoteElementName(column: SkinManiaColumnLabel, part?: 'H' | 'L' | 'T'): string {
  return `mania-note${column}${part ?? ''}`
}

/** Builds a "mania-key<column>[D]" element name (D = pressed state). */
export function maniaKeyElementName(column: SkinManiaColumnLabel, pressed = false): string {
  return `mania-key${column}${pressed ? 'D' : ''}`
}

// --- Filename candidate generation -----------------------------------------------------------

function textureCandidates(elementName: string): string[] {
  // Strip an @2x a caller may have embedded so we control HD-variant preference ourselves,
  // rather than treating "foo@2x" and "foo" as two unrelated element names.
  const base = elementName.replace(/@2x$/i, '')
  const names: string[] = []
  // Prefer the HD variant when the layer actually ships one (FORMATS.md §3.6: the client
  // "probes for a real @2x file and, if found, sets ratio = 2" to render at matching on-screen
  // size — since this interface returns a bare URL with no scale metadata, we simply prefer the
  // higher-resolution asset when both exist; see summary for this simplification).
  for (const ext of IMAGE_EXTENSIONS) names.push(`${base}@2x.${ext}`)
  for (const ext of IMAGE_EXTENSIONS) names.push(`${base}.${ext}`)
  return names
}

function sampleNameVariants(sampleName: string): string[] {
  // Mirrors FORMATS.md §3.8.4's documented fallback chain within a single skin layer: full name,
  // then last path segment, then the name with a trailing custom-sample-bank index digit
  // stripped (e.g. "soft-hitnormal3" -> "soft-hitnormal", the "universal" sample as last resort).
  const variants = [sampleName]
  const lastSegment = sampleName.slice(sampleName.lastIndexOf('/') + 1)
  if (lastSegment !== sampleName) variants.push(lastSegment)
  const stripped = lastSegment.replace(/\d+$/, '')
  if (stripped && stripped !== lastSegment) variants.push(stripped)
  return variants
}

function sampleCandidates(sampleName: string): string[] {
  const names: string[] = []
  for (const variant of sampleNameVariants(sampleName)) {
    for (const ext of AUDIO_EXTENSIONS) names.push(`${variant}.${ext}`)
  }
  return names
}

function extensionOf(filename: string): string {
  return filename.slice(filename.lastIndexOf('.') + 1).toLowerCase()
}

function imageMime(filename: string): string {
  const ext = extensionOf(filename)
  return ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png'
}

function audioMime(filename: string): string {
  const ext = extensionOf(filename)
  if (ext === 'mp3') return 'audio/mpeg'
  if (ext === 'ogg') return 'audio/ogg'
  return 'audio/wav'
}

// --- Per-layer file index --------------------------------------------------------------------

interface LayerIndex {
  manifest: SkinManifest
  files: SkinFileMap
  /** Full normalized (lowercased, backslash-free) path -> original key. */
  byPath: Map<string, string>
  /** Lowercased basename -> original key (first occurrence wins), for skins whose archive wraps
   *  everything in a single top-level folder (common in exported .osk files). */
  byBasename: Map<string, string>
}

function normalizePath(name: string): string {
  return name.replace(/\\/g, '/').toLowerCase()
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes)
}

function buildLayerIndex(files: SkinFileMap): LayerIndex {
  const byPath = new Map<string, string>()
  const byBasename = new Map<string, string>()
  for (const name of files.keys()) {
    const normalized = normalizePath(name)
    byPath.set(normalized, name)
    const basename = normalized.slice(normalized.lastIndexOf('/') + 1)
    if (!byBasename.has(basename)) byBasename.set(basename, name)
  }
  const iniKey = byPath.get('skin.ini') ?? byBasename.get('skin.ini')
  const manifest = iniKey !== undefined
    ? parseSkinIni(decodeUtf8(files.get(iniKey)!))
    : defaultSkinManifest()
  return { manifest, files, byPath, byBasename }
}

function lookupInLayer(layer: LayerIndex, candidate: string): { key: string; bytes: Uint8Array } | null {
  const normalized = candidate.toLowerCase()
  const key = layer.byPath.get(normalized) ?? layer.byBasename.get(normalized)
  if (key === undefined) return null
  const bytes = layer.files.get(key)
  return bytes ? { key, bytes } : null
}

function wrapIndex(index: number, length: number): number {
  return ((index % length) + length) % length
}

function getPath(root: unknown, path: string[]): unknown {
  let cur = root
  for (const segment of path) {
    if (typeof cur !== 'object' || cur === null) return undefined
    cur = (cur as Record<string, unknown>)[segment]
  }
  return cur
}

// --- LoadedSkin --------------------------------------------------------------------------------

/**
 * Implements SkinSource over an ordered stack of skin layers, resolving each element/sample/
 * config lookup independently: layer 0 (highest priority, e.g. beatmap-local skin) is checked
 * first, falling through to layer 1 (user skin), then layer 2 (default skin), etc. — a missing
 * element in one layer never hides that layer's other elements (FORMATS.md §3.8.2/§3.8.5).
 *
 * Textures/samples are resolved to `URL.createObjectURL` blob URLs lazily and cached; call
 * {@link dispose} when the skin is no longer needed to revoke them (SPEC.md §3 memory rule).
 */
export class LoadedSkin implements SkinSource {
  private readonly layers: LayerIndex[]
  private readonly textureCache = new Map<string, string | null>()
  private readonly sampleCache = new Map<string, string | null>()
  private readonly blobUrls = new Map<string, string>()
  private readonly ownedUrls = new Set<string>()

  /** @param layers Ordered highest-priority-first, e.g. `[beatmapSkinFiles, userSkinFiles, defaultSkinFiles]`.
   *  Pass an empty Map (or omit a layer) for any tier that doesn't apply — lookups will correctly
   *  fall through the remaining layers and ultimately return null. */
  constructor(layers: SkinFileMap[]) {
    this.layers = layers.map(buildLayerIndex)
  }

  getTextureUrl(elementName: string): string | null {
    const cached = this.textureCache.get(elementName)
    if (cached !== undefined) return cached
    const url = this.resolveFirst(textureCandidates(elementName), imageMime)
    this.textureCache.set(elementName, url)
    return url
  }

  getSampleUrl(sampleName: string): string | null {
    const cached = this.sampleCache.get(sampleName)
    if (cached !== undefined) return cached
    const url = this.resolveFirst(sampleCandidates(sampleName), audioMime)
    this.sampleCache.set(sampleName, url)
    return url
  }

  getComboColour(index: number): { r: number; g: number; b: number } {
    for (const layer of this.layers) {
      const list = layer.manifest.colours.comboColours
      if (list.length > 0) {
        const c = list[wrapIndex(index, list.length)]
        return { r: c.r, g: c.g, b: c.b }
      }
    }
    const c = DEFAULT_COMBO_COLOURS[wrapIndex(index, DEFAULT_COMBO_COLOURS.length)]
    return { r: c.r, g: c.g, b: c.b }
  }

  /** `key` is a dot path into a layer's SkinManifest, e.g. "general.cursorRotate",
   *  "colours.sliderBorder", "fonts.hitCirclePrefix", "mania.4.columnStart", or an unmodeled
   *  key via the raw escape hatch, e.g. "raw.mania.4.SomeUnknownKey". Layers are checked in
   *  priority order and the first layer with a defined value wins. */
  getConfig<T>(key: string): T | undefined {
    const path = key.split('.')
    for (const layer of this.layers) {
      const value = getPath(layer.manifest, path)
      if (value !== undefined) return value as T
    }
    return undefined
  }

  /** Revokes every object URL this instance has created. Call when swapping/unloading a skin. */
  dispose(): void {
    for (const url of this.ownedUrls) URL.revokeObjectURL(url)
    this.ownedUrls.clear()
    this.blobUrls.clear()
    this.textureCache.clear()
    this.sampleCache.clear()
  }

  private resolveFirst(candidates: string[], mimeFor: (name: string) => string): string | null {
    for (let layerIdx = 0; layerIdx < this.layers.length; layerIdx++) {
      const layer = this.layers[layerIdx]
      for (const candidate of candidates) {
        const found = lookupInLayer(layer, candidate)
        if (found) return this.materialize(layerIdx, found.key, found.bytes, mimeFor(found.key))
      }
    }
    return null
  }

  private materialize(layerIdx: number, key: string, bytes: Uint8Array, mime: string): string {
    const cacheKey = `${layerIdx}:${key}`
    const existing = this.blobUrls.get(cacheKey)
    if (existing) return existing
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }))
    this.blobUrls.set(cacheKey, url)
    this.ownedUrls.add(url)
    return url
  }
}
