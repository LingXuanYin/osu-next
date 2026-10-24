// 27-2：回放失败指示器、回放的失败门、「前往结算」（E2E）。
//
// 运行：node tools/local/e2e.mjs 27-2 42282 --gpu --trace off tests/27-2-replay-fail.spec.ts
//
// 夹具（osu!，无 mod）：60 个圆，全部在 (256,192)，从 1000 ms 起每 200 ms 一个。不点任何圆 ⇒ 全部被动 miss。
// 回放是播种进成绩库的，不是真打的：真人局判负不落库（`App.svelte` `handleFinish` 的 `!state.hasFailed`），
// 所以判负的回放只能播种。播种写法同 `tests/helpers/loader16b.ts` 的 `seedReplayScore`，但那边的帧是空的，
// 空帧的回放永远不会判负（`replayMayFailAt`：没有帧 ⇒ 不允许失败）。
//   - 夹具 A：只在 1000 ms 点中第一个圆（down 1000 / up 1050）。帧在 1050 ms 用完；失败时刻 2349.5 ms（门不起作用）。
//   - 夹具 B：A 之外，7000 ms 在空处再按一下（down 7000 / up 7050）。帧延到 7050 ms；血量在 7050 ms 之前就见底，
//     门要等帧用完才放行（失败时刻 7149.5 ms）。
//
// 第二阶段实跑（2026-10-24）：6/6 绿。各用例的读数写进 annotations：T_fail、墙钟 1 s / 3 s 前进、rAF 中位帧间隔、GPU 渲染器。
//
// 拔线（2026-10-24 实跑的标「实跑」，其余标明未实跑）：
//   1. 去掉门（两处 `loadBeatmap` 不传 `failVeto`）→ 实跑：用例 4 红（等 6900 ms 超时：失败早于帧末，游戏先进了结算）。
//      用例 1 不红：夹具 A 的失败时刻 2349.5 ms 本就晚于帧末 1050 ms，门对它不起作用。
//   2. 回放也走实况的 fail 分支（去掉 `!isWatching`）→ 实跑：用例 1 红（音量减半两次，期望 0.5、实际 0.25）；用例 3、6 也红。
//   3. 指示器不随倒回撤销（`resetReplayFailState` 不清 `replayFailView`，failTime 为空时也保留视图）→ 实跑：用例 2、3 红（倒回到 0 ms 后指示器仍可见）。
//   4. 音效一次性（`playSound` 只执行一次）→ 实跑：用例 3 红（`soundStarts` 期望 2、实际 1）。`soundStarts` 计的是真正调用 `playFailSound()` 的次数，
//      不是排程状态 `soundInitiated`（后者在执行被挡住时仍为真，所以之前的版本拔不红）。
//   5. 扫频改成墙钟线性（`rampFrequencyTo` 代替 `rampFrequencyByGameTime`）→ 实跑：用例 6 红（墙钟 1 s 前进 506.3 ms，不是 632.1 ms）。
//   6. 实况积分改回 21d-1 之前（`AudioClock.frequencyIntegralSec` 恒等）→ 实跑（21d-2 用例 1）：墙钟 1.25 s 前进 1251 ms，不是 937.5 ms。
//   7. 被动结果改用检测时刻、去掉分段推进（`PassiveJudgementBatch`）→ 未在浏览器里实跑；单测覆盖（`replayFailGate.test.mts` 的 M_P、M_B 变异）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { reloadAndSelectFirst, startReplayFromRanking } from './helpers/loader16b'
import { sampleFailClock, trackAt, firstWallWhere } from './helpers/failClock'

const FIRST_MS = 1000
const SPACING_MS = 200
const COUNT = 60
const RELEASE_OFFSET_MS = 50
const PRESS_A_MS = 1000
const LAST_FRAME_A_MS = PRESS_A_MS + RELEASE_OFFSET_MS // 1050
const PRESS_B_MS = 7000
const LAST_FRAME_B_MS = PRESS_B_MS + RELEASE_OFFSET_MS // 7050
const AUDIO_MS = 16000

/** 指数衰减的参考值（r = 1，m₀ = 1）：游戏时间 g = T + 1000·(1 − e^(−τ))。 */
const EXP_1S_MS = 1000 * (1 - Math.exp(-1))
const EXP_3S_MS = 1000 * (1 - Math.exp(-3))

