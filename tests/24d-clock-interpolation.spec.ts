// 24d 号票：节拍器逐拍精度回归——验证 `AudioClock` 帧间插值修复之后，`beatLength = 500` 下
// 节拍器不再因为 `AudioContext.currentTime` 的量化步长而漏拍。
//
// 背景（见 `.scratch/rebuild/issues/24d-gameplay-clock-interpolation.md`「现状」一节）：24bc 号票
// 曾把这份夹具从官方等价的 `beatLength = 500` 临时改成 `40` 来稀释漏拍概率（40ms 下容差窗口占空
// 比 40%），并在头注释里明确写"不覆盖逐拍精度，交给 24d"（`tests/24bc-muted-hitsound-orphan-up.
// spec.ts` `buildOsu` 头注释）——本文件就是那份交接：从真实入口进入游玩，`beatLength = 500`
// （16ms 容差窗口/500ms 周期，占空比 3.2%），断言两次真实经过的观测点之间，`beatIndexAt` 推进了
// 多少格，节拍器就必须响过多少次——**绝对计数**，不是"至少响过一拍"。
//
// 测量方法：不预先假设某个真实时长内"应该"响几拍（那依赖测试机真实帧率，不可预测），而是用
// `waitUntilTrackTimeReal()` 拿到两个观测点各自"resolve 那一刻实际读到的谱面时间"，用生产同一份
// `beatIndexAt`（从 `src/mods/metronome.ts` 原样导入，不重新实现一份公式）算出这段区间理论上跨
// 越了多少个拍点边界，再与同一区间内节拍器计数的增量比较——这样断言不依赖任何关于测试机真实帧率
// 的假设，只依赖"时间确实流逝过"这一件事。
//
// 两个观测点都特意落在拍子中段（beatLength=500 时目标取 x250ms，而不是整百的边界附近）：
// `waitUntilTrackTimeReal` 依赖的测试侧公式（`tests/helpers/trackTime.ts`）与生产侧 `AudioClock`
// 现在的插值读数是两条独立路径（前者从不读插值后的 `getCurrentTimeMs()`，只按拦截到的
// `AudioBufferSourceNode.start()`/`setValueAtTime()` 参数重新外推），边界附近可能有几十毫秒级的
// 暂时性分歧——落在拍子中段（±250ms 安全边际，远大于本仓历史记录的十几毫秒级 overshoot，见
// `tests/helpers/gameplayReady.ts` 头注释「8 次 waitUntilTrackTime 的超调全部在 17.3-19.9ms」）
// 能把这点分歧的影响吸收掉，不会因为两条路径谁先跨过边界而多算/少算一拍。
//
// 夹具是一份正常密度的谱面（物件间隔 750ms，覆盖整个观测窗口），像 `24bc-muted-hitsound-orphan-
// up.spec.ts` 的 MU2/MU3 用例一样真的把每个物件点掉——这不是可有可无的装饰。修复轮 1 最初用的是
// 「孤儿 up」用例那种"第一个物件早、第二个物件甩到几十秒外、中间空当从不点击"的手法，想省掉点击
// 逻辑；服务器上第一次真实运行就暴露了这个手法在本用例不成立：`HealthProcessor.computeDrainRate()`
// 是对着**这份谱面自己的物件排布**做官方那套"倍增步长二分搜索"拟合出一个被动掉血速率
// （`src/scoring/healthProcessor.ts:338` 头注释），对着一份"两个物件、中间隔 29 秒空当"的病态排布
// 拟合出的掉血速率与正常密度谱面完全不是一个量级——实测复现：`HPDrainRate:5`、两个物件（1000ms/
// 30000ms）、全程不点击，节拍器在观测点 A（beatIndex=4）之前只响了 2 次，此后到观测点 B
// （beatIndex=40，理论应该再响 36 次）之间一次都没再响——不是漏拍变多，是整局在这段时间里已经不再
// `playState==='playing'`（掉血异常导致提前进入 fail 演出/后续状态，`Gameplay.svelte` 的渲染主循环
// 判定分支只在 `playState` 为 `'playing'`/`'failing'` 时才调用 `advanceMutedMetronome()`，见该文件
// 判定循环）——`__owMetronomeClickCount` 钩子本身还在（还没到结算页把它删掉），所以两次读数没有
// 抛错，只是安静地停在原地，一开始很容易被误读成"漏拍变本加厉"。教训：**这条用例只能用真实密度的
// 谱面+真实点击**，不能用别的用例里"甩开第二个物件"的省事手法冒充。
//
// `firstHitTimeMs = 500`（第一个物件）——`advanceMetronome` 的"从第一个物件前一小节开始响"这条
// 门槛因此几乎从歌曲开始就已经放行（`500 - 500*4 = -1500`）。31 个物件、间隔 750ms，从 500ms 到
// 23000ms——观测点 B（20250ms）之后还有约 2.75 秒/3 个物件的谱面长度余量，`ruleset.isComplete()`
// 不会在观测点 B 读数之前提前变真（那 3 个物件本身不需要真的点，测试在观测点 B 读完就结束）。
//
// 24f 号票改判据（票面「裁定补充三」）：上面「计数差」这个判据在注入停顿负载下不稳（终稿两轮 28/30、27/30，基线 14/15，
// 差值既有 −1 也有 +1）。原因是计数（`__owMetronomeClickCount`）在**排定**时记、不在出声时记，前瞻窗口越宽，越容易把
// 已排未响的下一拍算进读得晚的那一端——观测点的读取要过一次 IPC，在负载下读晚几十毫秒是常态；+1 不可能来自漏拍。
// 现在断言的是逐拍普查（`beatCensus`，`tests/helpers/metronomeStartCapture.ts`）：两个观测点之间跨越的每一拍，恰好一条
// 未被取消、`when` 落在这一拍音频时刻 ±1.5ms 内的 `start()`。旧口径的计数差照常算出来，记成 annotation（不参与断言），
// 同时记下观测点读取那一刻的 ctx 时刻与「已排未响」的拍，用来直接核对旧口径被带偏的机制。
//
// 拔线点：`src/engine/AudioClock.ts` 的帧间插值（把 `getCurrentTimeMs()` 换回「直接返回
// `rawSourceTimeMs()`」）必须让这条用例精确变红——证据见 `.tmp/24d-report.md`。

