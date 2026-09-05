// Loads a .osz (zip) package entirely client-side with fflate — no server round-trip.

import { unzipSync } from 'fflate'
import type { Beatmap, BeatmapArchive, DifficultyHandle, DifficultyMeta } from './types'
import { parseBeatmap } from './parser'
import { calculateDifficulty } from '../difficulty/workerClient'

/** Per-batch ACTUAL-produced-byte budget for the chunked full decompress below (see
 *  `unzipChunked`). Real-machine measurement on a storyboard/video-heavy set (585 sprite PNGs + a
 *  6MB video, `2478873 ...osz`, the fixture this fix was originally diagnosed against) showed a
 *  single `unzipSync(wholeArchive)` call blocking the main thread for **~1 second**, happening right
 *  as the player clicks 开始游玩 — nothing else (not even the select→gameplay transition's own
 *  CSS/rAF animation, which by then is already mounted underneath) could paint for that whole
 *  stretch, so it read as a dead freeze rather than a loading screen. Most of that archive's bytes
 *  are already-compressed formats (jpg/ogg/mp4/png at a compression ratio close to 1:1), so fflate's
 *  own worker-offloaded `unzip()` barely helps — its "barely compressed" fast path still inflates
 *  those synchronously on the calling thread exactly like `unzipSync` does. The fix here is fully
 *  under our control instead: inflate one archive entry at a time (its own `unzipSync(data, {filter})`
 *  call — repeating the cheap central-directory walk each time, but not the actual inflate) and yield
 *  to the event loop once the bytes it has actually produced since the last yield cross this budget.
 *
 *  2026-07 OOM/freeze follow-up: this used to batch several entries together BEFORE inflating them,
 *  deciding a batch's size from the zip central directory's *declared* uncompressed-size field rather
 *  than from what actually came out of the inflate. That is normally the same number, but two
 *  real-world (not synthetic) mania `.osu` difficulties found during that investigation — each ~23MB
 *  of nearly-identical hit-object lines once inflated — reported a declared size for which their
 *  combined running total never crossed the batch budget, so `unzipChunked` silently collapsed back
 *  into one giant synchronous inflate+parse for the whole pair (a ~2s unbroken main-thread block on
 *  its own, on top of everything downstream that also had to process the result in one shot). Basing
 *  the yield decision on the real produced byte count — measured after each entry is actually
 *  inflated, not estimated before — closes that gap regardless of what an archive's central directory
 *  claims. */
const LOAD_OSZ_CHUNK_BYTES = 1_000_000

/** Yields control back to the event loop for one tick. Prefers an animation-frame tick (browser: a
 *  natural "once per rendered frame" pace that lines up with the transition overlay's own rAF-driven
 *  animation) but falls back to a macrotask when `requestAnimationFrame` doesn't exist — several
 *  tests import `loadOsz` and call it directly from Node (no DOM), not through a browser page.
 *  Exported so callers with their own heavy, per-item synchronous work (e.g. SongSelect's import
 *  loop and its per-difficulty star-rating pass) can yield on the same cadence/mechanism instead of
 *  each growing its own copy. */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
    else setTimeout(resolve, 0)
  })
}

/**
 * Chunked, main-thread-yielding replacement for a single `unzipSync(data)` call — see
 * `LOAD_OSZ_CHUNK_BYTES`'s doc for why. Functionally identical to `unzipSync(data)` (same resulting
 * files, same errors surfaced synchronously via throw), just spread over several event-loop turns.
 */
async function unzipChunked(data: Uint8Array): Promise<Record<string, Uint8Array>> {
  // Cheap enumeration of every entry's name WITHOUT inflating anything — the filter callback fires
  // for every central-directory entry regardless of its return value, and always returning `false`
  // means fflate never inflates a single byte here (same trick `loadOszNarrow`'s own doc above
  // already relies on for its two-pass filtered decompress). The declared `size` field is
  // deliberately NOT used to plan batches any more — see `LOAD_OSZ_CHUNK_BYTES`'s doc.
  const entryNames: string[] = []
  unzipSync(data, {
    filter: (file) => {
      entryNames.push(file.name)
      return false
    },
  })

  const out: Record<string, Uint8Array> = {}
  let producedSinceYield = 0

  for (const name of entryNames) {
    const part = unzipSync(data, { filter: (file) => file.name === name })
    Object.assign(out, part)
    producedSinceYield += part[name]?.length ?? 0
    if (producedSinceYield >= LOAD_OSZ_CHUNK_BYTES) {
      producedSinceYield = 0
      await yieldToEventLoop()
    }
  }

  return out
}

function timingBpms(beatmap: Beatmap): number[] {
  return beatmap.timingPoints.filter((tp) => tp.uninherited && tp.beatLength > 0).map((tp) => 60000 / tp.beatLength)
}

