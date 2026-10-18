// 22h 号票（可见性类 mod）端到端的页面侧 helper：夹具谱面、钩子读取、与「在暂停态按谱面时间读存在性」的二分。
// 纪律同 19f/19h：预测只用本文件自己的量（夹具里写下的时间、从页面读到的 ruleset 滚动速度、从被测物件自己的位置标定出的 timeRange），
// **不 import 产品里的计算函数**；产品代码只以类型出现（`import type`，编译期消失）。

import { expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import type { VisibilityObjectReading, VisibilitySnapshot } from '../../src/modes/shared/visibilityHook.ts'
import { seekPaused } from './catch19f-page'

export type { VisibilityObjectReading, VisibilitySnapshot }

/** taiko 的钩子在通用形状之外多回报两个量（`TaikoPlayfieldRenderer.visibilitySnapshot`）。 */
export type TaikoVisibilitySnapshot = VisibilitySnapshot & { readonly hitTargetX: number; readonly trackRightEdgePx: number }

function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}

export function buildOsz(fixtureName: string, osuText: string, durationMs: number): Buffer {
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ [`${fixtureName}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/**
 * D207 夹具（taiko，自造，非社区谱面）。一行红线 120 BPM，绿线在 9000 与 24000 处改 SV：
 *   - 3000  大小同基准的 don（SV 1）：**基准物件**（渲染器取第一个物件的滚动速度为基准），也是标定 timeRange 的已知量；
 *   - 22000 慢物件 B（SV 0.5）：`s_B < base`，旧实现一律按 `timeRange` 算出现时刻，B 走完轨道更慢，会在轨道中段凭空出现；
 *   - 28000 快物件 F（SV 2）：`s_F > base`，旧实现在它离轨道起点还很远时就把它放出来（位置在轨道右缘之外）；
 *   - 31000 垫场（防止 `isComplete()` 提前变真、跳去结算页）。
 * 不发任何输入；HP 0，全部漏接也不会失败。
 */
export const TAIKO22H = {
  baseMs: 3000,
  slowMs: 22000,
  fastMs: 28000,
  tailMs: 31000,
  audioMs: 34000,
  slowSv: 0.5,
  fastSv: 2,
  svSlowAtMs: 9000,
  svFastAtMs: 24000,
} as const

export function buildFixtureTaiko22hOsz(beatmapSetId: number): Buffer {
  const c = TAIKO22H
  const hit = (t: number): string => `256,192,${t},1,0,0:0:0:0:`
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:22h D207 Taiko
TitleUnicode:22h D207 Taiko
Artist:22h
ArtistUnicode:22h
Creator:22h
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0
${c.svSlowAtMs},${-100 / c.slowSv},4,1,0,100,0,0
${c.svFastAtMs},${-100 / c.fastSv},4,1,0,100,0,0

[HitObjects]
${[c.baseMs, c.slowMs, c.fastMs, c.tailMs].map(hit).join('\n')}
`
  return buildOsz('fixture-taiko22h-d207', text, c.audioMs)
}

export async function readVisibility<T extends VisibilitySnapshot = VisibilitySnapshot>(page: Page): Promise<T | null> {
  const snap = await page.evaluate(() => {
    const fn = (window as unknown as { __owVisibility?: () => unknown }).__owVisibility
    return fn ? fn() : null
  })
  return snap as T | null
}

/** ruleset 里每个 taiko 物件的真实滚动速度（osu!px/ms，由 `convert.ts` 从谱面的 SV 算出；与渲染器的出现时刻无关）。 */
export async function readTaikoScrollSpeeds(page: Page): Promise<{ time: number; scrollPxPerMs: number }[]> {
  const r = await page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { objectStates: { time: number; scrollPxPerMs: number }[] } | null }).__owGameplayRuleset?.()
    return rs ? rs.objectStates.map((o) => ({ time: o.time, scrollPxPerMs: o.scrollPxPerMs })) : null
  })
  expect(r, '钩子 __owGameplayRuleset 应存在').not.toBeNull()
  return r!
}

/** 请求的 t 与钩子回报的 `trackTimeMs` 允许的最大差（ms），同 `19h-catch-fall-time.spec.ts` 的 `SEEK_TOL_MS`。 */
export const SEEK_TOL_MS = 2

export interface PresenceReading {
  readonly requestedMs: number
  readonly trackTimeMs: number
  readonly present: boolean
  readonly x: number | null
  readonly edge: number
  readonly hitTargetX: number
}

/** 暂停态 seek 到 `tMs`，读时间为 `objectTimeMs` 的那个物件在不在渲染器的物件集合里、在的话 x 是多少。 */
export async function readPresenceAt(page: Page, tMs: number, objectTimeMs: number): Promise<PresenceReading> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await seekPaused(page, tMs)
    const snap = await readVisibility<TaikoVisibilitySnapshot>(page)
    expect(snap, '钩子 __owVisibility 应存在').not.toBeNull()
    if (Math.abs(snap!.trackTimeMs - tMs) > SEEK_TOL_MS) continue // seek 还没落到渲染里：再等一帧重读（最多 3 次）
    const o = snap!.objects.find((e) => e.time === objectTimeMs)
    return { requestedMs: tMs, trackTimeMs: snap!.trackTimeMs, present: o !== undefined, x: o ? o.x : null, edge: snap!.trackRightEdgePx, hitTargetX: snap!.hitTargetX }
  }
  throw new Error(`seek 到 ${tMs} ms 三次都没有落到渲染里（钩子回报的 trackTimeMs 一直不在 ±${SEEK_TOL_MS} ms 内）`)
}

export interface FirstVisible {
  /** 最小的整数毫秒 t，使得物件在场（二分得到，分辨率 1 ms）；`null` 表示前提不成立（见 `note`）。 */
  readonly tMs: number | null
  readonly note: string
  readonly atFirst: PresenceReading | null
  /** t* 之后 40 ms 的读数，用来量这个物件的屏上速度。 */
  readonly later: PresenceReading | null
  readonly probes: number
}

/**
 * 在 `[loMs, hiMs]` 上二分「物件第一次在场的时刻」。前提：`loMs` 时不在场、`hiMs` 时在场，且在场是单调的（出现之后到 `hiMs` 之前不消失）。
 * 前提不成立时不抛，返回 `tMs = null` 与原因——断言处把它和读数一起报出来（旧实现下 `loMs` 就在场，是红的一种形态）。
 */
export async function findFirstVisible(page: Page, objectTimeMs: number, loMs: number, hiMs: number): Promise<FirstVisible> {
  let probes = 0
  const lo = await readPresenceAt(page, loMs, objectTimeMs)
  probes++
  if (lo.present) return { tMs: null, note: `t=${loMs} ms 时物件已经在场（x=${lo.x}），不是第一次出现`, atFirst: lo, later: null, probes }
  const hi = await readPresenceAt(page, hiMs, objectTimeMs)
  probes++
  if (!hi.present) return { tMs: null, note: `t=${hiMs} ms 时物件仍不在场`, atFirst: hi, later: null, probes }
  let a = loMs // 不在场
  let b = hiMs // 在场
  while (b - a > 1) {
    const mid = Math.floor((a + b) / 2)
    const r = await readPresenceAt(page, mid, objectTimeMs)
    probes++
    if (r.present) b = mid
    else a = mid
  }
  const atFirst = await readPresenceAt(page, b, objectTimeMs)
  const later = await readPresenceAt(page, b + 40, objectTimeMs)
  probes += 2
  return { tMs: b, note: '', atFirst, later, probes }
}