type FrameAction = { timeMs: number; action: unknown }

function pressFrames(atMs: number, x: number, y: number): FrameAction[] {
  return [
    { timeMs: atMs, action: { kind: 'down', x, y, timeMs: atMs, action: 'primary' } },
    { timeMs: atMs + RELEASE_OFFSET_MS, action: { kind: 'up', x, y, timeMs: atMs + RELEASE_OFFSET_MS } },
  ]
}

const FRAMES = {
  A: pressFrames(PRESS_A_MS, 256, 192),
  B: [...pressFrames(PRESS_A_MS, 256, 192), ...pressFrames(PRESS_B_MS, 0, 0)],
} as const

function buildOsu(setId: number, label: string): string {
  const lines: string[] = []
  for (let i = 0; i < COUNT; i++) lines.push(`256,192,${FIRST_MS + i * SPACING_MS},1,0,0:0:0:0:`)
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,500,4,1,1,100,1,0

[Metadata]
Title:27-2 replay ${label}
TitleUnicode:27-2 replay ${label}
Artist:27-2
ArtistUnicode:27-2
Creator:27-2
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

function buildOsz(setId: number, label: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: AUDIO_MS, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [`${label}.osu`]: new TextEncoder().encode(buildOsu(setId, label)), 'audio.wav': wavBytes }))
}

async function importFixture(page: Page, setId: number, label: string): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({
    name: `${label}.osz`,
    mimeType: 'application/octet-stream',
    buffer: buildOsz(setId, label),
  })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

/**
 * 播种一条判负的成绩与它的回放。形状与 `src/scores/scoreStore.ts` 一致；md5、标题、艺术家、难度名从导入后的库元数据读
 *（与 `seedReplayScore` 同一写法）。`rank: -1` 即 `ScoreRank.F`（展示层会按同一份帧与 mods 重算，这里只是占位）。
 */
async function seedFailedReplay(page: Page, frames: readonly FrameAction[]): Promise<void> {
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
        id: 'seed-27-2',
        beatmapMd5: meta.beatmapMd5,
        mode: 'osu',
        title: meta.title,
        artist: meta.artist,
        version: meta.version,
        accuracy: 0.5,
        highestCombo: 1,
        rank: -1,
        mods: [],
        totalScore: 1000,
        playedAt: Date.parse('2026-02-01'),
      }
      await putKv(recordsDb, 'records', record.id, record)
      await putKv(replaysDb, 'replays', record.id, { formatVersion: 1, mode: 'osu', mods: [], frames })
    },
    { meta, frames },
  )
}

