// .osr binary replay encode/decode.
//
// Implements docs/FORMATS.md Part 4 ("`.osr` Replay Binary Format") against the generic
// ReplayData/ReplayFrame shape from ./types — this module has no knowledge of any particular
// ruleset's semantics for the `keys` bitflag; it only moves bytes.
//
// LZMA1 ("LZMA-alone" framing: 5-byte props + 8-byte uncompressed-size header + raw stream,
// per FORMATS.md §4.6) is provided by the `lzma-js-simple-v2` npm package — a pure-JS codec
// that works unmodified in a browser (no Node-only APIs) and, per its own source, already
// produces/consumes exactly that 13-byte-header framing with lc=3/lp=0/pb=2, matching the
// osu client's SharpCompress-based encoder closely enough to round-trip (see FORMATS.md
// §4.6.1: "any standard settings should decode fine ... since the decoder just reads whatever
// props/size the 13-byte header says").

import { compress as lzmaCompress, decompress as lzmaDecompress } from 'lzma-js-simple-v2'
import type { RulesetId } from '../beatmap/types'
import type { ReplayData, ReplayFrame } from './types'

// ---------------------------------------------------------------------------------------------
// Low-level byte writer/reader
// ---------------------------------------------------------------------------------------------

class ByteWriter {
  private segments: Uint8Array[] = []
  private scratch: number[] = []

  private flushScratch(): void {
    if (this.scratch.length > 0) {
      this.segments.push(Uint8Array.from(this.scratch))
      this.scratch = []
    }
  }

  writeU8(value: number): void {
    this.scratch.push(value & 0xff)
  }

  writeBytes(bytes: Uint8Array): void {
    this.flushScratch()
    this.segments.push(bytes)
  }

  private writeFixed(size: number, fill: (view: DataView) => void): void {
    const buf = new Uint8Array(size)
    fill(new DataView(buf.buffer))
    this.writeBytes(buf)
  }

  writeU16LE(value: number): void {
    this.writeFixed(2, (v) => v.setUint16(0, value, true))
  }

  writeI32LE(value: number): void {
    this.writeFixed(4, (v) => v.setInt32(0, value, true))
  }

  writeI64LE(value: bigint): void {
    this.writeFixed(8, (v) => v.setBigInt64(0, value, true))
  }

  /** Standard unsigned LEB128 varint, used only for string length prefixes (§4.1). */
  writeULEB128(value: number): void {
    let v = value >>> 0
    do {
      let byte = v & 0x7f
      v >>>= 7
      if (v !== 0) byte |= 0x80
      this.writeU8(byte)
    } while (v !== 0)
  }

  /** §4.1: marker 0x00 = null, marker 0x0b = ULEB128 length + UTF-8 bytes. */
  writeString(value: string | null): void {
    if (value === null) {
      this.writeU8(0x00)
      return
    }
    const utf8 = new TextEncoder().encode(value)
    this.writeU8(0x0b)
    this.writeULEB128(utf8.length)
    this.writeBytes(utf8)
  }

  /** §4.1: plain Int32LE length prefix (-1 = null), *not* the ULEB128 string scheme. */
  writeByteArray(bytes: Uint8Array | null): void {
    if (bytes === null) {
      this.writeI32LE(-1)
      return
    }
    this.writeI32LE(bytes.length)
    this.writeBytes(bytes)
  }

  toUint8Array(): Uint8Array {
    this.flushScratch()
    const total = this.segments.reduce((sum, seg) => sum + seg.length, 0)
    const out = new Uint8Array(total)
    let offset = 0
    for (const seg of this.segments) {
      out.set(seg, offset)
      offset += seg.length
    }
    return out
  }
}

class ByteReader {
  private view: DataView
  private pos = 0

  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  get remaining(): number {
    return this.bytes.length - this.pos
  }

  readU8(): number {
    const v = this.view.getUint8(this.pos)
    this.pos += 1
    return v
  }

  readU16LE(): number {
    const v = this.view.getUint16(this.pos, true)
    this.pos += 2
    return v
  }

  readI32LE(): number {
    const v = this.view.getInt32(this.pos, true)
    this.pos += 4
    return v
  }

  readI64LE(): bigint {
    const v = this.view.getBigInt64(this.pos, true)
    this.pos += 8
    return v
  }

  readBytes(len: number): Uint8Array {
    const v = this.bytes.subarray(this.pos, this.pos + len)
    this.pos += len
    return v
  }

  readULEB128(): number {
    let result = 0
    let shift = 0
    for (;;) {
      const byte = this.readU8()
      result |= (byte & 0x7f) << shift
      shift += 7
      if ((byte & 0x80) === 0) break
    }
    return result >>> 0
  }

  readString(): string | null {
    const marker = this.readU8()
    if (marker === 0x00) return null
    if (marker !== 0x0b) {
      throw new Error(`replay codec: unexpected string marker byte 0x${marker.toString(16)}`)
    }
    const len = this.readULEB128()
    return new TextDecoder('utf-8').decode(this.readBytes(len))
  }

