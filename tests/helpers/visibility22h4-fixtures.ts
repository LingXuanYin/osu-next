// 22h-4 的夹具（纯 node：只依赖 fflate 与 src 里的 wavSynth，不依赖 Playwright）。
//
// 单独成文件的原因：端到端 spec 的页面侧 helper（`visibility22h4.ts`）依赖 `@playwright/test` 与无扩展名的相对 import，node 直接 import 不了；
// 视觉循环脚本（`.tmp/22h4-tmp/*.tmp.mjs`，由 `tools/local/shot.mjs` 跑）与端到端 spec 要用**同一份**夹具（引用而不复述），所以夹具放这里，
// `visibility22h4.ts` 用 `export *` 转出。本文件的相对 import 全部带 `.ts` 扩展名，node 原生类型擦除可直接加载。
//
// 夹具全部自造、纯 ASCII，不用社区谱面。时间线按「读数时刻」设计，见各 `*Map`。

import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

export function buildOsz22h4(name: string, osuText: string, audioMs: number): Buffer {
  const audio = dataUriToBytes(synthSoundDataUri({ durationMs: audioMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ [`${name}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': audio }))
}

interface MapSpec {
  readonly mode: 0 | 1 | 2 | 3
  readonly setId: number
  readonly title: string
  readonly cs?: number
  readonly ar?: number
  readonly od?: number
  readonly sliderMultiplier?: number
  /** `[Events]` 里的休息段 `2,<start>,<end>`。 */
  readonly breaks?: readonly (readonly [number, number])[]
  readonly objects: readonly string[]
}

/** HP 0：整局全漏接也不会失败（taiko 例外：它的血量从 0 往上攒，`taikoMap` 整局漏接会失败，见 `results46h.ts` 的说明）。`StackLeniency: 0`：同一位置的多个圆圈不堆叠（密集夹具靠它）。 */
function mapText(s: MapSpec): string {
  const events = (s.breaks ?? []).map(([a, b]) => `2,${a},${b}`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${s.mode}
StackLeniency: 0

[Metadata]
Title:${s.title}
TitleUnicode:${s.title}
Artist:22h4
ArtistUnicode:22h4
Creator:22h4
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${s.setId}

[Difficulty]
HPDrainRate:0
CircleSize:${s.cs ?? 4}
OverallDifficulty:${s.od ?? 0}
ApproachRate:${s.ar ?? 9}
SliderMultiplier:${s.sliderMultiplier ?? 1.4}
SliderTickRate:1

[Events]
${events}

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${s.objects.join('\n')}
`
}

const circle = (x: number, y: number, t: number, newCombo = false): string => `${x},${y},${t},${newCombo ? 5 : 1},0,0:0:0:0:`
const slider = (x: number, y: number, t: number, toX: number, toY: number, length: number): string => `${x},${y},${t},2,0,L|${toX}:${toY},1,${length}`
const tap = (column: number, t: number): string => `${column * 128 + 64},192,${t},1,0,0:0:0:0:` // 4K：x = 128·列 + 64
const don = (t: number): string => `256,192,${t},1,0,0:0:0:0:`
const fruit = (t: number, newCombo = false): string => `256,192,${t},${newCombo ? 5 : 1},0,0:0:0:0:`

/** 共用时间线（osu / taiko / catch / mania 的「静态」夹具都按它设计）。
 *  第一个物件在 12000 ⇒ 游玩开始时刻 = 10000（`first − 2000`；osu! 是 `first − max(2000, P)`，AR 9 时 P = 600，同样是 10000）；
 *  休息段 [15000, 20000]（有效区间 [15000, 19675]：结束端收窄 325 ms）。 */
export const TIMELINE = {
  firstMs: 12000,
  gameplayStartMs: 10000,
  breakStartMs: 15000,
  breakEndMs: 20000,
  /** 休息段结束端的收窄量（`BreakOverlay` 的淡出时间；读数避开这一端）。 */
  audioMs: 33000,
} as const

// ---- osu! ------------------------------------------------------------------------------
// AR 9 ⇒ P = 600；CS 4；OD 0。#0 是「第一个物件」（增强可见）。滑条 SV 1.4 ⇒ 280 px = 1000 ms（120 BPM，拍长 500），TickRate 1 ⇒ 一个 tick 在 S + 500。
export const OSU = {
  ar: 9,
  circleMs: [12000, 13000, 21000, 26000, 30000] as const,
  /** 第 0 号圆（第一个物件）、其后的圆。 */
  firstMs: 12000,
  sliderMs: 23000,
  sliderEndMs: 24000,
  sliderTickMs: 23500,
  sliderFromX: 100,
  sliderToX: 380,
  sliderY: 192,
} as const

export function osuMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-22h4-osu'
  const text = mapText({
    mode: 0,
    setId,
    title: '22h4 osu visibility',
    breaks: [[TIMELINE.breakStartMs, TIMELINE.breakEndMs]],
    objects: [
      circle(120, 120, 12000, true),
      circle(392, 120, 13000),
      circle(120, 264, 21000, true),
      slider(OSU.sliderFromX, OSU.sliderY, OSU.sliderMs, OSU.sliderToX, OSU.sliderY, 280),
      circle(392, 264, 26000, true),
      circle(256, 192, 30000, true),
    ],
  })
  return { osz: buildOsz22h4(name, text, TIMELINE.audioMs), name }
}

/** E2c：两条重叠的慢滑条（SV 0.7：280 px = 2000 ms）。A：9000–11000；B：10600–12600，B 在 10000 出现（P = 600 ⇒ 出现于 S − 600）。
 *  第一个物件是 6000 的圆（游玩开始时刻 = 6000 − 2000 = 4000）：到滑条 A 还有 5 s 的真实时间，够前两个「真实时间」阶段（初始位置、跟随滞后）做完，
 *  第三阶段（dim）再用向前 seek 精确落在滑条上。 */
export const OSU_FOLLOW = {
  firstCircleMs: 6000,
  sliderA: { startMs: 9000, endMs: 11000, fromX: 100, toX: 380, y: 192 },
  sliderB: { startMs: 10600, endMs: 12600, fromX: 100, toX: 380, y: 300 },
  tailMs: 18000,
  audioMs: 22000,
} as const

export function osuFollowMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-22h4-osu-follow'
  const a = OSU_FOLLOW.sliderA
  const b = OSU_FOLLOW.sliderB
  const text = mapText({
    mode: 0,
    setId,
    title: '22h4 osu follow',
    sliderMultiplier: 0.7,
    objects: [
      circle(256, 192, OSU_FOLLOW.firstCircleMs, true),
      slider(a.fromX, a.y, a.startMs, a.toX, a.y, 280),
      slider(b.fromX, b.y, b.startMs, b.toX, b.y, 280),
      circle(256, 192, OSU_FOLLOW.tailMs, true),
    ],
  })
  return { osz: buildOsz22h4(name, text, OSU_FOLLOW.audioMs), name }
}

// ---- taiko -----------------------------------------------------------------------------
// 全程 SV 1（没有绿线）：所有物件的 preempt 都等于 `timeRange`。
export const TAIKO = { hitMs: [12000, 13000, 21000, 23000, 30000] as const, firstMs: 12000 } as const

export function taikoMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-22h4-taiko'
  const text = mapText({
    mode: 1,
    setId,
    title: '22h4 taiko visibility',
    cs: 5,
    od: 5,
    ar: 5,
    breaks: [[TIMELINE.breakStartMs, TIMELINE.breakEndMs]],
    objects: TAIKO.hitMs.map(don),
  })
  return { osz: buildOsz22h4(name, text, TIMELINE.audioMs), name }
}

// ---- catch -----------------------------------------------------------------------------
// AR 9 ⇒ P = 600。接盘全程停在 x = 256，x = 256 的果实必定接住（19d、19h 夹具同一手法）。
// 12000 / 12400 / 12800 是同一连击组（12800 是组尾，接住时清盘）；其后各组给 HD 的 alpha 读数。
export const CATCH = {
  ar: 9,
  groupMs: [12000, 12400, 12800] as const,
  hdFruitMs: [21000, 22000, 23000, 24000] as const,
  tailMs: 30000,
} as const

export function catchMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-22h4-catch'
  const text = mapText({
    mode: 2,
    setId,
    title: '22h4 catch visibility',
    breaks: [[TIMELINE.breakStartMs, TIMELINE.breakEndMs]],
    objects: [fruit(12000, true), fruit(12400), fruit(12800), fruit(21000, true), fruit(22000), fruit(23000), fruit(24000), fruit(30000, true)],
  })
  return { osz: buildOsz22h4(name, text, TIMELINE.audioMs), name }
}