/** 导入夹具、播种回放、重载选歌页，再从排行榜打开这条回放，等它进入播放。 */
async function openSeededWatch(page: Page, setId: number, label: string, frames: readonly FrameAction[]): Promise<void> {
  await gotoSongSelect(page)
  await importFixture(page, setId, label)
  await seedFailedReplay(page, frames)
  await reloadAndSelectFirst(page)
  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

interface FailState {
  visible: boolean
  textAlpha: number | null
  scale: number | null
  trackFrequencyMultiplier: number | null
  lowpassHz: number | null
  highpassHz: number | null
  volume: number | null
  soundInitiated: boolean
  soundStarts: number
  engagedFailTimeMs: number | null
  failTimeMs: number | null
}

const readFailState = (page: Page): Promise<FailState> =>
  page.evaluate(() => (window as unknown as { __owReplayFailState: () => FailState }).__owReplayFailState())

const requestSeek = (page: Page, targetMs: number): Promise<void> =>
  page.evaluate((t) => (window as unknown as { __owRequestSeek: (t: number) => void }).__owRequestSeek(t), targetMs)

const waitForVisible = (page: Page, timeout = 30_000): Promise<void> =>
  expect.poll(async () => (await readFailState(page)).visible, { timeout }).toBe(true)

test('直接播放（不跳）：帧用完之后，门放行的第一次判定打穿血量——指示器出现、音效起播、T_fail 不早于最后一帧，音量只减半一次', async ({ page }) => {
  test.setTimeout(90_000) // 播种 + 最长约 11 s 的采样，默认 30 s 不够
  const errors = collectPageErrors(page)
  await openSeededWatch(page, 271001, 'a', FRAMES.A)
  const before = await readFailState(page)
  expect(before.visible).toBe(false)
  expect(before.failTimeMs).toBeNull()

  await waitForVisible(page)
  const s = await readFailState(page)
  expect(s.failTimeMs, 'T_fail 有值').not.toBeNull()
  test.info().annotations.push({ type: 'reading', description: 'T_fail = ' + String(s.failTimeMs) + ' ms（帧用完 ' + String(LAST_FRAME_A_MS) + ' ms）' })
  // 拔线 1：去掉门 → 这里 T_fail 早于 1050。
  expect(s.failTimeMs!, '门：帧用完（1050 ms）之后才放行').toBeGreaterThanOrEqual(LAST_FRAME_A_MS)
  expect(s.engagedFailTimeMs).toBe(s.failTimeMs)
  expect(s.soundInitiated).toBe(true)
  expect(s.highpassHz).toBe(300)
  expect(s.volume).toBeCloseTo((before.volume ?? 1) * 0.5, 6)

  // 拔线 3：指示器每帧 engage 时，这里会是 1/4、1/8 …
  await page.waitForTimeout(1500)
  expect((await readFailState(page)).volume, '音量只减半一次（幂等）').toBeCloseTo((before.volume ?? 1) * 0.5, 6)
  expect(errors).toEqual([])
})

test('大跨度前跳到 13 s：指示器出现、音效起播；T_fail 与直接播放相同', async ({ page }) => {
  test.setTimeout(90_000) // 播种 + 最长约 11 s 的采样，默认 30 s 不够
  const errors = collectPageErrors(page)
  await openSeededWatch(page, 271002, 'b2', FRAMES.A)
  await waitForVisible(page)
  const direct = await readFailState(page)

  // 先倒回到失败之前，再一次前跳：跳转的路径不是逐帧的。
  await requestSeek(page, 0)
  await expect.poll(async () => (await readFailState(page)).visible, { timeout: 10_000 }).toBe(false)
  await requestSeek(page, 13_000)
  await waitForVisible(page)
  const jumped = await readFailState(page)
  expect(jumped.soundInitiated).toBe(true)
  // 规范时刻与分段推进（文件头）保证跳转与直接播放的失败时刻相同。
  expect(jumped.failTimeMs, '跳转与直接播放的失败时刻应相同').toBe(direct.failTimeMs)
  test.info().annotations.push({ type: 'reading', description: '前跳到 13 s：T_fail = ' + String(jumped.failTimeMs) + ' ms；直接播放 T_fail = ' + String(direct.failTimeMs) + ' ms' })
  expect(errors).toEqual([])
})

test('倒回失败之前：指示器撤掉、音效停、音量复原；再顺着播放到失败：指示器回来，T_fail 与第一次相同', async ({ page }) => {
  test.setTimeout(90_000) // 播种 + 最长约 11 s 的采样，默认 30 s 不够
  const errors = collectPageErrors(page)
  await openSeededWatch(page, 271003, 'c', FRAMES.A)
  const before = await readFailState(page)
  await waitForVisible(page)
  const first = await readFailState(page)

  await requestSeek(page, 0)
  await expect.poll(async () => (await readFailState(page)).visible, { timeout: 10_000 }).toBe(false)
  const rewound = await readFailState(page)
  expect(rewound.soundInitiated, '倒回：音效已停（未起播）').toBe(false)
  expect(rewound.failTimeMs, '倒回：失败时刻撤销').toBeNull()
  // 拔线 7：倒回不撤销 → 这里音量仍是减半的。
  expect(rewound.volume).toBeCloseTo(before.volume ?? 1, 6)

  await waitForVisible(page)
  const again = await readFailState(page)
  expect(again.soundInitiated).toBe(true)
  expect(first.soundStarts, '第一次失败：音效真正起播一次').toBe(1)
  expect(again.soundStarts, '逐帧前进：音效真正又起播了一次（执行次数，不只是排程状态）').toBe(first.soundStarts + 1)
  expect(again.failTimeMs, '逐帧前进：同一次判定重新给出同一个失败时刻').toBe(first.failTimeMs)
  test.info().annotations.push({ type: 'reading', description: '倒回再前进：T_fail = ' + String(again.failTimeMs) + ' ms；第一次 T_fail = ' + String(first.failTimeMs) + ' ms' })
  expect(errors).toEqual([])
})

test('帧未用完（夹具 B，帧延到 7050 ms）：血量早已见底，指示器仍要等帧用完才出现，T_fail ≥ 7050 ms', async ({ page }) => {
  test.setTimeout(90_000) // 播种 + 最长约 11 s 的采样，默认 30 s 不够
  const errors = collectPageErrors(page)
  await openSeededWatch(page, 271004, 'b', FRAMES.B)
  await page.waitForFunction(
    () => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs() >= 6900,
    undefined,
    { timeout: 30_000 },
  )
  // 前提：6.9 s 时血量已经见底，但还没有判负——门是唯一拦住失败的东西。拔线 1 下这里会先判负。
  const pre = await page.evaluate(() =>
    (window as unknown as { __owGameplayRuleset: () => { getScoreState: () => { health: number; hasFailed: boolean } } })
      .__owGameplayRuleset()
      .getScoreState(),
  )
  expect(pre.health, '6.9 s 时血量已经见底（否则门没有被考验）').toBeLessThanOrEqual(0)
  expect(pre.hasFailed, '门在 7050 ms 之前拦住了失败').toBe(false)
  expect((await readFailState(page)).visible).toBe(false)

  await waitForVisible(page)
  const s = await readFailState(page)
  expect(s.failTimeMs!, '失败时刻不早于最后一帧（7050 ms）').toBeGreaterThanOrEqual(LAST_FRAME_B_MS)
  test.info().annotations.push({ type: 'reading', description: '夹具 B：T_fail = ' + String(s.failTimeMs) + ' ms（帧用完 ' + String(LAST_FRAME_B_MS) + ' ms）' })
  expect(errors).toEqual([])
})

test('「前往结算」：指示器出现后点它，直接进结算，结算评级为 F（不经过结算延迟）', async ({ page }) => {
  test.setTimeout(90_000) // 播种 + 最长约 11 s 的采样，默认 30 s 不够
  const errors = collectPageErrors(page)
  await openSeededWatch(page, 271005, 'd', FRAMES.A)
  await waitForVisible(page)
  await page.getByTestId('replay-fail-goto-results').click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('results-rank')).toHaveText('F')
  expect(errors).toEqual([])
})

