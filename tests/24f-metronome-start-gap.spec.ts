// 24f 号票：MU 节拍器在主线程停顿里不丢拍（开局）。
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
// ## 几何（为什么这些数；02g D259 起按本次运行实测的帧长与输出延迟推，不写死）
//
// 夹具：timing point 在 0、beatLength=500，第一个物件在 `firstCircleMs` = `2000 - startToBeat0Ms`。夹具没有 AudioLeadIn、没有故事板，
// 起播时刻（官方 `findEarliestStartTime` 三项取最小，16c；规则表见 `16c-evidence/phase1-design.md` ①）只剩第一项 `min(0, GameplayStartTime)`，
// osu! 的 `GameplayStartTime` = `first - max(2000, preempt)`（AR9 的 preempt=600，取 2000），所以起播 = `first - 2000` = `-startToBeat0Ms`
// ——拍点 0 在起播后 `startToBeat0Ms` 处（听到的时间轴）。
//
// 第 1 次主循环调用的谱面时间 t1 = `-startToBeat0Ms + g1`：`AudioClock.play()` 把锚点设成 `trackTime + totalOffset`、读数再减 `totalOffset`，
// 输出延迟 L 两边抵消，听到的时间从起播起就按 AudioContext 时间前进（此前这里写的「听到的时间在 outputLatency 过去之前不前进」与
// `AudioClock.getCurrentTimeMs()` 和读数都不符：02g 在 D3D11 / RDP 会话上读到的 t1 在 −92.6 … −69.4 之间，不是恒为 −110）。
// g1 = 起播到第 1 次调用之间 AudioContext 走过的时间，本机读到 17.4–40.6ms（n=20，rAF 帧长 31.3ms），量级是一帧；
// 此前这里写的「P50 1.9ms、最大 14ms，n=48」是 16c 之前的读数，与现在差多少、为什么差，02g 没有查。
// 第 1 次调用之后忙等 `startStallMs`，第 2 次调用的谱面时间 t2 = `-startToBeat0Ms + g1 + startStallMs + g2`（g2 = 忙等结束到下一次调用，≥ 0）。
//
// 拍点 0 的 `when`（`AudioClock.contextTimeAtTrackTime`：只加 userOffset，不加 L）= 起播时刻 + `startToBeat0Ms - L`，L 是产品锁存的输出延迟
// （`__owGameplayClockOutputLatencyMs`）。三个要求，余量都按『离断言失败还差多少 ms』记：
//   ① 第 1 次调用时 `when` 还在未来：`-t1 > L + 5`，余量① = `-t1 - L - 5`。同一个式子也是旧代码（窗口只有 L、历史为空）接不住这一拍的条件。
//   ② 新代码在第 1 次调用就排得进去：`-t1 - L ≤ lookaheadFloorMs(1)`（`advanceMetronome` 的窗口 = 下限 + L），余量② = `lookaheadFloorMs(1) - (-t1 - L)`。
//   ③ 第 2 次调用时拍点 0 已经过去 > 16ms 的反应窗（旧代码丢拍的几何）：`t2 > 20`，余量③ = `t2 - 20`。
// ①② 把 d = `-t1 - L` 夹在 (5, lookaheadFloorMs(1)] 一条带里（114 − 5 = 109ms）：g1 越大 d 越小（离下沿越近，余量① 越小），g1 越小 d 越大（离上沿越近，余量② 越小）。
// 余量①② 之和恒为 109ms；两侧各留一帧（F = 31.3ms 时 62.6ms）之后，g1 能起伏的区间只剩 109 − 2F = 46.4ms。
//
// 旧写法 `startToBeat0Ms = lookaheadFloorMs(1) - 4` = 110、`startStallMs` = 150 把名义 d 放在带的下沿：基线 ×20（2026-10-22T01:26Z，L = 64 / 72ms）
// 余量① 0.4–23.6ms（20/20 不足一帧）、余量② 85.4–108.6ms、余量③ 48.2–61.0ms；红 1/20（余量① 1.1ms，『排定早于 when』断言失败，实测 ctxAtCall 2.19138s ≥ when 2.18875s：`start()` 比拍点 0 的到达时刻晚 2.6ms，约一个渲染量子）。
//
// g1 的读数（本机 D3D11 / RDP，帧长 31.2–33.1ms，下面按 31.3ms 折成帧；2026-10-22 的 7 组 ×20，共 140 次）：普通开局 80 次 8.7–98.7ms（0.28–3.15 帧），其中 75 次在 17.4–40.6ms，
//   61.0、61.0、78.4、98.7ms 各 1 次；点击音解码很慢的开局 60 次 8.7–72.6ms（0.28–2.32 帧；推断，没有单独核：起播发生在解码完成的回调里，相位对 vsync 随机，第 1 个主循环帧有时被推迟一帧）。
//   产品起播时锁存的 L 在 120 次里读到 24 / 48 / 56 / 64 / 72ms，与起播前页内采到的最大值 L测 相等的 113 次，比 L测 低 8ms 的 6 次、低 16ms 的 1 次。
//
// 几何（`deriveStartGeometry`）：
//   startToBeat0Ms = ceil(L测 + lookaheadFloorMs(1) − 0.75F)    （L测 = 起播前页内采到的 `AudioContext.outputLatency` 最大值；F = 页内 rAF 间隔中位数）
//   startStallMs   = ceil(startToBeat0Ms + 20 + F)               （t2 = −startToBeat0Ms + g1 + 忙等 + g2 ≥ 20 + F，余量③ ≥ F，与 g1、g2 无关）
//   L = L测 时余量① = 109 − 0.75F − g1，余量② = 0.75F + g1，所以 g1 ∈ [0.25F, 109 − 1.75F] = [7.8, 54.7]ms（F = 31.3ms）时两侧各不小于一帧。
//   0.75F 的取法：g1 的读数里 17.4–40.6ms 是主体（0.56–1.30 帧），区间下沿放在读到的最小值（8.7ms = 0.28 帧）附近、上沿尽量往上（重尾落在余量① 一侧，D259 登记的那次红就是它）。
//   用已有的 120 次读数回放各个取值：把 0.75 换成 0.40–0.75 之间任何一个，作废次数都在 8–11 次/120，对取值不敏感；取 0.75，让余量② 一侧在 g1 的物理下沿（8.7ms）处仍约一帧。
//   F 大到这个区间放不下 g1 的典型上界 1.3 帧（F > 约 35ms）时几何无解，直接失败。
//
// 作废与重来：g1 落在区间外（上面 120 次读数回放：g1 > 54.7ms 的 9 次，g1 < 7.8ms 的 0 次，另有 1 次 m2 比一帧少 0.2ms）或锁存的 L 比 L测 低一档，这一次运行的两侧余量就不到一帧。
//   `runStartBeatCase` 每次先算三个余量，任何一个 < F 这次运行作废，关掉这一页、`context.newPage()` 重来（至多 `START_GEOMETRY_ATTEMPTS` = 3 次，每次记 annotation `02g-start-geometry`），
//   连续 3 次都作废才红。作废只看几何余量；被测性质的断言不在作废的那次里评估，算数的那一次里全部原样评估。判定阈值（5、20、窗口、16ms）一个没动，动的只是夹具的几何。
// 这些前提都用主循环自己记下的帧（`lastDeliveryKeyMs`）当场核对，不满足就明确失败，不会让用例在没有构造出目标几何的情况下悄悄通过；三个余量与 F、L、g1 写进 annotation，供逐次读分布。
//
// 数值与公式同一出处：`lookaheadFloorMs` 从 `src/mods/metronome.ts` 导入，不在这里再抄一份数字。

