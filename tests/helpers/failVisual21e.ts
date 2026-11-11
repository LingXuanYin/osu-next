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
  await parkPointerOffLoaderColumn(page)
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

// =============================================================================================
// 1b-A2：物件掉落与物件层淡出（osu、catch）的端到端 helper（只写不跑，第二阶段由 leader 放行浏览器后再跑）。
//
// 读数来源：渲染器装的只读钩子 `window.__owFailObjects()`（`src/modes/shared/failDropHook.ts`：类型 `FailDropSnapshot`，只 import 类型）与 `Gameplay.svelte` 的
// `window.__owGameplayTrackTimeMs()`（最近一帧传给 `renderer.render` 的游戏时间）。钩子里的旋转、缩放、位置是从真实 Pixi 容器上读回来的，不是公式的副本。
//
// 公式出处（`osu.Game/Screens/Play/FailAnimationContainer.cs`，pinned-b11b274d）：
//   物件层 `HitObjectContainer.FadeOut(duration / 2)`（`:133`）= 1250 ms 线性，作用在游戏时钟上；
//   每个顶层物件 `RotateTo(θ)`、`ScaleTo(0.5)`、`MoveTo(+400)`，2500 ms 线性（`:221-229`），θ = RNG.NextSingle(−90, 90)（`:208`）。
//   所以第 k 个物件在游戏时间 g 的进度 p = clamp((g − 它的起点) / 2500, 0, 1)：旋转 θ·p、缩放 1 − 0.5·p、枢轴下移 400 × 画布缩放 × p。
// 游戏时钟本身在失败演出里随墙钟线性减速到 0（21d：`G(w) = w − w²/5000`），所以自然播完时失败那一刻就在场的物件停在 p = 0.5，物件层 alpha 0；返回键直接跳到 p = 1。
// =============================================================================================

export type { FailDropSnapshot } from '../../src/modes/shared/failDropHook.ts'
import type { FailDropSnapshot } from '../../src/modes/shared/failDropHook.ts'
import { parkPointerOffLoaderColumn } from './loaderPointer'

/** 物件掉落的时长（`:221-229` 的 2500 ms）。 */
export const DROP_DURATION_MS = 2500
/** 物件层淡出的时长（`:133` 的 `duration / 2`）。 */
export const LAYER_FADE_MS = 1250
/** 终点缩放（`ScaleTo(0.5)`）。 */
export const DROP_END_SCALE = 0.5
/** 下移量（osu pixel，`MoveTo(+400)`）。 */
export const DROP_OFFSET_OSU_PX = 400

/** 进度对游戏时间的斜率（/ms）：1 / 2500。 */
export const MAX_SLOPE_DROP_PROGRESS_PER_MS = 1 / DROP_DURATION_MS
/** 物件层 alpha 对游戏时间的斜率（/ms）：1 / 1250。 */
export const MAX_SLOPE_LAYER_ALPHA_PER_MS = 1 / LAYER_FADE_MS
/** 游戏时间对墙钟的斜率：失败演出里时钟只减速，最大 1。 */
export const MAX_SLOPE_TRACK_PER_WALL = 1

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
}

/** 进度：`clamp((g − 起点) / 2500, 0, 1)`。 */
export function expectedDropProgress(trackMs: number, dropStartTrackMs: number): number {
  return clamp01((trackMs - dropStartTrackMs) / DROP_DURATION_MS)
}

/** 物件层 alpha：`clamp(1 − (g − 失败起点) / 1250, 0, 1)`。 */
export function expectedLayerAlpha(trackMs: number, failStartTrackMs: number): number {
  return clamp01(1 - (trackMs - failStartTrackMs) / LAYER_FADE_MS)
}

/** 缩放因子：`1 − 0.5·p`。 */
export function expectedDropScaleFactor(progress: number): number {
  return 1 + (DROP_END_SCALE - 1) * progress
}

/** 下移量（画布像素）：`400 × 画布缩放 × p`。 */
export function expectedDropOffsetPx(progress: number, canvasScale: number): number {
  return DROP_OFFSET_OSU_PX * canvasScale * progress
}

/** 绕原点转 `rad`（屏幕坐标系，y 向下，与 Pixi 的 `rotation` 同向）。 */
export function rotateVec(dx: number, dy: number, rad: number): { x: number; y: number } {
  return { x: Math.cos(rad) * dx - Math.sin(rad) * dy, y: Math.sin(rad) * dx + Math.cos(rad) * dy }
}

