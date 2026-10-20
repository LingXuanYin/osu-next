// 24f 号票：MU 节拍器在主线程停顿里不丢拍（开局 + 稳态）。
//
// 缺陷（`.scratch/rebuild/issues/24f-metronome-missed-beats.md`「诊断结论」）：`advanceMetronome` 对"既没被前瞻
// 排定、也不在 16ms 反应窗内"的新拍直接标记已处理、不发事件。开局的前瞻窗口没有历史、恒为 0，头几次调用
// 之间又会隔很久，于是夹在中间的那一拍永久丢失；稳态里前瞻窗口只有 2 帧宽，比它更长的停顿同样会丢。
// 修法（裁定）：前瞻窗口下限（`src/mods/metronome.ts` 的 `lookaheadFloorMs(rate)`，判据与数据见该文件头
// 「24f 号票」）+ 窗口内的拍在调用当场同步 `start(when)`（`SamplePlayer.playMetronomeClick`），
// 让这一拍在停顿开始之前就排进 Web Audio，准点与否交给音频线程。
//
// ## 怎么造停顿
//
// 不改产品代码，也不是"另起一个任务去忙等"：`installLoopStallProbe`（`tests/helpers/stallInjection.ts`）在
// 游玩主循环 `loop()` 内部、`advanceMutedMetronome()` 之后的渲染里忙等一次——这是开局第一帧渲染慢的真实形状
// （节拍器那一拍在 `loop()` 前半段排定，紧跟着的渲染占住主线程；`loop()` 里任何走 promise 续体的
// `start()` 都要等它返回之后的微任务检查点，被挡在停顿后面）。
//
// ## 怎么观测
//
// 和 24d 同一种观测：`installMetronomeStartCapture`（`tests/helpers/metronomeStartCapture.ts`，从 24d 原样抽出）
// 记下每一次节拍器 `AudioBufferSourceNode.start(when)` 的 `when` 和调用当时的 `ctx.currentTime`（`ctxAtCall`）。
// 一拍"准点排进了 Web Audio"= 存在一条 `when` 精确等于这一拍音频时刻的记录，且 `ctxAtCall < when`（排在它响之前），
// 且 `ctxAtCall` 不晚于忙等开始的那一刻（排定发生在停顿之前，不是停顿结束之后补的）。
//
// ## 几何（为什么这些数）
//
// 夹具：timing point 在 0、beatLength=500，第一个物件在 `FIRST_CIRCLE_MS` = `2000 - START_TO_BEAT0_MS`。夹具没有 AudioLeadIn、没有故事板，
// 起播时刻（官方 `findEarliestStartTime` 三项取最小，16c；规则表见 `16c-evidence/phase1-design.md` ①）只剩第一项 `min(0, GameplayStartTime)`，
// osu! 的 `GameplayStartTime` = `first - max(2000, preempt)`（AR9 的 preempt=600，取 2000），所以起播 = `first - 2000` = `-START_TO_BEAT0_MS`
// ——拍点 0 在起播后 `START_TO_BEAT0_MS` 处（听到的时间轴）。（16c 之前起播是 `min(0, first - preempt)`，`first` 取 `preempt - START_TO_BEAT0_MS`；
// 官方的 2000 下限取代 preempt 之后 `first` 随之改成 `2000 - START_TO_BEAT0_MS`，起播仍是 `-START_TO_BEAT0_MS`，下面的几何一字未变。）
// 第 1 次主循环调用在起播后 g1 处（本机 `--gpu` D3D11 实测 P50 1.9ms、
// 最大 14ms，n=48），其谱面时间读数是 `-START_TO_BEAT0_MS`（听到的时间在 outputLatency 过去之前不前进），之后忙等
// `START_STALL_MS`。丢拍（旧代码）⇔ 第 1 次调用时窗口为 0 且第 2 次调用时这一拍已经过去 ≥ 16ms：
//   第 2 次调用的谱面时间 ≈ `-START_TO_BEAT0_MS + START_STALL_MS + 一帧` ≥ 20。
// 新代码在第 1 次调用就要排定：`START_TO_BEAT0_MS` 必须在窗口（`lookaheadFloorMs(1) + outputLatency`）之内；
// 同时拍点 0 的到达时刻在第 1 次调用时必须还在未来：`START_TO_BEAT0_MS - outputLatency > g1`。本机 outputLatency
// 56-72ms，所以取 `START_TO_BEAT0_MS = lookaheadFloorMs(1) - 4`（= 下限内侧 4ms，到达时刻比第 1 次调用晚 40ms 以上）。
// 这些前提都用主循环自己记下的帧（`lastDeliveryKeyMs`）当场核对，不满足就明确失败，不会让用例在没有构造出
// 目标几何的情况下悄悄通过。
//
// 数值与公式同一出处：`lookaheadFloorMs` 从 `src/mods/metronome.ts` 导入，不在这里再抄一份数字。

