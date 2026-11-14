// 16c 号票 S4b：跳过前奏的端到端夹具与读数。夹具自造、纯 ASCII：静音 8 kHz 单声道音轨、两个物件（第二个晚 6000 ms，整个读数窗口里不会结算）、
// 可选的 `.osb`（精灵 / 采样）。**不 import 产品模块**：期望值在 spec 里手算，夹具与被测物不共用代码（同 `16c-gameplay-start-time.spec.ts` 的约定）。
// 进游玩只经 `navigation.ts` 的 `gotoSongSelect`，起播捕获用 `trackTime.ts`。
//
// 钩子（`Gameplay.svelte` 无条件暴露、卸载时 delete）：
//   · `window.__owSkipOverlay()`：跳过按钮的读数（见 `SkipReading`）；没有实例（加载中、重开途中）时为 null。
//   · `window.__owSkipCount`：数值，等价于读数里的 `skipCount`；没有实例时为 0。
//   · `window.__owGameplayStartTimeMs`（S2）：本局 `clock.play` 的起播值。
//   · `window.__owStoryboardSamplePlayingCount()` / `__owStoryboardSampleStoppedCount()`：正在响的故事板采样数 / 累计被跳过停掉的个数。

import { expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { buildSolidColorPng } from './pngTools'
import { gotoSongSelect } from './navigation'
import { installTrackTimeCapture, rawTrackTimeMsFromAnchors, type TrackTimeCapture } from './trackTime'
import { waitForGameplayPlaying, waitForNextRenderFrame } from './gameplayReady'
import { parkPointerOffLoaderColumn } from './loaderPointer'

export const SKIP_TRACK_SAMPLE_RATE_HZ = 8000
/** 第二个物件比第一个晚多久：读数窗口内这一局不会结算（结算会卸载游玩屏、清掉钩子）。 */
export const SKIP_SECOND_OBJECT_GAP_MS = 6000

/** 一份夹具：osu! 模式，两个圆圈。 */
export interface SkipFixtureSpec {
  readonly name: string
  readonly setId: number
  /** 第一个物件的时刻 S（谱面时间，ms）。 */
  readonly firstObjectMs: number
  /** 缺省 9（`preempt = 600`，低于官方 `GameplayStartTime` 的 2000 提前量下限，所以 `gst = S − 2000`）。 */
  readonly approachRate?: number
  /** `.osb` 的 `[Events]` 正文；缺省不带 `.osb`。 */
  readonly osbEvents?: string
  /** 夹具里的故事板采样文件：文件名 → 时长（ms）的静音 WAV。 */
  readonly sampleWavs?: Readonly<Record<string, number>>
}

/** 单声道 16 位、`SKIP_TRACK_SAMPLE_RATE_HZ` 的静音 WAV（44 字节头 + 全 0 的数据）。自己写，不借产品里的编码器。 */
export function silentWav(durationMs: number): Uint8Array {
  const dataBytes = Math.round((SKIP_TRACK_SAMPLE_RATE_HZ * durationMs) / 1000) * 2
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true) // fmt 块长度
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // 单声道
  view.setUint32(24, SKIP_TRACK_SAMPLE_RATE_HZ, true)
  view.setUint32(28, SKIP_TRACK_SAMPLE_RATE_HZ * 2, true) // 字节率
  view.setUint16(32, 2, true) // 块对齐
  view.setUint16(34, 16, true) // 位深
  ascii(36, 'data')
  view.setUint32(40, dataBytes, true)
  return bytes
}