/**
 * taiko 静态部件（轨道条、判定圈、鼓面）的真实 Pixi 状态：`alpha`、舞台内的局部位置（`position`，不含任何上层变换）、局部包围盒宽度（> 0 说明确实画了东西）。
 * 读数来自测试侧挂的 Pixi 应用（`installPixiAppCapture`），不改产品代码。
 */
export interface StaticPartReading {
  readonly alpha: number
  readonly x: number
  readonly y: number
  readonly width: number
}
export interface StaticPartsReading {
  readonly bar: StaticPartReading
  readonly hitTarget: StaticPartReading
  readonly drum: StaticPartReading
}

/** 一个采样：墙钟 `w`（相对采样开始）、`__owGameplayTrackTimeMs()` 的读数 `track`、`__owFailObjects()` 的整份读数 `snap`。
 *  `parts` 与 `onScreen` 只在 `sampleFailDrop(…, { taikoParts: true })` 时有（同一帧读）：`onScreen` 是 `__owVisibility().objects` 的条数，即真的被渲染的打击物件。 */
export interface FailDropSample {
  readonly w: number
  readonly track: number
  readonly snap: FailDropSnapshot
  readonly parts?: StaticPartsReading
  readonly onScreen?: number
}

/**
 * 测试侧挂 Pixi 的应用初始化钩子（pixi.js 8.19 的 `globalThis.__PIXI_APP_INIT__`，`ApplicationInitHook` 在应用初始化之后调用）：
 * 页面里的 `Application` 实例就存进 `window.__owTestPixiApp`。只读：读场景树，不写任何东西。必须在页面加载前装（`addInitScript`）。
 */
export async function installPixiAppCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    ;(globalThis as unknown as { __PIXI_APP_INIT__?: (app: unknown) => void }).__PIXI_APP_INIT__ = (app: unknown) => {
      ;(window as unknown as { __owTestPixiApp?: unknown }).__owTestPixiApp = app
    }
  })
}

/**
 * 页内 rAF 逐帧读 `__owFailObjects()` 与 `__owGameplayTrackTimeMs()`：失败之前的只留最近一个（`pre`），失败开始（`failStartTrackMs` 非 null）之后的全留（`samples`），
 * 从第一个失败后的采样起再读 `afterFailWallMs` 毫秒墙钟，或者读满 `maxWallMs`（防死等）。要在失败之前就调用（`startFromSongSelect` 之后立刻），这样第一帧不丢。
 */
