// 21e 第一阶段 1b-A1：失败演出画面一层的端到端 helper（只写不跑，第二阶段由 leader 放行浏览器后再跑）。
//
// 三件事：
//   1. 入口：照 `tests/21b-1-fail-overlay.spec.ts` 的造法（导入 `failerOsz` → 选难度 → 开始 → 不按 → 失败），
//      以及 `tests/27-2-replay-fail.spec.ts` 的造法（播种判负回放 → 从排行榜打开）。两处的私有函数不能 import，这里照写一份。
//   2. 采样：rAF 逐帧读 `__owFailStage()`（`Gameplay.svelte`，21e 新增的只读钩子），每个采样带墙钟 `w`。
//   3. 期望值与容差：公式在这里手写（**不 import 产品代码**，`src/screens/failVisual.ts` 不碰），容差按本次运行的采样间隔定，不写死。
//
// 公式出处（`osu.Game/Screens/Play/FailAnimationContainer.cs`，pinned-b11b274d）：
//   时长 2500（`:50`）；缩放 1 → 0.85、旋转 0 → 1°，OutQuart（`:147-148`）；颜色 1 → 128/255 线性（`:149`）；
//   背景 1 → 0.3，60 ms 线性（`:152`）；红闪 1 → 0，1000 ms 线性（`:135-136`）。OutQuart(t) = 1 − (1 − t)^4。

import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { gotoSongSelect } from './navigation'
import { failerOsz } from './failFixtures'
import { reloadAndSelectFirst, startReplayFromRanking } from './loader16b'
import { waitForGameplayPlaying } from './gameplayReady'

// ---------------------------------------------------------------------------------------------
// 1. 入口
// ---------------------------------------------------------------------------------------------

/** 从选歌页导入谱面、选中难度，可选地先开一个 mod，然后开始，等到 `playing`。照 21b-1 的 `startFromSongSelect`。 */
export async function startFromSongSelect(page: Page, osz: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(osz)
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
}

/** 造一局实况失败：HP 夹具、不按，等到演出中（`failing`）。 */
export async function startFailingRun(page: Page): Promise<void> {
  await startFromSongSelect(page, failerOsz())
  await waitForFailing(page)
}

/** 等到演出中（`failing`，2.5 秒的失败演出）。 */
export async function waitForFailing(page: Page): Promise<void> {
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing', { timeout: 30_000 })
}

/** 等到失败层露出（演出播完，或者演出中按了返回键）。 */
export async function waitForFailMenu(page: Page): Promise<void> {
  await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 30_000 })
}

/** 周期性等一个 rAF 帧，给渲染与 DOM 更新留一拍。 */
export async function nextFrame(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())))
}

// --- 回放失败（照 27-2 的造法）---

const FAIL_REPLAY_FIRST_MS = 1000
const FAIL_REPLAY_SPACING_MS = 200
const FAIL_REPLAY_COUNT = 60
const FAIL_REPLAY_RELEASE_MS = 50
const FAIL_REPLAY_AUDIO_MS = 16000

type ReplayFrame = { timeMs: number; action: { kind: 'down' | 'up'; x: number; y: number; timeMs: number; action?: 'primary' } }

/** 27-2 夹具 A：只在 1000 ms 点中第一个圆，其余被动 miss，帧在 1050 ms 用完，失败时刻约 2349.5 ms。 */
export const REPLAY_FAIL_FRAMES: readonly ReplayFrame[] = [
  { timeMs: 1000, action: { kind: 'down', x: 256, y: 192, timeMs: 1000, action: 'primary' } },
  { timeMs: 1050, action: { kind: 'up', x: 256, y: 192, timeMs: 1050 } },
]

