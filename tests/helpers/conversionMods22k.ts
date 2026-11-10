// 22k 端到端（taiko 与 mania 的专属 mod：SW / CS / HO / IN / NR）的夹具与读数。
//
// 纪律（同 `failMods22e.ts`）：
//   1. 进游玩只走真实入口（首页 → 选歌 → 面板点芯片 → 开始），芯片用 `mod-chip-xx`，不改存储；
//   2. 读数读真实对象：`window.__owGameplayRuleset()`（mania 的 `columnObjects`、`constantSpeed`、`beatmap`；taiko 的 `objectStates`）、
//      渲染器的 `window.__owVisibility()`（Pixi 里真实的物件种类与像素位置）、`[data-testid="gameplay"]` 的 `data-playing-state`；
//   3. 期望值不从产品里 import 公式，全部按官方源码（`pinned-b11b274d`）在用例里手算。
//
// 夹具全部自造、纯 ASCII，不用社区谱面。HP 0：整局全漏接也不会失败。

import type { Page } from '@playwright/test'
import { buildOsz22h4 } from './visibility22h4-fixtures.ts'

export interface Fixture22k {
  readonly osz: Buffer
  readonly name: string
}

const BEAT_LENGTH_MS = 500

/** 红线 120 BPM（拍长 500）；6000 ms 起一条绿线 SV × 2（-50 ⇒ 100 / 50）。SV 对 mania / taiko 的滚动速度才有影响，对 IN 的时长公式没有。 */
const TIMING = `0,${BEAT_LENGTH_MS},4,1,0,100,1,0\n6000,-50,4,1,0,100,0,0`

function mapText(o: { mode: 1 | 3; setId: number; title: string; breakMs?: readonly [number, number]; objects: readonly string[] }): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${o.mode}
StackLeniency: 0