import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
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
  setSlowMetronomeDecode,
  type LoopStallProbeConfig,
} from './helpers/stallInjection'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { lookaheadFloorMs } from '../src/mods/metronome.ts'
import type { BrowserContext, Page } from '@playwright/test'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.setTimeout(60000)

const BEAT_LENGTH_MS = 500
/** 官方 `GameplayStartTime` 的提前量下限：osu! 取 `max(2000, preempt)`（`DrawableOsuRuleset.cs:87`），AR9 的 preempt=600 < 2000，所以就是 2000。 */
const GAMEPLAY_START_LEAD_MS = 2000
/** 开局用例（`runStartBeatCase`）以外的用例（稳态、seek、预热失败）用的名义几何：拍点 0 在起播后 `lookaheadFloorMs(1) - 4` = 110ms。
 *  它们不依赖开局的几何前提（稳态用例自己的距离带由探针在运行中判定），所以不随帧长与输出延迟推；开局用例的几何见 `deriveStartGeometry`。 */
const NOMINAL_START_TO_BEAT0_MS = lookaheadFloorMs(1) - 4
/** 名义几何下第一个物件的时刻：起播 = `first - GAMEPLAY_START_LEAD_MS`，要让起播恰为 `-NOMINAL_START_TO_BEAT0_MS`（16c；原值 `600 - 110` = 490）。 */
const FIRST_CIRCLE_MS = GAMEPLAY_START_LEAD_MS - NOMINAL_START_TO_BEAT0_MS
/** 开局探针装载时的占位忙等时长（ms）；`startMuGameplay` 量完帧长与输出延迟后，在点「开始」之前把探针配置里的 `stallMs` 改成 `deriveStartGeometry` 推出的值。 */
const PLACEHOLDER_START_STALL_MS = 150
/** 断言里拍点 0 的 `when` 在第 1 次调用时必须还在未来的松量（ms）：`-t1 > L + 这个值`。判定阈值，不改。 */
const BEAT0_FUTURE_SLACK_MS = 5
/** 第 2 次调用时拍点 0 必须已经过去的量（ms）：`t2 > 这个值`（反应窗 16ms 加 4ms）。判定阈值，不改。 */
const BEAT0_PAST_MIN_MS = 20