export function buildSkipIntroOsz(spec: SkipFixtureSpec): Buffer {
  const secondObjectMs = spec.firstObjectMs + SKIP_SECOND_OBJECT_GAP_MS
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,500,4,1,0,100,1,0

[Metadata]
Title:16c skip intro ${spec.setId}
TitleUnicode:16c skip intro ${spec.setId}
Artist:16c-agent
ArtistUnicode:16c-agent
Creator:16c-agent
Version:skip
Tags:
BeatmapID:0
BeatmapSetID:${spec.setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:${spec.approachRate ?? 9}
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,${spec.firstObjectMs},5,0,0:0:0:0:
256,192,${secondObjectMs},1,0,0:0:0:0:
`
  const files: Record<string, Uint8Array> = {
    'fixture.osu': new TextEncoder().encode(osuText),
    // 音轨比最后一个物件再长 8 秒；起播在负时间时音轨从 0 开始，长度不受影响。
    'audio.wav': silentWav(secondObjectMs + 8000),
  }
  if (spec.osbEvents !== undefined) {
    // 48t：官方只读文件名等于「艺术家 - 标题 (谱师).osb」的独立故事板（`WorkingBeatmapCache.cs:306-312`、`:354-361`），文件名照上面 [Metadata] 手写。
    files[`16c-agent - 16c skip intro ${spec.setId} (16c-agent).osb`] = new TextEncoder().encode(`osu file format v14\n\n[Events]\n${spec.osbEvents}\n`)
    files['sb-neg.png'] = buildSolidColorPng(4, 4, [255, 0, 0, 255])
  }
  for (const [name, durationMs] of Object.entries(spec.sampleWavs ?? {})) files[name] = silentWav(durationMs)
  return Buffer.from(zipSync(files))
}

/** 跳过按钮的读数：模型快照（`skipOverlayModel.ts` 的 `SkipOverlaySnapshot`）加宿主补的三项。 */
export interface SkipReading {
  kind: 'intro' | 'outro'
  expired: boolean
  startTimeMs: number
  fadeOutBeginTimeMs: number
  displayTimeMs: number
  progress: number
  inSkipPeriod: boolean
  fadeState: 'visible' | 'hidden'
  fadeAlpha: number
  buttonState: 'visible' | 'hidden'
  buttonAlpha: number
  barWidth: number
  scale: number
  hoverMix: number
  flashMix: number
  backgroundAlpha: number
  chevronSpacing: number
  skipCount: number
  buttonHovered: boolean
  buttonPressed: boolean
  /** 时钟此刻的读数（`AudioClock.getCurrentTimeMs()`；暂停中是定格值）。 */
  clockTimeMs: number | null
  playState: string
}

interface SkipHooksWindow {
  __owSkipOverlay?: () => SkipReading | null
  __owSkipCount?: number
  __owGameplayStartTimeMs?: number
}

export async function readSkipOverlay(page: Page): Promise<SkipReading | null> {
  return page.evaluate(() => (window as unknown as SkipHooksWindow).__owSkipOverlay?.() ?? null)
}

export async function readSkipCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as SkipHooksWindow).__owSkipCount ?? -1)
}

export async function readRunStartTimeMs(page: Page): Promise<number | null> {
  return page.evaluate(() => (window as unknown as SkipHooksWindow).__owGameplayStartTimeMs ?? null)
}

/** 谱面时间（`trackTime.ts` 的捕获还原值，判定视角）。 */
export async function readTrackTimeMs(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs())
}

/** 等到读数里的谱面时间（捕获还原值）不小于 `ms`；返回读到的值。 */
export async function waitTrackTimeAtLeast(page: Page, ms: number, timeoutMs = 15000): Promise<number> {
  let last = Number.NaN
  await expect
    .poll(async () => (last = await readTrackTimeMs(page)), { timeout: timeoutMs, message: `谱面时间应走到 ${ms} ms` })
    .toBeGreaterThanOrEqual(ms)
  return last
}

/**
 * 最近一次主音轨 `start()` 所落的谱面时间（毫秒）——跳过之后的**落点**读数，直接来自送给音频线程的参数，不经过产品里任何一个「落点」变量。
 * 还原式同 `16c-gameplay-start-time.spec.ts`：立即起播（`trackOffsetMs > 0`）时 `offset` 就是 `AudioClock` 的 raw，在锚点 `whenSec` 求值；延迟起播（raw ≤ 0，
 * 真正的负值编码在 `whenSec` 里）在拦截器读 `currentTime` 的那一刻求值；再减 `outputLatency`。
 * 误差来源只有 `outputLatency` 是个会抖的估计值（拦截器读的与 `AudioClock` 读的可以差一个步长，S3 实测 0.048 vs 0.056 s，范围 0.040–0.072 s）与延迟起播时
 * 两次读 `currentTime` 之间的主线程停顿（S3 实测 0.7 与 11.6 ms）。容差见 `LANDING_TOLERANCE_MS`。
 */
export async function readLandingMs(page: Page): Promise<number> {
  const capture = await page.evaluate(() => (window as unknown as { __owTrackTimeCapture?: TrackTimeCapture }).__owTrackTimeCapture ?? null)
  expect(capture, '主音轨的起播捕获应该已经就绪').not.toBeNull()
  const c = capture!
  const evalAtSec = c.trackOffsetMs > 0 ? c.whenSec : c.contextTimeAtStartSec
  const latencySec = c.outputLatencySec ?? c.baseLatencySec
  return rawTrackTimeMsFromAnchors(c.rateAnchors, evalAtSec) - latencySec * 1000
}

/**
 * 落点判定的容差（谱面时间 ms）。取 50：S3 在同一套还原式上读到的两项误差上界合计约 32 + 12 ms（见 `readLandingMs`），而被测行为之间落点的最小差是 1000 ms
 * （落点取 `gst` 而不是 `gst − 1000`），两段跳的两个落点差 9000 ms。**读数先于阈值**：第二段按落盘读数核对这个取值，不许为迁就读数而放宽。
 */
export const LANDING_TOLERANCE_MS = 50

/** 导入夹具、从真实入口进游玩，返回时 `data-play-state` 已是 `playing`。起播捕获与快进的过渡屏时钟都在 `gotoSongSelect` 之前装好。 */
export async function startSkipGameplay(page: Page, spec: SkipFixtureSpec): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkipFixture(page, spec)
  await startImportedSkipFixture(page)
}

export async function importSkipFixture(page: Page, spec: SkipFixtureSpec): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({
    name: `skip16c-${spec.setId}.osz`,
    mimeType: 'application/octet-stream',
    buffer: buildSkipIntroOsz(spec),
  })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

export async function startImportedSkipFixture(page: Page): Promise<void> {
  // 跨局边界：必须在点「开始」之前重置起播捕获（选歌页的试听音也是长 buffer，见 `trackTime.ts` 的 `__owResetTrackTimeCapture`）。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
}

/** 每帧采样一次跳过按钮读数（页内 rAF，测试自己装，不是产品钩子）：读「闪白、缩放有没有走过」这类几十毫秒的瞬态，Node 与浏览器之间往返赶不上。 */
export interface SkipFrameSample {
  readonly t: number
  readonly skipCount: number
  readonly flashMix: number
  readonly scale: number
  readonly hoverMix: number
  readonly buttonState: string
  readonly progress: number
  readonly barWidth: number
  readonly fadeAlpha: number
}

export async function installSkipFrameSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __skipFrameSamples?: SkipFrameSample[]
      __skipFrameSamplerStop?: boolean
      __owSkipOverlay?: () => SkipReading | null
    }
    w.__skipFrameSamples = []
    w.__skipFrameSamplerStop = false
    const tick = (): void => {
      if (w.__skipFrameSamplerStop) return
      const r = w.__owSkipOverlay?.()
      if (r) {
        w.__skipFrameSamples!.push({
          t: performance.now(),
          skipCount: r.skipCount,
          flashMix: r.flashMix,
          scale: r.scale,
          hoverMix: r.hoverMix,
          buttonState: r.buttonState,
          progress: r.progress,
          barWidth: r.barWidth,
          fadeAlpha: r.fadeAlpha,
        })
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

export async function readSkipFrameSamples(page: Page): Promise<SkipFrameSample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __skipFrameSamples?: SkipFrameSample[]; __skipFrameSamplerStop?: boolean }
    w.__skipFrameSamplerStop = true
    return w.__skipFrameSamples ?? []
  })
}

// ---------------------------------------------------------------------------
// 16c S4b 修复轮：等跳过带子走完（读像素之前调用）。
// 跳过按钮是一条整宽的带子（中心在视口 70% 高度，高 100 px），可用期内带子上叠一层黑底（官方 `SkipOverlay`）。在可用期内截图读像素的
// spec（36c 用例 12、39c）读点可能正好落在带子里，读到的是压暗或别的颜色，而不是被测的背景与皮肤几何，所以读像素之前要等带子不再盖住画面。
// 三个判据都取自按钮读数（`SkipReading`，字段来自 `skipOverlayModel.ts` 的 `SkipOverlaySnapshot`），任一满足即结束：
//   · 读数为 null：这一刻没有跳过按钮实例，画面上没有带子；
//   · `expired`：这一局的按钮在创建时已经过了可用期，从来不显示。过期实例的 `inSkipPeriod` 恒为假、`buttonAlpha` 恒为 0，下一条本来也满足，写出来是为了读的人一眼看懂；
//   · `inSkipPeriod` 为假且 `buttonAlpha` 为 0：可用期已经结束、按钮淡出完毕（带子的不透明度是 buttonAlpha × fadeAlpha，此时为 0）。
//     两个条件缺一不可：只看 `buttonAlpha` 为 0 不够，实例刚创建、第一次 `step` 之前按钮还没开始淡入，它也是 0，而那时带子正在可用期内。
// 不用固定的等待时间：可用期的长短由谱面第一个物件的时刻决定。满足后再等一帧，让合成器交出的是带子已经消失之后的那一帧。
// ---------------------------------------------------------------------------

/**
 * 等跳过带子走完（判据见上方注释），返回最后一次读数（可能是 null）。超时抛错，错误里写出最后一次读数。
 */
export async function waitForSkipOverlayClear(page: Page, timeoutMs = 15000): Promise<SkipReading | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const reading = await readSkipOverlay(page)
    if (reading === null || reading.expired || (!reading.inSkipPeriod && reading.buttonAlpha === 0)) {
      await waitForNextRenderFrame(page)
      return reading
    }
    if (Date.now() >= deadline) {
      throw new Error(`waitForSkipOverlayClear：${timeoutMs} ms 内跳过带子没有走完，最后一次读数：${JSON.stringify(reading)}`)
    }
    await page.waitForTimeout(50)
  }
}
