// 39f 端到端夹具：自造的旧版转盘皮肤（纯色 / 圆盘 / 圆环 PNG，纯 ASCII 文件名）与转盘谱面。
// 只服务 `tests/39f-legacy-spinner.spec.ts`（与 `tests/helpers/skin39d.ts` 同一套手写 PNG 编码手法，独立一份：那份是 39d 的文件）。
//
// 每一层的颜色互不相同，且都是纯色：屏幕上的尺寸与位置靠「某种颜色的最左到最右像素」量出来。
// 圆盘（透明角）而不是方块：层会随旋转量转，方块转了之后横向跨度会变，圆盘不会。

import { zipSync } from 'fflate'
import { deflateSync } from 'node:zlib'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

type Rgb = readonly [number, number, number]

/** 逐像素生成 RGBA PNG（8 位，类型 6）。`pixel(x, y)` 返回 [r, g, b, a]。 */
export function pngOf(w: number, h: number, pixel: (x: number, y: number) => readonly [number, number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const rows: Buffer[] = []
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 4)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = pixel(x, y)
      row.set([r, g, b, a], 1 + x * 4)
    }
    rows.push(row)
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))])
}

/** 纯色矩形。 */
export function solidPng(w: number, h: number, rgb: Rgb): Buffer {
  return pngOf(w, h, () => [rgb[0], rgb[1], rgb[2], 255])
}

/** 实心圆盘（直径 = size，圆外透明）。 */
export function discPng(size: number, rgb: Rgb): Buffer {
  const c = size / 2
  return pngOf(size, size, (x, y) => (Math.hypot(x + 0.5 - c, y + 0.5 - c) <= c ? [rgb[0], rgb[1], rgb[2], 255] : [0, 0, 0, 0]))
}

/** 圆环（外径 = size，环宽 ringPx，环内与环外透明）。 */
export function ringPng(size: number, ringPx: number, rgb: Rgb): Buffer {
  const c = size / 2
  return pngOf(size, size, (x, y) => {
    const d = Math.hypot(x + 0.5 - c, y + 0.5 - c)
    return d <= c && d >= c - ringPx ? [rgb[0], rgb[1], rgb[2], 255] : [0, 0, 0, 0]
  })
}

/** `.osk`：`skin.ini` 的 `[General]` 与 `[Colours]` 键值由调用方给；值为 undefined 的键不写（= 不声明）。 */
export function buildSkinOsk39f(files: Record<string, Buffer>, ini: { general?: Record<string, string | number>; colours?: Record<string, string> } = {}): Buffer {
  const lines = (section: Record<string, string | number> | undefined): string => Object.entries(section ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n')
  const skinIni = `[General]\nName: 39f Fixture Skin\nAuthor: 39f\n${lines(ini.general)}\n\n[Colours]\nCombo1: 12,140,36\n${lines(ini.colours)}\n`
  const entries: Record<string, Uint8Array> = { 'skin.ini': new TextEncoder().encode(skinIni) }
  for (const [name, buf] of Object.entries(files)) entries[name] = new Uint8Array(buf)
  return Buffer.from(zipSync(entries))
}

// ---------------------------------------------------------------------------------------------
// 皮肤零件（原生像素，@1x）
// ---------------------------------------------------------------------------------------------

export const COLOUR = {
  bottom: [220, 30, 30],
  top: [30, 200, 30],
  middle: [255, 255, 255], // 着色后由白到红：(255, 255·(1−f), 255·(1−f))
  glow: [255, 255, 255], // 加色混合、着色 (3, 151, 255)
  approach: [255, 255, 0],
  spin: [255, 140, 0],
  clear: [255, 0, 255],
  rpm: [0, 200, 220],
  digit: [255, 255, 255],
  circle: [30, 200, 30],
  metre: [150, 60, 220], // 与 approach 的黄色拉开，横扫 metre 右缘时不会撞上 approach 圆环
  background: [255, 255, 255], // 着色后 = SpinnerBackground，缺省 (100, 100, 100)
} as const satisfies Record<string, Rgb>

/** 分数字体：10 张 20 × 30 的白色方块（每个数字同一张图，按字形数与位置断言，不按数字区分）。 */
export function scoreFontFiles(): Record<string, Buffer> {
  return Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`score-${i}.png`, solidPng(20, 30, COLOUR.digit)]))
}

export const NEW_STYLE = { glow: 500, bottom: 400, top: 300, middle: 120, approach: 400, approachRing: 10 } as const
export const COMMON_PARTS = { spin: { w: 100, h: 40 }, clear: { w: 120, h: 50 }, rpm: { w: 160, h: 60 } } as const

function commonFiles(): Record<string, Buffer> {
  return {
    'spinner-spin.png': solidPng(COMMON_PARTS.spin.w, COMMON_PARTS.spin.h, COLOUR.spin),
    'spinner-clear.png': solidPng(COMMON_PARTS.clear.w, COMMON_PARTS.clear.h, COLOUR.clear),
    'spinner-rpm.png': solidPng(COMMON_PARTS.rpm.w, COMMON_PARTS.rpm.h, COLOUR.rpm),
    ...scoreFontFiles(),
  }
}

/** 新式：glow（外）> bottom > top > middle（内），approach 是环；没有 middle2。 */
export function newStyleFiles(): Record<string, Buffer> {
  return {
    'spinner-glow.png': discPng(NEW_STYLE.glow, COLOUR.glow),
    'spinner-bottom.png': discPng(NEW_STYLE.bottom, COLOUR.bottom),
    'spinner-top.png': discPng(NEW_STYLE.top, COLOUR.top),
    'spinner-middle.png': discPng(NEW_STYLE.middle, COLOUR.middle),
    'spinner-approachcircle.png': ringPng(NEW_STYLE.approach, NEW_STYLE.approachRing, COLOUR.approach),
    ...commonFiles(),
  }
}

export const OLD_STYLE = { background: { w: 640, h: 480 }, circle: 300, metre: { w: 400, h: 692 }, approach: 400, approachRing: 10 } as const

/** 旧式：background 640 × 480、circle 300、metre 400 × 692（显示高 692 是 `final_metre_height` 的前提）、approach 是环。 */
export function oldStyleFiles(): Record<string, Buffer> {
  return {
    'spinner-background.png': solidPng(OLD_STYLE.background.w, OLD_STYLE.background.h, COLOUR.background),
    'spinner-circle.png': discPng(OLD_STYLE.circle, COLOUR.circle),
    'spinner-metre.png': solidPng(OLD_STYLE.metre.w, OLD_STYLE.metre.h, COLOUR.metre),
    'spinner-approachcircle.png': ringPng(OLD_STYLE.approach, OLD_STYLE.approachRing, COLOUR.approach),
    ...commonFiles(),
  }
}

// ---------------------------------------------------------------------------------------------
// 谱面：单个转盘 1000–5000，AR 5（preempt 1200、fadeIn 400）、OD 5、HP 0
// ---------------------------------------------------------------------------------------------

export const SPIN_39F = { startMs: 1000, endMs: 5000 } as const

export function spinnerOsz39f(): Buffer {
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:39f SPIN
TitleUnicode:39f SPIN
Artist:39f
ArtistUnicode:39f
Creator:39f
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:939601

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
256,192,${SPIN_39F.startMs},12,0,${SPIN_39F.endMs},0:0:0:0:
`
  const wav = synthSoundDataUri({ durationMs: 9000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wav.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '39f-spin.osu': new TextEncoder().encode(text), 'audio.wav': wavBytes }))
}
