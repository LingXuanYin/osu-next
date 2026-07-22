// Official osu! beatmap identity hash: MD5 of the raw .osu file's own bytes (not the audio, not
// re-encoded text) — see docs/FORMATS.md Part 4's replay-header notes and replay/recorder.ts's
// ReplayRecorderOptions.beatmapMd5 doc, which this feeds.
import SparkMD5 from 'spark-md5'
import type { BeatmapArchive } from './types'
import { getArchiveFile } from './osz'

/** Returns null if the archive-relative filename can't be found (shouldn't happen for a
 *  difficulty that was just selected out of the same archive, but callers own that assumption). */
export function computeBeatmapMd5(archive: BeatmapArchive, difficultyFilename: string): string | null {
  const bytes = getArchiveFile(archive, difficultyFilename)
  if (!bytes) return null
  // .slice() both copies out only this file's own byte range (bytes.buffer may be a larger,
  // shared ArrayBuffer from fflate's unzip output) and guarantees a real ArrayBuffer backing
  // (not the wider ArrayBufferLike/SharedArrayBuffer union Uint8Array.buffer is typed as).
  return SparkMD5.ArrayBuffer.hash(bytes.slice().buffer as ArrayBuffer)
}