function estimateLengthMs(beatmap: Beatmap): number {
  const objects = beatmap.hitObjects
  if (objects.length === 0) return 0
  const first = objects[0]
  const last = objects[objects.length - 1]
  const end = last.kind === 'spinner' || last.kind === 'maniaHold' ? last.endTime : last.time
  return Math.max(0, Math.max(first.time, end) - first.time)
}

/** Builds a `DifficultyMeta` from an already-parsed `Beatmap` — the ONE place every field a
 *  browse/sort/list consumer needs is derived, shared by `loadOsz`/`loadOszNarrow` (previously
 *  duplicated, less completely, inside SongSelect.svelte's own `buildSetMeta`). Called synchronously
 *  right after `parseBeatmap`, while `beatmap` is still in scope for this one archive entry — the
 *  caller is expected to let `beatmap` go out of scope immediately after (see `loadOsz`'s loop),
 *  which is what keeps only ONE difficulty's `hitObjects` resident at a time during import/browse. */
async function buildDifficultyMeta(name: string, beatmap: Beatmap, hasOsb: boolean): Promise<DifficultyMeta> {
  const bpms = timingBpms(beatmap)
  let starRating = 0
  try {
    // calculate() is async (2026-07 main-thread-freeze fix, difficulty/chunkYield.ts) — it yields
    // internally on dense beatmaps instead of blocking this whole pass in one synchronous burst.
    starRating = (await calculateDifficulty(beatmap, beatmap.general.mode, 'current', [])).starRating
  } catch {
    // A calculator throwing on a pathological map must not abort the whole import — 0 just sorts
    // it first under sort-by-stars, which is harmless (matches the old SongSelect behaviour).
  }
  return {
    difficultyFilename: name,
    title: beatmap.metadata.title,
    titleUnicode: beatmap.metadata.titleUnicode,
    artist: beatmap.metadata.artist,
    artistUnicode: beatmap.metadata.artistUnicode,
    creator: beatmap.metadata.creator,
    version: beatmap.metadata.version,
    tags: beatmap.metadata.tags,
    mode: beatmap.general.mode,
    cs: beatmap.difficulty.circleSize,
    ar: beatmap.difficulty.approachRate,
    od: beatmap.difficulty.overallDifficulty,
    hp: beatmap.difficulty.hpDrainRate,
    bpmMin: bpms.length ? Math.round(Math.min(...bpms)) : 0,
    bpmMax: bpms.length ? Math.round(Math.max(...bpms)) : 0,
    lengthMs: estimateLengthMs(beatmap),
    starRating,
    hasStoryboard: !!beatmap.hasStoryboard || hasOsb,
    hasVideo: !!beatmap.videoFile,
    audioFilename: beatmap.general.audioFilename,
    previewTime: beatmap.general.previewTime,
    backgroundFile: beatmap.backgroundFile,
    beatmapId: beatmap.metadata.beatmapId,
  }
}

/** Stateless re-parse of one archive entry's already-resident raw `.osu` bytes — the `load()`
 *  behind every `DifficultyHandle`. Not memoized: see `DifficultyHandle`'s own doc for why. */
function reparseOne(files: Map<string, Uint8Array>, name: string): () => Promise<Beatmap> {
  return async () => {
    const bytes = files.get(name)
    if (!bytes) throw new Error(`osz: ${name} is no longer present in this archive`)
    // Yield once before the (potentially heavy, see LOAD_OSZ_CHUNK_BYTES's doc) parse itself so the
    // caller's own loading-state UI gets a paint before the main thread is claimed by parsing.
    await yieldToEventLoop()
    return parseBeatmap(new TextDecoder('utf-8').decode(bytes))
  }
}

export async function loadOsz(fileData: ArrayBuffer): Promise<BeatmapArchive> {
  const unzipped = await unzipChunked(new Uint8Array(fileData))
  const files = new Map<string, Uint8Array>(Object.entries(unzipped))
  const hasOsb = [...files.keys()].some((n) => n.toLowerCase().endsWith('.osb'))

  const difficulties = new Map<string, DifficultyHandle>()
  const decoder = new TextDecoder('utf-8')
  for (const [name, bytes] of files) {
    if (!name.toLowerCase().endsWith('.osu')) continue
    try {
      // `beatmap` is scoped to this one loop iteration only — its meta is extracted synchronously
      // right here, then the handle stored below closes over `files`/`name` alone (never over this
      // `beatmap`), so it is GC-eligible before the next `.osu` entry is even decoded. This is the
      // actual OOM fix: peak memory during import is bounded by ONE difficulty's parsed hitObjects
      // at a time, not the sum of every difficulty's.
      const beatmap = parseBeatmap(decoder.decode(bytes))
      const meta = await buildDifficultyMeta(name, beatmap, hasOsb)
      difficulties.set(name, { meta, load: reparseOne(files, name) })
    } catch (err) {
      console.warn(`osz: failed to parse ${name}`, err)
    }
    // Parsing a single pathologically dense (but real, see LOAD_OSZ_CHUNK_BYTES's doc) difficulty's
    // hit objects can itself take the better part of a second, and a multi-difficulty archive used
    // to run every one of these back to back with no yield point at all. Yielding once per
    // difficulty — rather than trying to size-budget parse cost the way the unzip step budgets
    // bytes — keeps that stretch from ever becoming one uninterrupted multi-second block.
    await yieldToEventLoop()
  }

  return { files, difficulties }
}