import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture, type TrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { contextTimeAtRawTrackTime, installMetronomeStartCapture, type MetronomeStartRecord } from './helpers/metronomeStartCapture'
import {
  installLoopStallProbe,
  installSlowMetronomeDecode,
  readLoopStallProbe,
  readSlowMetronomeDecode,
  setSlowMetronomeDecode,
  type LoopStallProbeConfig,
} from './helpers/stallInjection'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { lookaheadFloorMs } from '../src/mods/metronome.ts'
import type { Page } from '@playwright/test'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { rawTrackTimeMsFromAnchors } from './helpers/trackTime.ts'

test.setTimeout(60000)

const BEAT_LENGTH_MS = 500
/** 官方 `GameplayStartTime` 的提前量下限：osu! 取 `max(2000, preempt)`（`DrawableOsuRuleset.cs:87`），AR9 的 preempt=600 < 2000，所以就是 2000。 */
const GAMEPLAY_START_LEAD_MS = 2000
/** 拍点 0 在起播之后多久（听到的时间轴，ms）。取 1.0x 下限内侧 4ms：第 1 次调用（无历史）时窗口 = 下限 + outputLatency，
 *  这一拍必须在窗口内；同时 > outputLatency + g1，到达时刻才还在未来（几何见头注释）。 */
const START_TO_BEAT0_MS = lookaheadFloorMs(1) - 4
/** 第一个物件的时刻：起播 = `first - GAMEPLAY_START_LEAD_MS`，要让起播恰为 `-START_TO_BEAT0_MS`（16c；原值 `600 - START_TO_BEAT0_MS` = 490）。 */
const FIRST_CIRCLE_MS = GAMEPLAY_START_LEAD_MS - START_TO_BEAT0_MS
/** 开局忙等时长（ms）。第 2 次调用的谱面时间 ≈ -START_TO_BEAT0_MS + 这个值 + 一帧，必须 ≥ 16 + 余量，旧代码才一定丢。 */
const START_STALL_MS = 150
/** 稳态用例：忙等时长。下一拍在「旧窗口接不住、新窗口（下限）接得住」的距离带里时忙等，忙等要长到这一拍
 *  在下一次调用时已经迟到 > 16ms（距离带上界 ≈ 下限 + outputLatency − 余量 ≈ 170ms，所以取 200）。 */
const MID_STALL_MS = 200
/** 稳态用例距离带的余量（ms）：高于旧窗口至少 LO，低于新窗口至少 HI。 */
const MID_LO_MARGIN_MS = 8
const MID_HI_MARGIN_MS = 8

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

/** 与 24d 的夹具同一份难度块；HP 排水设 0，整局不点击也不会在观测窗口内失败（失败会提前结束游玩、
 *  拆掉测试钩子，见 24d 头注释「教训」）。 */