  readByteArray(): Uint8Array | null {
    const len = this.readI32LE()
    if (len === -1) return null
    return this.readBytes(len)
  }
}

// ---------------------------------------------------------------------------------------------
// Ruleset id <-> header byte (§4.2 row 1)
// ---------------------------------------------------------------------------------------------

const MODE_ORDER: RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

function modeToByte(mode: RulesetId): number {
  const id = MODE_ORDER.indexOf(mode)
  if (id < 0) throw new Error(`replay codec: unknown ruleset "${mode}"`)
  return id
}

function byteToMode(id: number): RulesetId {
  const mode = MODE_ORDER[id]
  if (!mode) throw new Error(`replay codec: unknown ruleset id ${id}`)
  return mode
}

// ---------------------------------------------------------------------------------------------
// Windows-ticks <-> unix-ms timestamp conversion (§4.2 row 17)
// ---------------------------------------------------------------------------------------------

const TICKS_PER_MS = 10000n
// Ticks between 0001-01-01T00:00:00Z and the Unix epoch (1970-01-01T00:00:00Z):
// 62135596800 seconds * 10,000,000 ticks/sec.
const TICKS_AT_UNIX_EPOCH = 621355968000000000n

function msToWindowsTicks(ms: number): bigint {
  return BigInt(Math.round(ms)) * TICKS_PER_MS + TICKS_AT_UNIX_EPOCH
}

function windowsTicksToMs(ticks: bigint): number {
  return Number((ticks - TICKS_AT_UNIX_EPOCH) / TICKS_PER_MS)
}

// ---------------------------------------------------------------------------------------------
// Version field (§4.2 row 2 / §4.2.1)
// ---------------------------------------------------------------------------------------------

// A from-scratch build-date-shaped version number. Chosen to be:
//  - >= 20140721, so header field #20 (online score id) is read/written as Int64 (§4.2 row 20).
//  - <  30000000, so the file is treated as a "legacy" score and does NOT require the trailing
//    lazer `LegacyReplaySoloScoreInfo` JSON blob (§4.2 row 21) that ReplayData has no field for.
const REPLAY_FORMAT_VERSION = 20250100

const LAZER_SCORE_INFO_THRESHOLD = 30000001
const INT64_ONLINE_ID_THRESHOLD = 20140721
const INT32_ONLINE_ID_THRESHOLD = 20121008

// ---------------------------------------------------------------------------------------------
// Frame blob text format (§4.4)
// ---------------------------------------------------------------------------------------------

const SEED_FRAME_MARKER = '-12345'

function encodeFrameBlobText(frames: readonly ReplayFrame[], seed: number | undefined): string {
  const tokens: string[] = []
  let lastTime = 0
  for (const frame of frames) {
    const t = Math.round(frame.timeMs)
    const delta = t - lastTime
    lastTime = t
    tokens.push(`${delta}|${frame.x}|${frame.y}|${frame.keys}`)
  }
  // Hardcoded terminator/seed frame, matching the reference encoder exactly (§4.4).
  tokens.push(`${SEED_FRAME_MARKER}|0|0|${seed ?? 0}`)
  return tokens.join(',')
}

/** Mirrors the reference decoder: try integer parse first, fall back to float-then-round (§4.4). */
function parseDeltaTime(text: string): number {
  if (/^-?\d+$/.test(text)) return Number.parseInt(text, 10)
  const asFloat = Number.parseFloat(text)
  return Number.isFinite(asFloat) ? Math.round(asFloat) : 0
}

function decodeFrameBlobText(text: string): { frames: ReplayFrame[]; seed?: number } {
  const frames: ReplayFrame[] = []
  let seed: number | undefined
  let runningTime = 0

  for (const token of text.split(',')) {
    if (token.length === 0) continue
    const parts = token.split('|')
    if (parts.length < 4) continue

    if (parts[0] === SEED_FRAME_MARKER) {
      // Terminator frame. The reference client hardcodes this to `0` today and does not
      // actually use the seed it nominally carries (§4.4) — we still surface a nonzero value
      // if present, for forward-compat with any file that does carry a real one.
      const s = Number.parseInt(parts[3], 10)
      if (Number.isFinite(s) && s !== 0) seed = s
      continue
    }

    runningTime += parseDeltaTime(parts[0])
    frames.push({
      timeMs: runningTime,
      x: Number.parseFloat(parts[1]),
      y: Number.parseFloat(parts[2]),
      keys: Number.parseInt(parts[3], 10) || 0,
    })
  }

  return { frames, seed }
}

// ---------------------------------------------------------------------------------------------
// LZMA1 envelope (§4.6) — thin wrappers converting the library's signed-byte number[] <-> Uint8Array
// ---------------------------------------------------------------------------------------------

