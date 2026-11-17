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
import { lowpassSweepCapHz } from '../src/audio/trackFilters.ts'
import { FAIL_FILTER_CUTOFF_HZ, REPLAY_LOWPASS_TOLERANCE_HZ, REPLAY_SWEEP_DURATION_MS } from '../src/screens/gameplayFailSequence.ts'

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

function buildOsu(setId: number, label: string, stackLeniency = 0.7, count = COUNT): string {
  const lines: string[] = []
  for (let i = 0; i < count; i++) lines.push(`256,192,${FIRST_MS + i * SPACING_MS},1,0,0:0:0:0:`)
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: ${stackLeniency}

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

function buildOsz(setId: number, label: string, stackLeniency = 0.7, count = COUNT): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: AUDIO_MS, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [`${label}.osu`]: new TextEncoder().encode(buildOsu(setId, label, stackLeniency, count)), 'audio.wav': wavBytes }))
}

async function importFixture(page: Page, setId: number, label: string, stackLeniency = 0.7, count = COUNT): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({
    name: `${label}.osz`,
    mimeType: 'application/octet-stream',
    buffer: buildOsz(setId, label, stackLeniency, count),
  })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

/**
 * 播种一条判负的成绩与它的回放。形状与 `src/scores/scoreStore.ts` 一致；md5、标题、艺术家、难度名从导入后的库元数据读
 *（与 `seedReplayScore` 同一写法）。`rank: -1` 即 `ScoreRank.F`（展示层会按同一份帧与 mods 重算，这里只是占位）。
 */
async function seedFailedReplay(page: Page, frames: readonly FrameAction[], mods: readonly string[] = []): Promise<void> {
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
    async ({ meta, frames, mods }) => {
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
        mods: [...mods],
        totalScore: 1000,
        playedAt: Date.parse('2026-02-01'),
      }
      await putKv(recordsDb, 'records', record.id, record)
      await putKv(replaysDb, 'replays', record.id, { formatVersion: 1, mode: 'osu', mods: [...mods], frames })
    },
    { meta, frames, mods },
  )
}