function buildFailReplayOsu(setId: number, label: string): string {
  const lines: string[] = []
  for (let i = 0; i < FAIL_REPLAY_COUNT; i++) lines.push(`256,192,${FAIL_REPLAY_FIRST_MS + i * FAIL_REPLAY_SPACING_MS},1,0,0:0:0:0:`)
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,500,4,1,1,100,1,0

[Metadata]
Title:21e replay ${label}
TitleUnicode:21e replay ${label}
Artist:21e
ArtistUnicode:21e
Creator:21e
Version:${label}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${lines.join('\n')}
`
}

function buildFailReplayOsz(setId: number, label: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: FAIL_REPLAY_AUDIO_MS, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [`${label}.osu`]: new TextEncoder().encode(buildFailReplayOsu(setId, label)), 'audio.wav': wavBytes }))
}

/** 播种一条判负的成绩与它的回放（形状照 `src/scores/scoreStore.ts`，写法照 27-2 的 `seedFailedReplay`）。 */
async function seedFailedReplay(page: Page): Promise<void> {
  const meta = await page.evaluate(async () => {
    return new Promise<{ title: string; artist: string; version: string; beatmapMd5: string } | null>((resolve) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => {
        const tx = req.result.transaction('meta', 'readonly')
        tx.objectStore('meta').getAll().onsuccess = (event) => {
          const sets = (event.target as IDBRequest).result as Array<{
            sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string }>
          }>
          resolve(sets[0]?.sets[0] ?? null)
        }
      }
      req.onerror = () => resolve(null)
    })
  })
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, frames }) => {
      function openWithStore(dbName: string, storeName: string): Promise<IDBDatabase> {
        return new Promise((resolve, reject) => {
          const req = indexedDB.open(dbName, 1)
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName)
          }
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      }
      function putKv(db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> {
        return new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      }
      const recordsDb = await openWithStore('osu-web-scores', 'records')
      const replaysDb = await openWithStore('osu-web-scores-replays', 'replays')
      const record = {
        id: 'seed-21e',
        beatmapMd5: meta.beatmapMd5,
        mode: 'osu',
        title: meta.title,
        artist: meta.artist,
        version: meta.version,
        accuracy: 0.5,
        highestCombo: 1,
        rank: -1,
        mods: [] as string[],
        totalScore: 1000,
        playedAt: Date.parse('2026-02-01'),
      }
      await putKv(recordsDb, 'records', record.id, record)
      await putKv(replaysDb, 'replays', record.id, { formatVersion: 1, mode: 'osu', mods: [], frames })
    },
    { meta, frames: REPLAY_FAIL_FRAMES },
  )
}

/** 导入判负夹具、播种回放、重载选歌页，再从排行榜打开这条回放，等它进入播放（照 27-2 的 `openSeededWatch`）。 */
export async function openSeededFailReplay(page: Page, setId = 2121, label = 'fail21e'): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${label}.osz`, mimeType: 'application/octet-stream', buffer: buildFailReplayOsz(setId, label) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await seedFailedReplay(page)
  await reloadAndSelectFirst(page)
  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

// ---------------------------------------------------------------------------------------------
// 2. 采样（rAF 逐帧读 `__owFailStage()`）
// ---------------------------------------------------------------------------------------------

/** `__owFailStage()` 的返回形状（`Gameplay.svelte` 的钩子）。字段名与它逐字一致。 */
export interface FailStageReading {
  startedAtMs: number | null
  finished: boolean
  nowMs: number
  content: {
    scaleX: number
    scaleY: number
    rotationDeg: number
    tint: number
    hasMask: boolean
    hasBlack: boolean
    pivot: { x: number; y: number }
    position: { x: number; y: number }
    /** 玩法根（`playfieldRoot`）是否挂在内容层（`contentRoot`）底下（沿父节点走到头）。`Gameplay.svelte` 的钩子算的。 */
    playfieldInContent: boolean
  } | null
  backdropTint: number | null
  hud: { transform: string; filter: string } | null
  redFlash: { present: boolean; opacity?: string; mixBlendMode?: string; backgroundColor?: string }
}

/** 一个采样：墙钟 `w`（相对采样开始）与钩子的读数。 */
export interface FailStageSample {
  readonly w: number
  readonly stage: FailStageReading
}

/** 在页面里 rAF 逐帧读 `durationMs` 毫秒。采样只读，不改任何状态。 */
export async function sampleFailStage(page: Page, durationMs: number): Promise<FailStageSample[]> {
  return page.evaluate(
    (limit: number) =>
      new Promise<FailStageSample[]>((resolve) => {
        const read = (window as unknown as { __owFailStage?: () => unknown }).__owFailStage
        const out: FailStageSample[] = []
        const t0 = performance.now()
        const tick = (): void => {
          const w = performance.now() - t0
          out.push({ w, stage: (read?.() ?? null) as FailStageReading })
          if (w < limit) requestAnimationFrame(tick)
          else resolve(out)
        }
        requestAnimationFrame(tick)
      }),
    durationMs,
  )
}

/**
 * 从页内 rAF 开始逐帧读，直到钩子自己的 `e = nowMs − startedAtMs` 达到 `targetElapsedMs`（或墙钟超过 `maxWallMs` 防止死等）。
 * 与 `sampleFailStage` 不同：起点不靠墙钟对齐，而是靠失败真正开始（`startedAtMs` 非 null）。这样 e 从接近 0 起算，
 * 0 / 1250 / 2500 ms 附近的采样才拿得到。失败还没开始时采样照常继续（读到的 `startedAtMs` 为 null）。
 */
export async function sampleFailStageUntilElapsed(page: Page, targetElapsedMs: number, maxWallMs = 40_000): Promise<FailStageSample[]> {
  return page.evaluate(
    ({ target, maxWall }: { target: number; maxWall: number }) =>
      new Promise<FailStageSample[]>((resolve) => {
        const read = (window as unknown as { __owFailStage?: () => unknown }).__owFailStage
        const out: FailStageSample[] = []
        const t0 = performance.now()
        const tick = (): void => {
          const w = performance.now() - t0
          const stage = (read?.() ?? null) as FailStageReading
          out.push({ w, stage })
          const started = stage?.startedAtMs
          const e = started !== null && started !== undefined ? stage.nowMs - started : null
          if (e !== null && e >= target) resolve(out)
          else if (w >= maxWall) resolve(out)
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    { target: targetElapsedMs, maxWall: maxWallMs },
  )
}

/** 相邻采样的墙钟间隔的中位数（ms）。这是本次运行实测的帧间隔，容差由它推出，不写死 16.7 或 31.3。 */
export function medianFrameIntervalMs(samples: readonly FailStageSample[]): number {
  const gaps: number[] = []
  for (let i = 1; i < samples.length; i++) gaps.push(samples[i]!.w - samples[i - 1]!.w)
  gaps.sort((a, b) => a - b)
  return gaps.length === 0 ? Number.NaN : gaps[Math.floor(gaps.length / 2)]!
}

// ---------------------------------------------------------------------------------------------
// 3. 期望值（手写公式；与 `src/screens/failVisual.ts` 同一组式子，但在这里独立写，不 import 产品代码）
// ---------------------------------------------------------------------------------------------

/** OutQuart(t) = 1 − (1 − t)^4（`src/storyboard/easing.ts` 的序号 10）。 */
export function outQuart(t: number): number {
  const c = Math.min(1, Math.max(0, t))
  return 1 - (1 - c) ** 4
}

const DURATION = 2500
const GREY_END = 128 / 255

/** 内容层缩放：1 → 0.85，OutQuart，2500 ms（`:147`）。`e` 夹到 [0, 2500]。 */
export function expectedScaleAt(e: number): number {
  return 1 + (0.85 - 1) * outQuart(Math.min(Math.max(e, 0), DURATION) / DURATION)
}

/** 内容层旋转（度）：0 → 1，OutQuart，2500 ms（`:148`）。 */
export function expectedRotationDegAt(e: number): number {
  return 1 * outQuart(Math.min(Math.max(e, 0), DURATION) / DURATION)
}

/** 内容层乘色灰度：1 → 128/255，线性，2500 ms（`:149`）。 */
export function expectedGreyAt(e: number): number {
  return 1 + (GREY_END - 1) * (Math.min(Math.max(e, 0), DURATION) / DURATION)
}

/** 背景乘子：1 → 0.3，线性，60 ms（`:152`）。 */
export function expectedBackdropFactorAt(e: number): number {
  return 1 + (0.3 - 1) * (Math.min(Math.max(e, 0), 60) / 60)
}

/** 红闪透明度：1 → 0，线性，1000 ms（`:135-136`）。 */
export function expectedRedFlashAt(e: number): number {
  return 1 - Math.min(Math.max(e, 0), 1000) / 1000
}

/** tint 的一个通道对应的灰度 0..1（tint = round(灰度 × 255)，三个通道相同）。 */
export function greyOfTint(tint: number): number {
  return (tint & 0xff) / 255
}

// ---------------------------------------------------------------------------------------------
// 4. 容差：`Δ = max|dX/de| × Δframe + 最小取值单位`。Δframe 取本次运行的采样间隔中位数（读数滞后一帧，见 `toleranceFor`）。
// ---------------------------------------------------------------------------------------------

/** 缩放的最大斜率（/ms）：d/de [1 + (−0.15) · OutQuart(e/2500)] 在 e = 0 时最大，= 0.15 · 4 / 2500。 */
export const MAX_SLOPE_SCALE_PER_MS = (0.15 * 4) / DURATION
/** 旋转的最大斜率（度/ms）：1 · 4 / 2500。 */
export const MAX_SLOPE_ROTATION_DEG_PER_MS = (1 * 4) / DURATION
/** 灰度的斜率（/ms）：(1 − 128/255) / 2500，线性。 */
export const MAX_SLOPE_GREY_PER_MS = (1 - GREY_END) / DURATION
/** 背景乘子的斜率（/ms）：0.7 / 60。 */
export const MAX_SLOPE_BACKDROP_PER_MS = 0.7 / 60
/** 红闪的斜率（/ms）：1 / 1000。 */
export const MAX_SLOPE_REDFLASH_PER_MS = 1 / 1000

/**
 * 容差 = 斜率 × 采样间隔 + 最小取值单位。钩子读的是产品上一帧写下的值（rAF 的注册顺序决定是否滞后一帧），
 * 所以读数 e 对应的真实时刻落在 [e − Δframe, e] 里，取值偏差的上界是整个采样间隔乘斜率，不是半个。
 */
export function toleranceFor(maxSlopePerMs: number, frameMs: number, minUnit: number): number {
  return maxSlopePerMs * frameMs + minUnit
}

/** 在一组采样里，找最接近给定墙钟的那一个（读数里的 `e` 用它自己的 `nowMs − startedAtMs`，不用 `w`）。 */
export function elapsedOf(reading: FailStageReading): number | null {
  if (reading.startedAtMs === null) return null
  return reading.nowMs - reading.startedAtMs
}

/** 挑出 e 落在 [lo, hi] 里的采样（用钩子自己的时刻，不用 w）。 */
export function samplesWithElapsedIn(samples: readonly FailStageSample[], lo: number, hi: number): Array<{ e: number; reading: FailStageReading }> {
  const out: Array<{ e: number; reading: FailStageReading }> = []
  for (const s of samples) {
    const e = elapsedOf(s.stage)
    if (e !== null && e >= lo && e <= hi) out.push({ e, reading: s.stage })
  }
  return out
}

/** 报告用的一行读数：e、缩放、旋转、灰度（由 tint 还原）。 */
export function describeReading(e: number, r: FailStageReading): string {
  const c = r.content
  if (!c) return `e=${e.toFixed(1)} content=null`
  return `e=${e.toFixed(1)} scale=${c.scaleX.toFixed(6)} rot=${c.rotationDeg.toFixed(4)} grey=${greyOfTint(c.tint).toFixed(4)} tint=0x${c.tint.toString(16)} mask=${c.hasMask} black=${c.hasBlack}`
}