/** 开局几何的输入：起播前在选歌页里实测。 */
interface StartMeasurement {
  /** 页内 rAF 间隔中位数（ms）。 */
  frameMs: number
  /** 采样期间 `AudioContext.outputLatency × 1000` 的最大值（ms）；产品起播时锁存的就是它在起播那一刻的读数（`AudioClock.refreshOutputLatency`）。 */
  outputLatencyMs: number
  outputLatencyMinMs: number
  samples: number
  /** 读的是产品那只 AudioContext，还是（产品的还没建时）自己建的那只。 */
  contextSource: 'product' | 'own'
}

/** 开局几何：由 `deriveStartGeometry(StartMeasurement)` 推出，公式与理由见头注释「几何」。 */
interface StartGeometry extends StartMeasurement {
  startToBeat0Ms: number
  firstCircleMs: number
  stallMs: number
}

/** 开局用例把量到的输入与推出的几何交回给调用方（`startMuGameplay` 的出参）。 */
interface DerivedStart {
  geometry: StartGeometry | null
}

/** g1（第 1 次调用相对起播的延迟）的下限，以帧长为单位：140 次读数里最小 8.7ms = 0.28 帧（头注释「几何」）。 */
const G1_FLOOR_FRAMES = 0.25
/** 开局几何至多试几次：一次运行里 g1 或产品锁存的输出延迟落在带外（头注释里 120 次读数回放有 10 次），这次运行作废、换一页重来；连续这么多次都作废才红。 */
const START_GEOMETRY_ATTEMPTS = 3

/** 几何：拍点放在新窗口上沿内侧 `F − g1Floor` 处，使 g1 ∈ [g1Floor, 带宽 − 2F + g1Floor] 时余量①②各不小于一帧；忙等使第 2 次调用至少晚于反应窗一帧（余量③）。
 *  g1 的典型上界（1.3 帧）都放不进这个区间时，这条几何在本机帧长下没有解，直接失败。 */