import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitUntilTrackTime as waitUntilTrackTimeReal } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { beatIndexAt } from '../src/mods/metronome.ts'
import type { TimingControlPoint } from '../src/beatmap/controlPoints.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { type TrackTimeCapture } from './helpers/trackTime.ts'
import {
  beatCensus,
  contextTimeAtRawTrackTime,
  installMetronomeStartCapture,
  wasCancelledBeforeSounding,
  type MetronomeStartRecord,
  type MetronomeStopRecord,
} from './helpers/metronomeStartCapture.ts'
import { installStallLoadFromEnv, reportStallLoad } from './helpers/stallInjection.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

// 观测窗口需要真实经过约 20 秒谱面时间（1x 速率播放）+ 点击约 27 个物件的开销，超过默认 30s。
test.setTimeout(60000)

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

function buildOsz(osuText: string, fileName: string, durationMs: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** `[TimingPoints]` 默认 `0,500,4,2,0,100,1,0`——起点 0ms、beatLength=500ms（官方等价值，24bc
 *  临时降到 40ms 只是为了稀释漏拍概率，本票要验证的正是 500ms 下不再漏拍）、meter=4、
 *  sampleSet=soft(2)、sampleIndex=0、volume=100、uninherited=1、effects=0。难度四项与
 *  `24bc-muted-hitsound-orphan-up.spec.ts` 的 MU2/MU3 夹具完全相同（已在这个套件里验证过安全）。
 *
 *  24d 号票修复轮 3（核实方 P-fast 手法移植）：`beatLengthMs` 可选，默认 500——280BPM+DT 回归用例
 *  需要一个更快的 `beatLength`（214ms），物件排布（点击密度）与谱面自己的节拍完全独立，不需要
 *  两者对齐，见 `groupStartsByBeat` 一节的用例。 */
function buildOsu(circles: CircleFixture[], beatLengthMs = 500): string {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,${beatLengthMs},4,2,0,100,1,0

[Metadata]
Title:24d 号票 clock interpolation
TitleUnicode:24d 号票 clock interpolation
Artist:24d-agent
ArtistUnicode:24d-agent
Creator:24d-agent
Version:beatLength500
Tags:
BeatmapID:0
BeatmapSetID:824201

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
}

async function stageOrigin(page: import('@playwright/test').Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

async function clickAt(page: import('@playwright/test').Page, clientX: number, clientY: number): Promise<void> {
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

test('osu MU：beatLength=500 时，两个真实观测点之间跨越的拍点必须逐一响过（绝对计数）', { tag: '@gpu' }, async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page) // 24f：逐拍普查要读每一次节拍器 start(when) 的记录
  // 24f 号票：环境变量 OW_24F_STALL_LOAD 没设时是 no-op；设了就在游玩期间注入固定种子的主线程停顿，
  // 供本用例的 >=30 次稳定性复跑使用（见 tests/helpers/stallInjection.ts）。
  await installStallLoadFromEnv(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = Array.from({ length: 31 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osz = buildOsz(buildOsu(circles), 'clock24d.osu', 26000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'clock24d.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 02b 号票地基级等待点——见 tests/helpers/gameplayReady.ts 头注释。必须在任何读
  // __owCurrentTrackTimeMs()/节拍器计数之前，确认时钟真的已经起步。
  await waitForGameplayPlaying(page)

  // ---------------------------------------------------------------------------------------
  // 24d 号票修复轮 2（leader 裁定，核实方 v-24d 缺陷「插值证据测的是注入页面的函数副本，不是
  // 生产接线」）：修复轮 1 这里注入的是 `stepClockInterpolation` 的独立拷贝，驱动它的是裸
  // `ctx.currentTime`——这条断言只证明了"这个纯函数自己逐帧严格递增"，证明不了生产的
  // `AudioClock.getCurrentTimeMs()` 真的把它接进了判定主循环。核实方实测坐实：把
  // `AudioClock.ts` 的 `getCurrentTimeMs()` 改成直接 `return sourceTimeMs`（跳过插值），这条
  // 断言 3 次全绿——真正的拔线毫无反应。
  //
  // 改法：直接采样**生产判定时钟真正喂给判定循环的那个值**——`Gameplay.svelte` 每帧
  // `ruleset.advance(nowMs)` 之后，四个 ruleset 各自会把这个 `nowMs`（`clock.getCurrentTimeMs()`
  // 的返回值，经过 `deliveryKeyMs` 单调钳位）存进 `lastDeliveryKeyMs`（`OsuRuleset.ts:327` 一类，
  // TS `private` 只是编译期限制，运行时是普通属性，`window.__owGameplayRuleset()` 已有的测试钩子
  // 直接能读到）——这是生产代码自己在用的值，不是测试侧重新算出来的等价物。
  //
  // 判据不是"逐帧严格递增"（`deliveryKeyMs` 本身的单调钳位会让这条在拔线之后也不一定破坏——
  // 量化台阶内连续同值不算"递增"，但也不算"倒退"，用"是否递增"判别力不够），而是**逐帧步长的
  // 抖动标准差**：`(prod[k]-prod[k-1]) - (perf[k]-perf[k-1])`——真实墙钟每前进多少 ms，判定时钟
  // 就应该跟着前进多少 ms，插值生效时这个差值应该稳定接近 0；量化生效（未插值）时判定时钟会连续
  // 几帧原地不动、再一次性跳过整个量化步长，抖动标准差会明显更大。核实方实测基线（本仓真实生产
  // 接线）sd=0.53-0.68ms（4 次独立测量），拔掉插值（M1：`AudioClock.getCurrentTimeMs()` 直接
  // `return sourceTimeMs`）之后 sd=4.91ms——两者相差近一个数量级，阈值取中点量级的 `2ms`，
  // 两侧都留有余量。
  //
  // 后台采样仍然沿用本文件已经验证过安全的手法（`page.evaluate()` 返回的 `Promise` 被 Node 侧
  // 持有引用但不立即 `await`，点击循环跑完后再读——见本用例下方点击循环与其后的
  // `await interpolationPromise`，原理与教训见 git 历史里这段注释曾经记录的三次实测排查）。
  // ---------------------------------------------------------------------------------------
  const interpolationPromise: Promise<{ perfMs: number; prodMs: number | null }[]> = page.evaluate(() => {
    return new Promise<{ perfMs: number; prodMs: number | null }[]>((resolve) => {
      const w = window as unknown as { __owGameplayRuleset?: () => { lastDeliveryKeyMs?: number | null } | null }
      const samples: { perfMs: number; prodMs: number | null }[] = []
      const TARGET_SAMPLES = 200
      function tick() {
        const rs = w.__owGameplayRuleset ? w.__owGameplayRuleset() : null
        const prodMs = rs && typeof rs.lastDeliveryKeyMs === 'number' ? rs.lastDeliveryKeyMs : null
        samples.push({ perfMs: performance.now(), prodMs })
        if (samples.length >= TARGET_SAMPLES) resolve(samples)
        else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  })

  // 24f：计数与 `AudioContext.currentTime` 在同一次 evaluate 里同步读（计数先、ctx 后，间隔微秒级），供旧口径取证。
  const readClickCount = () =>
    page.evaluate(() => {
      const w = window as unknown as { __owMetronomeClickCount: () => number; __owAudioContext?: AudioContext }
      const count = w.__owMetronomeClickCount()
      return { count, ctx: w.__owAudioContext ? w.__owAudioContext.currentTime : null }
    })
  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  // 与 24bc MU2/MU3 用例同一手法：overshoot 超过半个物件间距（375ms）就跳过这次点击，不要求
  // 全部命中，只要求"大体上正常打这份图"以维持健康值（本用例的断言完全不依赖 combo/HP 数字本身）。
  const OVERSHOOT_SKIP_THRESHOLD_MS = 400

  let actualA = NaN
  let clickCountA = NaN
  let ctxA: number | null = null
  let actualB = NaN
  let clickCountB = NaN
  let ctxB: number | null = null

  for (const c of circles) {
    const actualTrackTimeMs = await waitUntilTrackTimeReal(page, c.timeMs)
    if (actualTrackTimeMs - c.timeMs <= OVERSHOOT_SKIP_THRESHOLD_MS) {
      const canvas = transform.toCanvas(c.x, c.y)
      await clickAt(page, box.left + canvas.x, box.top + canvas.y)
    }

    // 观测点 A：物件 i=2（名义 2000ms）点完之后，拍子中段（beatIndex 4 的区间 [2000,2500)）。
    if (c.timeMs === circles[2]!.timeMs && Number.isNaN(actualA)) {
      actualA = await waitUntilTrackTimeReal(page, 2250)
      const readA = await readClickCount()
      clickCountA = readA.count
      ctxA = readA.ctx
    }
    // 观测点 B：物件 i=26（名义 20000ms）点完之后，拍子中段（beatIndex 40 的区间 [20000,20500)），
    // 与 A 相隔约 18 秒真实播放时间、理论上 36 个拍点边界。
    if (c.timeMs === circles[26]!.timeMs && Number.isNaN(actualB)) {
      actualB = await waitUntilTrackTimeReal(page, 20250)
      const readB = await readClickCount()
      clickCountB = readB.count
      ctxB = readB.ctx
      break // 断言要用到的两个观测点都已经拿到，没必要再点完剩下 4 个物件。
    }
  }

  // 后台采样的读取点：`interpolationPromise` 在点击循环开始前就已经被 `page.evaluate()` 创建并被
  // Node 持有引用——点击循环到这里已经真实经过约 18 秒（A→B），远超 200 帧 rAF 需要的约 3.2 秒，
  // 这里 `await` 时应该早已 resolve。
  //
  // 02g：上面「约 3.2 秒」是 60 Hz（一帧 16.7ms）时代的说法。本机 `--gpu`（D3D11 / RTX 4060，RDP 会话）
  // 一帧约 31ms（02g 第二阶段只读探针与 `e2e.mjs --gpu` 同一套启动参数：about:blank 150 帧 p50=31.20；
  // 24g 的选歌屏同量级：`24g-evidence/raf-cadence.txt` n=96，p50=31.30），
  // 200 帧要约 6.3 秒——点击循环的约 18 秒对它同样富余，所以这条只订正数字，判定不变。
  const interpolationSamples = await interpolationPromise
  expect(interpolationSamples.length, '200 次 rAF 采样应该在背景的真实点击窗口内跑满（不阻塞点击/判定）').toBe(200)
  // -------------------------------------------------------------------------------------------
  // 24d 号票修复轮 5b（leader 裁定）：上一版判据（相邻帧步长残差的**标准差**）对帧间隔抖动敏感——
  // `stepClockInterpolation` 的阻尼是"先按真实墙钟步长外推，再把结果向源时钟真值拉近一截"
  // （`dampContinuously`），真实帧间隔一旦偶尔变大（负载重时常见），这一帧的阻尼力度按设计会
  // 更强地把结果拉向源时钟，产生一个**合法但偏大**的残差尖峰——这不是插值坏了，是插值在按设计
  // 追一次真正的漂移。标准差这个统计量对少数尖峰很敏感，会把"正确但偶发的大残差"和"错误、
  // 频繁的大残差"混在一起，负载重时可能单纯因为尖峰变多就跨过阈值。
  //
  // 残差公式本身不变：`(prod[k]-prod[k-1]) − (perf[k]-perf[k-1])×rate`（本用例夹具恒为 MU、
  // 不带任何变速 mod，`rate` 直接按 1 代入，不用另外接生产的 `currentRate` 访问器）——插值正确时
  // 每一帧的残差应该都很小（真正的大幅修正很罕见，见上），不插值时（M1：`getCurrentTimeMs()`
  // 直接返回未插值的量化源时钟）残差会在 0（连续几帧卡在同一个量化台阶，与真实墙钟步长的差恰好
  // 等于墙钟步长本身）与量化步长附近（台阶跳变那一帧，真实经过的墙钟时间被"一次性找平"）之间
  // 大幅摆动，且这种摆动发生在**几乎每一帧**（量化步长 ≈20.317ms 与典型帧间隔 ≈16.7ms 量级
  // 接近），不是插值那种"偶尔一次"的尖峰。
  //
  // 换用**残差绝对值的中位数**（对少数尖峰不敏感，插值场景下"大多数帧残差很小"这个大多数直接
  // 决定了中位数；不插值场景下"几乎每一帧都在摆动"这个大多数同样决定了中位数，两者中位数量级
  // 差异不会被少数尖峰抹平）代替标准差。阈值与两种场景各自的实测分布见下方注释（云端复测，含
  // 人为负载注入）。
  // -------------------------------------------------------------------------------------------
  {
    const residuals: number[] = []
    for (let i = 1; i < interpolationSamples.length; i++) {
      const prev = interpolationSamples[i - 1]!
      const cur = interpolationSamples[i]!
      if (prev.prodMs === null || cur.prodMs === null) continue
      const perfDeltaMs = cur.perfMs - prev.perfMs
      if (perfDeltaMs < 5) continue // 同一帧内的重复读取（理论上不该发生），跳过避免除零级噪声。
      const RATE = 1 // 本用例夹具恒为 MU、不带任何变速 mod。
      residuals.push(cur.prodMs - prev.prodMs - perfDeltaMs * RATE)
    }
    expect(residuals.length, '应该采到足够多可比较的相邻样本对').toBeGreaterThan(50)
    const absResiduals = residuals.map((r) => Math.abs(r)).sort((a, b) => a - b)
    const median = absResiduals[Math.floor(absResiduals.length / 2)]!
    const p90 = absResiduals[Math.floor(absResiduals.length * 0.9)]!
    const p99 = absResiduals[Math.floor(absResiduals.length * 0.99)]!
    // 24d 号票修复轮 5b 诊断（定阈值用，凭真实分布定，不凭理论推导）——留着这行 console.log 的
    // 理由：opus 核实/未来复测想核对阈值是否还站得住，不用重新改测试文件加日志。
    console.log('[24D-JITTER-DIAG] ' + JSON.stringify({ n: residuals.length, median: Number(median.toFixed(3)), p90: Number(p90.toFixed(3)), p99: Number(p99.toFixed(3)), max: Number(absResiduals[absResiduals.length - 1]!.toFixed(3)) }))
    // 24d 号票修复轮 6（核实第 5 轮指出修复轮 5b 的阈值余量算错了）：round 5b 曾经写"两侧都留一个
    // 数量级余量"——不成立。插值侧（无负载基线 0.403ms、云端真实共租户负载 load 29-35 下 13 个
    // 样本 0.365-0.445ms、本机人为忙循环负载 5 次 0.245-0.496ms）约 6-7 倍于旧阈值 3ms 的下界，
    // 但 M1（拔插值）侧只有 3.717-3.817ms，距旧阈值 3ms 只有约 1.24 倍——旧阈值定得太贴近 M1，
    // 不是"两侧对称留余量"。
    //
    // 根因（核实方指出，比 round 5b"与量化步长 ≈20.317ms 同量级"这个说法更准确）：M1 的中位数
    // 不是直接等于量化步长本身，而是**两个周期性过程的差频**——rAF 约 60Hz（帧间隔 ≈16.67ms）与
    // 音频回调约 49Hz（步长 ≈20.317ms，即量化台阶宽度）之间的拍频，≈20.317−16.67≈3.65ms，与实测
    // 3.7ms 吻合。这个数字**不是**"无插值"这件事本身的稳健信号——它依赖两个频率恰好有这么大的
    // 差，如果某台机器的真实帧率更接近音频回调频率（≈49Hz），这个差频会塌缩到接近 0，M1 会漏抓；
    // 本机 headless rAF 锁垂直同步、真实测试环境里掉帧是整帧跳过（约 33ms 步进）不是频率漂移，
    // 所以本轮复测 M1 仍然稳定命中，但这个"两个频率恰好差这么多"的前提不是本票能保证的不变量，
    // 如实记下、不过度声称阈值在所有硬件上都稳健。
    //
    // 新阈值 1.5ms：两侧中位数几何平均 √(0.4×3.75)≈1.22，取 1.5 留一点偏向插值一侧的余量——插值
    // 侧约 3-4.7 倍余量，M1 侧约 2.5 倍余量，比旧阈值（插值侧 6-7 倍、M1 侧仅 1.24 倍）更平衡。
    //
    // 02g 订正（2026-10-18，本机 `--gpu`：D3D11 / RTX 4060，RDP 会话，一帧 ≈31ms，不是上面几段的 60 Hz / 16.67ms）：
    // 上面「≈3.65ms 差频」的前提（rAF≈60Hz）在本机不成立。本机一次运行的 `[24D-JITTER-DIAG]` 读数（本用例各 ×3，n=199 对）：
    //   插值（HEAD）      median 0.682 / 0.689 / 0.595 ms，p90 1.456 / 1.860 / 1.578，p99 2.326 / 3.640 / 2.469；
    //   拔插值（M1）      median 1.975 / 2.075 / 1.975 ms，p90 5.532 / 7.735 / 6.632，p99 9.635 / 10.535 / 9.735。
    // 阈值 1.5ms 对两侧仍是对的（HEAD 3/3 过、M1 3/3 红），但余量变了：插值侧约 2.2 倍（比云端的 3-4.7 倍小），M1 侧只有约 1.3 倍
    // （云端 2.5 倍）。M1 侧中位数在本机比 60 Hz 时低，原因没有做进一步分析（推断与帧间隔和音频台阶 ≈20.3ms 的拍频关系变了有关，
    // 未验证）。n=3 不足以排除偶发漏抓，只记下读数、不改阈值；要换阈值需要更多次的 M1 读数。
    expect(
      median,
      `生产判定时钟（ruleset.lastDeliveryKeyMs，即 clock.getCurrentTimeMs() 真正喂给判定循环的值）` +
        `逐帧步长相对真实墙钟步长的残差绝对值中位数应该很小（24d 号票修复轮 6：无负载基线中位数` +
        `0.403ms、云端真实共租户负载 load 29-35 下 13 样本 0.365-0.445ms、本机人为忙循环负载 5 次` +
        `0.245-0.496ms，三者同量级；拔插值（M1）中位数 3.717-3.817ms，是 rAF≈60Hz 与音频回调` +
        `≈49Hz 的差频 ≈3.65ms，与量化步长 ≈20.317ms 本身不是一回事；阈值取两侧中位数几何平均` +
        `附近、略偏向插值一侧的 1.5ms；02g 本机 --gpu 一帧≈31ms 下的读数：插值 0.595-0.689ms、` +
        `拔插值 1.975-2.075ms，各 3 次）——实际中位数=${median.toFixed(3)}ms，` +
        `残差样本=${JSON.stringify(residuals.slice(0, 10).map((j) => Number(j.toFixed(2))))}...`,
    ).toBeLessThan(1.5)
  }

  const timingPoint: TimingControlPoint = { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false }
  const beatIndexA = beatIndexAt(timingPoint, actualA)
  const beatIndexB = beatIndexAt(timingPoint, actualB)
  const expectedNewBeats = beatIndexB - beatIndexA
  const actualNewBeats = clickCountB - clickCountA
  expect(expectedNewBeats, `两个观测点都应该落在拍子中段、不应该恰好卡在边界（actualA=${actualA}, actualB=${actualB}）`).toBeGreaterThan(0)

  // ---- 被测性质（24f 起）：逐拍普查 ----
  // 两个观测点之间跨越的拍点边界是 beatIndexA+1 .. beatIndexB（timing point 在 0、beatLength=500，拍点 = 序号 × 500）。
  const { starts, stops, capture } = await page.evaluate(() => {
    const w = window as unknown as {
      __owMetronomeStartCalls?: readonly MetronomeStartRecord[]
      __owMetronomeStopCalls?: readonly MetronomeStopRecord[]
      __owTrackTimeCapture?: TrackTimeCapture
    }
    return { starts: w.__owMetronomeStartCalls ?? [], stops: w.__owMetronomeStopCalls ?? [], capture: w.__owTrackTimeCapture ?? null }
  })
  expect(capture, '主音轨的起播捕获应该已经就绪').not.toBeNull()
  const beatMsList = Array.from({ length: expectedNewBeats }, (_, i) => (beatIndexA + 1 + i) * timingPoint.beatLength)
  const census = beatCensus(starts, stops, capture!, beatMsList)

  // ---- 旧口径：计数差照常算出，记成 annotation，不参与断言（取证用，见头注释「24f 号票改判据」）----
  // 「已排未响」：观测点读取那一刻，`ctxAtCall <= 读取 ctx < when`（计数已经含它，但它还没出声）。
  const pendingAt = (ctx: number | null) =>
    ctx === null
      ? []
      : starts
          .filter((r) => r.ctxAtCall <= ctx && r.whenSec > ctx && !wasCancelledBeforeSounding(r, stops))
          .map((r) => ({ beatMs: Math.round((r.whenSec - contextTimeAtRawTrackTime(capture!, 0)) * 1000), ctxAtCall: Number(r.ctxAtCall.toFixed(4)), whenSec: Number(r.whenSec.toFixed(4)), leadMs: Number(((r.whenSec - ctx) * 1000).toFixed(1)) }))
  const oldCountDiff = {
    expectedNewBeats,
    actualNewBeats,
    off: actualNewBeats - expectedNewBeats,
    clickCountA,
    clickCountB,
    ctxA,
    ctxB,
    pendingAtA: pendingAt(ctxA),
    pendingAtB: pendingAt(ctxB),
    census: { beats: beatMsList.length, missing: census.missing, doubled: census.doubled },
  }
  testInfo.annotations.push({ type: '24f-old-count-diff', description: JSON.stringify(oldCountDiff) })
  console.log('[24F-OLD-COUNT] ' + JSON.stringify(oldCountDiff))

  expect(
    census.missing,
    `观测点 A（谱面 ${actualA}ms，beatIndex=${beatIndexA}）到 B（谱面 ${actualB}ms，beatIndex=${beatIndexB}）之间跨越的 ${expectedNewBeats} 个拍点里，` +
      `以下拍点（谱面 ms）没有任何一条未被取消、when 落在拍点音频时刻 ±1.5ms 内的 start()：${JSON.stringify(census.missing)}`,
  ).toEqual([])
  expect(census.doubled, `以下拍点有多于一条的 start()（双响）：${JSON.stringify(census.doubled)}`).toEqual([])

  await reportStallLoad(page, 'osu MU 逐拍绝对计数')
  expect(errors, `节拍器逐拍精度用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