[Metadata]
Title:${o.title}
TitleUnicode:${o.title}
Artist:22k
ArtistUnicode:22k
Creator:22k
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${o.setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[Events]
${o.breakMs ? `2,${o.breakMs[0]},${o.breakMs[1]}` : ''}

[TimingPoints]
${TIMING}

[HitObjects]
${o.objects.join('\n')}
`
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// mania 夹具（4K：x = 128·列 + 64）
// ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * 两条长条（0 列）、五个单点。时间都是谱面毫秒。
 * - 0 列：长条 3000–4000、长条 5000–6000
 * - 1 列：单点 3500、5500、7500
 * - 2 列：单点 9000（在 SV × 2 区；CS 的读数用它）
 * - 3 列：单点 15000、16000（休息段 10000–14000 之后还有物件，局不会在休息段里结束；IN 丢掉每列最后一个落点后，3 列还剩 15000 这一个物件）
 */
export const MANIA_22K = {
  holds: [
    { column: 0, headMs: 3000, tailMs: 4000 },
    { column: 0, headMs: 5000, tailMs: 6000 },
  ],
  taps: [
    { column: 1, timeMs: 3500 },
    { column: 1, timeMs: 5500 },
    { column: 1, timeMs: 7500 },
    { column: 2, timeMs: 9000 },
    { column: 3, timeMs: 15000 },
    { column: 3, timeMs: 16000 },
  ],
  breakMs: [10000, 14000] as const,
  audioMs: 18000,
  beatLengthMs: BEAT_LENGTH_MS,
} as const

export function maniaMap22k(setId: number): Fixture22k {
  const name = 'fixture-22k-mania'
  const x = (column: number): number => column * 128 + 64
  const lines: { t: number; line: string }[] = [
    ...MANIA_22K.holds.map((h) => ({ t: h.headMs, line: `${x(h.column)},192,${h.headMs},128,0,${h.tailMs}:0:0:0:0:` })),
    ...MANIA_22K.taps.map((t) => ({ t: t.timeMs, line: `${x(t.column)},192,${t.timeMs},1,0,0:0:0:0:` })),
  ]
  lines.sort((a, b) => a.t - b.t)
  const text = mapText({ mode: 3, setId, title: '22k mania conversion mods', breakMs: MANIA_22K.breakMs, objects: lines.map((l) => l.line) })
  return { osz: buildOsz22h4(name, text, MANIA_22K.audioMs), name }
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// taiko 夹具
// ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * 四个咚咔加一个收尾。咚 = 谱面 hitSound 0，咔 = hitSound 2（whistle）。
 * 3000 咚、4000 咔、5000 咚（SV × 1 区）；9000 咔（SV × 2 区，CS 的读数用它）；16000 咚（收尾，让局不会在 9000 之后马上结束）。
 */
export const TAIKO_22K = {
  hits: [
    { timeMs: 3000, kind: 'don' },
    { timeMs: 4000, kind: 'kat' },
    { timeMs: 5000, kind: 'don' },
    { timeMs: 9000, kind: 'kat' },
    { timeMs: 16000, kind: 'don' },
  ],
  audioMs: 18000,
} as const

export function taikoMap22k(setId: number): Fixture22k {
  const name = 'fixture-22k-taiko'
  const objects = TAIKO_22K.hits.map((h) => `256,192,${h.timeMs},1,${h.kind === 'kat' ? 2 : 0},0:0:0:0:`)
  const text = mapText({ mode: 1, setId, title: '22k taiko conversion mods', objects })
  return { osz: buildOsz22h4(name, text, TAIKO_22K.audioMs), name }
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 读数
// ───────────────────────────────────────────────────────────────────────────────────────────

/** mania ruleset 里的物件（只取可序列化字段）。`HitResult` 的数值见 `src/scoring/hitResult.ts`。 */
export type ManiaObjectReading =
  | { kind: 'tap'; column: number; time: number; result: number | null }
  | { kind: 'hold'; column: number; headTime: number; tailTime: number; headResult: number | null; tailResult: number | null }

type ManiaWindowRuleset = {
  columnObjects: readonly { kind: 'tap' | 'hold'; column: number; time?: number; result?: number | null; headTime?: number; tailTime?: number; headResult?: number | null; tailResult?: number | null }[]
  constantSpeed: boolean
  beatmap: { breaks: readonly unknown[] } | null
}

export function readManiaObjects(page: Page): Promise<ManiaObjectReading[]> {
  return page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => ManiaWindowRuleset | null }).__owGameplayRuleset?.()
    if (!rs) throw new Error('window.__owGameplayRuleset() 读不到 ruleset')
    return rs.columnObjects.map((o) =>
      o.kind === 'hold'
        ? { kind: 'hold' as const, column: o.column, headTime: o.headTime!, tailTime: o.tailTime!, headResult: o.headResult ?? null, tailResult: o.tailResult ?? null }
        : { kind: 'tap' as const, column: o.column, time: o.time!, result: o.result ?? null },
    )
  })
}

/** mania ruleset 看到的谱面里的休息段个数、CS 是否开着。 */
export function readManiaMeta(page: Page): Promise<{ breakCount: number; constantSpeed: boolean }> {
  return page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => ManiaWindowRuleset | null }).__owGameplayRuleset?.()
    if (!rs) throw new Error('window.__owGameplayRuleset() 读不到 ruleset')
    return { breakCount: rs.beatmap?.breaks.length ?? -1, constantSpeed: rs.constantSpeed }
  })
}

export interface TaikoObjectReading {
  kind: string
  time: number
  hitType: string | null
  scrollPxPerMs: number
  sampleNames: string[]
}

export function readTaikoObjects(page: Page): Promise<TaikoObjectReading[]> {
  return page.evaluate(() => {
    type Obj = { kind: string; time: number; hitType?: string; scrollPxPerMs: number; samples: readonly { name: string }[] }
    const rs = (window as unknown as { __owGameplayRuleset?: () => { objectStates: readonly Obj[] } | null }).__owGameplayRuleset?.()
    if (!rs) throw new Error('window.__owGameplayRuleset() 读不到 ruleset')
    return rs.objectStates.map((o) => ({ kind: o.kind, time: o.time, hitType: o.hitType ?? null, scrollPxPerMs: o.scrollPxPerMs, sampleNames: o.samples.map((s) => s.name) }))
  })
}

/** 渲染器里（Pixi 真实状态）此刻能读到的 mania 物件：种类、列、头部画布 y。 */
export interface RenderedManiaObject {
  kind: string
  column: number
  time: number
  y: number
}

export function readRenderedMania(page: Page): Promise<RenderedManiaObject[]> {
  return page.evaluate(() => {
    const snap = (window as unknown as { __owVisibility?: () => { objects: readonly { kind: string; column?: number; time: number; y: number }[] } }).__owVisibility?.()
    if (!snap) throw new Error('window.__owVisibility() 读不到渲染器')
    return snap.objects.map((o) => ({ kind: o.kind, column: o.column ?? -1, time: o.time, y: o.y }))
  })
}

export function playingState(page: Page): Promise<string | null> {
  return page.evaluate(() => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-playing-state') ?? null)
}

/** 在谱面时刻 `timeMs` 按下一个键且不松手（NR 用：按住到尾）。返回落点偏差（ms），偏差超过上限直接抛错（落点不准就证明不了窗口）。 */
export async function keyDownAt(page: Page, key: { code: string; key: string }, timeMs: number, maxOvershootMs: number): Promise<number> {
  const r = await page.evaluate(
    ({ timeMs, code, key }) => {
      const w = window as unknown as { __owRequestSeek: (t: number) => void; __owCurrentTrackTimeMs: () => number }
      w.__owRequestSeek(timeMs)
      window.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }))
      return w.__owCurrentTrackTimeMs() - timeMs
    },
    { timeMs, code: key.code, key: key.key },
  )
  if (!Number.isFinite(r) || Math.abs(r) > maxOvershootMs) throw new Error(`keyDownAt：想在谱面时刻 ${timeMs} ms 按下，实际偏了 ${r} ms（上限 ${maxOvershootMs} ms），重跑`)
  return r
}

export async function keyUp(page: Page, key: { code: string; key: string }): Promise<void> {
  await page.evaluate(({ code, key }) => window.dispatchEvent(new KeyboardEvent('keyup', { key, code, bubbles: true, cancelable: true })), { code: key.code, key: key.key })
}