test('回放失败后游戏时钟按墙钟指数衰减：墙钟 1 s、3 s 后前进约 632 ms、950 ms（r = 1）', async ({ page }) => {
  test.setTimeout(90_000) // 播种 + 最长约 11 s 的采样，默认 30 s 不够
  const errors = collectPageErrors(page)
  await openSeededWatch(page, 271006, 'e', FRAMES.A)
  // 采样要覆盖「失败发生（约 6 s）」以及它之后 3 s 以上。
  const samples = await sampleFailClock(page, 11_000)
  const w0 = firstWallWhere(samples, (s) => s.visible)
  const g0 = trackAt(samples, w0)
  const adv1 = trackAt(samples, w0 + 1000) - g0
  const adv3 = trackAt(samples, w0 + 3000) - g0
  // 拔线 5：墙钟线性（500 ms / 500 ms）或 拔线 6：忽略斜坡（1000 ms / 3000 ms）都在这里红。
  expect(Math.abs(adv1 - EXP_1S_MS), `墙钟 1 s 前进 ${adv1.toFixed(1)} ms，应约 ${EXP_1S_MS.toFixed(1)} ms`).toBeLessThan(60)
  expect(Math.abs(adv3 - EXP_3S_MS), `墙钟 3 s 前进 ${adv3.toFixed(1)} ms，应约 ${EXP_3S_MS.toFixed(1)} ms`).toBeLessThan(60)
  const gaps = samples.slice(1).map((x, i) => x.w - samples[i]!.w).sort((a, b) => a - b)
  const frameMs = gaps[Math.floor(gaps.length / 2)] ?? Number.NaN
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'no webgl2'
  })
  test.info().annotations.push({
    type: 'reading',
    description: `墙钟 1 s 前进 ${adv1.toFixed(1)} ms（预期 ${EXP_1S_MS.toFixed(1)}）；墙钟 3 s 前进 ${adv3.toFixed(1)} ms（预期 ${EXP_3S_MS.toFixed(1)}）；rAF 中位帧间隔 ${frameMs.toFixed(2)} ms（${samples.length} 帧）；容差 60 ms ≈ ${(60 / frameMs).toFixed(2)} 帧；GPU：${gpu}`,
  })
  expect(errors).toEqual([])
})
