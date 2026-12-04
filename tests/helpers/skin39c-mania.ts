// 39c-mania 专用夹具构造——**复制**自 `tests/39b-imported-skin-gameplay.spec.ts` 的手写 PNG
// 编码/解码器与 `.osz`/`.osk` 打包手法（同构逐字抄，未改动那份原件，见票面「文件所有权」与
// 按已定方案写的夹具生成脚本）。只服务
// `tests/39c-mania-skin.spec.ts`，不供其它 spec 复用（复用请再拷一份，不要跨 spec 共享可变状态）。

import { zipSync } from 'fflate'
import { deflateSync, inflateSync } from 'node:zlib'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

// ---------------------------------------------------------------------
// 手写 PNG 编码/解码（与 36b/39b 同一套，逐字复制）
// ---------------------------------------------------------------------

function crc32(buf: Buffer): number {
  let c: number
  const table: number[] = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData), 0)
  return Buffer.concat([len, typeAndData, crc])
}

export function buildSolidColorPng(w: number, h: number, rgba: [number, number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(w, 0)
  ihdrData.writeUInt32BE(h, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  const ihdr = chunk('IHDR', ihdrData)
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill(rgba).flat())])
  const raw = Buffer.concat(Array(h).fill(row))
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([sig, ihdr, idat, iend])
}

/** Chromium 截图固定用这个形状（8-bit、色彩类型 2/6、非隔行）。 */
export function decodePng(buf: Buffer): { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] } {
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 6
  const idatChunks: Buffer[] = []
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]!
    } else if (type === 'IDAT') {
      idatChunks.push(Buffer.from(data))
    }
    offset += 12 + len
  }
  const channels = colorType === 2 ? 3 : 4
  const raw = inflateSync(Buffer.concat(idatChunks))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let prevRow = Buffer.alloc(stride)
  let rawOffset = 0
  for (let y = 0; y < height; y++) {
    const filterType = raw[rawOffset]!
    rawOffset += 1
    const row = Buffer.from(raw.subarray(rawOffset, rawOffset + stride))
    rawOffset += stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels]! : 0
      const b = prevRow[x]!
      const c = x >= channels ? prevRow[x - channels]! : 0
      let pred = 0
      if (filterType === 1) pred = a
      else if (filterType === 2) pred = b
      else if (filterType === 3) pred = Math.floor((a + b) / 2)
      else if (filterType === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      row[x] = (row[x]! + pred) & 0xff
    }
    row.copy(pixels, y * stride)
    prevRow = row
  }
  return {
    width,
    height,
    getPixel: (x: number, y: number) => {
      const i = y * stride + x * channels
      return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, channels === 4 ? pixels[i + 3]! : 255]
    },
  }
}

export function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

// ---------------------------------------------------------------------
// 39c-mania 自己的夹具
// ---------------------------------------------------------------------

/** 皮肤 `mania-key1` 纹理色——不透明纯色，专供逐像素边界检测（不透明底图，
 * `src/modes/mania/skinTextureBridge.ts` + `src/skin/import/legacyNames.ts:79` 的
 * `'mania-key': ['mania-key1']` 映射）。 */
export const KEY_TEXTURE_COLOUR: [number, number, number, number] = [12, 220, 40, 255]

/** `[Mania]` 段里的原始（x480 空间）`ColumnWidth`——4 列刻意做成三窄一宽，与本仓库默认等宽版式
 * （`LOGICAL_COLUMN_WIDTH`）在几何上完全不同构。`HitPosition` 同理选一个远离官方默认
 * `DEFAULT_HIT_POSITION`（480-402=78 的原始值）的数。 */
export const RAW_COLUMN_WIDTHS = [20, 20, 20, 120] as const
export const RAW_HIT_POSITION = 300

export function buildManiaSkinOsk(): Buffer {
  const skinIni = `[General]\nName: 39c Mania Fixture Skin\nAuthor: 39c-mania\n\n[Mania]\nKeys: 4\nColumnWidth: ${RAW_COLUMN_WIDTHS.join(',')}\nHitPosition: ${RAW_HIT_POSITION}\n`
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'mania-key1.png': buildSolidColorPng(8, 8, KEY_TEXTURE_COLOUR),
    'mania-key1D.png': buildSolidColorPng(8, 8, KEY_TEXTURE_COLOUR),
  }
  return Buffer.from(zipSync(files))
}