function buildOsz(circles: CircleFixture[], fileName: string, durationMs: number): Buffer {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,${BEAT_LENGTH_MS},4,2,0,100,1,0

[Metadata]
Title:24f metronome start gap
TitleUnicode:24f metronome start gap
Artist:24f-agent
ArtistUnicode:24f-agent
Creator:24f-agent
Version:beatLength500
Tags:
BeatmapID:0
BeatmapSetID:824601

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 导入夹具、开 MU、从真实入口进入游玩（流程同 24d 的各条用例）。 */
interface SlowDecodeOpts {
  delayMs?: number
  failClick?: boolean
}

async function startMuGameplay(
  page: import('@playwright/test').Page,
  probe: LoopStallProbeConfig | null,
  firstCircleMs: number,
  slowDecode?: SlowDecodeOpts,
  extraModChip?: string,
): Promise<string[]> {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  if (probe) await installLoopStallProbe(page, probe)
  if (slowDecode) await installSlowMetronomeDecode(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = Array.from({ length: 10 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: firstCircleMs + i * 750,
  }))
  const osz = buildOsz(circles, 'gap24f.osu', 12000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'gap24f.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)
  if (extraModChip) {
    await openSongSelectMods(page)
    const extra = page.getByTestId(`mod-chip-${extraModChip}`)
    await extra.click()
    await expect(extra).toHaveClass(/active/)
  }

  // 跨局边界：必须在点「开始」之前重置起播捕获（见 trackTime.ts `__owResetTrackTimeCapture` 头注释）。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  // 变慢 / 失败只在点「开始」之前才打开，不影响选歌页自己的音效解码。
  if (slowDecode) await setSlowMetronomeDecode(page, slowDecode)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  return errors
}

async function readStarts(page: import('@playwright/test').Page): Promise<{ starts: MetronomeStartRecord[]; capture: TrackTimeCapture }> {
  const out = await page.evaluate(() => {
    const w = window as unknown as { __owMetronomeStartCalls?: MetronomeStartRecord[]; __owTrackTimeCapture?: TrackTimeCapture }
    return { starts: w.__owMetronomeStartCalls ?? [], capture: w.__owTrackTimeCapture ?? null }
  })
  expect(out.capture, '主音轨的起播捕获应该已经就绪').not.toBeNull()
  return { starts: out.starts, capture: out.capture! }
}

/** 一拍（谱面时刻 `boundaryMs`）对应的节拍器 `start()` 记录：`when` 与这一拍的音频时刻相差 < 1.5ms。 */
function recordsForBeat(starts: readonly MetronomeStartRecord[], capture: TrackTimeCapture, boundaryMs: number): MetronomeStartRecord[] {
  const expectedWhenSec = contextTimeAtRawTrackTime(capture, boundaryMs)
  return starts.filter((s) => Math.abs(s.whenSec - expectedWhenSec) < 0.0015)
}

function describeStarts(starts: readonly MetronomeStartRecord[], capture: TrackTimeCapture): string {
  return JSON.stringify(
    starts.map((s) => ({
      beatMs: Math.round((s.whenSec - contextTimeAtRawTrackTime(capture, 0)) * 1000),
      leadMs: Math.round((s.whenSec - s.ctxAtCall) * 1000),
    })),
  )
}

/** 开局用例的共用主体：开局第 1 拍落在第 1、2 次主循环调用之间的长停顿里，必须在停顿开始之前就准点排进 Web Audio。
 *  `slowDecode` 把节拍器点击音的解码拖慢，用来确定性地走到「起播要不要等预热」这个竞态的另一侧。 */
async function runStartBeatCase(page: import('@playwright/test').Page, slowDecode?: SlowDecodeOpts): Promise<void> {
  const errors = await startMuGameplay(page, { mode: 'start', stallMs: START_STALL_MS }, FIRST_CIRCLE_MS, slowDecode)
  await waitUntilTrackTime(page, 2300) // 拍 0..4 都已经过去

  const probe = await readLoopStallProbe(page)
  expect(probe.hookError, '探针没能挂上 ruleset').toBeNull()
  expect(probe.hooked, '探针必须挂在 ruleset.circleStates 上').toBe(true)
  expect(probe.fired, '开局的忙等必须真的发生过').toBe(true)
  const stall = probe.stall!
  const [f1, f2] = probe.frames
  expect(f2, '忙等之后必须还有第 2 次主循环调用').toBeTruthy()

  // ---- 几何前提（不满足就是没构造出目标情形，明确失败，不能悄悄通过）----
  expect(stall.latchedOutputLatencyMs, '必须读得到产品锁存的输出延迟（__owGameplayClockOutputLatencyMs），几何按产品用的那份算').not.toBeNull()
  const outputLatencyMs = stall.latchedOutputLatencyMs!
  console.log('[24F-START-GEOMETRY] ' + JSON.stringify({ t1: f1!.track, t2: f2!.track, stallMs: stall.perfEnd - stall.perfStart, latchedL: stall.latchedOutputLatencyMs, liveL: stall.liveOutputLatencyMs, frames: probe.frames.slice(0, 6).map((f) => Math.round(f.track)) }))
  expect(f1!.track, '第 1 次主循环调用必须在拍点 0 之前（否则没有"之前"可以排）').toBeLessThan(0)
  expect(-f1!.track, '拍点 0 的到达时刻在第 1 次调用时必须还在未来，否则只能迟到播放').toBeGreaterThan(outputLatencyMs + 5)
  expect(f2!.track, '第 2 次调用时拍点 0 必须已经过去 > MISTIMED_ALLOWANCE(16ms)——这是旧代码丢拍的几何').toBeGreaterThan(20)

  // ---- 被测性质 ----
  const { starts, capture } = await readStarts(page)
  const beat0 = recordsForBeat(starts, capture, 0)
  expect(beat0.length, `拍 0 必须被排进 Web Audio 恰好一次。全部记录（beatMs/leadMs）：${describeStarts(starts, capture)}`).toBe(1)
  const r0 = beat0[0]!
  expect(r0.ctxAtCall, '排定必须在忙等开始之前发生（同步 start(when)），不是停顿结束之后补的').toBeLessThanOrEqual(stall.ctxStart! + 0.001)
  expect(r0.ctxAtCall, '排定必须早于它自己的 when（准点），不是迟到后立即播放').toBeLessThan(r0.whenSec)

  // 健康检查：后面的拍照常排定。
  for (const k of [1, 2, 3]) {
    expect(recordsForBeat(starts, capture, k * BEAT_LENGTH_MS).length, `拍 ${k} 也应该被排定恰好一次`).toBe(1)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
}

test('开局：第 1 拍落在第 1、2 次主循环调用之间的长停顿里——必须在停顿开始之前就准点排进 Web Audio', async ({ page }) => {
  await runStartBeatCase(page)
})

/** 稳态用例的共用主体：下一拍落在「旧窗口接不住、新下限接得住」的距离带里时忙等一次，这一拍必须在停顿开始之前排进 Web Audio。
 *  `rate` 是这一局的播放速率（1.0；或 DT 的 1.5，用来在浏览器里直接验证下限随速率换算）。 */
async function runMidBeatCase(page: import('@playwright/test').Page, rate: number, extraModChip?: string): Promise<void> {
  const errors = await startMuGameplay(
    page,
    {
      mode: 'mid',
      stallMs: MID_STALL_MS,
      beatLengthMs: BEAT_LENGTH_MS,
      timingOffsetMs: 0,
      minFrames: 40,
      minTrackMs: 1200,
      hiFloorMs: lookaheadFloorMs(rate),
      loMarginMs: MID_LO_MARGIN_MS,
      hiMarginMs: MID_HI_MARGIN_MS,
    },
    FIRST_CIRCLE_MS,
    undefined,
    extraModChip,
  )
  await expect
    .poll(async () => (await readLoopStallProbe(page)).fired, { timeout: 15000, message: '稳态忙等应该在几拍之内触发' })
    .toBe(true)
  const probeAtFire = await readLoopStallProbe(page)
  const stallTrackMs = probeAtFire.stall!.trackMs
  await waitUntilTrackTime(page, stallTrackMs + 1800)

  const probe = await readLoopStallProbe(page)
  const stall = probe.stall!
  const next = probe.frames[stall.frameIndex + 1]
  expect(next, '忙等之后必须还有下一次主循环调用').toBeTruthy()

  // ---- 几何前提 ----
  const boundaryRawMs = stall.trackMs + stall.aheadMs!
  const boundaryMs = Math.round(boundaryRawMs / BEAT_LENGTH_MS) * BEAT_LENGTH_MS
  expect(stall.latchedOutputLatencyMs, '必须读得到产品锁存的输出延迟（__owGameplayClockOutputLatencyMs），窗口按产品用的那份算').not.toBeNull()
  const outputLatencyMs = stall.latchedOutputLatencyMs!
  console.log('[24F-MID-GEOMETRY] ' + JSON.stringify({ t: stall.trackMs, ahead: stall.aheadMs, oldWindowMs: stall.oldWindowMs, newWindowMs: stall.newWindowMs, boundaryMs, tNext: next!.track, stallMs: stall.perfEnd - stall.perfStart, latchedL: stall.latchedOutputLatencyMs, liveL: stall.liveOutputLatencyMs }))
  expect(Math.abs(boundaryRawMs - boundaryMs), '算出的边界必须落在拍点网格上').toBeLessThan(1e-6)
  expect(stall.aheadMs!, '到达时刻必须还在未来（距离大于 outputLatency），否则只能迟到播放').toBeGreaterThan(outputLatencyMs + 5)
  expect(next!.track - boundaryMs, '忙等之后的下一次调用时这一拍必须已经过去 > 16ms——旧代码在这里丢拍').toBeGreaterThan(20)

  // ---- 被测性质 ----
  const { starts, capture } = await readStarts(page)
  const recs = recordsForBeat(starts, capture, boundaryMs)
  expect(recs.length, `边界 ${boundaryMs}ms 的这一拍必须被排进 Web Audio 恰好一次。全部记录（beatMs/leadMs）：${describeStarts(starts, capture)}`).toBe(1)
  const r = recs[0]!
  expect(r.ctxAtCall, '排定必须在忙等开始之前发生').toBeLessThanOrEqual(stall.ctxStart! + 0.001)
  expect(r.ctxAtCall, '排定必须早于它自己的 when').toBeLessThan(r.whenSec)
  expect(r.whenSec, '这一拍必须真的落在忙等期间（否则这条用例没有压到目标情形）').toBeGreaterThan(stall.ctxStart!)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
}

test('稳态：下一拍落在旧窗口接不住、新下限接得住的距离上，随后一次长停顿——这一拍必须在停顿开始之前就排进 Web Audio', async ({ page }) => {
  await runMidBeatCase(page, 1)
})

test('稳态·DT 1.5x：下限按此刻速率换算——同样的停顿，这一拍仍然在停顿开始之前排进 Web Audio', async ({ page }) => {
  await runMidBeatCase(page, 1.5, 'dt')
})


const SLOW_DECODE_MS = 400

// 票面 2026-10-15 裁定补充：起播之前必须等点击音预热完成（`Gameplay.svelte` `await metronomeWarm`，对应官方
// `MetronomeBeat.cs:27` 的音效随游玩屏加载、加载完才起播）。预热通常在创建 Pixi 应用与渲染器期间早已完成，这个
// await 在正常情况下不改变任何东西——要看到它的作用，得让解码比起播晚：把点击音的 `decodeAudioData` 拖慢 400ms。
// 不等的实现起播时 buffer 仍然是空，第 1 拍走异步路径、迟到；等的实现把起播推迟到解码交还之后，第 1 拍照样准点。
test('开局·点击音解码很慢：起播必须等预热完成，第 1 拍仍然在停顿开始之前准点排进 Web Audio', async ({ page }) => {
  await runStartBeatCase(page, { delayMs: SLOW_DECODE_MS })
  const decode = await readSlowMetronomeDecode(page)
  const probe = await readLoopStallProbe(page)
  expect(decode.delayed, '前提：节拍器点击音的解码必须真的被拖慢过（否则没有踩到竞态）').toBeGreaterThanOrEqual(1)
  expect(decode.resolvedPerf, '被拖慢的解码必须已经交还').not.toBeNull()
  expect(probe.playPerf, '必须记到主音轨起播的时刻').not.toBeNull()
  expect(probe.playPerf!, '起播（主音轨 start()）不得早于点击音解码交还——这是 await 预热的直接证据').toBeGreaterThanOrEqual(decode.resolvedPerf!)
})

// 预热失败（`decodeAudioData` 对点击音拒绝）：开局不得被卡住；原因与谱面必须写进 `console.warn`，不静默吞掉。
test('开局·点击音解码失败：照常开局，console.warn 带上原因与谱面', async ({ page }) => {
  const warnings: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'warning') warnings.push(msg.text())
  })
  const errors = await startMuGameplay(page, null, FIRST_CIRCLE_MS, { failClick: true })
  await waitUntilTrackTime(page, 600) // 开局之后确实在往前走
  const decode = await readSlowMetronomeDecode(page)
  expect(decode.failed, '前提：点击音的解码必须真的被注入过失败').toBeGreaterThanOrEqual(1)
  const mine = warnings.filter((w) => w.includes('节拍器点击音预热失败'))
  expect(mine.length, `必须有一条预热失败的 console.warn。全部 warning：${JSON.stringify(warnings)}`).toBe(1)
  expect(mine[0], '要带上谱面信息').toContain('24f metronome start gap')
  expect(mine[0], '要带上原因').toContain('24f injected decodeAudioData failure')
  expect(errors.filter((e) => !e.includes('24f injected')), `页面错误：${errors.join('; ')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 窗口放宽的后果（票面 2026-10-15 裁定第 3.2 条）：窗口里已排定、尚未起播的拍，在 seek 时必须被取消，seek 之后的
// 这段时间里不再发声。暂停的同一条性质由 24d 的两条用例覆盖（`MU 节拍器：暂停之后不应该再响任何一声`、
// `暂停恰好撞上已排未响的一拍——恢复播放后这一拍必须响`，后者的前提断言就是「被暂停撞上的排定在响之前被 stop() 取消」），
// 这里补 seek：24d 的 seek 用例（`D-A 反面验证`）是在这一拍**已经起播之后**才 seek，测的是「放完不截断」，
// 没有测「还没响就被取消」。
//
// 触发：复用 `installMetronomeStartCapture` 里的 `__ow24SeekGuard`——第一次出现「排到未来的」节拍器 start() 之后，
// 在它 `when` 之前 `SEEK_BEFORE_WHEN_MS` 处发起 seek（`offsetMs` 取负值）。24f 之后窗口里排定的提前量约 50-115ms，
// 所以 seek 前有足够的余量落在「已排、未响」之内。
// -------------------------------------------------------------------------------------------

const SEEK_BEFORE_WHEN_MS = 30
const SEEK_TARGET_MS = 100

test('seek：窗口内已排定、尚未起播的拍在 seek 时被取消（在它响之前），seek 之后的 300ms 内不再有节拍器发声', async ({ page }) => {
  const errors = await startMuGameplay(page, null, FIRST_CIRCLE_MS)
  await page.evaluate(
    ({ ms, seekTo }) => {
      const G = (window as unknown as { __ow24SeekGuard: { enabled: boolean; offsetMs: number; seekToMs: number } }).__ow24SeekGuard
      G.enabled = true
      G.offsetMs = -ms
      G.seekToMs = seekTo
    },
    { ms: SEEK_BEFORE_WHEN_MS, seekTo: SEEK_TARGET_MS },
  )
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __ow24SeekGuard: { triggered: boolean } }).__ow24SeekGuard.triggered), { timeout: 15000, message: 'seek 应该在第一次排到未来的 start() 之后发起' })
    .toBe(true)
  const guard = await page.evaluate(() => (window as unknown as { __ow24SeekGuard: { pendingId: number | null; seekCtxTime: number | null } }).__ow24SeekGuard)
  expect(guard.pendingId, '前提：应该抓到一个排到未来的节拍器点击').not.toBeNull()
  expect(guard.seekCtxTime, 'seek 发起时 AudioContext 应该已经就绪').not.toBeNull()
  const seekCtx = guard.seekCtxTime!
  await page.waitForTimeout(800)

  const { starts } = await readStarts(page)
  const stops = await page.evaluate(() => (window as unknown as { __owMetronomeStopCalls?: readonly { id: number; ctxAtCall: number }[] }).__owMetronomeStopCalls ?? [])
  const pending = starts.find((x) => x.id === guard.pendingId)
  expect(pending, '被 seek 撞上的那次排定应该在记录里').toBeTruthy()
  expect(pending!.whenSec, '前提：seek 发起时这一拍还没起播（when 在未来）——否则测的是「放完不截断」，不是「取消」').toBeGreaterThan(seekCtx)
  const stop = stops.find((x) => x.id === guard.pendingId)
  expect(stop, '这一拍的 source 必须被 stop() 取消过').toBeTruthy()
  expect(stop!.ctxAtCall, '取消必须发生在它自己的 when 之前（从未发声）').toBeLessThan(pending!.whenSec)
  expect(Math.abs(stop!.ctxAtCall - seekCtx), '取消是 seek 引起的：发生在 seek 同一时刻').toBeLessThan(0.05)

  const sounding = starts.filter((x) => {
    const effective = Math.max(x.whenSec, x.ctxAtCall)
    if (!(effective > seekCtx && effective <= seekCtx + 0.3)) return false
    const st = stops.find((y) => y.id === x.id)
    return !(st && st.ctxAtCall <= effective)
  })
  expect(sounding.length, `seek 之后 300ms 内不应该有节拍器发声：${JSON.stringify(sounding)}`).toBe(0)
  expect(errors, `页面错误：${errors.join('; ')}`).toEqual([])
})


// -------------------------------------------------------------------------------------------
// 窗口放宽的后果（票面 2026-10-15 裁定第 3.1 条）：AS / WU 变速下逐拍误差必须小于官方 MISTIMED_ALLOWANCE（16ms）。
// 排定时按此刻速率换算的 `when`，在这一拍真正响起之前速率还会继续变——窗口越宽，累积的速率变化越多。这里用最终的
// 下限在真实浏览器里量：每个 `start(when)` 记录的**实际起播时刻**（`max(when, ctxAtCall)`）经 `rateAnchors`
// （`installTrackTimeCapture` 拦截每一次 `playbackRate.setValueAtTime` 得到的分段速率，与产品时钟的内部锚点无关）
// 还原成这一刻的 raw 音轨位置，与这一拍的网格位置相减，再按当时速率换回真实 ms。流程与 24d 的 AS/WU「每拍恰好
// 一声」用例相同（夹具 20 个物件、每个都点击；HP 排水 0）。
// -------------------------------------------------------------------------------------------

async function stageOrigin(page: Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

async function clickAt(page: Page, clientX: number, clientY: number): Promise<void> {
  await page.evaluate(
    ({ clientX, clientY }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const eventInit = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...eventInit, buttons: 1 }))
      stageEl.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }))
    },
    { clientX, clientY },
  )
}

async function measureRateModBeatError(page: Page, modChip: string, label: string): Promise<void> {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = Array.from({ length: 20 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osz = buildOsz(circles, `err24f${modChip}.osu`, 17000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `err24f${modChip}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)
  await openSongSelectMods(page)
  const rateChip = page.getByTestId(`mod-chip-${modChip}`)
  await rateChip.click()
  await expect(rateChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const OVERSHOOT_SKIP_THRESHOLD_MS = 400
  for (const c of circles) {
    const actualTrackTimeMs = await waitUntilTrackTime(page, c.timeMs)
    if (actualTrackTimeMs - c.timeMs <= OVERSHOOT_SKIP_THRESHOLD_MS) {
      const canvas = transform.toCanvas(c.x, c.y)
      await clickAt(page, box.left + canvas.x, box.top + canvas.y)
    }
  }
  await page.waitForTimeout(500)

  const { starts, capture } = await readStarts(page)
  expect(starts.length, `${label}：应该捕获到相当数量的节拍器点击`).toBeGreaterThan(10)
  const anchors = capture.rateAnchors
  const rows = starts.map((s) => {
    const effectiveWhenSec = Math.max(s.whenSec, s.ctxAtCall)
    const rawMs = rawTrackTimeMsFromAnchors(anchors, effectiveWhenSec)
    let anchor = anchors[0]!
    for (const a of anchors) {
      if (a.anchorContextTimeSec <= effectiveWhenSec) anchor = a
      else break
    }
    const gridMs = BEAT_LENGTH_MS * Math.round(rawMs / BEAT_LENGTH_MS)
    return { beatMs: gridMs, errRealMs: (rawMs - gridMs) / anchor.rate, rate: anchor.rate, leadMs: (s.whenSec - s.ctxAtCall) * 1000 }
  })
  const abs = rows.map((r) => Math.abs(r.errRealMs)).sort((a, b) => a - b)
  const q = (p: number): number => abs[Math.min(abs.length - 1, Math.max(0, Math.ceil(p * abs.length) - 1))]!
  const rates = rows.map((r) => r.rate)
  console.log(
    '[24F-RATE-ERR] ' +
      JSON.stringify({
        label,
        n: abs.length,
        maxAbsErrMs: Number(abs[abs.length - 1]!.toFixed(3)),
        // 第一条记录是拍 0（起播后第一拍）：24f 之前它迟到十几 ms（没有前瞻、走异步解码），与变速无关；单列一个不含它的最大值，
        // 区分「开局那一拍」与「变速造成的逐拍误差」。
        maxAbsErrExceptFirstBeatMs: Number(Math.max(...rows.filter((_, i) => i > 0).map((r) => Math.abs(r.errRealMs))).toFixed(3)),
        p50: Number(q(0.5).toFixed(3)),
        p90: Number(q(0.9).toFixed(3)),
        rateMin: Number(Math.min(...rates).toFixed(3)),
        rateMax: Number(Math.max(...rates).toFixed(3)),
        anchors: anchors.length,
        maxLeadMs: Number(Math.max(...rows.map((r) => r.leadMs)).toFixed(1)),
        errs: rows.map((r) => Number(r.errRealMs.toFixed(2))),
        beats: rows.map((r) => r.beatMs),
        rateAtBeat: rows.map((r) => Number(r.rate.toFixed(4))),
        leads: rows.map((r) => Math.round(r.leadMs)),
        lastAnchors: anchors.slice(-4).map((a) => ({ ctx: Number(a.anchorContextTimeSec.toFixed(3)), raw: Number(a.anchorRawTrackTimeMs.toFixed(2)), rate: Number(a.rate.toFixed(4)) })),
      }),
  )
  expect(Math.max(...rates) - Math.min(...rates), `${label}：这一局速率必须真的变过，否则没有测到变速下的误差`).toBeGreaterThan(0.02)
  expect(abs[abs.length - 1]!, `${label}：逐拍误差的最大绝对值必须小于官方 MISTIMED_ALLOWANCE 16ms`).toBeLessThan(16)
  expect(errors, `${label} 误差实测用例有页面错误:\n${errors.join('\n')}`).toEqual([])
}

test('MU+AS：Adaptive Speed 变速下逐拍误差（排定的 when 与这一拍真实到达时刻之差）最大绝对值 < 16ms', async ({ page }) => {
  await measureRateModBeatError(page, 'as', 'AS')
})

test('MU+WU：Wind Up 变速下逐拍误差（排定的 when 与这一拍真实到达时刻之差）最大绝对值 < 16ms', async ({ page }) => {
  await measureRateModBeatError(page, 'wu', 'WU')
})