// ---- mania（4K）-------------------------------------------------------------------------
// 位置组：t = 40000 时四个音符距判定线 S − t = 75 / 150 / 1200 / 1350 ms（20b 之前滚动窗口写死 1500 ms，相对位置 0.05 / 0.10 / 0.80 / 0.90；
// 20b 起默认窗口读设置；内置外观 20j 起判定线位置取官方回落 110，窗口 1468.659 ms，相对位置 0.051 / 0.102 / 0.817 / 0.919）。测试自己用钩子读到的 y 反算相对位置（不依赖窗口的名义值）。
export const MANIA = {
  columns: 4,
  firstMs: 12000,
  placementReadMs: 40000,
  /** [列, S − t]。 */
  placement: [
    [0, 75],
    [1, 150],
    [2, 1200],
    [3, 1350],
  ] as const,
  tailMs: 46000,
} as const

export function maniaMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-22h4-mania'
  const objects = [tap(0, 12000), tap(1, 12500), tap(2, 13000), tap(3, 13500), ...MANIA.placement.map(([col, off]) => tap(col, MANIA.placementReadMs + off)), tap(0, MANIA.tailMs)]
  const text = mapText({ mode: 3, setId, title: '22h4 mania visibility', cs: 4, od: 0, ar: 5, breaks: [[TIMELINE.breakStartMs, TIMELINE.breakEndMs]], objects })
  return { osz: buildOsz22h4(name, text, 49000), name }
}

