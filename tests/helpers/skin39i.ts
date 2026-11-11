// 39i：旧版 HUD 换肤的夹具——自造 `.osk` / `.osz`，供 `tests/39i-legacy-hud-skin.spec.ts` 与截图脚本共用。
// 只依赖 fflate、node:zlib 与合成音频，不依赖 Playwright（截图脚本是裸 node 跑的）。
//
// 每个素材是一块互不相同的纯色位图，所以「屏幕上这个位置是不是皮肤的那张图」读渲染出来的像素就分得清，不靠 DOM / CSS。
// 尺寸全是 @1x（显示尺寸 = 像素尺寸），期望值在 spec 里由官方常量手算。

import { zipSync } from 'fflate'
import { deflateSync } from 'node:zlib'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

export type Rgb = readonly [number, number, number]

/** 数字 0-9 各一个纯色。 */
export const DIGIT_RGB: readonly Rgb[] = [
  [255, 0, 0],
  [0, 200, 0],
  [0, 0, 255],
  [255, 255, 0],
  [255, 0, 255],
  [0, 255, 255],
  [255, 128, 0],
  [128, 0, 255],
  [0, 128, 128],
  [128, 128, 0],
]
export const DIGIT_RGB_ALT: readonly Rgb[] = [...DIGIT_RGB].reverse()

/** 夹具里各素材的像素尺寸（= 官方单位下的显示尺寸）。 */
export const SIZE = {
  scoreDigit: { w: 32, h: 48 },
  scoreComma: { w: 8, h: 48 },
  scoreDot: { w: 12, h: 48 },
  scorePercent: { w: 40, h: 48 },
  scoreX: { w: 24, h: 48 },
  comboDigit: { w: 28, h: 40 },
  comboX: { w: 20, h: 40 },
  scoreEntryDigit: { w: 20, h: 30 },
  healthBg: { w: 300, h: 40 },
  healthColour: { w: 292, h: 16 },
  marker: { w: 24, h: 24 },
  keyBackground: { w: 100, h: 36 },
  key: { w: 46, h: 46 },
} as const

export const COLOUR = {
  scoreComma: [90, 90, 90],
  scoreDot: [250, 250, 250],
  scorePercent: [20, 20, 20],
  scoreX: [200, 100, 50],
  comboX: [50, 100, 200],
  healthBg: [60, 60, 60],
  healthColour: [0, 200, 0],
  markerKi: [255, 0, 255],
  markerKiDanger: [255, 128, 0],
  markerKiDanger2: [0, 255, 255],
  key: [255, 255, 255],
  keyBackground: [30, 30, 90],
} as const satisfies Record<string, Rgb>

// ---------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Buffer): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, crc])
}

export function solidPng(w: number, h: number, rgb: Rgb): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [rgb[0], rgb[1], rgb[2], 255]).flat())])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

// ---------------------------------------------------------------------
// 皮肤
// ---------------------------------------------------------------------

export type SkinFiles = Record<string, Uint8Array>

function digits(prefix: string, size: { w: number; h: number }, colours: readonly Rgb[]): SkinFiles {
  const out: SkinFiles = {}
  for (let n = 0; n < 10; n++) out[`${prefix}-${n}.png`] = solidPng(size.w, size.h, colours[n]!)
  return out
}

/** 分数 / 准确率字体 `score-*`（含 `,` `.` `%` `x`）。 */
export function scoreFont(): SkinFiles {
  return {
    ...digits('score', SIZE.scoreDigit, DIGIT_RGB),
    'score-comma.png': solidPng(SIZE.scoreComma.w, SIZE.scoreComma.h, COLOUR.scoreComma),
    'score-dot.png': solidPng(SIZE.scoreDot.w, SIZE.scoreDot.h, COLOUR.scoreDot),
    'score-percent.png': solidPng(SIZE.scorePercent.w, SIZE.scorePercent.h, COLOUR.scorePercent),
    'score-x.png': solidPng(SIZE.scoreX.w, SIZE.scoreX.h, COLOUR.scoreX),
  }
}

