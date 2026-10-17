// 19f 号票：catch 内置外观对齐 Argon——端到端夹具（谱面 + 皮肤）。
// zip / 合成音频手法与 `tests/helpers/catch19b-fixtures.ts` / `catch19d-fixtures.ts` / `catch19e-fixtures.ts` 同一套；
// 本仓惯例是各票各自复制一份（文件所有权隔离），不 import 那些文件。
//
// 共同手法：接盘全程不动（默认 x=256），x=256 的物件必定接住，x=10 / x=502 的必定漏接；
// 末尾放一个很晚的垫场物件，防止 `isComplete()` 提前变真、游戏跳去结算页（把钩子拆掉）。

import { deflateSync } from 'node:zlib'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

export function buildOsz(fixtureName: string, osuText: string, durationMs: number): Buffer {
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ [`${fixtureName}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

export function osuText(beatmapSetId: number, circleSize: number, title: string, hitObjects: readonly string[]): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:19f
ArtistUnicode:19f
Creator:19f
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjects.join('\n')}
`
}

/** 一行普通果实。`type` 位：1 = 同组，5 = 新连击组。 */
export function fruitLine(x: number, timeMs: number, newCombo: boolean): string {
  return `${x},192,${timeMs},${newCombo ? 5 : 1},0,0:0:0:0:`
}

// ---------------------------------------------------------------------------
// D65：命中 / 漏接
// ---------------------------------------------------------------------------

/** 命中 H（x=256, 3000）、同组跟随 F（3300，让 H 不是 LastInCombo）、漏接 M（x=10, 6000，新组 ⇒ F 收尾清盘）、垫场（9000）。 */
export const HITMISS = { hitMs: 3000, followMs: 3300, missMs: 6000, tailMs: 9000, hitX: 256, missX: 10 } as const

export function buildFixtureCatch19fHitMissOsz(beatmapSetId: number, circleSize = 4): Buffer {
  const lines = [
    fruitLine(HITMISS.hitX, HITMISS.hitMs, true),
    fruitLine(256, HITMISS.followMs, false),
    fruitLine(HITMISS.missX, HITMISS.missMs, true),
    fruitLine(256, HITMISS.tailMs, true),
  ]
  return buildOsz('fixture-catch19f-hitmiss', osuText(beatmapSetId, circleSize, '19f HitMiss', lines), 11000)
}

/** 全种类夹具：漏接果实 + 竖直滑条（头果实 + droplet + tinyDroplet 全在 x=256 ⇒ 全接住）+ 转盘（香蕉，x 由随机数决定，接住 / 漏接都有）。 */
export const ALLKINDS = { missMs: 1500, sliderMs: 2500, spinnerMs: 6200, spinnerEndMs: 6800, tailMs: 9000 } as const

export function buildFixtureCatch19fAllKindsOsz(beatmapSetId: number): Buffer {
  const lines = [
    fruitLine(10, ALLKINDS.missMs, true),
    `256,192,${ALLKINDS.sliderMs},6,0,L|256:50,1,420`,
    `256,192,${ALLKINDS.spinnerMs},12,0,${ALLKINDS.spinnerEndMs}`,
    fruitLine(256, ALLKINDS.tailMs, true),
  ]
  return buildOsz('fixture-catch19f-allkinds', osuText(beatmapSetId, 4, '19f AllKinds', lines), 11000)
}

// ---------------------------------------------------------------------------
// Argon 接盘：单个很晚的果实，起播后很长一段时间画面上只有接盘
// ---------------------------------------------------------------------------

export function buildFixtureCatch19fCatcherOnlyOsz(beatmapSetId: number, circleSize = 4): Buffer {
  return buildOsz('fixture-catch19f-catcher', osuText(beatmapSetId, circleSize, `19f Catcher CS${circleSize}`, [fruitLine(256, 9000, true)]), 11000)
}

// ---------------------------------------------------------------------------
// hyperdash 染色
// ---------------------------------------------------------------------------

/** 时间线（除 F2 外全部 x=256，必接住）：
 *    X@2950（新组，开局第一个物件）、F1@3100（新组）：F1 的新组把 X 标为 LastInCombo ⇒ X 判定（2950）时清盘，
 *    X 自己进掉落层（explode，750 ms 线性淡出，存活到 3700）；此后盘上为空，F1（3100）接住后盘上**只有 F1**
 *    （只有一个盘上物件，它的 hyper 光晕不会盖到别的盘上物件上）。
 *    F2@3280（x=505，同组，漏接）：F1→F2 间隔 180 ms，小于临界（≈192 ms，推导见
 *    `tests/helpers/catch19b-fixtures.ts` 里 hyperdash 夹具的头注释）⇒ F1 带 hyperDashTarget，接住时开启 hyperdash。
 *    F1 判定（S1 ∈ [3100, 3116.7]）后 150 ms 采样（≤3266.7，早于 F2 的判定 ≥3280）：接盘在 hyperdash
 *    （染色渐变 180 ms OutQuint 已走完 99.99%）、盘上有 F1、打击爆炸（X、F1 两条）在窗内、掉落层有 X（alpha≈0.6）
 *    ——同时测「盘上 / 爆炸被染」与「掉落不被染」。F2 判定（漏接，同时是 LastInCombo）会重置 hyperdash 并清盘，
 *    所以采样必须早于它。 */
export const HYPER = { xMs: 2950, f1Ms: 3100, f2Ms: 3280, tailMs: 9000 } as const

export function buildFixtureCatch19fHyperOsz(beatmapSetId: number): Buffer {
  const lines = [
    fruitLine(256, HYPER.xMs, true),
    fruitLine(256, HYPER.f1Ms, true),
    fruitLine(505, HYPER.f2Ms, false),
    fruitLine(256, HYPER.tailMs, true),
  ]
  return buildOsz('fixture-catch19f-hyper', osuText(beatmapSetId, 4, '19f Hyper', lines), 11000)
}

// ---------------------------------------------------------------------------
// 皮肤（.osk）
// ---------------------------------------------------------------------------

function crc32(buf: Buffer): number {
  let c: number
  const table: number[] = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8)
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

/** 纯色不透明 PNG。 */
export function solidPng(w: number, h: number, rgb: readonly [number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [rgb[0], rgb[1], rgb[2], 255]).flat())])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** hyperdash 染色的 `.osk` 夹具：四种果实贴图与接盘 idle 贴图都是纯白（⇒ 像素 = 白 × 连击色 × 染色），连击色 1 = 纯绿，
 *  `HyperDash` = (0,128,255)。选这三个值的理由：纯绿 × 蓝 (0,128,255) = (0,128,0)，与不染色的 (0,255,0) 在 G 通道上差 127，
 *  且不与默认红 (255,0,0) 混淆（证明读到的是皮肤的 HyperDash，不是回落默认）。 */