// ---- 密集夹具（E2b、E3 的高 combo；单个按键 / 点击 / 接盘自动完成）-------------------------------
export const DENSE = { startMs: 3000, stepMs: 100, count: 270 } as const

export function denseTimes(count = DENSE.count): number[] {
  return Array.from({ length: count }, (_, i) => DENSE.startMs + i * DENSE.stepMs)
}

export function osuDenseMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-22h4-osu-dense'
  const objects = denseTimes().map((t, i) => circle(256, 192, t, i === 0))
  const text = mapText({ mode: 0, setId, title: '22h4 osu dense', objects })
  return { osz: buildOsz22h4(name, text, DENSE.startMs + DENSE.count * DENSE.stepMs + 4000), name }
}

/** catch 的密集夹具间隔 200 ms（osu! / mania 是 100 ms）。catch 的果实是被动接住的：读数要等两个 rAF（32 Hz 会话约 62 ms），
 *  这段时间里时钟照常走，下一颗果实若只隔 100 ms，余量只有 100 − 16 − 62 ≈ 22 ms，一次掉帧就会多接一颗（第二段首次在 head 副本上读到
 *  「第 200 个物件之后连击是 201」）。osu! 与 mania 每个物件都要一次点击 / 按键才会判定，没有这个问题。 */
export const CATCH_DENSE = { startMs: 3000, stepMs: 200, count: 270 } as const

export function catchDenseTimes(count = CATCH_DENSE.count): number[] {
  return Array.from({ length: count }, (_, i) => CATCH_DENSE.startMs + i * CATCH_DENSE.stepMs)
}