/** 连击字体：前缀 `cmb`（要在 skin.ini 的 `[Fonts]` 里声明 `ComboPrefix: cmb`）。 */
export function comboFont(): SkinFiles {
  return { ...digits('cmb', SIZE.comboDigit, DIGIT_RGB_ALT), 'cmb-x.png': solidPng(SIZE.comboX.w, SIZE.comboX.h, COLOUR.comboX) }
}

/** 按键计数的数字字体 `scoreentry-*`。 */
export function scoreEntryFont(): SkinFiles {
  return digits('scoreentry', SIZE.scoreEntryDigit, DIGIT_RGB)
}

/** 旧式血条：背景 + 填充条 + `ki` / `kidanger` / `kidanger2` 三张标记。 */
export function oldStyleHealth(): SkinFiles {
  return {
    'scorebar-bg.png': solidPng(SIZE.healthBg.w, SIZE.healthBg.h, COLOUR.healthBg),
    'scorebar-colour.png': solidPng(SIZE.healthColour.w, SIZE.healthColour.h, COLOUR.healthColour),
    'scorebar-ki.png': solidPng(SIZE.marker.w, SIZE.marker.h, COLOUR.markerKi),
    'scorebar-kidanger.png': solidPng(SIZE.marker.w, SIZE.marker.h, COLOUR.markerKiDanger),
    'scorebar-kidanger2.png': solidPng(SIZE.marker.w, SIZE.marker.h, COLOUR.markerKiDanger2),
  }
}

export function keyOverlay(): SkinFiles {
  return {
    'inputoverlay-key.png': solidPng(SIZE.key.w, SIZE.key.h, COLOUR.key),
    'inputoverlay-background.png': solidPng(SIZE.keyBackground.w, SIZE.keyBackground.h, COLOUR.keyBackground),
  }
}

export const FULL_INI = `[General]
Name: 39i full
Version: 2.5

[Colours]
InputOverlayText: 255,255,255

[Fonts]
ComboPrefix: cmb
ComboOverlap: 0
`

export function fullHudFiles(): SkinFiles {
  return { ...scoreFont(), ...comboFont(), ...scoreEntryFont(), ...oldStyleHealth(), ...keyOverlay() }
}

export function buildOsk(files: SkinFiles, iniText = '[General]\nName: 39i fixture\n'): Buffer {
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(iniText), ...files }))
}

export function fullSkin(extraFiles: SkinFiles = {}, iniText = FULL_INI): Buffer {
  return buildOsk({ ...fullHudFiles(), ...extraFiles }, iniText)
}

/** 只有血条的最小皮肤：别的件没有素材，必须逐件回落内置外观。 */
export function healthOnlySkin(): Buffer {
  return buildOsk({ 'scorebar-bg.png': solidPng(SIZE.healthBg.w, SIZE.healthBg.h, COLOUR.healthBg), 'scorebar-colour.png': solidPng(SIZE.healthColour.w, SIZE.healthColour.h, COLOUR.healthColour) }, '[General]\nName: 39i health only\n')
}

/** 官方布局 JSON 的真实形状（`SerialisedDrawableInfo`，见 `src/skin/layout/skinLayoutInfo.test.mts`）。 */
export function layoutJson(
  drawables: readonly { type: string; x: number; y: number; scale?: number; rotation?: number; anchor: number; origin: number; settings?: Record<string, unknown> }[],
  /** `DrawableInfo` 的键：`global`（没有玩法）或玩法短名（`osu`、`taiko`、`fruits`、`mania`）。 */
  key = 'global',
): Uint8Array {
  const body = drawables.map((d) => ({
    Type: `osu.Game.Skinning.${d.type}, osu.Game, Version=2024.625.2.0, Culture=neutral, PublicKeyToken=null`,
    Position: { x: d.x, y: d.y },
    Rotation: d.rotation ?? 0.0,
    Scale: { x: d.scale ?? 1.0, y: d.scale ?? 1.0 },
    Width: null,
    Height: null,
    Anchor: d.anchor,
    Origin: d.origin,
    UsesFixedAnchor: false,
    Settings: d.settings ?? {},
    Children: [],
  }))
  return new TextEncoder().encode(JSON.stringify({ Version: 1, DrawableInfo: { [key]: body } }))
}