export async function sampleFailDrop(
  page: Page,
  afterFailWallMs: number,
  maxWallMs = 40_000,
  opts: { taikoParts?: boolean } = {},
): Promise<{ pre: FailDropSample | null; samples: FailDropSample[] }> {
  return page.evaluate(
    ({ after, maxWall, taikoParts }: { after: number; maxWall: number; taikoParts: boolean }) => {
      type PixiLike = {
        label?: string
        alpha: number
        position: { x: number; y: number }
        children?: PixiLike[]
        getChildIndex: (c: PixiLike) => number
        getChildAt: (i: number) => PixiLike
        getLocalBounds: () => { width: number }
      }
      // 沿场景树找 taiko 舞台：直接子节点里有 `taiko-objects` 层的那个容器（渲染器把静态部件与两层都挂在它下面）。
      const findStage = (node: PixiLike): PixiLike | null => {
        if ((node.children ?? []).some((c) => c.label === 'taiko-objects')) return node
        for (const c of node.children ?? []) {
          const hit = findStage(c)
          if (hit) return hit
        }
        return null
      }
      const readParts = (): { parts: StaticPartsReading; onScreen: number } | undefined => {
        const app = (window as unknown as { __owTestPixiApp?: { stage: PixiLike } }).__owTestPixiApp
        if (!app) return undefined
        const stage = findStage(app.stage)
        if (!stage) return undefined
        const kids = stage.children ?? []
        const hitTarget = kids.find((c) => c.label === 'taiko-hit-target')
        const drum = kids.find((c) => c.label === 'taiko-drum')
        if (!hitTarget || !drum) return undefined
        // 渲染器的构造里 `stage.addChild(this.bar, …)`：轨道条是舞台的第一个子节点（18b 在它与判定圈之间插了爆炸层，不能再用「判定圈前一个」）。
        const bar = stage.getChildAt(0)
        const part = (c: PixiLike): StaticPartReading => ({ alpha: c.alpha, x: c.position.x, y: c.position.y, width: c.getLocalBounds().width })
        const vis = (window as unknown as { __owVisibility?: () => { objects: readonly unknown[] } }).__owVisibility
        return { parts: { bar: part(bar), hitTarget: part(hitTarget), drum: part(drum) }, onScreen: vis ? vis().objects.length : -1 }
      }
      return new Promise<{ pre: FailDropSample | null; samples: FailDropSample[] }>((resolve) => {
        const w = window as unknown as { __owFailObjects?: () => FailDropSnapshot; __owGameplayTrackTimeMs?: () => number }
        const samples: FailDropSample[] = []
        let pre: FailDropSample | null = null
        let wFail: number | null = null
        const t0 = performance.now()
        const tick = (): void => {
          const now = performance.now() - t0
          if (w.__owFailObjects && w.__owGameplayTrackTimeMs) {
            const snap = w.__owFailObjects()
            const extra = taikoParts ? readParts() : undefined
            const sample: FailDropSample = { w: now, track: w.__owGameplayTrackTimeMs(), snap, parts: extra?.parts, onScreen: extra?.onScreen }
            if (snap.failStartTrackMs === null) pre = sample
            else {
              if (wFail === null) wFail = now
              samples.push(sample)
            }
          }
          if (wFail !== null && now - wFail >= after) resolve({ pre, samples })
          else if (now >= maxWall) resolve({ pre, samples })
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      })
    },
    { after: afterFailWallMs, maxWall: maxWallMs, taikoParts: opts.taikoParts === true },
  )
}

/** 当场读一次（钩子不在时返回 null）。 */
export async function readFailDrop(page: Page): Promise<FailDropSample | null> {
  return page.evaluate(() => {
    const w = window as unknown as { __owFailObjects?: () => FailDropSnapshot; __owGameplayTrackTimeMs?: () => number }
    if (!w.__owFailObjects || !w.__owGameplayTrackTimeMs) return null
    return { w: performance.now(), track: w.__owGameplayTrackTimeMs(), snap: w.__owFailObjects() }
  })
}

/** 相邻采样的墙钟间隔的中位数（ms），同 `medianFrameIntervalMs`，用于 `FailDropSample`。 */
export function medianDropFrameIntervalMs(samples: readonly FailDropSample[]): number {
  const gaps: number[] = []
  for (let i = 1; i < samples.length; i++) gaps.push(samples[i]!.w - samples[i - 1]!.w)
  gaps.sort((a, b) => a - b)
  return gaps.length === 0 ? Number.NaN : gaps[Math.floor(gaps.length / 2)]!
}

/** 差超过容差就抛（带标签与两侧的值）；比 Playwright 的 `expect` 轻，逐采样逐部件地调不会拖慢。 */
export function near(actual: number, expected: number, tolerance: number, label: string): void {
  if (!(Math.abs(actual - expected) <= tolerance)) throw new Error(`${label}：期望 ${expected}，实际 ${actual}，差 ${Math.abs(actual - expected)} > 容差 ${tolerance}`)
}

// ---------------------------------------------------------------------------------------------
// 1b-A2 逐采样检查器：osu 与 catch 共用同一套「时钟 → 进度 → 物件层 alpha」的检查，各自再加容器位置的检查。
//
// 两层检查，故意分开：
//   a) 渲染器自洽（紧容差，1e-6 量级）：Pixi 容器读回的旋转、缩放、位置，等于渲染器自己报的 `progress`、`thetaDeg`、`pivot` 推出的值。同一次 `render()` 里写的，不该有偏差。
//   b) 对独立时钟（松容差，斜率 × 采样间隔中位数 + 最小单位）：渲染器报的 `progress` 与物件层 alpha，等于用 `__owGameplayTrackTimeMs()` 与失败起点、物件起点手算的值。
//      读数可能滞后一帧，所以容差按「游戏时间对墙钟的斜率 ≤ 1」乘进度（物件层 alpha）对游戏时间的斜率再乘 dt。
// ---------------------------------------------------------------------------------------------

export interface DropCheckOptions {
  /** 采样间隔中位数（ms），容差由它推出。 */
  readonly dt: number
  /** 终态（返回键之后）：所有物件的进度应为 1，物件层 alpha 应为 0。 */
  readonly terminal?: boolean
  /**
   * 物件层是否随失败淡出（缺省 true：osu、catch、taiko 的物件层 1250 ms 线性淡出）。mania 为 false：官方 `FadeOut` 只作用在空的顶层 HOC 上（`FailAnimationContainer.cs:133`、
   * `Playfield.cs:258-260`、`ManiaPlayfield.cs:89`），音符、长条、小节线都不淡，层 alpha 恒为 1（终态也是 1）。
   */
  readonly objectLayerFades?: boolean
}

export interface DropCheckState {
  /** 每个键第一次被看到时的 θ。 */
  readonly theta: Map<string, number>
  /** 第一个失败后采样里就有的键。 */
  readonly atFailure: Set<string>
  /** 每个键上一次的进度（单调性）。 */
  readonly lastProgress: Map<string, number>
  /** catch：每个键冻结的枢轴。 */
  readonly frozen: Map<string, { x: number; y: number }>
  /** catch：每个部件相对（滚动算出的）枢轴的自然偏移（应当不随时间变）。 */
  readonly offset: Map<string, { x: number; y: number }>
  /** catch：每个键上一次的「枢轴的像」与进度（相邻采样之间枢轴的像只按 400·p 的增量变）。 */
  readonly pivotImage: Map<string, { x: number; y: number; progress: number }>
  /** catch：每个键第一次与最近一次的（滚动算出的）枢轴与游戏时间，最后核对滚动在下面照常走。 */
  readonly pivotScroll: Map<string, { firstY: number; firstTrack: number; lastY: number; lastTrack: number }>
  previous: FailDropSample | null
  failStartTrackMs: number | null
}

export function newDropCheckState(): DropCheckState {
  return {
    theta: new Map(),
    atFailure: new Set(),
    lastProgress: new Map(),
    frozen: new Map(),
    offset: new Map(),
    pivotImage: new Map(),
    pivotScroll: new Map(),
    previous: null,
    failStartTrackMs: null,
  }
}

/** 两种模式共用的部分：失败起点、渲染时间、物件层 alpha、每个物件的 θ / 起点 / 进度。 */
function checkCommon(sample: FailDropSample, state: DropCheckState, opts: DropCheckOptions, label: string): void {
  const { snap } = sample
  if (snap.failStartTrackMs === null) throw new Error(`${label}：失败后的采样里 failStartTrackMs 不该是 null`)
  if (state.failStartTrackMs === null) state.failStartTrackMs = snap.failStartTrackMs
  else near(snap.failStartTrackMs, state.failStartTrackMs, 1e-9, `${label} 失败起点在采样之间不变`)
  const failStart = state.failStartTrackMs
  if (opts.terminal === true && !snap.terminal) throw new Error(`${label}：终态检查，但钩子的 terminal 不是 true`)
  // 渲染器收到的游戏时间与 `Gameplay.svelte` 最近一帧的游戏时间：同一帧里是同一个值；容差给一帧的游戏时间（斜率 ≤ 1 × 采样间隔），防读数错一帧。
  near(snap.trackTimeMs, sample.track, opts.dt * MAX_SLOPE_TRACK_PER_WALL + 1e-6, `${label} 渲染器的游戏时间 vs __owGameplayTrackTimeMs()`)

  // 物件层 alpha（b）。读数可能滞后一帧：`snap.trackTimeMs`（渲染器收到的）与 `sample.track`（`Gameplay.svelte` 最近一帧）之差不超过一帧的游戏时间。
  // 物件层 alpha（b）。mania 的物件层不淡出：层 alpha 恒为 1，终态也不变（`objectLayerFades: false`）。
  const fades = opts.objectLayerFades !== false
  const wantAlpha = !fades ? 1 : opts.terminal === true ? 0 : expectedLayerAlpha(sample.track, failStart)
  const alphaTol = !fades || opts.terminal === true ? 1e-9 : toleranceFor(MAX_SLOPE_LAYER_ALPHA_PER_MS * MAX_SLOPE_TRACK_PER_WALL, opts.dt, 1e-6)
  near(snap.layerAlpha, wantAlpha, alphaTol, `${label} 物件层 alpha`)

  const progressTol = toleranceFor(MAX_SLOPE_DROP_PROGRESS_PER_MS * MAX_SLOPE_TRACK_PER_WALL, opts.dt, 1e-6)
  const first = state.previous === null
  for (const o of snap.objects) {
    const key = o.key
    if (!(Math.abs(o.thetaDeg) <= 90)) throw new Error(`${label} ${key}：|θ| = ${Math.abs(o.thetaDeg)} 超出 90`)
    const seenTheta = state.theta.get(key)
    if (seenTheta === undefined) state.theta.set(key, o.thetaDeg)
    else near(o.thetaDeg, seenTheta, 1e-9, `${label} ${key} 的 θ 在采样之间不变`)

    // 第一个失败后的采样里，起点恰等于失败起点的是「失败那一刻在场」的；其余的（失败后第一帧才进场的）按「之后才进场」核。
    if (first && Math.abs(o.dropStartTrackMs - failStart) <= 1e-9) state.atFailure.add(key)
    if (state.atFailure.has(key)) near(o.dropStartTrackMs, failStart, 1e-9, `${label} ${key}：失败那一刻在场的物件起点 = 失败起点`)
    else if (!state.lastProgress.has(key)) {
      // 失败之后才进场：起点在上一个采样的渲染时间（不含）与这个采样的渲染时间（含）之间，且晚于失败起点。
      const prevTrack = state.previous?.snap.trackTimeMs ?? failStart
      if (!(o.dropStartTrackMs > prevTrack - 1e-9 && o.dropStartTrackMs > failStart && o.dropStartTrackMs <= snap.trackTimeMs + 1e-9)) {
        throw new Error(`${label} ${key}：之后才进场的物件起点 ${o.dropStartTrackMs} 不在 (${prevTrack}, ${snap.trackTimeMs}] 里，或不晚于失败起点 ${failStart}`)
      }
    }

    // 进度（b）。
    const wantProgress = opts.terminal === true ? 1 : expectedDropProgress(sample.track, o.dropStartTrackMs)
    near(o.progress, wantProgress, opts.terminal === true ? 1e-9 : progressTol, `${label} ${key} 的进度`)
    const lastP = state.lastProgress.get(key)
    if (lastP !== undefined && o.progress < lastP - 1e-9) throw new Error(`${label} ${key}：进度回退 ${lastP} → ${o.progress}`)
    state.lastProgress.set(key, o.progress)
  }
}

/** osu 逐采样检查。`pivotCanvas`：已知枢轴时给出（独立换算）；返回 undefined 则只核容器与记录里的枢轴一致。 */
export function checkOsuDropSample(
  sample: FailDropSample,
  state: DropCheckState,
  opts: DropCheckOptions,
  pivotCanvas?: (key: string) => { x: number; y: number } | undefined,
): void {
  const label = `[osu w=${sample.w.toFixed(0)} track=${sample.track.toFixed(1)}]`
  checkCommon(sample, state, opts, label)
  const { snap } = sample
  for (const o of snap.objects) {
    if (!o.live) continue
    if (o.containers.length === 0) throw new Error(`${label} ${o.key}：live 但没有容器读数`)
    if (o.progress > 0 && o.pivot === null) throw new Error(`${label} ${o.key}：进度 ${o.progress} > 0 但枢轴为 null（掉落没套上）`)
    const want = pivotCanvas?.(o.key)
    if (want !== undefined && o.pivot !== null) {
      near(o.pivot.x, want.x, 1e-3, `${label} ${o.key} 的枢轴 x（独立换算）`)
      near(o.pivot.y, want.y, 1e-3, `${label} ${o.key} 的枢轴 y（独立换算）`)
    }
    for (const c of o.containers) {
      const name = `${label} ${o.key} ${c.name}`
      // 自洽（a）：旋转、缩放、位置都按「记录里的 θ、进度、枢轴」。osu 的容器：缩放基数 1，位置 = 枢轴 + (0, 400 × 画布缩放 × p)。
      near(c.rotationDeg, o.thetaDeg * o.progress, 1e-6, `${name} 旋转（度）`)
      near(c.scaleX, expectedDropScaleFactor(o.progress), 1e-9, `${name} 缩放 X`)
      near(c.scaleY, expectedDropScaleFactor(o.progress), 1e-9, `${name} 缩放 Y`)
      if (o.pivot !== null) {
        near(c.x, o.pivot.x, 1e-6, `${name} x`)
        near(c.y, o.pivot.y + expectedDropOffsetPx(o.progress, snap.canvasScale), 1e-6, `${name} y`)
      }
    }
  }
  state.previous = sample
}

/** catch 逐采样检查。 */
export function checkCatchDropSample(sample: FailDropSample, state: DropCheckState, opts: DropCheckOptions): void {
  const label = `[catch w=${sample.w.toFixed(0)} track=${sample.track.toFixed(1)}]`
  checkCommon(sample, state, opts, label)
  const { snap } = sample
  for (const o of snap.objects) {
    if (!o.live) continue
    if (o.progress > 0 && (o.pivot === null || o.pivotFrozen === null)) throw new Error(`${label} ${o.key}：进度 ${o.progress} > 0 但枢轴为 null（掉落没套上）`)
    const single = o.key.startsWith('fruit:')
    if (single && o.parts.length !== 1) throw new Error(`${label} ${o.key}：单个果实应恰有 1 个部件，实际 ${o.parts.length}（没按 indexInBeatmap 分组？）`)
    if (o.pivot === null || o.pivotFrozen === null) continue

    // 枢轴冻结：第一次有读数的那个采样里冻结值 = 当时按滚动算出的枢轴；之后冻结值完全不变。
    const frozenBefore = state.frozen.get(o.key)
    if (frozenBefore === undefined) {
      near(o.pivotFrozen.x, o.pivot.x, 1e-9, `${label} ${o.key} 第一次套用时冻结枢轴 x = 当时的枢轴`)
      near(o.pivotFrozen.y, o.pivot.y, 1e-9, `${label} ${o.key} 第一次套用时冻结枢轴 y = 当时的枢轴`)
      state.frozen.set(o.key, { x: o.pivotFrozen.x, y: o.pivotFrozen.y })
    } else {
      near(o.pivotFrozen.x, frozenBefore.x, 1e-9, `${label} ${o.key} 冻结枢轴 x 不随帧变`)
      near(o.pivotFrozen.y, frozenBefore.y, 1e-9, `${label} ${o.key} 冻结枢轴 y 不随帧变`)
    }
    const scroll = state.pivotScroll.get(o.key)
    if (scroll === undefined) state.pivotScroll.set(o.key, { firstY: o.pivot.y, firstTrack: snap.trackTimeMs, lastY: o.pivot.y, lastTrack: snap.trackTimeMs })
    else {
      scroll.lastY = o.pivot.y
      scroll.lastTrack = snap.trackTimeMs
    }

    const s = expectedDropScaleFactor(o.progress)
    const rad = (o.thetaDeg * o.progress * Math.PI) / 180
    const drop = expectedDropOffsetPx(o.progress, snap.canvasScale)
    let minX = Number.POSITIVE_INFINITY
    for (const part of o.parts) minX = Math.min(minX, part.naturalX)
    if (!single && !(o.pivot.x < minX - 1)) throw new Error(`${label} ${o.key}：整串的枢轴应在物件区左边缘（所有部件的左边），枢轴 x=${o.pivot.x}，最左部件 x=${minX}`)

    let image: { x: number; y: number } | null = null
    for (const part of o.parts) {
      const nx = part.naturalX - o.pivot.x
      const ny = part.naturalY - o.pivot.y
      if (single && (Math.abs(nx) > 1e-6 || Math.abs(ny) > 1e-6)) throw new Error(`${label} ${o.key}：单个果实的枢轴应是自己的中心，偏移 (${nx}, ${ny})`)
      // 部件相对枢轴的自然偏移不随时间变（嵌套物件相对父物件的偏移）。
      const offsetKey = `${o.key}|${part.kind}|${part.timeMs}`
      const prevOffset = state.offset.get(offsetKey)
      if (prevOffset === undefined) state.offset.set(offsetKey, { x: nx, y: ny })
      else {
        near(nx, prevOffset.x, 1e-3, `${label} ${offsetKey} 相对枢轴的自然偏移 x`)
        near(ny, prevOffset.y, 1e-3, `${label} ${offsetKey} 相对枢轴的自然偏移 y`)
      }
      const r = rotateVec(nx, ny, rad)
      const wantX = o.pivotFrozen.x + s * r.x
      const wantY = o.pivotFrozen.y + drop + s * r.y
      for (const c of part.containers) {
        const name = `${label} ${o.key} ${part.kind}@${part.timeMs} ${c.name}`
        near(c.rotationDeg, o.thetaDeg * o.progress, 1e-6, `${name} 旋转（度）`)
        near(c.scaleX, snap.canvasScale * s, 1e-9, `${name} 缩放 X`)
        near(c.scaleY, snap.canvasScale * s, 1e-9, `${name} 缩放 Y`)
        near(c.x, wantX, 1e-6, `${name} x`)
        near(c.y, wantY, 1e-6, `${name} y`)
      }
      if (image === null && part.containers.length > 0) {
        // 枢轴的像，只用 Pixi 读回来的位置与自然偏移反推：容器位置 − s·R(θp)·n。
        image = { x: part.containers[0]!.x - s * r.x, y: part.containers[0]!.y - s * r.y }
      }
    }
    // 套用之后枢轴不再随滚动变：相邻两个采样之间，枢轴的像只按 400 × 画布缩放 × Δp 下移，x 不变。
    const lastImage = state.pivotImage.get(o.key)
    if (image !== null) {
      if (lastImage !== undefined) {
        near(image.x - lastImage.x, 0, 1e-3, `${label} ${o.key} 相邻采样之间枢轴的像的 x 增量`)
        near(image.y - lastImage.y, expectedDropOffsetPx(o.progress - lastImage.progress, snap.canvasScale), 1e-3, `${label} ${o.key} 相邻采样之间枢轴的像的 y 增量（只应是 400·画布缩放·Δp）`)
      }
      state.pivotImage.set(o.key, { x: image.x, y: image.y, progress: o.progress })
    }
  }
  state.previous = sample
}

/** catch 收尾：下面的滚动照常走——（滚动算出的）枢轴在第一次与最近一次之间下移了 `canvasScale × 440 / timeRangeMs × Δ游戏时间`。`timeRangeMs`：下落时长 T（AR 5 为 1200）。 */
export function checkCatchScrollUnderneath(state: DropCheckState, canvasScale: number, timeRangeMs: number): void {
  let checked = 0
  for (const [key, s] of state.pivotScroll) {
    const dTrack = s.lastTrack - s.firstTrack
    if (dTrack < 200) continue
    near(s.lastY - s.firstY, ((canvasScale * 440) / timeRangeMs) * dTrack, 0.05, `${key}：枢轴在下面随滚动走的距离（游戏时间 ${dTrack.toFixed(1)} ms）`)
    checked += 1
  }
  if (checked === 0) throw new Error('没有任何一组被观察超过 200 ms 游戏时间，无法核对滚动照常走')
}

/**
 * taiko 逐采样检查（21e 1b-B1）。物件的枢轴是套用那一帧的画布位置（打击音符、摇铃是圆心，鼓卷是头心）：容器位置 = 冻结枢轴 + (0, 400 × 画布缩放 × 进度)，
 * 旋转 = θ·进度，缩放 = 基数 × (1 − 0.5·进度)，基数是渲染器报的这一帧不失败时的缩放（命中与鼓卷恒 1；摇铃在判定后 300 ms 内淡出、放大，这份夹具里它在 3400 判定、失败时正在淡出，基数不为 1）。冻结枢轴在采样之间不变（`state.frozen`）；
 * `pivot`（这一帧不失败时的枢轴）随滚动变，所以它与冻结枢轴不必相等。判定文字不在物件层里：它的世界 alpha（父链连乘）等于它自己的 alpha。
 */
export function checkTaikoDropSample(sample: FailDropSample, state: DropCheckState, opts: DropCheckOptions): void {
  const label = `[taiko w=${sample.w.toFixed(0)} track=${sample.track.toFixed(1)}]`
  checkCommon(sample, state, opts, label)
  const { snap } = sample
  for (const o of snap.objects) {
    if (!o.live) continue
    if (o.containers.length === 0) throw new Error(`${label} ${o.key}：live 但没有容器读数`)
    if (o.progress > 0 && o.pivotFrozen === null) throw new Error(`${label} ${o.key}：进度 ${o.progress} > 0 但没有冻结枢轴（掉落没套上）`)
    const frozen = o.pivotFrozen
    // 失败起点已记下、渲染器还没在这一帧套用（进度 0，上面已核）：套用是恒等，容器仍是判定后的正常缩放，这里不核。
    // 第一次跑（S9）在 e ≈ 3.5 ms 的采样里遇到：摇铃的正常缩放是 1.23，不是 1，按 `base = 1` 核会误红。
    if (frozen === null) continue
    if (frozen !== null) {
      const seen = state.frozen.get(o.key)
      if (seen === undefined) state.frozen.set(o.key, { x: frozen.x, y: frozen.y })
      else {
        near(frozen.x, seen.x, 1e-6, `${label} ${o.key} 冻结枢轴 x 在采样之间不变`)
        near(frozen.y, seen.y, 1e-6, `${label} ${o.key} 冻结枢轴 y 在采样之间不变`)
      }
    }
    const base = o.baseScale ?? 1
    for (const c of o.containers) {
      const name = `${label} ${o.key} ${c.name}`
      near(c.rotationDeg, o.thetaDeg * o.progress, 1e-6, `${name} 旋转（度）`)
      near(c.scaleX, base * expectedDropScaleFactor(o.progress), 1e-9, `${name} 缩放 X`)
      near(c.scaleY, base * expectedDropScaleFactor(o.progress), 1e-9, `${name} 缩放 Y`)
      if (frozen !== null) {
        near(c.x, frozen.x, 1e-6, `${name} x（冻结枢轴）`)
        near(c.y, frozen.y + expectedDropOffsetPx(o.progress, snap.canvasScale), 1e-6, `${name} y（冻结枢轴 + 下移）`)
      }
    }
  }
  for (const t of snap.judgementTexts ?? []) near(t.worldAlpha, t.alpha, 1e-6, `${label} 判定文字的世界 alpha（不随物件层淡）`)
  state.previous = sample
}

/**
 * mania 逐采样检查（21e 1b-B2）。音符、小节线是精灵，长条是容器（头、身、尾跟着它一起冻住，不单独核）。枢轴是套用那一帧的画布位置：
 * 音符与小节线是底边中点，长条是头那一端的底边中点（官方 `BottomCentre`，`DrawableManiaHitObject.cs:68-70`），冻在套用那一帧（`FailAnimationContainer.cs:209`）。
 * 容器位置 = 冻结枢轴 + (0, 400 × 画布缩放 × 进度)，旋转 = θ·进度，缩放 = 基数 × (1 − 0.5·进度)；基数是渲染器报的这一帧不失败时的缩放（音符、小节线按宽高换算，长条是容器，恒为 1）。
 * 物件层不淡出：层 alpha 恒为 1（`checkCommon` 按 `objectLayerFades: false` 核）。
 */
export function checkManiaDropSample(sample: FailDropSample, state: DropCheckState, opts: DropCheckOptions): void {
  const label = `[mania w=${sample.w.toFixed(0)} track=${sample.track.toFixed(1)}]`
  checkCommon(sample, state, { ...opts, objectLayerFades: false }, label)
  const { snap } = sample
  for (const o of snap.objects) {
    // 在场、进度 > 0，却没有枢轴：掉落没套上。`live` 要求有枢轴，这种物件的 `live` 为假，下面会整个跳过它，所以要在它之前核。
    // 进度 0 的那一帧是套用那一帧（还没写进去），不核；回池的物件 `onStage` 为假，也不核。
    if (o.onStage === true && o.progress > 0 && o.pivotFrozen === null) throw new Error(`${label} ${o.key}：在场、进度 ${o.progress} > 0，但掉落没套上`)
    if (!o.live) continue
    if (o.containers.length === 0) throw new Error(`${label} ${o.key}：live 但没有容器读数`)
    if (o.progress > 0 && o.pivotFrozen === null) throw new Error(`${label} ${o.key}：进度 ${o.progress} > 0 但没有冻结枢轴（掉落没套上）`)
    const frozen = o.pivotFrozen
    // 套用那一帧还没写进容器（进度 0）时不核容器，同 taiko。
    if (frozen === null) continue
    const seen = state.frozen.get(o.key)
    if (seen === undefined) state.frozen.set(o.key, { x: frozen.x, y: frozen.y })
    else {
      near(frozen.x, seen.x, 1e-6, `${label} ${o.key} 冻结枢轴 x 在采样之间不变`)
      near(frozen.y, seen.y, 1e-6, `${label} ${o.key} 冻结枢轴 y 在采样之间不变`)
    }
    const baseX = o.baseScaleX ?? 1
    const baseY = o.baseScaleY ?? 1
    const s = expectedDropScaleFactor(o.progress)
    for (const c of o.containers) {
      const name = `${label} ${o.key} ${c.name}`
      near(c.rotationDeg, o.thetaDeg * o.progress, 1e-6, `${name} 旋转（度）`)
      near(c.scaleX, baseX * s, 1e-9, `${name} 缩放 X`)
      near(c.scaleY, baseY * s, 1e-9, `${name} 缩放 Y`)
      near(c.x, frozen.x, 1e-6, `${name} x（冻结枢轴）`)
      near(c.y, frozen.y + expectedDropOffsetPx(o.progress, snap.canvasScale), 1e-6, `${name} y（冻结枢轴 + 下移）`)
    }
  }
  state.previous = sample
}