/** 导入夹具、播种回放、重载选歌页，再从排行榜打开这条回放，等它进入播放。 */
async function openSeededWatch(page: Page, setId: number, label: string, frames: readonly FrameAction[], mods: readonly string[] = [], stackLeniency = 0.7, count = COUNT): Promise<void> {
  await gotoSongSelect(page)
  await importFixture(page, setId, label, stackLeniency, count)
  await seedFailedReplay(page, frames, mods)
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

// m 的衰减率 k（09b 门禁修复订正）：D352 之后读数 R = track − T·r(t)，T = 输出延迟 + 用户偏移（真实毫秒），r(t) 含扫频乘数
// （`AudioClock.ts` 文件头；官方 `OffsetCorrectionClock.cs:39-43` 的 Offset × Rate）。官方两条补间都读这个 R（`ReplayFailIndicator.cs:48`、
// `:137`、`:140`）：m = 1 − (R − T_fail)/D 代回得 m′ = −k·m，k = r·D/(D − T·r)（每秒）。T = 0 时 k = r，即 27 票面「m(t) = m₀·e^(−r·t/1000)」；
// 订正前本条按 k = r 断言对数斜率、算容差里的斜率，T 由页面钩子 `__owGameplayClockOffsets` 读。
// 47n：逐点容差里斜率要乘的渲染量子数 K。原先 K = 1（只留了「读数本身对不齐」这一个量子），仓库里留存的通过记录最坏比值长期在 0.89–0.93，
// 音频线程再偏一个量子就越线（间歇红：本机 ×6 红 1，远端回归红过）。K 由 Chromium 的 AudioParam 实现推出来，三个效应各至多一个量子，所以 K = 3
// （源码是 Chromium 149.0.7827.55，`third_party/blink/renderer/modules/webaudio/audio_param_handler.cc`；行号按这个 tag 核过）：
//   ① 读数晚一个量子。探针在主线程读 `AudioParam.value`，走 `AudioParamHandler::Value()`（:299-313）：不在音频线程时只返回 `IntrinsicValue()`，
//      也就是音频线程渲染完上一个量子时存下的值（`SetValue`，:315-318；a-rate 的低通在 `CalculateTimelineValues` :412-425 里存，k-rate 的播放速率在
//      `CalculateFinalValues` :346-358 里存）。探针一次调用先读低通、再读播放速率，两次读取之间音频线程若渲染了一个量子，两个读数就差一个量子。
//   ② 锁冲突沿用一个量子。产品每帧 `cancelScheduledValues` + 128 次 `linearRampToValueAtTime`、音高 `cancelScheduledValues` + `setValueAtTime` + `setTargetAtTime`，
//      每次调用各取一次时间线的 `events_lock_`；音频线程只能 `AutoTryLock`，拿不到时把这个量子的值整段填成 `default_value`（`ValuesForFrameRange`
//      :1279-1284；k-rate 的 `ValueForContextTime` :1250-1254 同样返回 `default_value`），而调用方传进去的 `default_value` 就是 `IntrinsicValue()`（:347、:422），
//      即上一个量子的值：这个量子沿用旧值，晚一个量子。（72：低通不再每帧重排，只在扫频起点与中途改速率时与音高一起排一次，这一条里低通那一半的每帧锁竞争没有了。）
//   ③ setTargetAtTime（音高）晚起一个量子。起点已经落在过去的新事件，下一次渲染时由 `ValuesForFrameRangeImpl`（:1322-1324）调
//      `ClampNewEventsToCurrentTime`（:1567-1584）把时间挪到当前量子起点（`event->SetTime(current_time)`），指数衰减从那个量子起算，不按原起点补算。
// 三个效应各自至多一个量子，叠加 K ≤ 3。读数的最坏偏差在 annotation（`worst-quanta`）里按「相当于几个量子」逐次记下：
//   worstQuanta = max((|低通 − 期望| − REPLAY_LOWPASS_TOLERANCE_HZ) / (斜率 × 一个量子))，≤ K 即通过。
// 硬上限：K 不再放宽。重复跑时若出现超过 K 个量子的读数，不要改 K，把断言消息里附的前后序列（ctx 时刻、低通、播放速率、基准速率）交回，另开 needs-triage 票。
//
// 72：47n 的超限现场（低通超前音高 11–35 ms，个别 505 ms，持续整段扫频）不属于上面三个效应，也不是低通与音高的锚点不同。本机 30 次诊断运行（逐次记下音高的
// setValueAtTime 起点 m₀ 与低通相对音高的时间差 Δ）里，Δ 在每次运行内是一个常数，且恰好等于 τ·ln(1/m₀)：音高的 `setTargetAtTime` 是从旧值 1.0 而不是从 m₀ 起算的
// （m₀ = 0.9877、0.9662、0.5884 对应 Δ − 一个量子 = 11.66、32.46、504.8 ms）。k-rate 的 `playbackRate` 上，「同一时刻的 setValueAtTime + setTargetAtTime」偶发丢掉起点值；
// 微基准 13 / 310 次，换成「setValueAtTime + exponentialRampToValueAtTime」0 / 310 次（`AudioClock.scheduleGameDecay`，证据 `.scratch/.../c-play3/72/`）。
// 低通是 a-rate，同样一对写法在微基准里 0 / 160 次，所以低通仍是 `setValueAtTime` + `setTargetAtTime`，起点与音高同一个锚点（`scheduleReplayLowpass`）。
const REPLAY_LOWPASS_QUANTA = 3

test('低通与音轨频率按墙钟排程（27 验收 2、U5/U7）：同一次调用读低通与播放速率，截止频率逐点等于 300 + (S − 300)·m³（= OutCubic(1 − m)），容差 = K（= 3）个渲染量子的斜率 + REPLAY_LOWPASS_TOLERANCE_HZ；m 的对数斜率 = −k，k = r·D/(D − T·r)（D352）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openSeededWatch(page, 271007, 'f', FRAMES.A)
  await waitForVisible(page)
  const samples = await page.evaluate(async () => {
    const w = window as unknown as {
      __owReplayFailAudioProbe: () => Record<string, number | null>
      __owReplayFailAudioCtx: () => AudioContext
    }
    const sampleRate = w.__owReplayFailAudioCtx().sampleRate
    const out: Array<Record<string, number | null>> = []
    const t0 = performance.now()
    while (performance.now() - t0 < 3000) {
      out.push({ ...w.__owReplayFailAudioProbe(), sampleRate })
      await new Promise((r) => setTimeout(r, 4))
    }
    return out
  })
  const offsets = await page.evaluate(
    () => (window as unknown as { __owGameplayClockOffsets?: () => { totalOffsetMs: number } | null }).__owGameplayClockOffsets?.() ?? null,
  )
  expect(offsets, '游玩屏应该暴露时钟偏移钩子').not.toBeNull()
  const totalOffsetMs = offsets!.totalOffsetMs
  const decayPerSec = (r: number): number => (r * REPLAY_SWEEP_DURATION_MS) / (REPLAY_SWEEP_DURATION_MS - totalOffsetMs * r)
  const swept = samples.filter((s) => s.playbackRate !== null && s.baseRate !== null && (s.baseRate as number) > 0 && s.lowpassHz !== null)
  expect(swept.length, '采样里要有扫频期间的读数').toBeGreaterThan(100)
  const quantum = 128 / (swept[0]!.sampleRate as number) // 一个渲染量子（128 帧）的秒数
  let worstRatio = 0
  let worstQuanta = 0
  let worstIndex = -1
  const quantaList: number[] = []
  let maxRes = 0
  let maxTol = 0
  for (const [i, s] of swept.entries()) {
    const S = s.lowpassStartHz as number
    const r = s.baseRate as number
    const m = (s.playbackRate as number) / r
    // 103：写进参数的值是 min(0.45 × sampleRate, 模型)（63 的扫频夹值，`lowpassSweepCapHz`）；模型起点 S（≈ 22049）高于夹值的那一段参数停在 19845，不再跟 22049 走。
    const expected = Math.min(lowpassSweepCapHz(s.sampleRate as number), FAIL_FILTER_CUTOFF_HZ + (S - FAIL_FILTER_CUTOFF_HZ) * m ** 3)
    // 斜率：d/dt [300 + (S − 300)·m³]，m' = −k·m（每秒，k 见本条上方），即 3·k·(S − 300)·m³ Hz/s。
    const slope = Math.abs(3 * decayPerSec(r) * (S - FAIL_FILTER_CUTOFF_HZ) * m ** 3)
    const tol = slope * quantum * REPLAY_LOWPASS_QUANTA + REPLAY_LOWPASS_TOLERANCE_HZ
    const res = Math.abs((s.lowpassHz as number) - expected)
    // 「相当于几个量子」：扣掉分段线性插值的 2 Hz 之后，剩下的偏差等于斜率 × 几个量子（斜率为 0 而仍有偏差时记无穷大）。
    const over = Math.max(0, res - REPLAY_LOWPASS_TOLERANCE_HZ)
    const quanta = over === 0 ? 0 : slope > 0 ? over / (slope * quantum) : Number.POSITIVE_INFINITY
    quantaList.push(quanta)
    if (res / tol > worstRatio) worstIndex = i
    worstRatio = Math.max(worstRatio, res / tol)
    worstQuanta = Math.max(worstQuanta, quanta)
    maxRes = Math.max(maxRes, res)
    maxTol = Math.max(maxTol, tol)
  }
  // 超过 K 个量子时交回现场：最坏读数前后各 3 个样本（ctx 时刻、低通、播放速率、基准速率）。
  const surrounding =
    worstIndex < 0
      ? ''
      : swept
          .slice(Math.max(0, worstIndex - 3), worstIndex + 4)
          .map((s, j) => `${j + Math.max(0, worstIndex - 3) === worstIndex ? '>' : ' '} ctx=${(s.ctxTimeSec as number).toFixed(5)} s lowpass=${(s.lowpassHz as number).toFixed(2)} Hz rate=${(s.playbackRate as number).toFixed(5)} base=${String(s.baseRate)}`)
          .join('\n')
  // 对数斜率：m 的衰减率（中段 0.15 < m < 0.95 的最小二乘斜率，ctx 秒为自变量）。
  const mid = swept.filter((s) => { const m = (s.playbackRate as number) / (s.baseRate as number); return m > 0.15 && m < 0.95 })
  const xs = mid.map((s) => s.ctxTimeSec as number)
  const ys = mid.map((s) => Math.log((s.playbackRate as number) / (s.baseRate as number)))
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ys.reduce((a, b) => a + b, 0) / ys.length
  const slopeLog = xs.reduce((a, x, i) => a + (x - mx) * (ys[i]! - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0)
  const baseRate = swept[0]!.baseRate as number
  const k = decayPerSec(baseRate)
  const last = swept.at(-1)!
  const mEnd = (last.playbackRate as number) / (last.baseRate as number)
  test.info().annotations.push({
    type: 'reading',
    description: `低通：${swept.length} 个扫频读数；最大偏差 ${maxRes.toFixed(2)} Hz，最大容差 ${maxTol.toFixed(2)} Hz（= 斜率 × ${REPLAY_LOWPASS_QUANTA} 个渲染量子（一个 ${(quantum * 1000).toFixed(3)} ms）+ ${REPLAY_LOWPASS_TOLERANCE_HZ} Hz）；最坏比值 ${worstRatio.toFixed(3)}（对 K = ${REPLAY_LOWPASS_QUANTA}）；最坏偏差相当于 ${worstQuanta.toFixed(3)} 个量子；音轨对数斜率 ${slopeLog.toFixed(4)} /s（基准速率 ${baseRate}，T = ${totalOffsetMs} ms，k = ${k.toFixed(4)} /s）；末读数 m = ${mEnd.toFixed(4)}，低通 ${(last.lowpassHz as number).toFixed(2)} Hz`,
  })
  // 机器可读的一份：每次运行的最坏偏差折合成几个量子（`--repeat-each` 时逐次读 JSON 的 annotations）。
  test.info().annotations.push({ type: 'worst-quanta', description: worstQuanta.toFixed(4) })
  // 诊断（不进断言）：最坏读数在第几个样本、前后 AudioContext 时刻的台阶（音频线程按设备回调成批渲染，ctx 时刻一次跳几个量子），以及超过 1 / 2 个量子的样本数。
  const ctxStepMs = (i: number): string => {
    const at = (j: number): number => swept[j]!.ctxTimeSec as number
    let before = i
    while (before > 0 && at(before) === at(i)) before--
    let after = i
    while (after < swept.length - 1 && at(after) === at(i)) after++
    return `${before < i ? ((at(i) - at(before)) * 1000).toFixed(2) : 'n/a'}/${after > i ? ((at(after) - at(i)) * 1000).toFixed(2) : 'n/a'}`
  }
  test.info().annotations.push({
    type: 'worst-at',
    description: `index=${worstIndex}/${swept.length}；ctx 台阶（前/后，ms）=${worstIndex < 0 ? 'n/a' : ctxStepMs(worstIndex)}；第一个样本 ${quantaList[0]?.toFixed(3)} 个量子；> 1 个量子的样本 ${quantaList.filter((q) => q > 1).length}，> 2 个 ${quantaList.filter((q) => q > 2).length}，> ${REPLAY_LOWPASS_QUANTA} 个 ${quantaList.filter((q) => q > REPLAY_LOWPASS_QUANTA).length}`,
  })
  expect(worstRatio, `每个读数都在容差之内（最坏比值 ≤ 1；最坏偏差相当于 ${worstQuanta.toFixed(3)} 个量子，上限 K = ${REPLAY_LOWPASS_QUANTA}，不再放宽——超出就把下面的序列交回另开票）\n${surrounding}`).toBeLessThanOrEqual(1)
  expect(Math.abs(slopeLog + k), `音轨对数斜率 ${slopeLog.toFixed(4)} 应约为 −k = ${(-k).toFixed(4)}（基准速率 ${baseRate}，T = ${totalOffsetMs} ms）`).toBeLessThan(0.02 * k)
  expect(mEnd, '音轨频率被拉向 0').toBeLessThan(0.1)
  expect(errors).toEqual([])
})

// 验收 3（21d 订正，leader 2026-10-27 裁定第 5 条）：闩锁之后的判定不再改分数、连击、判定计数；血量只按谱面时间下降。
// 夹具用 AC：本仓里 SD 没有失败逻辑（src/scoring/scoreMultiplier.ts 第 12 行注释：平表 mod 不注册 acronym），
// AC 是唯一会在血量仍大于 0 时判负的失败条件（src/mods/accuracyChallenge.ts：默认 0.9，maximumAchievable）。
// 夹具 25 个圆（圆 i 在 1000 + 200·i ms，不叠盘：StackLeniency 0，否则圆会被错开，按压落不到圆上）：
//   打中圆 0–18；漏掉圆 19、20、21；圆 22、23、24 不打（失败之后的漏判，用来看闩锁）。
//   可达准确率：漏 2 个为 (25 − 2) / 25 = 0.92，漏 3 个为 0.88 < 0.9，所以第 3 个漏判（圆 21，处理于 5349.5 ms）时 AC 失败。
//   按压帧在 4650 ms 结束，早于失败，失败门不推迟它。
const AC_HIT_COUNT = 19
const AC_COUNT = 25
const AC_FAIL_MS = 5349.5
/** 失败之后读到的谱面时刻：圆 24 的漏判（5949.5 ms）之后 150 ms。 */
const AC_LATER_MS = 6100

/** 与 `pressFrames` 不同：按下与松开的写法和自动挡一致（src/replay/autoplay/osu.ts:56、66），`{ kind, x, y, timeMs }`。 */
function acPressFrames(atMs: number): FrameAction[] {
  return [
    { timeMs: atMs, action: { kind: 'down', x: 256, y: 192, timeMs: atMs } },
    { timeMs: atMs + RELEASE_OFFSET_MS, action: { kind: 'up', x: 256, y: 192, timeMs: atMs + RELEASE_OFFSET_MS } },
  ]
}
const AC_FRAMES: FrameAction[] = Array.from({ length: AC_HIT_COUNT }, (_, i) => acPressFrames(FIRST_MS + i * SPACING_MS)).flat()

interface AcReading {
  t: number
  hasFailed: boolean
  failTimeMs: number | null
  health: number | null
  drainRate: number | null
  drainStartMs: number | null
  gameplayEndMs: number | null
  totalScore: number | null
  combo: number | null
  highestCombo: number | null
  counts: Record<string, number>
}

/**
 * 读一次状态（页面内执行）。`waitForFailure` 为真时在 rAF 里等到 `hasFailed` 变真再读：失败那一帧就读，不经过 Playwright 的往返。
 * 往返期间谱面会继续走（mut 副本里实测一次读到了失败之后 1.4 s 的状态，见 .tmp/27-2/evidence/mut-u3-27-2.json），
 * 那样「失败那一刻」的读数里已经包含失败之后的判定，前后比较就会空过。谱面时刻、血量与掉血率、计分与计数在同一次读取里一起读。
 */
function acRead(waitForFailure: boolean): Promise<AcReading> {
  return new Promise((resolve) => {
    const w = window as unknown as {
      __owGameplayTrackTimeMs: () => number
      __owGameplayRuleset: () => {
        healthProcessor?: { hasFailed: boolean; failTimeMs: number | null; health: number; drainRate: number; drainStartTimeMs: number; gameplayEndTime?: number }
        scoreProcessor?: { totalScore: number; combo: number; highestCombo: number; scoreResultCounts: Map<unknown, number> }
      } | null
    }
    const snap = (): AcReading => {
      const r = w.__owGameplayRuleset()
      const hp = r?.healthProcessor
      const sp = r?.scoreProcessor
      const counts: Record<string, number> = {}
      sp?.scoreResultCounts.forEach((v, k) => {
        counts[String(k)] = v
      })
      return {
        t: w.__owGameplayTrackTimeMs(),
        hasFailed: hp?.hasFailed === true,
        failTimeMs: hp?.failTimeMs ?? null,
        health: hp?.health ?? null,
        drainRate: hp?.drainRate ?? null,
        drainStartMs: hp?.drainStartTimeMs ?? null,
        gameplayEndMs: hp?.gameplayEndTime ?? null,
        totalScore: sp?.totalScore ?? null,
        combo: sp?.combo ?? null,
        highestCombo: sp?.highestCombo ?? null,
        counts,
      }
    }
    if (!waitForFailure) {
      resolve(snap())
      return
    }
    const t0 = performance.now()
    const tick = (): void => {
      const hp = w.__owGameplayRuleset()?.healthProcessor
      if (hp?.hasFailed === true || performance.now() - t0 > 60_000) resolve(snap())
      else requestAnimationFrame(tick)
    }
    tick()
  })
}

test('验收 3（21d 订正）：AC 失败（血量闩锁）：失败那一刻血量与分数都大于 0；之后分数、连击、判定计数不变，血量只按谱面时间下降', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openSeededWatch(page, 271008, 'ac', AC_FRAMES, ['AC'], 0, AC_COUNT)
  const atFail = await page.evaluate(acRead, true)
  expect(atFail.hasFailed, '等到了失败').toBe(true)
  const failT = atFail.failTimeMs ?? Number.NaN
  expect(atFail.t - failT, `读数的谱面时刻 ${atFail.t} 离失败时刻 ${failT} 太远（应在失败那一帧读）`).toBeLessThan(100)
  // 失败之后走到圆 24 的漏判之后：圆 22–24 的漏判照常到达，闩锁应当把它们挡在计分与计数之外。
  let later = await page.evaluate(acRead, false)
  const deadline = Date.now() + 60_000
  while (later.t < AC_LATER_MS && Date.now() < deadline) {
    await page.waitForTimeout(50)
    later = await page.evaluate(acRead, false)
  }
  const drainPerMs = atFail.drainRate ?? Number.NaN
  // 掉血只在 [drainStartTimeMs, gameplayEndTime] 里结算（healthProcessor.ts:311 的两端钳位，官方 DrainingHealthProcessor 同款）：
  // 圆 24 之后不掉血，所以 Δg 先夹到这个区间。gameplayEndTime 是私有字段，这里读的是运行时的属性。
  const clampDrain = (t: number): number => Math.min(Math.max(t, atFail.drainStartMs ?? Number.NaN), atFail.gameplayEndMs ?? Number.NaN)
  const dt = clampDrain(later.t) - clampDrain(atFail.t)
  const drop = (atFail.health ?? Number.NaN) - (later.health ?? Number.NaN)
  const expectedDrop = drainPerMs * dt
  // 容差依据：血量按 `drainRate × Δg` 逐帧结算，两次读数各自最多落后一帧，渲染帧不超过 40 ms（本机 RDP 下约 31 ms），
  // 所以容差 = 2 × 掉血率 × 40 ms。
  const tol = 2 * drainPerMs * 40
  test.info().annotations.push({
    type: 'reading',
    description: `失败时刻 ${failT.toFixed(1)} ms（预期 ${AC_FAIL_MS}），读数在 ${atFail.t.toFixed(1)} ms；失败那一刻：血量 ${atFail.health}、分数 ${atFail.totalScore}、连击 ${atFail.combo}、计数 ${JSON.stringify(atFail.counts)}；${later.t.toFixed(1)} ms 时：血量 ${later.health}、分数 ${later.totalScore}、连击 ${later.combo}、计数 ${JSON.stringify(later.counts)}；血量下降 ${drop.toFixed(5)}，掉血率 × Δg = ${expectedDrop.toFixed(5)}（夹到 [${atFail.drainStartMs}, ${atFail.gameplayEndMs}] 后的 Δg ${dt.toFixed(1)} ms），容差 ${tol.toFixed(5)}`,
  })
  expect(Math.abs(failT - AC_FAIL_MS), `失败时刻 ${failT} ms，应为圆 21 的漏判 ${AC_FAIL_MS} ms`).toBeLessThan(1)
  expect(atFail.health ?? 0, `失败那一刻血量 ${atFail.health}，应大于 0（AC 失败不靠血量）`).toBeGreaterThan(0)
  expect(atFail.totalScore ?? 0, `失败那一刻分数 ${atFail.totalScore}，应大于 0`).toBeGreaterThan(0)
  expect(later.totalScore, '失败之后分数变了').toBe(atFail.totalScore)
  expect(later.combo, '失败之后连击变了').toBe(atFail.combo)
  expect(later.highestCombo, '失败之后最高连击变了').toBe(atFail.highestCombo)
  expect(later.counts, '失败之后判定计数变了').toEqual(atFail.counts)
  expect(later.health ?? Number.NaN, '失败之后血量升了').toBeLessThanOrEqual(atFail.health ?? Number.NaN)
  expect(Math.abs(drop - expectedDrop), `血量下降 ${drop.toFixed(5)} 与掉血率 × Δg ${expectedDrop.toFixed(5)} 相差超过容差 ${tol.toFixed(5)}`).toBeLessThan(tol)
  expect(errors).toEqual([])
})