export function catchDenseMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-22h4-catch-dense'
  const objects = catchDenseTimes().map((t, i) => fruit(t, i === 0))
  const text = mapText({ mode: 2, setId, title: '22h4 catch dense', objects })
  return { osz: buildOsz22h4(name, text, CATCH_DENSE.startMs + CATCH_DENSE.count * CATCH_DENSE.stepMs + 4000), name }
}

export function maniaDenseMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-22h4-mania-dense'
  const objects = denseTimes().map((t, i) => tap(i % 4, t))
  const text = mapText({ mode: 3, setId, title: '22h4 mania dense', cs: 4, od: 0, ar: 5, objects })
  return { osz: buildOsz22h4(name, text, DENSE.startMs + DENSE.count * DENSE.stepMs + 4000), name }
}

// ---- 评级夹具（E5：完美演奏 ⇒ nomod 是 SS）---------------------------------------------------------
export const RANK = { osuMs: [2000, 2600, 3200, 3800, 4400, 5000], maniaMs: [2000, 2400, 2800, 3200, 3600, 4000, 4400, 4800], tailAudioMs: 8000 } as const

export function osuRankMap(setId: number): { osz: Buffer; name: string; targets: readonly { x: number; y: number; timeMs: number }[] } {
  const name = 'fixture-22h4-osu-rank'
  const xy = [
    [100, 100],
    [400, 100],
    [100, 300],
    [400, 300],
    [250, 200],
    [250, 100],
  ] as const
  const targets = RANK.osuMs.map((timeMs, i) => ({ x: xy[i]![0], y: xy[i]![1], timeMs }))
  const text = mapText({ mode: 0, setId, title: '22h4 osu rank', objects: targets.map((c, i) => circle(c.x, c.y, c.timeMs, i === 0)) })
  return { osz: buildOsz22h4(name, text, RANK.tailAudioMs), name, targets }
}

/** S 级夹具（不是 X）：14 个圆圈每 600 ms 一个，最后一个由调用方故意晚点（`late`）。
 *  为什么是 14 个：官方的名次按**准确率**分段（`ScoreProcessor.cs:34-39,559-573`：X 只在 1.0，S ≥ 0.95，A ≥ 0.9），不是 stable 的 300/100 占比。
 *  一个 OK 的准确率是 `(300·N − 200) / (300·N)`，N = 12 时 0.9444 只到 A，N = 14 时 0.9524 才是 S；所以 13 个 GREAT + 1 个 OK。 */
export function osuRankMapS(setId: number): { osz: Buffer; name: string; targets: readonly { x: number; y: number; timeMs: number; late: boolean }[] } {
  const name = 'fixture-22h4-osu-rank-s'
  const xy = [
    [100, 100],
    [400, 100],
    [100, 300],
    [400, 300],
    [250, 200],
    [250, 100],
  ] as const
  const targets = Array.from({ length: 14 }, (_, i) => ({ x: xy[i % xy.length]![0], y: xy[i % xy.length]![1], timeMs: 2000 + 600 * i, late: i === 13 }))
  const text = mapText({ mode: 0, setId, title: '22h4 osu rank s', objects: targets.map((c, i) => circle(c.x, c.y, c.timeMs, i === 0)) })
  return { osz: buildOsz22h4(name, text, 2000 + 600 * 14 + 4000), name, targets }
}

export function maniaRankMap(setId: number): { osz: Buffer; name: string; targets: readonly { column: number; timeMs: number }[] } {
  const name = 'fixture-22h4-mania-rank'
  const targets = RANK.maniaMs.map((timeMs, i) => ({ column: i % 4, timeMs }))
  const text = mapText({ mode: 3, setId, title: '22h4 mania rank', cs: 4, od: 0, ar: 5, objects: targets.map((c) => tap(c.column, c.timeMs)) })
  return { osz: buildOsz22h4(name, text, RANK.tailAudioMs), name, targets }
}

/** mania 4K 默认键位 D F J K（`maniaSingleStageDefaults(4)`）→ `KeyboardEvent.code`。 */
export const MANIA_KEY_CODES = ['KeyD', 'KeyF', 'KeyJ', 'KeyK'] as const

