// 19h 号票：catch 下落时长按 AR——端到端夹具（谱面）。
// zip / 合成音频手法与 `tests/helpers/catch19f-fixtures.ts` 同一套；本仓惯例是各票各自复制一份（文件所有权隔离），不 import 那份。
// 与 19f 夹具的区别：`ApproachRate` 是参数（19f 的夹具写死 AR 9），`HPDrainRate` 是 0（下面大量漏接，不能触发失败），
// 物件全部按「读数时刻」设计，见 `CATCH19H`。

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

/** 一行普通果实。`type` 位：1 = 同组，5 = 新连击组。 */
export function fruitLine(x: number, timeMs: number, newCombo: boolean): string {
  return `${x},192,${timeMs},${newCombo ? 5 : 1},0,0:0:0:0:`
}

export function osuText(beatmapSetId: number, circleSize: number, approachRate: number, title: string, hitObjects: readonly string[]): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:19h
ArtistUnicode:19h
Creator:19h
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:${circleSize}
OverallDifficulty:0
ApproachRate:${approachRate}
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjects.join('\n')}
`
}

/**
 * 夹具物件（接盘全程不动，停在 x = 256；x = 30 / 60 的物件离接盘 ≥ 196 谱面单位，必定漏接）：
 *   - E：x = 60，S = 500（开头不足一个下落时长的物件：AR 3 / 5 / 9 / 10 的 L = 1767 / 1473 / 736 / 552 都大于 500，所以 t = 0 时它已经存活，
 *     旧实现把它的下落时长压成 S，位置与新公式不同，见读数 4）；
 *   - A：x = 30，S = 5000，**主读数物件**（存活边界、位置、漏接后继续下落、blob 层转速）；
 *   - 竖直滑条：x = 60，7000–10000（头果实 + droplet + tinyDroplet 全漏接）；droplet 在 8000 与 9000（滑条开始后 1000 / 2000 ms，同 19f 的 `ALLKINDS`）；
 *   - 转盘：10600–11200（香蕉间隔 75 ms 共 9 根，同 19f 的 `ALLKINDS`；x 由随机数定，命中与漏接都有）；
 *   - 垫场果实：13000（防止 `isComplete()` 提前变真、游戏跳去结算页）。
 */
export const CATCH19H = {
  earlyMs: 500,
  earlyX: 60,
  mainMs: 5000,
  mainX: 30,
  sliderMs: 7000,
  sliderEndMs: 10000,
  /** 竖直滑条里的 droplet（不是 tinyDroplet）：滑条开始后 1000 / 2000 ms。 */
  dropletMs: [8000, 9000] as const,
  spinnerMs: 10600,
  spinnerEndMs: 11200,
  tailMs: 13000,
  audioMs: 15000,
} as const

export function buildFixtureCatch19hFallOsz(beatmapSetId: number, approachRate: number, circleSize = 4): Buffer {
  const c = CATCH19H
  const lines = [
    fruitLine(c.earlyX, c.earlyMs, true),
    fruitLine(c.mainX, c.mainMs, true),
    `60,192,${c.sliderMs},6,0,L|60:50,1,420`,
    `256,192,${c.spinnerMs},12,0,${c.spinnerEndMs}`,
    fruitLine(256, c.tailMs, true),
  ]
  return buildOsz('fixture-catch19h-fall', osuText(beatmapSetId, circleSize, approachRate, `19h Fall AR${approachRate}`, lines), c.audioMs)
}

/**
 * 19h-b 的锚点 / 遮罩夹具（AR 9、CS 4）：三个漏接 / 接住的果实，各在自己的时刻单独出现在画面上（互相隔 600 ms、下落时长 600 ms，同屏最多一个）：
 *   - 左：x = 0，S = 3000（画布上落在 playfield 左边界之外的那一侧：blob 向左伸出 playfield，验「遮罩不裁横向」）；
 *   - 右：x = 512，S = 3600（同理，右边界之外）；
 *   - 中：x = 256，S = 4200（静止的接盘在 x = 256，会接住它：盘上堆叠、打击发光，16:9 逐像素对照用）；
 *   - 垫场：x = 256，S = 9000（防止 `isComplete()` 提前变真）。
 * 夹具不发任何输入，接盘恒在 x = 256。
 */
export const ANCHOR19H = {
  left: { x: 0, ms: 3000 },
  right: { x: 512, ms: 3600 },
  centre: { x: 256, ms: 4200 },
  tailMs: 9000,
  audioMs: 12000,
} as const

export function buildFixtureCatch19hAnchorOsz(beatmapSetId: number): Buffer {
  const c = ANCHOR19H
  const lines = [fruitLine(c.left.x, c.left.ms, true), fruitLine(c.right.x, c.right.ms, false), fruitLine(c.centre.x, c.centre.ms, false), fruitLine(256, c.tailMs, true)]
  return buildOsz('fixture-catch19h-anchor', osuText(beatmapSetId, 4, 9, '19h Anchor', lines), c.audioMs)
}