function deriveStartGeometry(m: StartMeasurement): StartGeometry {
  const floorMs = lookaheadFloorMs(1)
  const bandMs = floorMs - BEAT0_FUTURE_SLACK_MS
  const edgeReserveMs = m.frameMs * (1 - G1_FLOOR_FRAMES)
  const g1CleanMaxMs = bandMs - m.frameMs - edgeReserveMs
  if (!(m.frameMs > 0 && g1CleanMaxMs >= 1.3 * m.frameMs)) {
    throw new Error(
      `开局几何无解：本次运行的 rAF 帧长 ${m.frameMs.toFixed(2)}ms，两侧各留一帧后 g1 只能到 ${g1CleanMaxMs.toFixed(1)}ms，放不下 g1 的典型上界 1.3 帧（${(1.3 * m.frameMs).toFixed(1)}ms）`,
    )
  }
  const startToBeat0Ms = Math.ceil(m.outputLatencyMs + floorMs - edgeReserveMs)
  return {
    ...m,
    startToBeat0Ms,
    firstCircleMs: GAMEPLAY_START_LEAD_MS - startToBeat0Ms,
    stallMs: Math.ceil(startToBeat0Ms + BEAT0_PAST_MIN_MS + m.frameMs),
  }
}

/** 页内连续采 `n` 个 rAF 间隔取中位数（写法同 `tests/19b-catch-dash-afterimage.spec.ts` 的 `sampleFrameMs`），同一个回调里读 AudioContext 的 `outputLatency`。
 *  墙钟超过 `maxWallMs` 就提前收，至少采 4 个间隔。
 *
 *  读谁的 `outputLatency`：优先产品那只（`window.__owAudioContext`，`installTrackTimeCapture` 装的）。它是首次用到音频时才建的（`AudioManager.#ensure`），
 *  冷启动的第一页上选歌页刚出现时可能还没有（02g 的 ×20 里 2 次读不到）；2 秒内等不到就自己建一只（用原生类，不碰 `__owAudioContext`），量完关掉。
 *  两只 context 走同一个输出设备、同一个 latencyHint，`outputLatency` 同源；自己建的那只必须已经在跑（`state === 'running'`），否则读数是 0，明确失败。 */