export const HYPER_OSK = { combo: [0, 255, 0], hyperDash: [0, 128, 255] } as const

export function buildFixtureCatch19fHyperOsk(): Buffer {
  const skinIni = `[General]\nName: 19f Hyper Skin Fixture\nAuthor: 19f\n\n[Colours]\nCombo1: ${HYPER_OSK.combo.join(',')}\n\n[CatchTheBeat]\nHyperDash: ${HYPER_OSK.hyperDash.join(',')}\n`
  const white = solidPng(64, 64, [255, 255, 255])
  return Buffer.from(
    zipSync({
      'skin.ini': new TextEncoder().encode(skinIni),
      'fruit-pear.png': white,
      'fruit-grapes.png': white,
      'fruit-apple.png': white,
      'fruit-orange.png': white,
      'fruit-catcher-idle.png': solidPng(64, 32, [255, 255, 255]),
    }),
  )
}

/** 接盘贴图控制组：只提供接盘 idle 贴图（纯白），用来证明贴图路径下 Argon 接盘节点是隐藏的。 */
export function buildFixtureCatch19fCatcherTextureOsk(): Buffer {
  const skinIni = '[General]\nName: 19f Catcher Texture Fixture\nAuthor: 19f\n'
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(skinIni), 'fruit-catcher-idle.png': solidPng(64, 32, [255, 255, 255]) }))
}