// Preset index into the library's internal mode table (dictionarySize=2^23, numFastBytes=255,
// bt4 match finder) — a reasonable high-effort preset. Exact settings don't need to match the
// reference encoder's: a compliant LZMA1 decoder reads lc/lp/pb/dictionarySize directly from the
// 5-byte properties header we emit, per FORMATS.md §4.6.1.
const LZMA_COMPRESSION_MODE = 7

function lzmaCompressBytes(bytes: Uint8Array): Uint8Array {
  const result = lzmaCompress(bytes, LZMA_COMPRESSION_MODE) as number[]
  return new Uint8Array(result)
}

function lzmaDecompressBytes(bytes: Uint8Array): Uint8Array {
  const result = lzmaDecompress(bytes)
  if (typeof result === 'string') {
    return new TextEncoder().encode(result)
  }
  return new Uint8Array(result)
}

// ---------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------

export function encodeReplay(data: ReplayData): Uint8Array {
  const w = new ByteWriter()

  w.writeU8(modeToByte(data.mode))
  w.writeI32LE(REPLAY_FORMAT_VERSION)
  w.writeString(data.beatmapMd5)
  w.writeString(data.playerName)
  // Replay MD5 (§4.2 row 5): opaque/cosmetic per spec — the reference decoder reads and
  // immediately discards it without validation. ReplayData carries no such field, so we emit
  // an empty (non-null) string, which is format-valid.
  w.writeString('')
  w.writeU16LE(data.counts.count300)
  w.writeU16LE(data.counts.count100)
  w.writeU16LE(data.counts.count50)
  w.writeU16LE(data.counts.countGeki)
  w.writeU16LE(data.counts.countKatu)
  w.writeU16LE(data.counts.countMiss)
  w.writeI32LE(data.totalScore)
  w.writeU16LE(data.maxCombo)
  w.writeU8(data.perfect ? 1 : 0)
  w.writeI32LE(data.mods)
  // HP graph (§4.3): current lazer encoder always writes empty; ReplayData has no field for it.
  w.writeString('')
  w.writeI64LE(msToWindowsTicks(data.playedAt))

  const frameText = encodeFrameBlobText(data.frames, data.seed)
  const frameBytes = new TextEncoder().encode(frameText)
  w.writeByteArray(lzmaCompressBytes(frameBytes))

  // Online score id (§4.2 row 20): unknown for a from-scratch local replay; -1 is the documented
  // "unset" sentinel (a written 0 is normalized to -1 by the reference decoder anyway).
  w.writeI64LE(-1n)

  // No trailing lazer score-info JSON blob is written (see REPLAY_FORMAT_VERSION comment above).

  return w.toUint8Array()
}

export function decodeReplay(bytes: Uint8Array): ReplayData {
  const r = new ByteReader(bytes)

  const mode = byteToMode(r.readU8())
  const version = r.readI32LE()
  const beatmapMd5 = r.readString() ?? ''
  const playerName = r.readString() ?? ''
  r.readString() // replay MD5 — opaque, discarded (matches reference decoder behaviour, §4.2 row 5)

  const count300 = r.readU16LE()
  const count100 = r.readU16LE()
  const count50 = r.readU16LE()
  const countGeki = r.readU16LE()
  const countKatu = r.readU16LE()
  const countMiss = r.readU16LE()
  const totalScore = r.readI32LE()
  const maxCombo = r.readU16LE()
  const perfect = r.readU8() !== 0
  const mods = r.readI32LE()
  r.readString() // HP graph — not modeled by ReplayData (§4.3)
  const playedAt = windowsTicksToMs(r.readI64LE())

  const compressed = r.readByteArray()
  const { frames, seed } =
    compressed && compressed.length > 0
      ? decodeFrameBlobText(new TextDecoder('utf-8').decode(lzmaDecompressBytes(compressed)))
      : { frames: [] as ReplayFrame[], seed: undefined as number | undefined }

  // Online score id (§4.2 row 20): version-gated width, absent entirely below 20121008.
  // Not modeled by ReplayData — read (to keep the cursor correct for any trailing data) and discard.
  if (version >= INT64_ONLINE_ID_THRESHOLD) {
    if (r.remaining >= 8) r.readI64LE()
  } else if (version >= INT32_ONLINE_ID_THRESHOLD) {
    if (r.remaining >= 4) r.readI32LE()
  }

  // Trailing lazer `LegacyReplaySoloScoreInfo` JSON blob (§4.2 row 21): only present for
  // version >= 30000001. Intentionally not parsed — ReplayData has no field to hold it, and it
  // is the last thing in the file, so there is nothing downstream that needs its exact length.
  if (version >= LAZER_SCORE_INFO_THRESHOLD && r.remaining > 0) {
    r.readByteArray()
  }

  return {
    mode,
    beatmapMd5,
    playerName,
    counts: { count300, count100, count50, countGeki, countKatu, countMiss },
    totalScore,
    maxCombo,
    perfect,
    mods,
    playedAt,
    frames,
    seed,
  }
}
