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

export function getArchiveFile(archive: BeatmapArchive, filename: string): Uint8Array | undefined {
  // .osu file references (audio/background) are sometimes stored with different
  // casing or backslashes; normalize before lookup.
  const normalized = filename.replace(/\\/g, '/').toLowerCase()
  for (const [name, bytes] of archive.files) {
    if (name.replace(/\\/g, '/').toLowerCase() === normalized) return bytes
  }
  return undefined
}
