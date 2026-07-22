// Loads a .osz (zip) package entirely client-side with fflate — no server round-trip.

import { unzipSync } from 'fflate'
import type { BeatmapArchive } from './types'
import { parseBeatmap } from './parser'

export async function loadOsz(fileData: ArrayBuffer): Promise<BeatmapArchive> {
  const unzipped = unzipSync(new Uint8Array(fileData))
  const files = new Map<string, Uint8Array>(Object.entries(unzipped))

  const difficulties = new Map<string, ReturnType<typeof parseBeatmap>>()
  const decoder = new TextDecoder('utf-8')
  for (const [name, bytes] of files) {
    if (!name.toLowerCase().endsWith('.osu')) continue
    try {
      difficulties.set(name, parseBeatmap(decoder.decode(bytes)))
    } catch (err) {
      console.warn(`osz: failed to parse ${name}`, err)
    }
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
 */
export function loadOszNarrow(fileData: ArrayBuffer): BeatmapArchive {
  const data = new Uint8Array(fileData)

  // Pass 1 — inflate only .osu (and .osb, tiny) so every difficulty parses.
  const osuUnzipped = unzipSync(data, {
    filter: (file) => {
      const n = file.name.toLowerCase()
      return n.endsWith('.osu') || n.endsWith('.osb')
    },
  })

  const files = new Map<string, Uint8Array>(Object.entries(osuUnzipped))
  const difficulties = new Map<string, ReturnType<typeof parseBeatmap>>()
  const decoder = new TextDecoder('utf-8')
  const referenced = new Set<string>()
  for (const [name, bytes] of files) {
    if (!name.toLowerCase().endsWith('.osu')) continue
    try {
      const beatmap = parseBeatmap(decoder.decode(bytes))
      difficulties.set(name, beatmap)
      if (beatmap.backgroundFile) referenced.add(normalizeArchiveName(beatmap.backgroundFile))
      if (beatmap.general.audioFilename) referenced.add(normalizeArchiveName(beatmap.general.audioFilename))
      // Deliberately NOT beatmap.videoFile — video is the whole point of deferring here.
    } catch (err) {
      console.warn(`osz: failed to parse ${name}`, err)
    }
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