// ---------------------------------------------------------------------
// 谱面
// ---------------------------------------------------------------------

function buildOsz(osuText: string, audioMs: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: audioMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.02 })
  const audio = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'fixture-39i.osu': new TextEncoder().encode(osuText), 'audio.wav': audio }))
}

function header(mode: 0 | 1 | 2 | 3, setId: number, circleSize: number): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${mode}

[Metadata]
Title:39i Fixture ${setId}
TitleUnicode:39i Fixture ${setId}
Artist:39i
ArtistUnicode:39i
Creator:39i
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-${setId}

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
`
}

/** 第一个圆给测试去命中（跳到它的时刻再点）；后两个圆在很远处，只为撑长曲目：测试期间不会失误、不会结束（结束了页面就是结算屏，HUD 没了）。 */
export const OSU_CIRCLES = [
  { x: 256, y: 192, timeMs: 3000 },
  { x: 128, y: 96, timeMs: 38_000 },
  { x: 384, y: 288, timeMs: 39_000 },
] as const

/** osu：三个圆（OD 0 的命中窗宽），曲目 42 s。 */
export function osuMap(setId: number): Buffer {
  const lines = OSU_CIRCLES.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`)
  return buildOsz(header(0, setId, 4) + lines.join('\n') + '\n', 42_000)
}

/** 视觉轮次用：第 i 个圆（网格，每 400 ms 一个）。 */
export function osuComboPosition(i: number): { x: number; y: number; timeMs: number } {
  return { x: 80 + (i % 6) * 70, y: 80 + Math.floor(i / 6) * 90, timeMs: 3000 + i * 400 }
}

/** 视觉轮次用：n 个圆连成一个连击，再加一个很远的圆撑长曲目。 */
export function osuComboMap(setId: number, count: number): Buffer {
  const lines = Array.from({ length: count }, (_, i) => {
    const c = osuComboPosition(i)
    return `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`
  })
  lines.push('256,192,38000,5,0,0:0:0:0:')
  return buildOsz(header(0, setId, 4) + lines.join('\n') + '\n', 42_000)
}

/** 新式血条：背景 + 填充条 + `scorebar-marker`（背景所在层有 marker 即新式）。 */
export function newStyleHealth(): SkinFiles {
  return {
    'scorebar-bg.png': solidPng(SIZE.healthBg.w, SIZE.healthBg.h, COLOUR.healthBg),
    'scorebar-colour.png': solidPng(SIZE.healthColour.w, SIZE.healthColour.h, [255, 255, 255]),
    'scorebar-marker.png': solidPng(SIZE.marker.w, SIZE.marker.h, [255, 255, 255]),
  }
}

/** taiko：两个红点（don）。 */
export function taikoMap(setId: number): Buffer {
  return buildOsz(header(1, setId, 4) + ['256,192,3000,1,0,0:0:0:0:', '256,192,5000,1,0,0:0:0:0:', '256,192,38000,1,0,0:0:0:0:'].join('\n') + '\n', 42_000)
}

/** catch：三个接住的果实（x = 256 = 接盘初始位置）。 */
export function catchMap(setId: number): Buffer {
  return buildOsz(header(2, setId, 4) + ['256,100,3000,5,0,0:0:0:0:', '256,100,3100,1,0,0:0:0:0:', '256,100,30000,5,0,0:0:0:0:'].join('\n') + '\n', 32_000)
}

/** mania 4K：四列各一个键（x = 64 / 192 / 320 / 448）。 */
export function maniaMap(setId: number): Buffer {
  const lines = [64, 192, 320, 448].map((x, i) => `${x},192,${3000 + i * 500},1,0,0:0:0:0:`)
  lines.push('64,192,38000,1,0,0:0:0:0:') // 很远的一个，撑住曲目：测试期间不会结束（结束了页面就是结算屏）
  return buildOsz(header(3, setId, 4) + lines.join('\n') + '\n', 42_000)
}