async function measureStartInputs(page: Page, n = 30, maxWallMs = 1500, ownContextOnly = false): Promise<StartMeasurement> {
  const productContext = ownContextOnly
    ? false
    : await page
        .waitForFunction(() => Boolean((window as unknown as { __owAudioContext?: AudioContext }).__owAudioContext), undefined, { timeout: 2000 })
        .then(() => true, () => false)
  const r = await page.evaluate(
    async ({ count, wall, useProduct }) => {
      const w = window as unknown as { __owAudioContext?: AudioContext; AudioContext: typeof AudioContext }
      let own: AudioContext | null = null
      if (!useProduct) {
        const Native = Object.getPrototypeOf(w.AudioContext) as typeof AudioContext
        own = new Native()
        await own.resume().catch(() => {})
      }
      const result = await new Promise<{ frameMs: number; latencyMs: number[] }>((resolve) => {
        const ts: number[] = []
        const latencyMs: number[] = []
        const t0 = performance.now()
        const step = (t: number): void => {
          ts.push(t)
          const ctx = own ?? w.__owAudioContext
          if (ctx && typeof ctx.outputLatency === 'number') latencyMs.push(ctx.outputLatency * 1000)
          const intervals = ts.length - 1
          if (intervals < count && !(intervals >= 4 && performance.now() - t0 > wall)) {
            requestAnimationFrame(step)
            return
          }
          const d = ts.slice(1).map((v, i) => v - ts[i]!).sort((a, b) => a - b)
          resolve({ frameMs: d[Math.floor(d.length / 2)]!, latencyMs })
        }
        requestAnimationFrame(step)
      })
      const ownState = own ? own.state : null
      if (own) await own.close().catch(() => {})
      return { ...result, ownState }
    },
    { count: n, wall: maxWallMs, useProduct: productContext },
  )
  if (!productContext) expect(r.ownState, '产品的 AudioContext 还没建，自己建的那只必须已经在跑，否则 outputLatency 读数无意义').toBe('running')
  expect(r.latencyMs.length, '采样期间必须读到 AudioContext.outputLatency').toBeGreaterThan(0)
  return { frameMs: r.frameMs, outputLatencyMs: Math.max(...r.latencyMs), outputLatencyMinMs: Math.min(...r.latencyMs), samples: r.latencyMs.length, contextSource: productContext ? 'product' : 'own' }
}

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
  nominalFirstCircleMs: number,
  slowDecode?: SlowDecodeOpts,
  extraModChip?: string,
  /** 给了就按本次运行实测的帧长与输出延迟推开局几何（`deriveStartGeometry`），覆盖 `nominalFirstCircleMs` 与探针的 `stallMs`，结果写进它。 */
  derived?: DerivedStart,
): Promise<string[]> {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  if (probe) await installLoopStallProbe(page, probe)
  if (slowDecode) await installSlowMetronomeDecode(page)
  await gotoSongSelect(page)

  let firstCircleMs = nominalFirstCircleMs
  if (derived) {
    expect(probe, '推开局几何要有开局探针（忙等时长在这里改）').not.toBeNull()
    derived.geometry = deriveStartGeometry(await measureStartInputs(page))
    firstCircleMs = derived.geometry.firstCircleMs
    // 探针的配置对象在页内是同一个引用（`window.__ow24fProbe.cfg`），忙等发生时才读 `stallMs`，所以这里改得动；点「开始」之前改完。
    await page.evaluate((ms) => {
      const p = (window as unknown as { __ow24fProbe: { cfg: { stallMs: number } } }).__ow24fProbe
      p.cfg.stallMs = ms
    }, derived.geometry.stallMs)
  }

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
  await parkPointerOffLoaderColumn(page)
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
 *  `slowDecode` 把节拍器点击音的解码拖慢，用来确定性地走到「起播要不要等预热」这个竞态的另一侧。
 *
 *  几何前提（头注释「几何」的三个余量）每次运行先核：余量①②③ 都 ≥ 一帧才算数，不满足这次运行作废、换一页重来（至多 `START_GEOMETRY_ATTEMPTS` 次，每次记 annotation，
 *  连续都作废才红）。作废只由几何余量决定，被测性质（拍 0 准点排进 Web Audio）的断言不在作废的那次里评估，也没有任何阈值放宽；
 *  算数的那次运行里，下面的几何前提断言与被测性质断言原样全部评估。返回算数的那一页（调用方要在它上面读后续状态）。 */
async function runStartBeatCase(context: BrowserContext, firstPage: Page, slowDecode?: SlowDecodeOpts): Promise<Page> {
  test.setTimeout(60000 * START_GEOMETRY_ATTEMPTS) // 挂死保护随尝试次数放大；不是被测性质
  let page = firstPage
  for (let attempt = 1; ; attempt++) {
    const last = attempt === START_GEOMETRY_ATTEMPTS
    const derived: DerivedStart = { geometry: null }
    const errors = await startMuGameplay(page, { mode: 'start', stallMs: PLACEHOLDER_START_STALL_MS }, FIRST_CIRCLE_MS, slowDecode, undefined, derived)
    const geometry = derived.geometry!
    await waitUntilTrackTime(page, 2300) // 拍 0..4 都已经过去

    const probe = await readLoopStallProbe(page)
    expect(probe.hookError, '探针没能挂上 ruleset').toBeNull()
    expect(probe.hooked, '探针必须挂在 ruleset.circleStates 上').toBe(true)
    expect(probe.fired, '开局的忙等必须真的发生过').toBe(true)
    const stall = probe.stall!
    const [f1, f2] = probe.frames
    expect(f2, '忙等之后必须还有第 2 次主循环调用').toBeTruthy()
    expect(probe.cfg.stallMs, '探针配置里的忙等时长必须是推出来的那个（否则几何没有按实测量构造）').toBe(geometry.stallMs)
    expect(stall.perfEnd - stall.perfStart, '忙等必须真的占满推出的时长').toBeGreaterThanOrEqual(geometry.stallMs - 1)
    expect(stall.latchedOutputLatencyMs, '必须读得到产品锁存的输出延迟（__owGameplayClockOutputLatencyMs），几何按产品用的那份算').not.toBeNull()
    const outputLatencyMs = stall.latchedOutputLatencyMs!
    console.log('[24F-START-GEOMETRY] ' + JSON.stringify({ t1: f1!.track, t2: f2!.track, stallMs: stall.perfEnd - stall.perfStart, latchedL: stall.latchedOutputLatencyMs, liveL: stall.liveOutputLatencyMs, frames: probe.frames.slice(0, 6).map((f) => Math.round(f.track)) }))

    // 三个余量（头注释「几何」）：先写 annotation 再判作废 / 断言，断言红了也留得下读数。
    const t1 = f1!.track
    const t2 = f2!.track
    const margins = {
      margin1: -t1 - outputLatencyMs - BEAT0_FUTURE_SLACK_MS,
      margin2: lookaheadFloorMs(1) - (-t1 - outputLatencyMs),
      margin3: t2 - BEAT0_PAST_MIN_MS,
    }
    const clean = Math.min(margins.margin1, margins.margin2, margins.margin3) >= geometry.frameMs
    test.info().annotations.push({
      type: '02g-start-geometry',
      description: JSON.stringify({
        attempt,
        clean,
        frameMs: Number(geometry.frameMs.toFixed(2)),
        measuredLMaxMs: Number(geometry.outputLatencyMs.toFixed(2)),
        measuredLMinMs: Number(geometry.outputLatencyMinMs.toFixed(2)),
      lContext: geometry.contextSource,
        latchedLMs: Number(outputLatencyMs.toFixed(2)),
        startToBeat0Ms: geometry.startToBeat0Ms,
        stallMs: geometry.stallMs,
        firstCircleMs: geometry.firstCircleMs,
        g1: Number((t1 + geometry.startToBeat0Ms).toFixed(2)),
        t1: Number(t1.toFixed(2)),
        t2: Number(t2.toFixed(2)),
        margin1: Number(margins.margin1.toFixed(2)),
        margin2: Number(margins.margin2.toFixed(2)),
        margin3: Number(margins.margin3.toFixed(2)),
      }),
    })

    if (!clean && !last) {
      // 作废：换一页重来。旧页关掉（里面的 AudioContext、探针、忙等状态都随页面丢掉），新页上 init 脚本与夹具重新装一遍。
      await page.close()
      page = await context.newPage()
      continue
    }

    // ---- 几何前提（不满足就是没构造出目标情形，明确失败，不能悄悄通过）----
    expect(clean, `开局几何连续 ${START_GEOMETRY_ATTEMPTS} 次没有构造出两侧各一帧（${geometry.frameMs.toFixed(1)}ms）的余量，最后一次：${JSON.stringify(margins)}`).toBe(true)
    expect(t1, '第 1 次主循环调用必须在拍点 0 之前（否则没有"之前"可以排）').toBeLessThan(0)
    expect(-t1, '拍点 0 的到达时刻在第 1 次调用时必须还在未来，否则只能迟到播放').toBeGreaterThan(outputLatencyMs + BEAT0_FUTURE_SLACK_MS)
    expect(t2, '第 2 次调用时拍点 0 必须已经过去 > MISTIMED_ALLOWANCE(16ms)——这是旧代码丢拍的几何').toBeGreaterThan(BEAT0_PAST_MIN_MS)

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
    return page
  }
}

test('开局：第 1 拍落在第 1、2 次主循环调用之间的长停顿里——必须在停顿开始之前就准点排进 Web Audio', { tag: '@gpu' }, async ({ context, page }) => {
  await runStartBeatCase(context, page)
})