function normalizeArchiveName(name: string): string {
  return name.replace(/\\/g, '/').toLowerCase()
}

/**
 * Narrow, metadata/thumbnail-only decompress (A2 perf fix). A `.osz` that ships a multi-MB
 * background video and/or a storyboard's image atlases makes `loadOsz()` — which inflates the
 * *entire* archive — cost O(all asset bytes), and song-select used to pay that for *every* set in
 * the library just to build a browse list. This variant inflates only:
 *   - the `.osu` difficulty files (+ any `.osb` storyboard file, for a `hasStoryboard` flag — its
 *     bytes are tiny text), so every difficulty still parses fully; and
 *   - the specific background image + audio files those difficulties reference,
 * and *never* touches video or storyboard sprite/animation assets. Those stay compressed on disk
 * (in IndexedDB) until the map is actually taken into gameplay, where `loadOsz()` does the full
 * inflate. fflate's per-entry `filter` is what makes the skipped entries genuinely never inflate,
 * rather than inflating-then-discarding.
 *
 * Two passes over the central directory (cheap; no payload is inflated by the filter check) are
 * needed because the set of referenced background/audio files is only known after the `.osu`s are
 * parsed.
 *
 * Async (2026-07 main-thread-freeze fix): this used to be a fully synchronous function with ZERO
 * yield points anywhere in its per-difficulty loop — unlike `loadOsz`, which at least yielded once
 * per difficulty already. That made this the more raw of the two freeze risks: it's the function
 * behind "expand a collapsed set card" / "click a difficulty row" in song-select, i.e. the
 * browsing/selection hot path, not just import. It now both awaits the (now-async) per-difficulty
 * `buildDifficultyMeta` and yields once per difficulty afterward, mirroring `loadOsz`'s own loop.
 */
export async function loadOszNarrow(fileData: ArrayBuffer): Promise<BeatmapArchive> {
  const data = new Uint8Array(fileData)

  // Pass 1 — inflate only .osu (and .osb, tiny) so every difficulty parses.
  const osuUnzipped = unzipSync(data, {
    filter: (file) => {
      const n = file.name.toLowerCase()
      return n.endsWith('.osu') || n.endsWith('.osb')
    },
  })

  const files = new Map<string, Uint8Array>(Object.entries(osuUnzipped))
  const hasOsb = [...files.keys()].some((n) => n.toLowerCase().endsWith('.osb'))
  const difficulties = new Map<string, DifficultyHandle>()
  const decoder = new TextDecoder('utf-8')
  const referenced = new Set<string>()
  for (const [name, bytes] of files) {
    if (!name.toLowerCase().endsWith('.osu')) continue
    try {
      // As in `loadOsz`, `beatmap` is scoped to this one iteration — its meta is pulled out
      // synchronously right here and the stored handle's `load` closes only over `files`/`name`,
      // so this narrow archive never keeps more than one difficulty's hitObjects resident even
      // during this synchronous meta-building pass, and keeps none at all once the loop returns.
      const beatmap = parseBeatmap(decoder.decode(bytes))
      const meta = await buildDifficultyMeta(name, beatmap, hasOsb)
      difficulties.set(name, { meta, load: reparseOne(files, name) })
      if (beatmap.backgroundFile) referenced.add(normalizeArchiveName(beatmap.backgroundFile))
      if (beatmap.general.audioFilename) referenced.add(normalizeArchiveName(beatmap.general.audioFilename))
      // Deliberately NOT beatmap.videoFile — video is the whole point of deferring here.
    } catch (err) {
      console.warn(`osz: failed to parse ${name}`, err)
    }
    // See this function's own doc: previously zero yield points existed anywhere in this loop.
    await yieldToEventLoop()
  }

  // Pass 2 — inflate only the referenced background/audio assets (skipping video/storyboard art).
  if (referenced.size > 0) {
    const assetUnzipped = unzipSync(data, {
      filter: (file) => referenced.has(normalizeArchiveName(file.name)),
    })
    for (const [name, bytes] of Object.entries(assetUnzipped)) files.set(name, bytes)
  }

  return { files, difficulties }
}

export function getArchiveFile(archive: BeatmapArchive, filename: string): Uint8Array | undefined {
  // .osu file references (audio/background) are sometimes stored with different
  // casing or backslashes; normalize before lookup.
  const normalized = filename.replace(/\\/g, '/').toLowerCase()
  for (const [name, bytes] of archive.files) {
    if (name.replace(/\\/g, '/').toLowerCase() === normalized) return bytes
  }
  return undefined
}