/** L1（leader 2026-09-23 裁定）夹具：一份**没有任何 `[Mania]` 段**的旧版 `.osk`——玩家确实导入了
 * 这份皮肤（`allowManiaConfigLookups` 默认 true），但它对当前键位数没有自定义配置。官方
 * `LegacySkin.cs:136-139` 此时现造一份 `new LegacyManiaSkinConfiguration(keys)` 默认配置
 * （`LegacyManiaSkinConfiguration.cs:67-80`：ColumnWidth 全填 `DEFAULT_COLUMN_SIZE`=48、
 * HitPosition=`DEFAULT_HIT_POSITION`=124.8，x768 空间），不是回落本仓"没有导入皮肤"时的
 * 90/150 版式——用于区分这两种回落目标。 */
export function buildManiaSkinOskWithoutManiaSection(): Buffer {
  const skinIni = `[General]\nName: 39c Mania Fixture Skin No Mania Section\nAuthor: 39c-mania\n`
  const files: Record<string, Uint8Array> = {
    'skin.ini': new TextEncoder().encode(skinIni),
    'mania-key1.png': buildSolidColorPng(8, 8, KEY_TEXTURE_COLOUR),
    'mania-key1D.png': buildSolidColorPng(8, 8, KEY_TEXTURE_COLOUR),
  }
  return Buffer.from(zipSync(files))
}

/** 4K mania 谱面，一个物件——只需要能进游玩、`playfield-stage` 渲染出来即可，不驱动判定。
 * `Mode: 3`、`CircleSize: 4` 与皮肤 `Keys: 4` 精确对应（`resolveManiaSkinConfig` 按
 * `effectiveTotalColumns` 精确查询——4K 单舞台不拆分，`effectiveTotalColumns === 4`）。 */
export function buildManiaFixtureOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:39c Mania Fixture
TitleUnicode:39c Mania Fixture
Artist:39c
ArtistUnicode:39c
Creator:39c
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39301

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
64,192,4000,1,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39c-mania.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

// ---------------------------------------------------------------------
// 子目录皮肤：`[Mania]` 图名指向子目录、压缩包包了一层文件夹、带 macOS 的 `__MACOSX/` 残留（39b 子目录用例与视觉循环共用）
// ---------------------------------------------------------------------

/** 每列音符的贴图名（`NoteImage{c}`，第 1 列用反斜杠写法）与颜色。 */
export const SUBDIR_NOTE_IMAGES = ['mania/lanes/n0', 'mania\\lanes\\n1', 'mania/lanes/n2', 'mania/lanes/n3'] as const
export const SUBDIR_NOTE_COLOURS: readonly [number, number, number, number][] = [
  [230, 60, 60, 255],
  [60, 200, 90, 255],
  [70, 120, 240, 255],
  [235, 200, 50, 255],
]
/** 每列按键的贴图名（`KeyImage{c}`）与颜色。 */
export const SUBDIR_KEY_IMAGES = ['mania/keys/k0', 'mania/keys/k1', 'mania/keys/k2', 'mania/keys/k3'] as const
export const SUBDIR_KEY_COLOUR: [number, number, number, number] = [150, 150, 170, 255]

export function buildSubdirManiaSkinOsk(): Buffer {
  const lines = ['[General]', 'Name: Subdir Mania Fixture', 'Author: fixture', '', '[Mania]', 'Keys: 4']
  SUBDIR_NOTE_IMAGES.forEach((name, c) => lines.push(`NoteImage${c}: ${name}`))
  SUBDIR_KEY_IMAGES.forEach((name, c) => lines.push(`KeyImage${c}: ${name}`))
  const files: Record<string, Uint8Array> = {
    'Subdir Skin/skin.ini': new TextEncoder().encode(`${lines.join('\n')}\n`),
    '__MACOSX/Subdir Skin/._skin.ini': new TextEncoder().encode('resource-fork'),
  }
  SUBDIR_NOTE_IMAGES.forEach((name, c) => {
    files[`Subdir Skin/${name.replace(/\\/g, '/')}.png`] = buildSolidColorPng(64, 24, SUBDIR_NOTE_COLOURS[c]!)
  })
  for (const name of SUBDIR_KEY_IMAGES) files[`Subdir Skin/${name}.png`] = buildSolidColorPng(64, 128, SUBDIR_KEY_COLOUR)
  return Buffer.from(zipSync(files))
}

/** 4K 谱面：开头四列各一个单点、第 0 列一条长条，末尾一个远端音符让谱面不在中途结束。HP 0。 */
export function buildSubdirManiaOsuText(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:Subdir Mania Fixture
TitleUnicode:Subdir Mania Fixture
Artist:fixture
ArtistUnicode:fixture
Creator:fixture
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39302

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
64,192,1000,1,0,0:0:0:0:
192,192,1150,1,0,0:0:0:0:
320,192,1300,1,0,0:0:0:0:
448,192,1450,1,0,0:0:0:0:
64,192,1700,128,0,2300:0:0:0:0:
448,192,20000,1,0,0:0:0:0:
`
}
