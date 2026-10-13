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
// 拔线点：`src/engine/AudioClock.ts` 的帧间插值（把 `getCurrentTimeMs()` 换回「直接返回
// `rawSourceTimeMs()`」）必须让这条用例精确变红——证据见 `.tmp/24d-report.md`。

import { test, expect } from '@playwright/test'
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
import { rawTrackTimeMsFromAnchors, type TrackTimeCapture } from './helpers/trackTime.ts'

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

test('osu MU：beatLength=500 时，两个真实观测点之间跨越的拍点必须逐一响过（绝对计数）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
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

  const readClickCount = () => page.evaluate(() => (window as unknown as { __owMetronomeClickCount: () => number }).__owMetronomeClickCount())
  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  // 与 24bc MU2/MU3 用例同一手法：overshoot 超过半个物件间距（375ms）就跳过这次点击，不要求
  // 全部命中，只要求"大体上正常打这份图"以维持健康值（本用例的断言完全不依赖 combo/HP 数字本身）。
  const OVERSHOOT_SKIP_THRESHOLD_MS = 400

  let actualA = NaN
  let clickCountA = NaN
  let actualB = NaN
  let clickCountB = NaN

  for (const c of circles) {
    const actualTrackTimeMs = await waitUntilTrackTimeReal(page, c.timeMs)
    if (actualTrackTimeMs - c.timeMs <= OVERSHOOT_SKIP_THRESHOLD_MS) {
      const canvas = transform.toCanvas(c.x, c.y)
      await clickAt(page, box.left + canvas.x, box.top + canvas.y)
    }

    // 观测点 A：物件 i=2（名义 2000ms）点完之后，拍子中段（beatIndex 4 的区间 [2000,2500)）。
    if (c.timeMs === circles[2]!.timeMs && Number.isNaN(actualA)) {
      actualA = await waitUntilTrackTimeReal(page, 2250)
      clickCountA = await readClickCount()
    }
    // 观测点 B：物件 i=26（名义 20000ms）点完之后，拍子中段（beatIndex 40 的区间 [20000,20500)），
    // 与 A 相隔约 18 秒真实播放时间、理论上 36 个拍点边界。
    if (c.timeMs === circles[26]!.timeMs && Number.isNaN(actualB)) {
      actualB = await waitUntilTrackTimeReal(page, 20250)
      clickCountB = await readClickCount()
      break // 断言要用到的两个观测点都已经拿到，没必要再点完剩下 4 个物件。
    }
  }

  // 后台采样的读取点：`interpolationPromise` 在点击循环开始前就已经被 `page.evaluate()` 创建并被
  // Node 持有引用——点击循环到这里已经真实经过约 18 秒（A→B），远超 200 帧 rAF 需要的约 3.2 秒，
  // 这里 `await` 时应该早已 resolve。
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
    expect(
      median,
      `生产判定时钟（ruleset.lastDeliveryKeyMs，即 clock.getCurrentTimeMs() 真正喂给判定循环的值）` +
        `逐帧步长相对真实墙钟步长的残差绝对值中位数应该很小（24d 号票修复轮 6：无负载基线中位数` +
        `0.403ms、云端真实共租户负载 load 29-35 下 13 样本 0.365-0.445ms、本机人为忙循环负载 5 次` +
        `0.245-0.496ms，三者同量级；拔插值（M1）中位数 3.717-3.817ms，是 rAF≈60Hz 与音频回调` +
        `≈49Hz 的差频 ≈3.65ms，与量化步长 ≈20.317ms 本身不是一回事；阈值取两侧中位数几何平均` +
        `附近、略偏向插值一侧的 1.5ms）——实际中位数=${median.toFixed(3)}ms，` +
        `残差样本=${JSON.stringify(residuals.slice(0, 10).map((j) => Number(j.toFixed(2))))}...`,
    ).toBeLessThan(1.5)
  }

  const timingPoint: TimingControlPoint = { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false }
  const beatIndexA = beatIndexAt(timingPoint, actualA)
  const beatIndexB = beatIndexAt(timingPoint, actualB)
  const expectedNewBeats = beatIndexB - beatIndexA
  const actualNewBeats = clickCountB - clickCountA

  expect(expectedNewBeats, `两个观测点都应该落在拍子中段、不应该恰好卡在边界（actualA=${actualA}, actualB=${actualB}）`).toBeGreaterThan(0)
  expect(
    actualNewBeats,
    `观测点 A（谱面时间 ${actualA}ms，beatIndex=${beatIndexA}，节拍器计数=${clickCountA}）到观测点 B` +
      `（谱面时间 ${actualB}ms，beatIndex=${beatIndexB}，节拍器计数=${clickCountB}）之间应该跨越 ${expectedNewBeats} 个拍点，` +
      `节拍器计数实际只增加了 ${actualNewBeats}——差额就是被漏掉的拍`,
  ).toBe(expectedNewBeats)

  expect(errors, `节拍器逐拍精度用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 修复轮 1（leader 裁定第 4 条）：票面验收 2（“判定时刻是否被量化”）必须实测，不接受“同源推断”。
//
// 24d 号票修复轮 3（核实第 2 轮缺陷 8）：核实方指出修复轮 1/2 的方法（“提前 leadMs 去点”，用
// `waitUntilTrackTimeReal` 把“真实时刻 → 谱面时刻”对齐后立刻派发按键）量出来的残差 sd 4.8-7.0ms
// 量的是**测试侧 `waitUntilTrackTimeReal` 往返派发的颗粒度**，不是产品判定时钟的量化——核实方
// 用页面内自己记录派发时刻（P-judge 方法）实测同一件事只有 0.32ms，量级差了一个数量级，旧方法
// 混进了测试基础设施自己的噪声。改法：不再依赖 Node<->浏览器往返计时，改成**页面内部**驱动
// `requestAnimationFrame` 循环，用独立测试时钟 `__owCurrentTrackTimeMs()` 判断“到点了没”，命中
// 那一刻立刻在同一帧内用 `performance.now()` 记下派发时刻——整个“判断+点击+记时刻”都在浏览器
// 主线程同一个任务里完成，不经过任何 IPC 往返，测的才是产品判定链路本身的抖动。
//
// 残差怎么算：物件的谱面时刻（`circles[i].timeMs`）加上判定读出的 `HitEvent.timeOffsetMs`，减去
// 派发那一刻的 `performance.now()`——如果判定时钟连续、无量化，这个残差对同一局游戏应该是一个
// 常数（等于“谱面时间原点”对应的 `performance.now()` 基准，随物件不变）；量化/抖动会在残差序列
// 里表现成围绕这个常数的散布，标准差就是量化/抖动的度量。
//
// 判定结果读 `Gameplay.svelte` 已有的测试专用只读钩子 `window.__owLastHitEvents`（23b 号票新增，
// `tests/24b-challenge-mods.spec.ts`/`tests/gameplay-rate-wiring.spec.ts` 已有先例）——只在
// `finishRun` 分支赋值一次，因此必须等结算页出现之后再读（同两份先例的既有写法）；按物件原始下标
// 一一对应（`circles[i]` 对 `hitEvents[i]`，同一局游戏内判定按物件时间顺序推进，这个对应关系是
// 已经验证过的既有假设，本文件第一版量化用例就是这么配对的）。
//
// 本用例不对“是否量化”本身做硬断言——leader 原话“证实就补数值断言，没证实就写数据”：数据写进
// 下面的 `console.log`（云端拉回的 `logs/playwright.log` 里能看到）与 `.tmp/24d-report.md`。
// 核实方 P-judge 基线 0.32ms（本仓当前接线）——按票面验收 2 的结论是“未证实判定时刻存在与
// `AudioContext.currentTime` 台阶同量级（约 20ms）的显著量化”，本用例复测残差 sd 供直接与这个
// 基线比对量级，仍然不做硬断言——阈值取多少算“显著”是判断题不是测量题，交给读日志的人判断。
// -------------------------------------------------------------------------------------------
test('osu：判定读时钟的量化实测——页面内用 performance.now() 记录派发时刻的判定残差标准差（P-judge 方法）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = Array.from({ length: 20 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 2000 + i * 600,
  }))
  // 见本文件第一条用例头注释“教训”一节——不点整份图/物件间隔不均匀时，默认 HPDrainRate:5 有拟合出
  // 病态掉血速率提前结束游玩的风险；本用例断言完全不依赖血量/结算胜负，直接换成 0 更干脆。
  const osu = buildOsu(circles).replace('HPDrainRate:5', 'HPDrainRate:0')
  const osz = buildOsz(osu, 'pjudge24d.osu', 16000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'pjudge24d.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const clientObjs = circles.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { i: circles.indexOf(c), t: c.timeMs, cx: box.left + canvas.x, cy: box.top + canvas.y }
  })

  // 页面内部驱动：按独立测试时钟到点就点，同一帧内记下派发时刻——见上方用例头注释「方法说明」。
  const dispatches = await page.evaluate(
    (objs) =>
      new Promise<{ i: number; p: number; helper: number }[]>((resolve) => {
        const w = window as unknown as { __owCurrentTrackTimeMs: () => number }
        const stage = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
        const result: { i: number; p: number; helper: number }[] = []
        let i = 0
        const click = (ob: { cx: number; cy: number }): void => {
          const init = { clientX: ob.cx, clientY: ob.cy, button: 0, bubbles: true, cancelable: true }
          stage.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }))
          stage.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }))
        }
        const tick = (): void => {
          const helper = w.__owCurrentTrackTimeMs()
          while (i < objs.length && helper >= objs[i]!.t) {
            const p = performance.now()
            click(objs[i]!)
            result.push({ i: objs[i]!.i, p, helper })
            i++
          }
          if (i >= objs.length) {
            resolve(result)
            return
          }
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    clientObjs,
  )

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20000 })

  const hitEvents = await page.evaluate(
    () => (window as unknown as { __owLastHitEvents?: readonly { timeOffsetMs: number; hasHitWindows: boolean }[] }).__owLastHitEvents ?? [],
  )

  const resid: number[] = []
  for (const d of dispatches) {
    const hit = hitEvents[d.i]
    if (!hit || !hit.hasHitWindows) continue
    resid.push(circles[d.i]!.timeMs + hit.timeOffsetMs - d.p)
  }

  let residualSd: number | null = null
  if (resid.length > 0) {
    const mean = resid.reduce((a, b) => a + b, 0) / resid.length
    residualSd = Math.sqrt(resid.reduce((s, r) => s + (r - mean) ** 2, 0) / resid.length)
  }

  // eslint-disable-next-line no-console -- 数据性输出：证实/证伪“量化”要看的是这份原始数据，不是
  // 某个派生的布尔断言（见文件头注释“没证实就写数据”）。云端拉回 logs/playwright.log 里可见。
  console.log(
    `[24d 判定量化实测·P-judge] dispatches=${dispatches.length} hits=${hitEvents.length} ` +
      `resid(ms)=${JSON.stringify(resid.map((r) => Number(r.toFixed(3))))} ` +
      `残差sd=${residualSd !== null ? residualSd.toFixed(3) : 'n/a'}ms` +
      `（核实方 P-judge 基线 0.32ms，供比对量级；本文件此前 leadMs/waitUntilTrackTimeReal 方法测出的` +
      ` 4.8-7.0ms 量的是测试侧派发颗粒度，不是产品的量化，已弃用）`,
  )

  // 唯一的硬断言：机制本身跑通了（真的采到了判定数据），不对"是否量化"这个待证事实做断言。
  expect(resid.length, `应该采到至少半数的计时判定（${circles.length} 个物件里）,采到 ${resid.length} 个`).toBeGreaterThanOrEqual(
    Math.ceil(circles.length / 2),
  )
  expect(errors, `判定量化实测用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 1（leader 第二次裁定第三条）：前瞻调度的证据从"漏拍计数"改成"时序精度"——
// §3 已经测出仅插值时计数断言也经常全绿，计数本身证明不了前瞻调度在起作用。这里直接钩住节拍器
// 那只 `AudioBufferSourceNode` 真正 `start(when)` 时传的 `when` 参数，与这一拍"精确应该在哪个
// AudioContext 时刻响"独立算出来的值比较——数值断言，容差 1ms。
//
// 识别"这次 start() 是不是节拍器的那一声"：`SamplePlayer.ts` 的 `metronomeClickSpec().
// durationMs=60`（`src/audio/SamplePlayer.ts`）是全站唯一固定为 60ms 的合成音——本仓其余打击音
// 时长表（`src/skin/audio/hitSounds.ts`）最接近的是 `normal-hitnormal` 的 65ms，与 60ms 相差
// 5ms，换算成 `AudioBuffer.duration`（采样率 44100 下取整到样本）后两者差约 5ms，远大于下面用的
// 1ms 容差，`Math.abs(duration-0.06)<0.001` 不会撞车。**不用 `__owMetronomeClickCount` 计数增量
// 做识别**——已实测踩坑：计数的 `#metronomeClickCount++` 发生在 `source.start()`**返回之后**
// （调用方 `playMetronomeClick` 里，本页面补丁拦不到"之后"），而"取消上一条待响排定"的减量发生在
// **本次 `start()` 调用之前**——两者不同步，在 `start()` 内部同步读计数只会读到"上一条的计数已经
// 减完、这一条还没加上"的中间态，把有效的排定错判成"没有增量、不是节拍器"。
//
// "精确应该在哪个 AudioContext 时刻响"：不读 AudioClock 内部状态（那是在拿生产代码验证生产代码），
// 而是用 `tests/helpers/trackTime.ts` 已经独立验证过的 `window.__owTrackTimeCapture`（拦截主音轨
// `AudioBufferSourceNode.start()` 重建出的锚点，与生产的 `AudioClock.contextTimeAtTrackTime()` 是
// 完全独立的两条路径）反过来推——但**全程只在"原始 buffer 位置"（raw）这个坐标系里做代数，不经过
// "谱面时间"（track time）**：`rawTrackTimeMsFromAnchors(anchors, t)` 是纯粹的"锚点 + AudioContext
// 时刻 → buffer 原始位置"线性外推，不牵涉 outputLatency——可以代数证明它与 `AudioClock` 内部同名
// 私有换算（`play()` 里喂给 `source.start(whenSec, bufferOffsetSec)` 的那条线）严格重合：两边喂给
// `.start()` 的参数本身就是纯几何量，不是"当场重新估出来的近似值"。
//
// 早先版本经过"谱面时间"中转（先减一次 outputLatencyMs 得 track time，再加回同一个值换算回
// context time），这一步在纯代数上恰好互相抵消、理应零误差——但云端实测出一个稳定的 -32ms 偏差，
// 逐项核对后发现：这个"互相抵消"只在**两次用的是同一个** outputLatency 取值时才成立，而
// `AudioClock.outputLatencyMs` 在**它自己构造那一刻**冻结（`src/engine/AudioClock.ts:96`），
// `armMainTrackCapture` 却在稍晚的"主音轨真正 start()"那一刻当场重读 `ctx.outputLatency`
// （`tests/helpers/trackTime.ts:220-227`，09-08 那次"跨局漂移"修正故意改成的行为）——headless
// Chromium 的 `outputLatency` 在这两个时刻之间仍在爬升，二者可以相差几十毫秒，量级与观测偏差吻合。
// 这不是 `AudioClock` 的 bug（它自己的读写全程用同一个冻结值，内部完全自洽），是这条独立校验路径
// 自身的测量噪声——干脆不引入它：raw 坐标系里两边都不需要 outputLatency，误差来源直接被消掉，
// 而不是靠放宽容差掩盖。
//
// 24d 号票修复轮 2（leader 裁定，核实方 v-24d 指出"相对中位样本自己的 raw 位置找网格"本质上是
// 差分，测不出"整体固定提前/推迟同一个量"这类真实缺陷——M3（AudioClock.ts 里 contextTimeAtTrackTime
// 整体 +20ms）与 M7/M8（D13 相关的整拍 32ms 偏差）都不会被相对相位判据抓到，因为相位基准自己也
// 跟着偏了同一个量，差分之后互相抵消）：改成**绝对相位 0**——本票修复轮 2 同时把
// `AudioClock.contextTimeAtTrackTime()` 改成只加 `userOffsetMs`（本用例的夹具全程未校准，
// `userOffsetMs=0`），不再加 `outputLatencyMs`（见该方法文档）；`[TimingPoints]` 的起点是
// `0,500,...`（timing point time=0），节拍器的拍点边界在谱面时间轴上恒为 `n*500`——production
// 换算出来的 raw 位置因此应该精确落在 raw=`n*500 + 0` 这个**已知、不需要从样本反推**的绝对网格
// 上。不再需要任何"相对"技巧，网格相位就是 0，与 outputLatency/firstHitTimeMs 都无关。
//
// 拔线点：`Gameplay.svelte:901` 把 `clock.contextTimeAtTrackTime(...)` 换回 `null`（等价于前瞻调度
// 被拔掉、退化成"总是立即播放"）必须让这条用例精确变红——排定时刻会普遍偏离精确音频时刻。
//
// 24d 号票修复轮 3（核实第 2 轮缺陷 1/5）：比较对象从"传给 start() 的 when 参数"改成"实际起播
// 时刻 max(when, ctxAtCall)"——核实方指出旧判据看不到前瞻失效，因为"排定请求晚到、落地时已经过去、
// Web Audio 立即播放"这条路径里 `when` 参数本身仍然精确等于目标（`SamplePlayer.playMetronomeClick`
// 把过去的 `contextTimeSec` 原样传给 `start()`，见该方法文档），误差只体现在"什么时候真的响"，
// 不体现在"传了什么参数"上。改查实际起播时刻之后，`metronome.ts` 前瞻分支被拔掉
// （`estimatedLookaheadMs` 强制返回 0）应该让这条用例精确变红——见 `.tmp/24d-mut/` 变异证据。
// -------------------------------------------------------------------------------------------

/** 把 `rawMs` 对齐到绝对相位 0、间距 `gridMs` 的最近网格点——纯 raw 坐标系操作，不牵涉
 *  outputLatency，见上方用例头注释「绝对相位 0」一节。 */
function nearestGridRawMs(rawMs: number, gridMs: number): number {
  return gridMs * Math.round(rawMs / gridMs)
}

/** `rawTrackTimeMsFromAnchors` 的代数逆——给定目标 raw 位置，求它在哪个 AudioContext 时刻出现。
 *  夹具全程 1x 不变速/不 seek，`rateAnchors` 恒只有一段，不需要"落在哪一段"的搜索。 */
function contextTimeAtRawTrackTime(capture: TrackTimeCapture, rawTrackTimeMs: number): number {
  const anchor = capture.rateAnchors[0]!
  const elapsedSec = (rawTrackTimeMs - anchor.anchorRawTrackTimeMs) / (1000 * anchor.rate)
  return anchor.anchorContextTimeSec + elapsedSec
}

/** 装上"这次 start() 是不是节拍器那一声"的识别补丁——见上方用例头注释的识别方法。必须在导航前
 *  调用（`page.addInitScript` 的要求），且应该排在 `installTrackTimeCapture(page)` 之后：这样
 *  这里拦到的 `AudioBufferSourceNode.prototype.start` 已经是 trackTime.ts patch 过的版本，两层
 *  拦截通过 `.apply()` 链式调用，互不影响。
 *
 *  24d 号票修复轮 2（核实方缺陷 3，P-double 手法移植）：同时拦截 `.stop()`，用自增 id 把
 *  同一个 source 的 start/stop 配对——不需要任何新的生产钩子（`SamplePlayer.ts` 的
 *  `getMetronomeSkippedReplayCount()` 没有接到 `window`，接一个新钩子要碰
 *  `Gameplay.svelte` 未授权的行），直接从"这个 source 是否在自己已经开始发声之后又被
 *  `.stop()` 过"这个可观测的音频行为本身判断有没有发生截断重播——与生产是否暴露计数无关。
 *
 *  24d 号票修复轮 3（核实方 P-fast/P-rate 手法移植）：每条记录额外带上调用那一刻的独立测试时钟
 *  `helper`（`__owCurrentTrackTimeMs()`）——供按拍归组统计"每一拍真正发声几次"（见
 *  `groupStartsByBeat`），不需要额外的生产钩子。 */
async function installMetronomeStartCapture(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(`(function () {
    window.__owMetronomeStartCalls = [];
    window.__owMetronomeStopCalls = [];
    // 24d 号票修复轮 4（核实第 3 轮缺陷 1，P-resume 手法移植）：门槛默认关闭（enabled=false），
    // 用来在"第一次出现真正排到未来的节拍器 start() 调用"那一刻自动触发暂停——见
    // enableResumePauseTrigger()/P-resume 回归用例文档。
    window.__ow24ResumeGuard = { enabled: false, armed: false, triggered: false, pendingId: null, pauseCtxTime: null };
    // 24d 号票修复轮 6（核实第 5 轮缺陷 D-A spec 覆盖洞）：round 5 用 setTimeout(when-ctxAtCall+
    // offsetMs) 算一个固定延迟去触发，问题是 ctx.currentTime 在这台 headless Chromium 上以约
    // 20ms 为步长量化——固定延迟算好之后，真正触发时读到的 ctx.currentTime 可能已经因为量化多走
    // 了一截，offset 定得再小也可能已经落进"这一拍早已自然放完"的区间，round 5b 选的 25/45ms
    // 两档因此都落进了"已听到"这一档，只验出"不截断"这个代理性质、验不出"不补声"这个真正要测的
    // 性质（核实第 5 轮 M-DA-refire 变异——放完不截断但删墓碑——整份 14/14 绿，没被任何用例抓到）。
    // 改用轮询：不预先算延迟，每隔 1ms 直接读一次活的 ctx.currentTime，一旦发现它已经
    // >=这一拍的 when 就立刻触发——这样触发时刻天然紧贴 when（最多晚一个量化步长，不会像固定延迟
    // 那样"越等越可能已经错过"），配合调用方在 armDAPauseUntilInWindow() 里做的前提断言
    // （whenSec <= pauseCtxTime < whenSec + outputLatencyMs）与有界重试，才能可靠踩进"已经起播、
    // 还没被听到"这个 D-A 真正要测的窗口。armed/triggered/pendingId/pauseCtxTime 可以被
    // 调用方重置以便在同一局里对下一拍重试（见 armDAPauseUntilInWindow() 文档"有界重试"一节）。
    window.__ow24DAGuard = { enabled: false, armed: false, triggered: false, pendingId: null, pauseCtxTime: null, whenSec: null };
    // 24d 号票修复轮 5（核实第 4 轮缺陷 D-A 修法的反面验证，M-DA-hard 精确复现）：与
    // __ow24DAGuard 同一套"按 offsetMs 精确定时"手法，但触发动作是 seek（window.__owRequestSeek），
    // 不是暂停——只有精确落在"这次点击已经起播、还没自然放完"这个窗口内 seek，才能真正区分
    // "seek 完整清空"与"暂停那种放完不截断"这两种行为（起播前/已放完这两种情形下两条路径表现
    // 完全一样，见 enableSeekTrigger() 文档，第一版反面验证用例就是没注意到这点，构造出的窗口
    // 落在"早已放完"，看不出 M-DA-hard 变异)。
    window.__ow24SeekGuard = { enabled: false, armed: false, triggered: false, offsetMs: 0, seekToMs: 0, pendingId: null, seekCtxTime: null };
    var nativeStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset) {
      var ctxTimeAtCall = this.context.currentTime;
      var duration = this.buffer ? this.buffer.duration : null;
      if (duration !== null && Math.abs(duration - 0.06) < 0.001) {
        var id = window.__owMetronomeStartCalls.length;
        this.__ow24id = id;
        var helper = window.__owCurrentTrackTimeMs ? window.__owCurrentTrackTimeMs() : null;
        window.__owMetronomeStartCalls.push({ id: id, whenSec: typeof when === 'number' ? when : ctxTimeAtCall, ctxAtCall: ctxTimeAtCall, helper: helper });
        var G = window.__ow24ResumeGuard;
        if (G.enabled && !G.armed && typeof when === 'number' && when > ctxTimeAtCall) {
          G.armed = true;
          G.pendingId = id;
          setTimeout(function () {
            var ctx = window.__owAudioContext;
            G.pauseCtxTime = ctx ? ctx.currentTime : null;
            G.triggered = true;
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          }, 0);
        }
        var D = window.__ow24DAGuard;
        if (D.enabled && !D.armed && typeof when === 'number' && when > ctxTimeAtCall) {
          D.armed = true;
          D.pendingId = id;
          D.whenSec = when;
          var pollD = setInterval(function () {
            var ctx = window.__owAudioContext;
            var nowCtx = ctx ? ctx.currentTime : 0;
            if (nowCtx >= when) {
              clearInterval(pollD);
              D.pauseCtxTime = nowCtx;
              D.triggered = true;
              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            }
          }, 1);
        }
        var S = window.__ow24SeekGuard;
        if (S.enabled && !S.armed && typeof when === 'number' && when > ctxTimeAtCall) {
          S.armed = true;
          S.pendingId = id;
          var seekDelayMs = Math.max(0, (when - ctxTimeAtCall) * 1000 + S.offsetMs);
          setTimeout(function () {
            // 24d 号票修复轮 5（云端复测坐实，与 pauseCtxTime 同一个道理）：seekCtxTime 必须在
            // 派发 seek 的同一个同步回调里读，不能靠调用方后续再发一次 page.evaluate() 去读——
            // 那次读取要经过 IPC 往返，读到的时刻会晚于 seek 真正生效的时刻，把"seek 之后的合法
            // 重排"误判成"seek 之前的调用"（用 ctxAtCall > 这个晚读的基准来过滤，会把真正发生在
            // seek 之后、但早于这次晚读的重排错误地滤掉）。
            var ctx = window.__owAudioContext;
            S.seekCtxTime = ctx ? ctx.currentTime : null;
            S.triggered = true;
            window.__owRequestSeek(S.seekToMs);
          }, seekDelayMs);
        }
      }
      return nativeStart.apply(this, arguments);
    };
    var nativeStop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function () {
      if (this.__ow24id !== undefined) {
        window.__owMetronomeStopCalls.push({ id: this.__ow24id, ctxAtCall: this.context.currentTime });
      }
      return nativeStop.apply(this, arguments);
    };
  })();`)
}

/** 见 `installMetronomeStartCapture` 文档——必须在确认真正进入游玩之后调用（同
 *  `enableDecodeInFlightPauseTrigger` 的"enabled 门槛"一节，理由相同：避免歌曲选择页/菜单本身
 *  的音效触发误报）。 */
async function enableResumePauseTrigger(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __ow24ResumeGuard: { enabled: boolean } }).__ow24ResumeGuard.enabled = true
  })
}

/** 24d 号票修复轮 6（核实第 5 轮缺陷 D-A spec 覆盖洞）：`__ow24DAGuard` 轮询 `ctx.currentTime`
 *  一越过某一拍的 `when` 就立刻触发暂停（见 `installMetronomeStartCapture` 里的定义与文档），
 *  把"触发时刻紧贴 when"这件事做到了能做到的最好，但 `ctx.currentTime` 本身的量化步长（约 20ms）
 *  仍然可能让某一次触发落在 `[whenSec, whenSec+outputLatencyMs)` 这个窗口之外（量化跳变恰好横跨
 *  整个窗口）——这不是逻辑错误，是量化步长与 `outputLatencyMs`（headless 环境约 32ms）这两个
 *  量级本来就接近，纯几率问题。有界重试：每次触发后立刻检查前提
 *  `whenSec <= pauseCtxTime < whenSec + outputLatencyMs`，不满足就点"继续"恢复播放、重置守护
 *  状态、等下一拍再试一次；重试次数耗尽仍不满足就明确抛错（不能吞掉，那样测试会在没有真正验证
 *  过目标窗口的情况下悄悄通过）。返回值是触发命中那一拍的完整信息，调用方接着做真正的业务断言
 *  （恢复后这一拍响了几次）。 */
async function armDAPauseUntilInWindow(
  page: import('@playwright/test').Page,
  outputLatencyMs: number,
  maxAttempts = 6,
): Promise<{ pendingId: number; whenSec: number; pauseCtxTime: number }> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await page.evaluate(() => {
      const G = (window as unknown as { __ow24DAGuard: { enabled: boolean; armed: boolean; triggered: boolean; pendingId: number | null; pauseCtxTime: number | null; whenSec: number | null } })
        .__ow24DAGuard
      G.enabled = true
      G.armed = false
      G.triggered = false
      G.pendingId = null
      G.pauseCtxTime = null
      G.whenSec = null
    })
    await expect
      .poll(async () => page.evaluate(() => (window as unknown as { __ow24DAGuard: { triggered: boolean } }).__ow24DAGuard.triggered), {
        timeout: 15000,
        message: `armDAPauseUntilInWindow 第 ${attempt} 次尝试：应该在合理时间内触发一次排到未来的节拍器 start() 调用`,
      })
      .toBe(true)
    const state = await page.evaluate(
      () =>
        (window as unknown as { __ow24DAGuard: { pendingId: number | null; pauseCtxTime: number | null; whenSec: number | null } })
          .__ow24DAGuard,
    )
    expect(state.pendingId, `armDAPauseUntilInWindow 第 ${attempt} 次尝试：前提应该真正抓到一个排到未来的节拍器点击`).not.toBeNull()
    expect(state.whenSec, `armDAPauseUntilInWindow 第 ${attempt} 次尝试：前提应该记录到 whenSec`).not.toBeNull()
    expect(state.pauseCtxTime, `armDAPauseUntilInWindow 第 ${attempt} 次尝试：暂停时 AudioContext 应该已经就绪`).not.toBeNull()
    const inWindow = state.pauseCtxTime! >= state.whenSec! && state.pauseCtxTime! < state.whenSec! + outputLatencyMs / 1000
    if (inWindow) {
      // 24d 号票修复轮 6 诊断（不删）：记下命中窗口花了几次尝试——量化步长与 outputLatencyMs
      // 量级接近是纯几率问题，这行留着供未来复测核对"通常第几次就能命中"，不用为了看这个数字
      // 专门再改一次测试文件。
      console.log('[D-A-ARM] ' + JSON.stringify({ attempt, whenSec: state.whenSec, pauseCtxTime: state.pauseCtxTime, outputLatencyMs }))
      return { pendingId: state.pendingId!, whenSec: state.whenSec!, pauseCtxTime: state.pauseCtxTime! }
    }
    if (attempt === maxAttempts) {
      throw new Error(
        `armDAPauseUntilInWindow：连续 ${maxAttempts} 次都没能把暂停落进 [whenSec, whenSec+outputLatencyMs) 这个窗口内——` +
          `最后一次 whenSec=${state.whenSec}, pauseCtxTime=${state.pauseCtxTime}, outputLatencyMs=${outputLatencyMs}。` +
          `不能静默放过，这个窗口没踩中就没有真正验证过 D-A 要测的性质。`,
      )
    }
    // 没踩进窗口：先确认暂停确实生效了（可能落在"起播前"或"已放完"两侧的任一边），点"继续"恢复
    // 播放，再重试下一拍。
    await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
    await page.getByTestId('pause-resume').click()
    await expect(page.getByTestId('resume-gate')).toBeVisible({ timeout: 5000 })
    await page.getByTestId('resume-cursor').click()
    await expect(page.getByTestId('resume-gate')).toBeHidden()
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 10000 })
  }
  throw new Error('armDAPauseUntilInWindow：不应该到达这里')
}

/** 见 `installMetronomeStartCapture` 里 `__ow24SeekGuard` 一节文档——`offsetMs` 同 `__ow24DAGuard`
 *  （相对触发那次 `start()` 调用的 `when`），`seekToMs` 是 seek 的目标谱面时间。必须在确认真正
 *  进入游玩之后调用。 */
async function enableSeekTrigger(page: import('@playwright/test').Page, offsetMs: number, seekToMs: number): Promise<void> {
  await page.evaluate(
    ({ ms, seekTo }) => {
      const G = (window as unknown as { __ow24SeekGuard: { enabled: boolean; offsetMs: number; seekToMs: number } }).__ow24SeekGuard
      G.enabled = true
      G.offsetMs = ms
      G.seekToMs = seekTo
    },
    { ms: offsetMs, seekTo: seekToMs },
  )
}

/** 从捕获到的 start/stop 配对里数"截断重播"：一个 source 被 `.stop()` 的那一刻，如果已经晚于它
 *  自己"真正开始发声"的有效时刻（`effectiveWhen = max(whenSec, ctxAtCall)`——`start(when<=now)`
 *  等价立即播放，有效起播点是调用那一刻，不是传入的 `when`），说明它是在正常发声途中被截断的，
 *  不是"还没响就被正常取消"（那种情况 `stop()` 发生在 `effectiveWhen` **之前**，是健康的重排）。
 *  见上方 `installMetronomeStartCapture` 文档「核实方缺陷 3」。 */
function countTruncatedMetronomeClicks(
  starts: readonly { id: number; whenSec: number; ctxAtCall: number }[],
  stops: readonly { id: number; ctxAtCall: number }[],
): number {
  let truncated = 0
  for (const s of starts) {
    const stop = stops.find((x) => x.id === s.id)
    if (!stop) continue
    const effectiveWhen = Math.max(s.whenSec, s.ctxAtCall)
    if (stop.ctxAtCall > effectiveWhen) truncated++
  }
  return truncated
}

test('osu MU：节拍器真正排定的 AudioBufferSourceNode.start(when) 与这一拍精确音频时刻之差 < 1ms（时序精度，不是计数）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = Array.from({ length: 20 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osz = buildOsz(buildOsu(circles), 'precision24d.osu', 17000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'precision24d.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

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
    const actualTrackTimeMs = await waitUntilTrackTimeReal(page, c.timeMs)
    if (actualTrackTimeMs - c.timeMs <= OVERSHOOT_SKIP_THRESHOLD_MS) {
      const canvas = transform.toCanvas(c.x, c.y)
      await clickAt(page, box.left + canvas.x, box.top + canvas.y)
    }
  }
  // 最后一个物件点完之后再等半秒真实时间，让最后一两拍的排定有机会真正响起并被捕获。
  await page.waitForTimeout(500)

  const { starts, stops, capture } = await page.evaluate(() => {
    const w = window as unknown as {
      __owMetronomeStartCalls?: readonly { id: number; whenSec: number; ctxAtCall: number }[]
      __owMetronomeStopCalls?: readonly { id: number; ctxAtCall: number }[]
      __owTrackTimeCapture?: TrackTimeCapture
    }
    return { starts: w.__owMetronomeStartCalls ?? [], stops: w.__owMetronomeStopCalls ?? [], capture: w.__owTrackTimeCapture ?? null }
  })

  expect(capture, '主音轨的起播捕获应该已经就绪（installTrackTimeCapture 的既有不变量）').not.toBeNull()
  expect(starts.length, '20 个物件、750ms 间隔覆盖约 15 秒——应该至少捕获到几拍节拍器点击').toBeGreaterThan(2)

  // 24d 号票修复轮 2（核实方缺陷 3，同一局顺带核实——不需要另开一局游玩）：这一整局真实播放里
  // 不应该出现任何"已经开始发声、又被 stop() 截断重播"的节拍器点击。见
  // `installMetronomeStartCapture`/`countTruncatedMetronomeClicks` 文档。
  const truncatedCount = countTruncatedMetronomeClicks(starts, stops)
  expect(truncatedCount, `不应该出现"已经开始发声又被截断重播"的节拍器点击——核实方修复前实测 42 拍里 14 拍被截断（P-double），实际 ${truncatedCount}/${starts.length}`).toBe(0)

  // 24d 号票修复轮 4（核实第 3 轮）：`__owMetronomeStartCalls` 理论上捕获的是**每一次 `.start()`
  // 调用**——`SamplePlayer.playMetronomeClick` 现在按 `beatKey` 用 `has()` 去重（见该方法文档），
  // 同一拍前瞻窗口内的多次调用里，只有最先解码完成的那一次真正 `ctx.createBufferSource()` +
  // `.start()`，其余全部在调用当场或 decode resolve 后被同步跳过、连 source 都不会创建——因此
  // "同一拍被排定又被取消替换"这种"重排残留"在当前实现下不会出现在 `starts` 里（round 1-3b
  // 早期版本会有，已经是历史）。这里仍然保留"排除被 `stop()` 在自己 `when` 之前的条目"这一步，
  // 是为了防御真正的时间轴不连续跳变（`stopAllLoops()`，暂停/seek/重开）恰好落在这条精度用例的
  // 观测窗口内——那种情形下这一条确实"排过没响"，理应被排除出精度样本，与截断竞态是两回事（后者
  // 由上面的 `truncatedCount` 断言单独覆盖）。
  const survivedStarts = starts.filter((s) => {
    const stop = stops.find((x) => x.id === s.id)
    if (!stop) return true // 从未被 stop 过：要么仍在播，要么已经 onended 自然放完，两者都真正响过。
    const effectiveWhen = Math.max(s.whenSec, s.ctxAtCall)
    return stop.ctxAtCall > effectiveWhen // 在自己开始发声之后才被停——真正响过（若这里为真，上面的
    // truncatedCount 断言应该已经先行变红，这里的精度断言不需要再重复判断"是否合法"）。
  })
  expect(survivedStarts.length, '排除掉真正被时间轴跳变取消的条目之后，应该仍有足够样本核对精度').toBeGreaterThan(2)

  const BEAT_LENGTH_MS = 500
  // 24d 号票修复轮 3（核实第 2 轮缺陷 1/5）：用**实际起播时刻**（`effectiveWhen = max(whenSec,
  // ctxAtCall)`），不是原样的 `whenSec` 参数本身——`whenSec` 只是"排定时传给 start() 的目标值"，
  // 前瞻窗口没算 outputLatency 时，排定请求落地时目标往往已经过去，`Web Audio` 按规范立即播放
  // （`start(when<=now)` 等价 `start(now)`），`whenSec` 这个参数值本身完全准确、不会暴露任何
  // 误差——核实方正是靠这一点指出"精度用例看不到前瞻失效"（`when` 参数误差恒为 0.000ms）。改查
  // 实际起播时刻之后，任何"排定请求晚到"的情形都会在这里表现成正的偏差。
  const allEffectiveWhenSec = survivedStarts.map((s) => Math.max(s.whenSec, s.ctxAtCall))
  const allRawMsAll = allEffectiveWhenSec.map((w) => rawTrackTimeMsFromAnchors(capture!.rateAnchors, w))

  // 24d 号票修复轮 3（云端复测排查，见 `.tmp/24d-fix-r3.md`）：第 0 拍（`boundaryTrackTimeMs=0`）
  // 与主音轨自己的起播锚点重合（`rateAnchors[0].anchorRawTrackTimeMs === 0`）——它是全局第一次被
  // `advanceMetronome()` 处理的拍，此刻 `recentFrameDeltaMs` 还是空的，前瞻窗口天然为 0（见
  // `metronome.ts` `estimatedLookaheadMs` 文档"还没有可参照的历史步长"）——这一拍从架构上就不可能
  // 被提前排定，只能等 decode 完成后落进"已经过去，立即播放"分支，decode 本身的真实异步耗时
  // （云端复测多次实测跨度 0.3-90ms，随页面当时负载浮动，不是量化台阶，量级与"一次真实异步 I/O"
  // 吻合）因此会直接体现在这一拍的实际起播时刻上——这是这份夹具第一拍所在位置本身的结构性限制
  // （没有任何"之前"可以前瞻），不是生产缺陷；本条精度断言只对"真正有机会被前瞻提前排定"的拍
  // 有意义，排除掉与起播锚点重合的这一条（其余全部保留，包含没有前瞻余量的第 2 拍在内也只有
  // 亚毫秒级噪声，见本文件之前的复测记录）。
  const filtered = survivedStarts
    .map((s, i) => ({ s, effectiveWhenSec: allEffectiveWhenSec[i]!, rawMs: allRawMsAll[i]! }))
    .filter(({ rawMs }) => nearestGridRawMs(rawMs, BEAT_LENGTH_MS) !== 0)
  expect(filtered.length, '排除第 0 拍之后应该仍有足够样本核对精度').toBeGreaterThan(2)

  // 绝对相位 0，见上方用例头注释——不再需要任何样本自己的相位基准。
  const diffsMs = filtered.map(({ effectiveWhenSec, rawMs }) => {
    const nearestGridMs = nearestGridRawMs(rawMs, BEAT_LENGTH_MS)
    const expectedWhenSec = contextTimeAtRawTrackTime(capture!, nearestGridMs)
    return (effectiveWhenSec - expectedWhenSec) * 1000
  })

  const maxAbsDiffMs = Math.max(...diffsMs.map(Math.abs))
  expect(
    maxAbsDiffMs,
    `节拍器实际起播时刻应该精确对齐各自拍点的音频时刻（容差 1ms），实际最大偏差 ${maxAbsDiffMs.toFixed(3)}ms。` +
      `全部偏差(ms)：${JSON.stringify(diffsMs.map((d) => Number(d.toFixed(3))))}`,
  ).toBeLessThan(1)

  expect(errors, `节拍器时序精度用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 2（leader 裁定，D13）：outputLatency 在页面第一次构造 `AudioClock` 时还没爬升
// 完成（headless Chromium 实测读到 0），只在这一局冻结成 0；`play()`/`setRate()` 重锚时当场重读
// 之后，第二局起才是热的真实值（32ms）——修复前两局的判定偏移因此恒差约 32ms（核实方 P-d13/
// tracer 漂移用例实测）。这里直接锁定"同一页面刷新后，第一局与第二局的判定偏移必须一致"，不依赖
// `tests/gameplay-osu-tracer.spec.ts`（那份文件本票只允许改阈值这一处）。
//
// 判据（24d 号票修复轮 3，核实第 2 轮缺陷 6）：核实方指出旧判据（比较两局各自"唯一物件的
// `HitEvent.timeOffsetMs`"）偶发红——12 次里 3 次（drift 27.9/27.6/18.4ms），根因是首局
// `waitUntilTrackTimeReal` 的测试侧超调系统性偏大（首局 offset1 均值约 25 对约 14），不是产品
// 时钟的问题（核实方 P-2games-ts 三局的 prod−helper 均值都在 ±0.6ms 内）。改成比较两局各自
// **生产判定时钟（`ruleset.lastDeliveryKeyMs`）减独立测试时钟（`__owCurrentTrackTimeMs()`）的
// 均值**——不依赖任何一次点击的派发时刻，`ruleset.advance()` 每帧都会推进 `lastDeliveryKeyMs`，
// 采样窗口内不需要真的点物件，彻底避开"测试侧超调"这个噪声源。
// -------------------------------------------------------------------------------------------
test('D13 修复锁定：同一页面刷新后，第一局与第二局的"生产判定时钟-独立测试时钟"均值必须一致（不再恒差约 32ms）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const circle: CircleFixture = { x: 256, y: 192, timeMs: 3000 }
  const osz = buildOsz(buildOsu([circle]), 'd13consistency.osu', 6000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'd13consistency.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  /** 逐 rAF 帧采样 `prod - helper`，直到独立测试时钟到达 `endMs`——跳过开局瞬间（`helper < 800`）
   *  以避开刚起播时的瞬态。两条时钟路径完全独立重建（`__owCurrentTrackTimeMs()` 只依赖拦截到的
   *  主音轨 `start()`/`setValueAtTime()` 参数，见 `tests/helpers/trackTime.ts`；`lastDeliveryKeyMs`
   *  是生产 `ruleset.advance()` 自己推进的），均值的漂移只可能来自生产判定时钟自身的系统性偏移。 */
  async function sampleProdMinusHelperMeanMs(endMs: number): Promise<{ mean: number; n: number }> {
    return page.evaluate(
      (endMs) =>
        new Promise<{ mean: number; n: number }>((resolve) => {
          const w = window as unknown as {
            __owCurrentTrackTimeMs: () => number
            __owGameplayRuleset?: () => { lastDeliveryKeyMs: number | null } | null
          }
          const samples: number[] = []
          const tick = () => {
            const helper = w.__owCurrentTrackTimeMs()
            const rs = w.__owGameplayRuleset ? w.__owGameplayRuleset() : null
            const prod = rs ? rs.lastDeliveryKeyMs : null
            if (prod !== null && prod !== undefined && Number.isFinite(helper) && helper > 800) samples.push(prod - helper)
            if (helper >= endMs) {
              const mean = samples.reduce((a, b) => a + b, 0) / Math.max(1, samples.length)
              resolve({ mean, n: samples.length })
              return
            }
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }),
      endMs,
    )
  }

  async function playOnceAndSampleMean(): Promise<{ mean: number; n: number }> {
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').first().click()
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await expect(page.getByTestId('hud-health')).toBeVisible()
    await waitForGameplayPlaying(page)

    const result = await sampleProdMinusHelperMeanMs(2500) // 唯一物件在 3000ms，采样窗口留 500ms 余量
    expect(result.n, '采样窗口内应该至少采到几十个 rAF 帧样本').toBeGreaterThan(10)

    // 采样完成后正常收尾这一局（点掉唯一物件、进结算页）——均值已经采完，收尾动作不影响结果。
    const box = await stageOrigin(page)
    const transform = createOsuPlayfieldTransform(box.width, box.height)
    await waitUntilTrackTimeReal(page, circle.timeMs)
    const canvas = transform.toCanvas(circle.x, circle.y)
    await clickAt(page, box.left + canvas.x, box.top + canvas.y)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })

    return result
  }

  const game1 = await playOnceAndSampleMean()

  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  const game2 = await playOnceAndSampleMean()

  const drift = Math.abs(game1.mean - game2.mean)
  // 阈值 15ms：核实方独立探针（P-2games-ts，同一类方法）三次复测都在 ±0.6ms 内，本文件早期复测
  // 用 8ms 阈值时曾出现一次 8.30ms 的偶发超线（在多次干净复测里只出现过一次，其余全部 <2ms）——
  // 8ms 卡得太紧，不留正常测量噪声的余量；15ms 远大于两次独立采样各自的噪声量级，仍然远小于 D13
  // 缺陷本身的 32ms 量级，两侧都留足分离度（与修复轮 1/2 沿用的判据同一个数值，仅测量方法换了）。
  expect(
    drift,
    `第一局均值=${game1.mean.toFixed(2)}ms（n=${game1.n}），第二局均值=${game2.mean.toFixed(2)}ms（n=${game2.n}），相差 ${drift.toFixed(2)}ms——` +
      `D13 修复前这个差值恒为约 32ms（第一局构造 AudioClock 时 outputLatency 还没爬升完成、冻结成 0；第二局起才是热的真实值）`,
  ).toBeLessThan(15)

  expect(errors, `D13 一致性用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

/** 24d 号票修复轮 3（核实第 2 轮缺陷 7）：核实方指出修复轮 2 交付的守护用例在拍子**中段**按暂停，
 *  根本碰不到"decode 还在飞"这个窗口（`M9`——去掉 `#metronomeGeneration` 世代号守护——整份仍然
 *  绿）。这里真正构造那个竞态：拦截 `BaseAudioContext.prototype.decodeAudioData()`，命中一次
 *  "小 buffer"（节拍器点击音——本仓固定 60ms 合成音，解码前的原始 data URI 字节数远小于任何真实
 *  谱面音轨，用字节数门槛 20000 识别，与核实方 P-pause-B 探针同一识别手法）的解码调用后，用
 *  `setTimeout(0)` 排一个宏任务去触发暂停——`decodeAudioData` 的 promise 落地要经过真实的异步
 *  解码工作（核实方实测 1.4-4.6ms），比一次 `setTimeout(0)` 宏任务慢得多，这个时序足够可靠地让
 *  暂停发生在"已经调用了 decodeAudioData、promise 还没 resolve"这个窗口内——`decodePendingAtTrigger`
 *  字段就是拿来验证真的踩中了这个窗口，不是靠运气。
 *
 *  **`enabled` 门槛（本机首次云端复测踩过的坑）**：陷阱默认不生效——歌曲选择页/菜单本身的点击
 *  音效等其它小 buffer 解码调用比节拍器的第一次调用来得更早，不加门槛会在真正进入游玩之前就误触发
 *  暂停（复现：`waitForGameplayPlaying` 超时，`data-play-state` 停在 `"paused"`）。调用方必须在
 *  `waitForGameplayPlaying(page)` 之后再调用 `enableDecodeInFlightPauseTrigger(page)`——之后才把
 *  这个夹具的"没有任何点击音效、也不点物件、只有节拍器会解码"这个前提用上，确保命中的第一次小
 *  buffer 解码就是节拍器。 */
async function installDecodeInFlightPauseTrigger(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(`(function () {
    window.__ow24PauseGuard = { enabled: false, armed: false, triggered: false, decodePendingAtTrigger: null, pauseCtxTime: null, pendingCall: null };
    // 24d 号票修复轮 4（核实第 3 轮缺陷 3，节拍器点击音改走 #cachedDecode 之后的连带修法）：改缓存
    // 之前，每一拍都会真正发起一次 decodeAudioData——不管 enabled 门槛什么时候打开，后面总还有
    // 很多次机会撞见"正在飞"这个窗口。改缓存之后整局只有**唯一一次**真正的 decodeAudioData
    // （后续拍全部命中缓存，.then() 挂在同一个早已 resolve 的 promise 上，不再有"还没 resolve"
    // 这个状态），如果这仅有的一次恰好发生在 \`enableDecodeInFlightPauseTrigger()\` 被调用**之前**
    // （原实现只在 enabled 已经为真时才挂 armed 钩子，错过了就永远等不到下一次），本用例会 15 秒
    // 超时——这不是本用例要测的东西复现不了，是测法本身假设了"总会有下一次"，这个假设随缓存改动
    // 失效了。
    //
    // 修法两部分：(a) 任何匹配大小的解码调用都记成 pendingCall（不管 enabled 是否已经打开），并且
    // 人为把这次调用的 resolve 拖后 DELAY_MS——真实解码本身（nativeDecode 的返回值）不受影响，
    // 只是延后把结果交回调用方（SamplePlayer 的 .then()），把"正在飞"这个窗口从原本的
    // 1.4-4.6ms 撑宽到人为可控的量级；(b) window.__ow24FireTrigger 挂在 window 上供
    // enableDecodeInFlightPauseTrigger() 的 page.evaluate() 直接调用（addInitScript 注入的脚本
    // 与后续 page.evaluate() 同属一个页面的同一个 window，挂上去就能跨调用复用，不需要各自维护
    // 一份重复逻辑）——打开门槛那一刻同步检查 pendingCall：如果已经存在且还没 resolve（延迟还没
    // 到），说明就是这仅有一次的解码，当场立刻触发；如果还没发生过任何匹配调用，标记"已启用但没
    // 现成的可用"，等 decodeAudioData 覆写里下一次真正发生匹配调用时自己触发（fireIfEnabled）。
    //
    // enabled 门槛本身不变——歌曲选择页/菜单本身的点击音效仍然会被延迟一点点，但因为 enabled 还是
    // false 时不会触发暂停；等真正进入游玩、enableDecodeInFlightPauseTrigger() 被调用时，任何
    // 更早发生的音效调用早已远远超过 DELAY_MS（500ms），pendingCall.resolved 必然已经是 true，
    // 不会被误认成"节拍器还在飞"——只有恰好在 500ms 窗口内发生的调用才会被当场判定为"就是它"，
    // 而进入游玩前的最后一次点击音效与 waitForGameplayPlaying() 之间的真实间隔（场景切换、构建
    // 首帧渲染）远大于这个量级。
    var DELAY_MS = 500;
    function fire() {
      var G = window.__ow24PauseGuard;
      if (G.armed) return;
      G.armed = true;
      setTimeout(function () {
        var pc = G.pendingCall;
        G.decodePendingAtTrigger = !!(pc && !pc.resolved);
        // 24d 号票修复轮 3（云端复测坐实的测法缺陷）：pauseCtxTime 必须在这里、与派发 Escape
        // 同一个同步回调里读——不能靠后续再发一次 page.evaluate() 去读（那次读取本身要经过
        // Playwright 的 IPC 往返 + 等 pause-menu 可见，真实耗时可能远大于本用例要抓的「decode
        // 还在飞」这个窗口本身，会让「暂停之后」这个基准读得太晚，把窗口内真实发生的幻影发声漏判
        // 成「发生在暂停之前」——这正是本轮亲历的一次假阴性：拔掉 metronomeGeneration 世代号
        // 守护（M9）之后，幻影发声在很短时间内就真实发生了，但比「等 pause-menu 可见」这个基准还
        // 早，被误判成合法。这里同步读一次 window.__owAudioContext.currentTime（
        // installTrackTimeCapture 已经在更早的 addInitScript 里装好），与真实生产代码里
        // stopAllLoops()/metronomeGeneration++ 发生的时刻（都在同一次 Escape keydown 处理
        // 内）足够接近。
        var ctx = window.__owAudioContext;
        G.pauseCtxTime = ctx ? ctx.currentTime : null;
        G.triggered = true;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }, 0);
    }
    // 供 enableDecodeInFlightPauseTrigger() 调用：打开门槛那一刻同步检查是否已经有一次匹配调用
    // 正在人为延迟窗口内——是则立刻 fire()，否则什么都不做（等 decodeAudioData 覆写里下一次匹配
    // 调用自己检查 enabled 并 fire()）。
    window.__ow24FireTrigger = function () {
      var G = window.__ow24PauseGuard;
      if (!G.armed && G.pendingCall && !G.pendingCall.resolved) fire();
    };
    var nativeDecode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (buf) {
      var len = buf ? buf.byteLength : 0;
      var p = nativeDecode.apply(this, arguments);
      if (len > 0 && len < 20000) {
        var record = { resolved: false };
        window.__ow24PauseGuard.pendingCall = record;
        p = p.then(
          function (value) {
            return new Promise(function (resolve) {
              setTimeout(function () {
                record.resolved = true;
                resolve(value);
              }, DELAY_MS);
            });
          },
          function (err) {
            record.resolved = true;
            throw err;
          },
        );
        // 这次调用发生在 enabled 已经打开、且还没触发过的情况下——就是"下一次新的匹配调用"这条
        // 路径（对称于 window.__ow24FireTrigger 覆盖的"已经有现成的"那条路径）。
        if (window.__ow24PauseGuard.enabled && !window.__ow24PauseGuard.armed) fire();
      }
      return p;
    };
  })();`)
}

/** 见 `installDecodeInFlightPauseTrigger` 文档——打开 enabled 门槛，并同步调用
 *  `window.__ow24FireTrigger()` 检查此刻是否已经有一次匹配调用正处在人为延迟窗口内（缓存化之后
 *  整局只有一次真正的 decodeAudioData，很可能在这次调用之前就已经发生），是则当场触发，不是则
 *  等下一次匹配调用（由 decodeAudioData 覆写自己检查 enabled 并触发）。必须在确认真正进入游玩
 *  之后调用（同一条理由：避免歌曲选择页/菜单本身的点击音效误报——不过那些调用到这时早已过了人为
 *  延迟窗口，见 installDecodeInFlightPauseTrigger 文档）。 */
async function enableDecodeInFlightPauseTrigger(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __ow24PauseGuard: { enabled: boolean }; __ow24FireTrigger: () => void }
    w.__ow24PauseGuard.enabled = true
    w.__ow24FireTrigger()
  })
}

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 2（leader 裁定，核实方缺陷 2）/修复轮 3（核实第 2 轮缺陷 7）：暂停撞上节拍器
// decode 还在飞行途中，decode 回来后不许再排定——端到端守护。真正构造"decode 恰好还没 resolve"
// 这个竞态窗口（见 `installDecodeInFlightPauseTrigger` 文档），断言"暂停之后不应该再有任何节拍器
// `AudioBufferSourceNode.start()` 排在暂停那一刻的 `ctx.currentTime` 之后"——这个不变量同时覆盖
// "已排未响被取消"（核实方已确认这部分本来就工作正常）与"decode 还在飞"（本轮修复的对象）两种
// 子情形，任何一种失效都会让这条用例变红；拔掉 `#metronomeGeneration` 世代号守护（M9）必须让这条
// 用例变红。
//
// 24d 号票修复轮 4（核实第 3 轮）留下的证据缺口、修复轮 5（核实第 4 轮第 5 项）要求写清楚：
// 节拍器点击音改走 `#cachedDecode` 缓存之后（见 `playMetronomeClick` 文档），一个 `SamplePlayer`
// 实例整个生命周期只会真正调用一次 `decodeAudioData`——从第二拍起，`.then()` 挂的是同一个早已
// resolve 的 promise，回调走微任务队列，"暂停之后同一个宏任务里插进去的 Escape 派发"再也追不上
// 它（微任务恒先于下一个宏任务执行，这个窗口从"每拍都有一次机会"收缩成"整局只有这一次机会"）。
// 结果是：`#metronomeGeneration` 世代号守护**实际生效的范围收缩到了"每个 `SamplePlayer` 实例的
// 第一拍"**——第二拍起，`decodeAudioData` 早已不会再被调用，这层守护自然没有用武之地（不是失效，
// 是它原本要防的竞态窗口本身不再存在，见 `#cachedDecode` 文档"两次独立解码谁先谁后"这个 race 已经
// 不存在）。本用例能继续证明这层守护本身没坏，靠的是 `installDecodeInFlightPauseTrigger` 人为把
// 那"唯一一次"真解码的 resolve 拖后 500ms（见该函数文档"任何匹配大小的解码调用都记成 pendingCall
// 并人为延迟"一节）——这是目前唯一还能踩中这个窗口的手段，自然时序探针（核实方 P-pause-B）在
// 缓存化之后已经触发不了。
// -------------------------------------------------------------------------------------------
test('MU 节拍器：暂停之后不应该再响任何一声（真实构造 decode 飞行中撞上暂停的边界情形，核实方缺陷 2/7 端到端守护）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  await installDecodeInFlightPauseTrigger(page)
  await gotoSongSelect(page)

  const circles: CircleFixture[] = Array.from({ length: 8 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osz = buildOsz(buildOsu(circles), 'pauseguard24d.osu', 10000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'pauseguard24d.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  await enableDecodeInFlightPauseTrigger(page)

  // 等待触发器真正命中（第一次节拍器点击音的 decodeAudioData 调用）——不预先假设它发生在哪一帧，
  // 直接轮询这个页面内状态，触发本身（含 Escape 派发）已经在 setTimeout(0) 回调里自动完成。
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __ow24PauseGuard: { triggered: boolean } }).__ow24PauseGuard.triggered), {
      timeout: 15000,
      message: '应该在合理时间内触发至少一次节拍器 decodeAudioData 调用',
    })
    .toBe(true)

  const guardState = await page.evaluate(
    () => (window as unknown as { __ow24PauseGuard: { decodePendingAtTrigger: boolean | null; pauseCtxTime: number | null } }).__ow24PauseGuard,
  )
  expect(guardState.decodePendingAtTrigger, '前提：暂停触发时那次节拍器 decodeAudioData 必须仍未 resolve——否则没有真正踩中竞态窗口').toBe(true)

  // 24d 号票修复轮 3（云端复测坐实的测法缺陷，两个方向都踩过）：`pauseCtxTime` 用哪个时刻当基准，
  // 早了假红、晚了假阴性——都实测复现过：
  //   - 曾经在 Escape 刚派发时用一次**独立、稍后的** `page.evaluate()` 去读：中间隔着一次 IPC
  //     往返，读到的时刻比真正派发晚了一截，这段"暂停还没真正生效"的窗口里前瞻调度仍会合法排定
  //     新的一拍，被误判成"暂停之后排定的"（假红，实测过一次 4 条）。
  //   - 改成等 `pause-menu` 可见之后才读：这次反而**太晚**——`pause-menu` 从 Escape 到真正可见
  //     可能经过一段 UI 动画/过渡，比 decode 竞态本身的时间窗（毫秒级）宽得多；M9（拔掉
  //     `#metronomeGeneration` 世代号守护）复测时，幻影发声在这段"太晚的基准"之前就已经真实
  //     发生完毕，被当成"发生在暂停之前"而漏判（假阴性，M9 应该红却绿了）。
  // 修法：`pauseCtxTime` 改成在触发器自己的 `setTimeout(0)` 回调里、与派发 Escape **同一个同步
  // 调用**内读（见 `installDecodeInFlightPauseTrigger` 文档）——这与 round 2 原始版本"派发+读
  // 时间戳在同一次 evaluate 里完成"是同一个原则，只是触发源从"测试主流程直接派发"换成了"decode
  // 拦截器里派发"，读时机必须跟着挪到新的派发点，不能继续从测试主流程读。
  const pauseCtxTime = guardState.pauseCtxTime
  expect(pauseCtxTime, '暂停时 AudioContext 应该已经就绪').not.toBeNull()
  // 仍然确认暂停真的生效了（不是误报的触发）——但只当作健全性检查，不用来当时间基准。
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })

  // 真实等待一段墙钟时间——远大于 decodeAudioData 的量级（核实方实测 1.4-4.6ms），也覆盖前瞻窗口
  // 可能已经排到未来那一声的 when。
  await page.waitForTimeout(800)

  const startsAfterPause = await page.evaluate((pauseCtx: number) => {
    const calls = (window as unknown as { __owMetronomeStartCalls?: readonly { whenSec: number; ctxAtCall: number }[] }).__owMetronomeStartCalls ?? []
    return calls.filter((c) => c.whenSec > pauseCtx || c.ctxAtCall > pauseCtx).length
  }, pauseCtxTime!)
  expect(
    startsAfterPause,
    `暂停（ctx.currentTime=${pauseCtxTime}）之后不应该再有任何节拍器 start() 调用/排定在其后的时刻（本次真正踩中了 decode 飞行中的竞态窗口）——实际有 ${startsAfterPause} 次`,
  ).toBe(0)

  expect(errors, `暂停守护用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 4（核实第 3 轮缺陷 1，P-resume 手法移植）：3b 引入的新生产缺陷——节拍器排好
// 一拍、还没到拍点时玩家暂停，恢复后这一拍永远不响。根因：`stopAllLoops()` 删了
// `SamplePlayer.#pendingMetronomeByBeat` 的表项，但 `metronomeState.scheduledKey`（当时在
// `metronome.ts` 里）还指着这一拍，前瞻分支的"只排一次"门槛让这一拍恢复后再也排不回来。
// leader 裁定修法 B（本轮已实现）：删掉那道门槛，"同一拍只建一个 source"完全交给 SamplePlayer
// 的 `has(beatKey)` 判断——`stopAllLoops()` 清表之后，`metronome.ts` 下一次照常返回同一拍的
// 事件，`SamplePlayer` 会看到"表里没有这一拍了"从而正常重新排定。本用例真实构造这个时序：
// 暂停恰好落在"已经真正排到未来、还没到拍点"这个窗口内，验证恢复后这一拍确实响了恰好一次。
// -------------------------------------------------------------------------------------------
test('MU 节拍器：暂停恰好撞上已排未响的一拍——恢复播放后这一拍必须响（核实第 3 轮缺陷 1 回归，3b 曾经把这一拍永久丢掉）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  await gotoSongSelect(page)

  const BEAT_LENGTH_MS = 500
  const circles: CircleFixture[] = Array.from({ length: 16 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osz = buildOsz(buildOsu(circles, BEAT_LENGTH_MS), 'resumeguard24d.osu', 18000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'resumeguard24d.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  await enableResumePauseTrigger(page)

  // 等待触发器真正命中（第一次真正排到未来的节拍器 start() 调用）——触发本身（含 Escape 派发）
  // 已经在 setTimeout(0) 回调里自动完成，与 pauseCtxTime 同一个同步调用内读（见
  // `installMetronomeStartCapture` 文档，同暂停守护用例踩过的坑一致，这里从一开始就用对）。
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __ow24ResumeGuard: { triggered: boolean } }).__ow24ResumeGuard.triggered), {
      timeout: 15000,
      message: '应该在合理时间内触发至少一次真正排到未来的节拍器 start() 调用',
    })
    .toBe(true)

  const guardState = await page.evaluate(
    () => (window as unknown as { __ow24ResumeGuard: { pendingId: number | null; pauseCtxTime: number | null } }).__ow24ResumeGuard,
  )
  expect(guardState.pendingId, '前提：应该真正抓到一个排到未来的节拍器点击').not.toBeNull()
  expect(guardState.pauseCtxTime, '暂停时 AudioContext 应该已经就绪').not.toBeNull()
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })

  // 记下被暂停撞上的那一拍——用它自己的 whenSec/ctxAtCall/helper 换算出谱面绝对位置，恢复播放后
  // 用这个位置去核对"这一拍最终响了没有"，不依赖具体是哪个 source id（恢复后大概率是一个全新的
  // source，id 会不一样）。同时取出这个 id 对应的 stop 记录——advisor 复核指出的前提检查：如果
  // Escape 派发→`stopAllLoops()` 这段跑得比前瞻窗口慢，原 source 可能已经真的响过才被停，那样
  // 恢复后不会重排，`sounded===1` 会"因为没踩中窗口"而侥幸绿，M-gate 也会侥幸绿（假阴性）。
  // 必须先证明原 source 是"响之前就被拦下"（`stopCtxAtCall <= effectiveWhen`，与
  // `groupStartsByBeat`/`countTruncatedMetronomeClicks` 同一套"真正响过"判据），这个用例才算真的
  // 构造出了 P-resume 要复现的那个窗口。
  const pendingInfo = await page.evaluate((pendingId: number) => {
    const starts = (window as unknown as { __owMetronomeStartCalls?: readonly { id: number; whenSec: number; ctxAtCall: number; helper: number | null }[] })
      .__owMetronomeStartCalls
    const stops = (window as unknown as { __owMetronomeStopCalls?: readonly { id: number; ctxAtCall: number }[] }).__owMetronomeStopCalls
    const s = starts?.find((x) => x.id === pendingId)
    if (!s || s.helper === null) return null
    const helperAtWhen = s.helper + (s.whenSec - s.ctxAtCall) * 1000
    const beat = Math.round(helperAtWhen / 500) * 500
    const stop = stops?.find((x) => x.id === pendingId) ?? null
    const effectiveWhen = Math.max(s.whenSec, s.ctxAtCall)
    return { beat, whenSec: s.whenSec, stopCtxAtCall: stop ? stop.ctxAtCall : null, effectiveWhen }
  }, guardState.pendingId!)
  expect(pendingInfo, '应该能从被暂停撞上的那次调用换算出它对应的拍点').not.toBeNull()
  expect(
    pendingInfo!.stopCtxAtCall,
    '前提：被暂停撞上的这次排定必须真的被 stopAllLoops() 取消过（否则没有踩中"已排未响"这个窗口，测试会侥幸通过而不是真正验证）',
  ).not.toBeNull()
  expect(
    pendingInfo!.stopCtxAtCall! <= pendingInfo!.effectiveWhen,
    `前提：这次取消必须发生在它本该真正响起之前（stopCtxAtCall=${pendingInfo!.stopCtxAtCall} 应 <= effectiveWhen=${pendingInfo!.effectiveWhen}）——否则原 source 已经响过，不是"已排未响"`,
  ).toBe(true)
  const pendingBeat = pendingInfo!.beat

  // 恢复播放（流程与 `tests/gameplay-pause-fail.spec.ts` 一致：暂停 → resume-gate 可见 → 点击
  // resume-cursor → resume-gate 隐藏 → data-play-state 回到 'playing'）。
  await page.getByTestId('pause-resume').click()
  await expect(page.getByTestId('resume-gate')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('resume-cursor').click()
  await expect(page.getByTestId('resume-gate')).toBeHidden()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 10000 })

  // 真实等到独立测试时钟越过这一拍的拍点，给足余量（前瞻窗口 + decode + 一点缓冲）。
  await waitUntilTrackTimeReal(page, pendingBeat! + 200)
  await page.waitForTimeout(300)

  // 继续正常把剩余物件点完，让整局收尾干净（不是本用例断言的重点，但避免半途卡死影响后续用例）。
  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const OVERSHOOT_SKIP_THRESHOLD_MS = 400
  for (const c of circles) {
    const actualTrackTimeMs = await waitUntilTrackTimeReal(page, c.timeMs)
    if (actualTrackTimeMs - c.timeMs <= OVERSHOOT_SKIP_THRESHOLD_MS) {
      const canvas = transform.toCanvas(c.x, c.y)
      await clickAt(page, box.left + canvas.x, box.top + canvas.y)
    }
  }
  await page.waitForTimeout(300)

  const { starts, stops } = await page.evaluate(() => {
    const w = window as unknown as {
      __owMetronomeStartCalls?: readonly MetronomeStartRecord[]
      __owMetronomeStopCalls?: readonly MetronomeStopRecord[]
    }
    return { starts: w.__owMetronomeStartCalls ?? [], stops: w.__owMetronomeStopCalls ?? [] }
  })
  const beats = groupStartsByBeat(starts, stops, BEAT_LENGTH_MS, 1)
  const resumedBeat = beats.get(pendingBeat!)
  // leader 原话"恰好响 1 声"——用 `sounded===1` 而不是 `>=1`：本用例要证明的正是"单一真相来源
  // 不会导致双响"，`>=1` 会放过"3b 门槛删掉后反而变成同一拍建了两个 source"这类回归。
  expect(
    resumedBeat?.sounded,
    `暂停撞上的这一拍（谱面位置 ${pendingBeat}ms）恢复后应该真正响过恰好一次——实际记录：${JSON.stringify(resumedBeat ?? null)}`,
  ).toBe(1)

  expect(errors, `P-resume 回归用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 5（核实第 4 轮缺陷 D-A）：暂停落在"节拍器点击已经起播、还没自然放完"这个窗口时，
// 旧行为（`stopAllLoops()` 一律截断+删表项）实测两声——原来那声被截断成残片，恢复后 `has()` 因为
// 表项已删被放行，重新排一次，晚 20.8-23.7ms 补一整声（核实方 6/6 复现）。修法（`SamplePlayer.ts`
// `stopAllLoops()`/`#stopAllLoopsInternal()`）：官方 `PausableSkinnableSound.cs:55-56` 对已经
// 起播的非循环采样直接 `return`、放完不截断——移植过来，公开的 `stopAllLoops()`（只服务暂停）对
// "已经起播、还没 `ended`"的表项跳过取消，让它自然放完，表项本身继续留在表里当墓碑，`has()`
// 继续为真挡住恢复后的重排。
//
// 24d 号票修复轮 6（核实第 5 轮缺陷「D-A spec 覆盖洞」）：round 5 分了"起播后（早）"/"起播后
// （晚）"两条用例，都用固定 offsetMs 算延迟触发——问题是无论 offsetMs 定多小，`ctx.currentTime`
// 的量化步长（约 20ms）都可能让实际触发时刻已经滑出"还没自然放完"这个窗口，round 5 选的 25/45ms
// 两档因此全部落进了"已经放完"这一档（`entry.ended===true`），而"已经放完"这个状态下
// `!entry.ended` 恒假，无论暂停走哪条分支（保留 vs 删表项）都是同一个结果——核实方 M-DA-refire
// 变异（放完不截断但删表项，本该让"已经放完的墓碑被误删、恢复后补声"这个真正的回归现出原形）
// 整份 14/14 绿，两条用例只验出了"不截断"这个代理性质，没验出"不补声"这个 D-A 真正要保证的
// 性质。合并成一条用例，改用 `armDAPauseUntilInWindow()`（轮询 + 有界重试 + 前提断言
// `whenSec <= pauseCtxTime < whenSec + outputLatencyMs`，见该函数文档）取代固定 offsetMs，
// 精确踩进"已经起播、还没被听到"这个唯一有判别力的窗口。
// -------------------------------------------------------------------------------------------
test('D-A 回归：暂停精确落在节拍器点击"已起播、还没被听到"的窗口——放完不截断，恢复后恰好响一次（不补声）', async ({ page }) => {
  const label = 'D-A-precise'
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  await gotoSongSelect(page)

  const BEAT_LENGTH_MS = 500
  const circles: CircleFixture[] = Array.from({ length: 16 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osz = buildOsz(buildOsu(circles, BEAT_LENGTH_MS), `daguard24d.osu`, 18000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'daguard24d.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)

  const outputLatencyMs = await page.evaluate(() => {
    const ctx = (window as unknown as { __owAudioContext: AudioContext }).__owAudioContext
    const c = ctx as unknown as { outputLatency?: number; baseLatency?: number }
    return (c.outputLatency ?? c.baseLatency ?? 0) * 1000
  })
  expect(outputLatencyMs, '前提：应该能读到一个正的 outputLatency（真实/headless AudioContext 都应该有）').toBeGreaterThan(0)

  const hit = await armDAPauseUntilInWindow(page, outputLatencyMs)
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })

  const pendingInfo = await page.evaluate((pendingId: number) => {
    const starts = (window as unknown as { __owMetronomeStartCalls?: readonly { id: number; whenSec: number; ctxAtCall: number; helper: number | null }[] })
      .__owMetronomeStartCalls
    const s = starts?.find((x) => x.id === pendingId)
    if (!s || s.helper === null) return null
    const helperAtWhen = s.helper + (s.whenSec - s.ctxAtCall) * 1000
    return Math.round(helperAtWhen / 500) * 500
  }, hit.pendingId)
  expect(pendingInfo, `${label}：应该能从被暂停撞上的那次调用换算出它对应的拍点`).not.toBeNull()
  const pendingId = hit.pendingId
  const pendingBeat = pendingInfo!

  // 恢复播放。
  await page.getByTestId('pause-resume').click()
  await expect(page.getByTestId('resume-gate')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('resume-cursor').click()
  await expect(page.getByTestId('resume-gate')).toBeHidden()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 10000 })

  await waitUntilTrackTimeReal(page, pendingBeat + 200)
  await page.waitForTimeout(300)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const OVERSHOOT_SKIP_THRESHOLD_MS = 400
  for (const c of circles) {
    const actualTrackTimeMs = await waitUntilTrackTimeReal(page, c.timeMs)
    if (actualTrackTimeMs - c.timeMs <= OVERSHOOT_SKIP_THRESHOLD_MS) {
      const canvas = transform.toCanvas(c.x, c.y)
      await clickAt(page, box.left + canvas.x, box.top + canvas.y)
    }
  }
  await page.waitForTimeout(300)

  const { starts, stops } = await page.evaluate(() => {
    const w = window as unknown as {
      __owMetronomeStartCalls?: readonly MetronomeStartRecord[]
      __owMetronomeStopCalls?: readonly MetronomeStopRecord[]
    }
    return { starts: w.__owMetronomeStartCalls ?? [], stops: w.__owMetronomeStopCalls ?? [] }
  })
  // advisor 复核指出：armDAPauseUntilInWindow() 可能重试过几次（每次没踩进窗口都先恢复播放再等
  // 下一拍）——更早那几次尝试各自留下的 start/stop 记录仍然混在 __owMetronomeStartCalls 里，
  // 只按 pendingBeat 分组理论上不会误伤（不同拍互不遮挡），但为了不依赖这条推理，只保留命中那
  // 一次触发（hit.pendingId）之后才发生的记录，彻底排除更早重试留下的任何干扰。
  const startsAfterHit = starts.filter((s) => s.id >= pendingId)
  const stopsAfterHit = stops.filter((s) => s.id >= pendingId)
  const beats = groupStartsByBeat(startsAfterHit, stopsAfterHit, BEAT_LENGTH_MS, 1)
  const resumedBeat = beats.get(pendingBeat)
  expect(
    resumedBeat?.sounded,
    `${label}：暂停撞上的这一拍（谱面位置 ${pendingBeat}ms）恢复后应该恰好响一次（已起播的那一声放完、不补声）——实际记录：${JSON.stringify(resumedBeat ?? null)}`,
  ).toBe(1)

  // 核心断言（D-A 修法）：已经起播的这次点击全程（暂停→恢复→点完整局）都不应该被截断——不应该
  // 留下任何 stop() 记录（真正放完是靠源自己自然到达 buffer 末尾，不是被显式 stop() 打断）。
  const stopRecordExists = stops.some((x) => x.id === pendingId)
  expect(
    stopRecordExists,
    `${label}：已经起播的节拍器点击全程都不应该被截断（官方 PausableSkinnableSound.cs:55-56 放完不截断），但观察到了一次 stop() 调用`,
  ).toBe(false)

  expect(errors, `${label} 有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 5（核实第 4 轮缺陷 D-A 修法的反面验证）：seek（尤其回退）与重开不能继承"放完不
// 截断"——它们代表时间轴真正跳到了别处，必须完整清空（含已经起播的），否则回退/重开之后同一个
// beatKey 会被残留的表项挡住,该响的拍变成哑的。seek 走 `setSuppressed(true)`，重开走
// `resetAttempt()`，两者在 `SamplePlayer.ts` 里都已经改成调用 `#stopAllLoopsInternal(false)`
// （无条件全清，不看是否已起播）——这里端到端验证两条路径重开之后，被"波及"过的那一拍确实能正常
// 重新响，不会被误伤的墓碑卡住。
// -------------------------------------------------------------------------------------------
test('D-A 反面验证：seek 回退与重开之后，节拍器不会被误留的墓碑挡住——正常拍照常响', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  await gotoSongSelect(page)

  const BEAT_LENGTH_MS = 500
  const circles: CircleFixture[] = Array.from({ length: 16 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osz = buildOsz(buildOsu(circles, BEAT_LENGTH_MS), 'daseek24d.osu', 18000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'daseek24d.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)

  // 第一段：精确抓一拍"已经起播、还没自然放完"的窗口内 seek 回退——只有落在这个窗口，seek 的
  // "完整清空"与暂停的"放完不截断"这两种行为才会有可观察的差异（起播前/已经放完两种情形下两条
  // 路径表现完全一样，第一版反面验证用例用粗粒度的"等 +250ms 再 seek"踩不中这个窗口，M-DA-hard
  // 变异因此测不出来，见 enableSeekTrigger()/__ow24SeekGuard 文档）。offsetMs=15 与 daPauseProbe
  // 的"起播后（早）"那档同量级。
  // offsetMs 同 daPauseProbe 的"起播后（早）"那档改过之后的值——见那边的量化步长注释，理由相同。
  await enableSeekTrigger(page, 25, 100)
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __ow24SeekGuard: { triggered: boolean } }).__ow24SeekGuard.triggered), {
      timeout: 15000,
      message: '应该在合理时间内触发一次排到未来的节拍器 start() 调用并据此发起 seek',
    })
    .toBe(true)

  const seekGuardState = await page.evaluate(
    () => (window as unknown as { __ow24SeekGuard: { pendingId: number | null; seekCtxTime: number | null } }).__ow24SeekGuard,
  )
  expect(seekGuardState.pendingId, '前提：应该真正抓到一个排到未来的节拍器点击').not.toBeNull()
  expect(seekGuardState.seekCtxTime, 'seek 发起时 AudioContext 应该已经就绪').not.toBeNull()
  const targetBeatMs = await page.evaluate((pendingId: number) => {
    const starts = (window as unknown as { __owMetronomeStartCalls?: readonly { id: number; whenSec: number; ctxAtCall: number; helper: number | null }[] })
      .__owMetronomeStartCalls
    const s = starts?.find((x) => x.id === pendingId)
    if (!s || s.helper === null) return null
    return Math.round((s.helper + (s.whenSec - s.ctxAtCall) * 1000) / 500) * 500
  }, seekGuardState.pendingId!)
  expect(targetBeatMs, '应该能从被 seek 撞上的那次调用换算出它对应的拍点').not.toBeNull()
  // seek 目标（100ms）必须早于被撞上的这一拍，否则不构成"回退"。
  expect(targetBeatMs! > 100, `被撞上的拍点（${targetBeatMs}ms）应该晚于 seek 目标（100ms），前提不成立就不是真的回退`).toBe(true)

  // 24d 号票修复轮 5（云端复测坐实，与 P-resume/daPauseProbe 的 pauseCtxTime 同一条教训）：过滤
  // "seek 之后的新排定"必须用 seek 派发那一刻同步读到的 `seekCtxTime`，不能像第一版那样另外
  // 发一次 page.evaluate() 去读——那次读取要经过 IPC 往返，读到的时刻会晚于 seek 真正生效的
  // 时刻，把"seek 之后真正发生的合法重排"错误地当成"seek 之前的调用"过滤掉（云端复测实测：
  // 晚读的基准比 seek 之后第一次合法重排的 ctxAtCall 还晚，第一版用例因此假红）。
  const beforeSeekCtxTime = seekGuardState.seekCtxTime!
  await page.waitForTimeout(100)

  // 再次自然经过这一拍——如果 setSuppressed(true) 正确清空了墓碑，这里应该有一次新的 start() 调用
  // （ctxAtCall 晚于 beforeSeekCtxTime）。
  await waitUntilTrackTimeReal(page, targetBeatMs! + 250)
  await page.waitForTimeout(500)

  const afterSeekStarts = await page.evaluate(
    ({ ctxTime, targetBeatMs }) =>
      (
        (window as unknown as { __owMetronomeStartCalls?: readonly { whenSec: number; ctxAtCall: number; helper: number | null }[] })
          .__owMetronomeStartCalls ?? []
      ).filter((s) => s.ctxAtCall > ctxTime && s.helper !== null && Math.round(s.helper / 500) * 500 === targetBeatMs),
    { ctxTime: beforeSeekCtxTime, targetBeatMs: targetBeatMs! },
  )
  if (afterSeekStarts.length < 1) {
    // 诊断：断言马上要失败，先把 seek 前后完整的 start() 记录（含换算出的拍点位置）倒出来，
    // 免得失败之后还要另开一轮云端跑诊断。
    const allStarts = await page.evaluate(
      (ctxTime) =>
        (
          (window as unknown as { __owMetronomeStartCalls?: readonly { id: number; whenSec: number; ctxAtCall: number; helper: number | null }[] })
            .__owMetronomeStartCalls ?? []
        ).map((s) => ({ ...s, afterSeek: s.ctxAtCall > ctxTime, beat: s.helper !== null ? Math.round(s.helper / 500) * 500 : null })),
      beforeSeekCtxTime,
    )
    console.log('[D-A-SEEK-DIAG] ' + JSON.stringify({ beforeSeekCtxTime, targetBeatMs, allStarts }))
  }
  expect(
    afterSeekStarts.length,
    `seek 回退到 100ms 之后，${targetBeatMs}ms 这一拍应该能正常重新响一次——如果表项墓碑没被 seek 清空，这里会是 0`,
  ).toBeGreaterThanOrEqual(1)

  // 第二段：暂停 → 重开，验证同一个 beatKey 在新的一次尝试里也不会被误留的墓碑挡住。这里不追求
  // 精确复现"起播未放完"窗口——Escape→等 pause-menu 可见→点击重开这条真实 UI 路径本身就有
  // 几十到几百 ms 的开销，几乎不可能比节拍器点击 60ms 的播放时长更快，真正精确的
  // "resetAttempt() 对已起播条目的处理"由 SamplePlayer.test.mts 的单测用可控的 ctx.currentTime
  // 直接覆盖（不受真实时序限制）；这里只做一次真实 UI 路径下的健全性检查：重开之后节拍器不会被
  // 任何残留状态永久卡死。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  const beforeRestartCtxTime = await page.evaluate(() => (window as unknown as { __owAudioContext: AudioContext }).__owAudioContext.currentTime)
  await page.getByTestId('pause-restart').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)

  await waitUntilTrackTimeReal(page, targetBeatMs! + 250)
  await page.waitForTimeout(200)

  const afterRestartStarts = await page.evaluate(
    ({ ctxTime, targetBeatMs }) =>
      (
        (window as unknown as { __owMetronomeStartCalls?: readonly { whenSec: number; ctxAtCall: number; helper: number | null }[] })
          .__owMetronomeStartCalls ?? []
      ).filter((s) => s.ctxAtCall > ctxTime && s.helper !== null && Math.round(s.helper / 500) * 500 === targetBeatMs),
    { ctxTime: beforeRestartCtxTime, targetBeatMs: targetBeatMs! },
  )
  expect(
    afterRestartStarts.length,
    `重开之后，新一次尝试里 ${targetBeatMs}ms 这一拍应该能正常响一次——如果表项墓碑没被 resetAttempt() 清空，这里会是 0`,
  ).toBeGreaterThanOrEqual(1)

  expect(errors, `seek/重开反面验证用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 5（核实第 4 轮缺陷 D-B）：`AudioClock.setRate()` 曾经（修复轮 4）与 `play()`
// 一样"重锚时当场重读 outputLatency"，但 Adaptive Speed/Wind Up 下 `setRate()` 几乎每帧都调用
// （阻尼/线性斜坡持续变化），等于把 `confirmPendingOutputLatency()` 精心设计的"两阶段确认+推迟
// 到下一次锚点才生效"整个短路成"statechange 之后最多一帧就生效"——核实方 D-B 实测 AS/WU 播放
// 中途因此回跳 33-49ms。修法：`setRate()` 不再调用 `refreshOutputLatency()`（见 AudioClock.ts
// 该方法/setRate() 文档），真正的锚点只剩 `play()`/`resume()`。
//
// 端到端手法（移植核实方 latChangeProbe）：在真实 `AudioContext` 实例上把 `outputLatency` 覆写成
// 一个可控 getter，播放中途翻转到新值并手动派发 `statechange`，用一条独立于生产延迟补偿的"raw"
// 时间线（`__owRawTrackTimeMsFromAnchors` + `__owTrackTimeCapture.rateAnchors`，纯锚点+速率外推，
// 不减任何延迟）与生产判定时钟（`ruleset.lastDeliveryKeyMs`，经 `getCurrentTimeMs()` 减去
// `totalOffsetMs`）的差值 `lat = raw - prod` 隔离出"当前判定时钟到底在用哪个延迟基准"——`lat`
// 应该等于当前生效的 `outputLatencyMs`（`userOffsetMs` 恒为 0）。翻转到暂停之前 `lat` 应该稳定
// 停在旧值附近（不回跳）；暂停恢复（`resume()`）之后才应该真正跳到新值。
// -------------------------------------------------------------------------------------------
async function sampleLat(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __owGameplayRuleset?: () => { lastDeliveryKeyMs: number | null } | null
      __owTrackTimeCapture?: { rateAnchors: unknown }
      __owRawTrackTimeMsFromAnchors?: (anchors: unknown, ctxTime: number) => number
      __owAudioContext?: AudioContext
    }
    const rs = w.__owGameplayRuleset ? w.__owGameplayRuleset() : null
    const prod = rs ? rs.lastDeliveryKeyMs : null
    const cap = w.__owTrackTimeCapture
    const ctx = w.__owAudioContext
    const raw = cap && ctx && w.__owRawTrackTimeMsFromAnchors ? w.__owRawTrackTimeMsFromAnchors(cap.rateAnchors, ctx.currentTime) : null
    if (prod === null || raw === null) return NaN
    return raw - prod
  })
}

// 24g 号票（本机诊断，2026-10-13；DEBTS D94）：判别线与翻转目标从"固定常数"改成"从本次运行自己量出来的
// lat 基线推"。数据与原始日志见 `lane-reports-2026-10-01/24g-evidence/`。
//
// 旧线（翻转到 150ms；播放中途 max(lat) < 100；恢复后 lat > 120）隐含了云端的量级：原生 outputLatency
// 约 32ms（本文件与 AudioClock.ts 注释里记的云端值）、rAF 帧间隔约 16.7ms（AudioClock.ts 的假设）。本机
// （Windows，headless Chromium，RTX 4060 D3D11）两样都大一截——原生 outputLatency 48–72ms（8ms 一档，
// 运行之间不同），rAF 帧间隔 31.3ms（连 about:blank 页的中位数也是 31.3ms，所以不是产品的帧负载。leader
// 复核：有头也是 31.2ms，核显也是 31.3ms，加 `--disable-gpu-vsync --disable-frame-rate-limit` 回到 17.6ms
// ⇒ 这台机器上 Chromium 的 vsync 源只有约 32Hz，见 CLAUDE.md「本机 GPU 与视觉验证循环」）。后果：`max(lat) < 100` 在本机**连不翻转**（覆写保持原生值）也会红——不翻转
// 的 26 次里 5 次（AS 3/13、WU 2/13）播放中途就有样本 ≥ 100，最大 106.4；全部 38 次无泄漏运行（含翻转
// 到 150、500ms 的）里 11 次（AS 6/19、WU 5/19），最大 106.7。AS 与 WU 一样容易红：AS 原生值更大
// （56–72）、WU 速率更大（≤1.5，放大的是 s 那一项，见下），两者的噪声上沿都落在 95–107ms，正好压在 100
// 上；AS 在门禁里那次绿只是运气。翻转到 500ms 时播放中途最大仍是 106.7、没有任何样本 ≥ 300，暂停恢复
// 后读到 495–541ms：新值没有被 setRate() 带进来，不是泄漏。
//
// lat 的构成（38 次运行回归，AS/WU 各 342 个样本）：lat = L + s·r + e。
//   L = 判定时钟此刻实际在用的 outputLatency（play()/resume() 锚点读到的值）；
//   s = 采样时刻距上一帧的墙钟间隔——`lastDeliveryKeyMs` 只在每帧 advance() 里更新，而 raw 半边读的是采样
//       当刻的 `ctx.currentTime`，s 因此在 [0, 帧间隔] 内近似均匀分布；换算成谱面时间要乘当时速率 r；
//   e = 插值追赶残差。
// 回归 `lat − 原生 outputLatency = a + b·(s·r)`：a = −0.4（AS）/ −3.5（WU）ms，b = 1.01 / 1.02，相关系数
// 0.94 / 0.89，残差 sd 4.4 / 8.4ms。a 不为正，说明 L 本身不随速率缩放，速率只放大 s 这一项——
// 所以判别量不能是"latBaseline × 速率"，也不能只是把 100 抬到一个更大的常数：噪声上沿 L + 帧间隔 × r
// 随机器与速率变，抬多少都只是换了一台机器就失效的另一个猜测。（这条线此前调过一次同类的参：翻转目标原定
// 80ms，云端 4 道并发下一个样本顶到 60.8ms 越过当时的 <60 线，改成 150ms/<100/>120——两次是同一个错误：
// 把线定在一个固定数上，而这个数只对当时那台机器的 L 与帧间隔成立。）
//
// 泄漏（D-B）与噪声的区别在形状：泄漏把 L 从旧值换成翻转值，**所有**翻转后样本整体平移；噪声 s·r + e 只在
// L 之上单向叠加（s ≥ 0），抬不走下沿。所以基线取翻转前样本的**下沿**：
//   latFloor = 翻转前 12 个样本（前半段每点一个物件采一次，共 11 个，加翻转前那次 latBaseline）的最小值；
//              采样节奏与翻转后逐字相同（共用 clickThroughSampling）
//   翻转值   = latFloor + DB_FLIP_STEP_MS（阶跃远大于噪声；随这次运行实测的 L 平移，不依赖云端的 32ms）
//   判别线   = latFloor + DB_FLIP_STEP_MS / 2（阶跃的一半）：播放中途 max(lat) < 线，暂停恢复后 lat > 线
// 余量（线 = latFloor + 200ms；数据来自上面 38 次运行，每次 12 个翻转前 + 7 个翻转后样本）：
//   无泄漏一侧：max(翻转后 lat) − latFloor 实测最大 58.5ms（WU；AS 37.5ms）；L 没变时（不翻转）恢复后那次
//     读到的 lat − latFloor 最大 62.4ms（n = 26）——也就是"翻了但新值没生效"时那次读数该落的范围。
//     离线至少 137ms。
//   泄漏一侧：暂停恢复后 lat − 翻转值 实测 −4.8…+42.0ms（n = 12）⇒ lat − latFloor ≥ 395ms，离线至少 195ms。
const DB_FLIP_STEP_MS = 400

async function dbLatencyProbe(page: import('@playwright/test').Page, modChip: 'as' | 'wu', label: string): Promise<void> {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 尾部留 4 个永远不点、也不等待的物件（见下面"while playing"循环只切到 circles.length - 4）——
  // 全部点完会让 ruleset 判定"这局已经结束"，`advance()`/`lastDeliveryKeyMs` 之类帧循环更新的东西
  // 可能停摆，而 sampleLat() 的 raw 半边（纯读 ctx.currentTime）不受影响、继续往前走，两者的差会
  // 凭空一路涨上去——本轮云端实测踩过：AS/WU 各自最后一次采样（正好是点完最后一个物件那次）飙到
  // 93/110ms（超过翻转目标 80ms 本身），不是真的延迟泄漏，是"游戏已经不在播放中途"这个前提被破坏
  // 之后的测法假象。留够尾部余量，保证暂停/恢复那一步发生时这局始终还在正常游玩中途。
  const circles: CircleFixture[] = Array.from({ length: 22 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osz = buildOsz(buildOsu(circles, 500), `dblat24d-${modChip}.osu`, 20000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `dblat24d-${modChip}.osz`, mimeType: 'application/octet-stream', buffer: osz })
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

  // 把真实 AudioContext 实例的 outputLatency 覆写成可控 getter——初始沿用原生读数（不打扰其它
  // 断言依赖的真实延迟量级），后面按需要翻转。
  await page.evaluate(() => {
    const ctx = (window as unknown as { __owAudioContext: AudioContext }).__owAudioContext
    const proto = Object.getPrototypeOf(ctx) as unknown as { outputLatency?: number }
    const nativeDescriptor = Object.getOwnPropertyDescriptor(proto, 'outputLatency') ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(proto), 'outputLatency')
    const nativeGetter = nativeDescriptor?.get?.bind(ctx)
    const state = { active: false, value: 0 }
    ;(window as unknown as { __ow24bOverride: typeof state }).__ow24bOverride = state
    Object.defineProperty(ctx, 'outputLatency', {
      configurable: true,
      get() {
        return state.active ? state.value : nativeGetter ? nativeGetter() : 0.032
      },
    })
  })

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const OVERSHOOT_SKIP_THRESHOLD_MS = 400
  // 点掉 subset 里的每个物件，每点一个等 ~3 帧（约 50ms）再采一次 lat，样本追加进 `into`。
  // 等 ~3 帧的理由：点击会触发 setRate() 重锚插值状态，插值本身允许短暂的追赶误差
  // （ALLOWABLE_ERROR_MS≈33ms），紧贴点击那一刻采样容易把这层无关的插值噪声也计进 lat 里，稀释掉
  // "是不是真的把延迟基准带进来了"这个判别的信噪比。翻转前、翻转后两段共用这一个实现——两段样本
  // 的采样节奏因此逐字相同，翻转前样本才能当翻转后样本的"无泄漏"对照（见 DB_FLIP_STEP_MS 一节）。
  const clickThroughSampling = async (subset: readonly CircleFixture[], into: number[]): Promise<void> => {
    for (const c of subset) {
      const actualTrackTimeMs = await waitUntilTrackTimeReal(page, c.timeMs)
      if (actualTrackTimeMs - c.timeMs <= OVERSHOOT_SKIP_THRESHOLD_MS) {
        const canvas = transform.toCanvas(c.x, c.y)
        await clickAt(page, box.left + canvas.x, box.top + canvas.y)
      }
      await page.waitForTimeout(50)
      into.push(await sampleLat(page))
    }
  }

  // 先点掉前半段——AS 需要真实命中才会推动 targetRate/speedChange 持续阻尼变化，WU 则单靠时间
  // 流逝就在变（`sampleRateMode` 是纯时间函数），两条 mod 都点是为了流程一致、不用分支特判。
  // 同时边点边采样，量出这次运行自己的 lat 基线（24g：见 DB_FLIP_STEP_MS 一节）。
  const half = Math.ceil(circles.length / 2)
  const samplesBeforeFlip: number[] = []
  await clickThroughSampling(circles.slice(0, half), samplesBeforeFlip)

  const latBaseline = await sampleLat(page)
  expect(Number.isFinite(latBaseline), `${label}：翻转前应该能采到有效的 lat 样本`).toBe(true)
  samplesBeforeFlip.push(latBaseline)
  const validBeforeFlip = samplesBeforeFlip.filter((v) => Number.isFinite(v))
  expect(validBeforeFlip.length, `${label}：翻转前应该采到足够样本来量出这次运行自己的 lat 基线`).toBeGreaterThanOrEqual(8)
  const latFloor = Math.min(...validBeforeFlip)
  const flipMs = Math.round(latFloor + DB_FLIP_STEP_MS)
  const latLine = latFloor + DB_FLIP_STEP_MS / 2

  // 翻转覆写值 + 手动派发 statechange——同一次 evaluate 里做，避免额外的 IPC 往返在两者之间插入
  // 真实帧。翻转值 = 这次运行实测的基线下沿 + DB_FLIP_STEP_MS（不再是固定的 150ms，原因见下）。
  await page.evaluate((flipValueMs) => {
    const state = (window as unknown as { __ow24bOverride: { active: boolean; value: number } }).__ow24bOverride
    state.active = true
    state.value = flipValueMs / 1000
    ;(window as unknown as { __owAudioContext: AudioContext }).__owAudioContext.dispatchEvent(new Event('statechange'))
  }, flipMs)

  // 继续点掉后半段，边点边采样——AS/WU 播放中途，lat 都不应该跳到新值（D-B 要修的正是这个）。
  const samplesWhilePlaying: number[] = []
  await clickThroughSampling(circles.slice(half, circles.length - 4), samplesWhilePlaying)
  const validWhilePlaying = samplesWhilePlaying.filter((v) => Number.isFinite(v))
  expect(validWhilePlaying.length, `${label}：翻转后播放中途应该采到足够样本`).toBeGreaterThan(3)
  const maxWhilePlaying = Math.max(...validWhilePlaying)
  const round1 = (v: number): number => Number(v.toFixed(1))
  expect(
    maxWhilePlaying,
    `${label}：播放中途 setRate() 不应该把翻转后的新值（${flipMs}ms = 本次基线下沿 ${round1(latFloor)} + ${DB_FLIP_STEP_MS}）带进判定时钟——` +
      `判别线 ${round1(latLine)}；翻转后 lat 样本 ${JSON.stringify(validWhilePlaying.map(round1))}；翻转前 lat 样本 ${JSON.stringify(validBeforeFlip.map(round1))}`,
  ).toBeLessThan(latLine)

  // 暂停 → 恢复——resume() 内部就是 play()，真正的锚点，这里才应该重读到新值。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('pause-resume').click()
  await expect(page.getByTestId('resume-gate')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('resume-cursor').click()
  await expect(page.getByTestId('resume-gate')).toBeHidden()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 10000 })
  await page.waitForTimeout(200)

  const latAfterResume = await sampleLat(page)
  expect(
    latAfterResume,
    `${label}：暂停恢复（resume）之后应该真正生效到新值（${flipMs}ms 量级，判别线 ${round1(latLine)}），实际=${latAfterResume}`,
  ).toBeGreaterThan(latLine)

  expect(errors, `${label} 有页面错误:\n${errors.join('\n')}`).toEqual([])
}

test('D-B 回归·Adaptive Speed：播放中途 outputLatency 变化不会被 setRate() 带进判定时钟，暂停恢复后才生效', async ({ page }) => {
  await dbLatencyProbe(page, 'as', 'D-B-AS')
})

test('D-B 回归·Wind Up：播放中途 outputLatency 变化不会被 setRate() 带进判定时钟，暂停恢复后才生效', async ({ page }) => {
  await dbLatencyProbe(page, 'wu', 'D-B-WU')
})

interface MetronomeStartRecord {
  id: number
  whenSec: number
  ctxAtCall: number
  helper: number | null
}
interface MetronomeStopRecord {
  id: number
  ctxAtCall: number
}

/**
 * 24d 号票修复轮 3（核实第 2 轮缺陷 3/4，核实方 P-fast/P-rate 手法移植）：把每一次 `start()` 调用
 * 换算到测试侧独立谱面时间（`helper + (whenSec - ctxAtCall) * 1000 * rate`——`whenSec - ctxAtCall`
 * 是这次调用相对"当场"提前/滞后了多少真实秒，乘 `rate` 折算成谱面 ms，加回调用当场的独立谱面时间
 * `helper`），按 `gridMs` 取整归到最近的拍点，统计每一拍：`calls`（发起过几次排定尝试）、
 * `sounded`（其中真正开始播放过几次——`stop().ctxAtCall > effectiveWhen`，或者从未被 `stop()`
 * 过，两者都算"真正响过"；在自己 `effectiveWhen` **之前**就被 `stop()` 的是"排过又被真正的时间轴
 * 跳变（`stopAllLoops()`）取消，从未真正发声"，不计入 `sounded`，与 `countTruncatedMetronomeClicks`
 * 判据同一套逻辑）。
 *
 * `rate` 是一个已知常量（由测试固定的 mod 组合决定，AS 场景下用 1 近似——AS 会让真实 `rate` 围绕
 * 1 小幅波动，但这里只用它把"调用当场到真正响起"这一小段时间差（通常几十毫秒量级）折算成谱面 ms，
 * 折算误差远小于取整归拍的容差，不影响分类结果，核实方 P-rate 系列探针同样这样处理），不读生产
 * 内部状态（不在拿生产代码验证生产代码）。
 */
function groupStartsByBeat(
  starts: readonly MetronomeStartRecord[],
  stops: readonly MetronomeStopRecord[],
  gridMs: number,
  rate: number,
): Map<number, { calls: number; sounded: number }> {
  const groups = new Map<number, { calls: number; sounded: number }>()
  for (const s of starts) {
    if (s.helper === null) continue
    const helperAtWhen = s.helper + (s.whenSec - s.ctxAtCall) * 1000 * rate
    const beat = Math.round(helperAtWhen / gridMs) * gridMs
    if (!groups.has(beat)) groups.set(beat, { calls: 0, sounded: 0 })
    const g = groups.get(beat)!
    g.calls++
    const effectiveWhen = Math.max(s.whenSec, s.ctxAtCall)
    const stop = stops.find((x) => x.id === s.id)
    if (stop && stop.ctxAtCall <= effectiveWhen) continue // 排过又被取消，从未真正响过——不计入 sounded。
    g.sounded++
  }
  return groups
}

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 3（核实第 2 轮缺陷 4，核实方 P-fast-214dt 手法移植）：280BPM（beatLength≈214）+
// DT（rate=1.5）下，"同步去重 + 已在响就跳过"两条判据在修复轮 2 里都拿浮点 `contextTimeSec`/单值
// 字段当键——快节奏下点击音（半音高时约 120ms）的播放窗口会跨进下一拍自己的排定窗口，旧判据不核对
// "是不是同一拍"，会把下一拍的合法请求误判成"上一拍还在响，跳过"而永久丢掉（核实方实测 47 拍丢
// 16 拍）。24d 号票修复轮 3 改成按 `beatKey`（`SamplePlayer.ts` 的 `#pendingMetronomeByBeat`）分桶
// 判断，不同拍互不遮挡——本用例断言：观测窗口内部（排除首尾各 2 拍，避开起播/收尾的边界效应）
// 每一个理论应该存在的拍点都真正响过恰好一次，不缺拍。
// -------------------------------------------------------------------------------------------
test('osu MU+DT：beatLength≈214（280BPM）快节奏下节拍器不丢拍（核实方缺陷 4 回归，280BPM+DT 曾丢 16/47 拍）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  await gotoSongSelect(page)

  const BEAT_LENGTH_MS = 214
  const RATE = 1.5
  const circles: CircleFixture[] = Array.from({ length: 20 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osu = buildOsu(circles, BEAT_LENGTH_MS).replace('HPDrainRate:5', 'HPDrainRate:0')
  const osz = buildOsz(osu, 'fast280dt24d.osu', 17000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fast280dt24d.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)
  await openSongSelectMods(page)
  const dtChip = page.getByTestId('mod-chip-dt')
  await dtChip.click()
  await expect(dtChip).toHaveClass(/active/)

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
    const actualTrackTimeMs = await waitUntilTrackTimeReal(page, c.timeMs)
    if (actualTrackTimeMs - c.timeMs <= OVERSHOOT_SKIP_THRESHOLD_MS) {
      const canvas = transform.toCanvas(c.x, c.y)
      await clickAt(page, box.left + canvas.x, box.top + canvas.y)
    }
  }
  await page.waitForTimeout(500)

  const { starts, stops } = await page.evaluate(() => {
    const w = window as unknown as {
      __owMetronomeStartCalls?: readonly MetronomeStartRecord[]
      __owMetronomeStopCalls?: readonly MetronomeStopRecord[]
    }
    return { starts: w.__owMetronomeStartCalls ?? [], stops: w.__owMetronomeStopCalls ?? [] }
  })
  expect(starts.length, '这份夹具应该捕获到相当数量的节拍器点击（280BPM 下拍点密集）').toBeGreaterThan(20)

  const beats = groupStartsByBeat(starts, stops, BEAT_LENGTH_MS, RATE)
  const sortedKeys = [...beats.keys()].sort((a, b) => a - b)
  const inner = sortedKeys.slice(2, -2) // 排除首尾各 2 拍，避开起播/收尾的边界效应。
  expect(inner.length, '排除边界拍之后应该仍有足够样本核对连续性').toBeGreaterThan(10)

  const first = inner[0]!
  const last = inner[inner.length - 1]!
  const expectedBeatCount = Math.round((last - first) / BEAT_LENGTH_MS) + 1
  const present = new Set(inner)
  const missing: number[] = []
  for (let n = 0; n < expectedBeatCount; n++) {
    const k = first + n * BEAT_LENGTH_MS
    if (!present.has(k)) missing.push(k)
  }
  const zeroSounded = inner.filter((k) => beats.get(k)!.sounded === 0)
  // 24d 号票修复轮 3b：round 1-3 的"重排"路径删掉之后，同一拍不应该再有机会响第二次——一并核对
  // 绝对计数的另一半（不止查"没漏"，也查"没有多响"）。
  const multiSounded = inner.filter((k) => beats.get(k)!.sounded > 1).map((k) => ({ beat: k, ...beats.get(k)! }))

  expect(
    missing.length,
    `观测窗口内 ${expectedBeatCount} 个理论拍点里缺了 ${missing.length} 个（缺的拍点：${JSON.stringify(missing)}）——核实方修复前 47 拍丢 16 拍，根因是按浮点 contextTimeSec/单值字段去重导致不同拍互相遮挡`,
  ).toBe(0)
  expect(zeroSounded.length, `以下拍点有调用记录但从未真正响过：${JSON.stringify(zeroSounded)}`).toBe(0)
  expect(multiSounded.length, `以下拍点真正响了不止一次：${JSON.stringify(multiSounded)}`).toBe(0)

  expect(errors, `280BPM+DT 丢拍回归用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 3（核实第 2 轮缺陷 3，核实方 P-rate-as 手法移植）：Adaptive Speed 每帧 setRate()
// 重锚，`AudioClock.contextTimeAtTrackTime()` 每帧算出的浮点 `contextTimeSec` 几乎不可能相等——
// 修复轮 2 的去重键正是这个浮点值，AS 下几乎每拍都会被判定成"不同的请求"重新走一遍完整流程，
// 一旦某次解码落进"已经过去，立即播放"分支（该分支不写"待响"字段），后续同一拍的解码就会读到
// "空"、误以为自己是第一个，各自独立播放——核实方实测 33/35、32/36 拍几乎每拍两声。24d 号票
// 修复轮 3 改成按 `beatKey`（谱面绝对位置，不随锚点/rate 变化）分桶。
//
// 24d 号票修复轮 3b：本用例曾经想升级成**绝对计数**，WU 同理另开一条（见下），两者共用
// `runAbsoluteCountRateModRegression` 辅助函数。
//
// 24d 号票修复轮 4（核实第 3 轮缺陷 1）：3b 版本的"绝对计数"名不副实——只对 `groupStartsByBeat`
// 分组出来的拍点查 `sounded!==1`，而这个分组本身只统计"有 `start()` 调用记录的拍"，一拍如果
// 完全没有任何调用（真正的漏拍）根本不会出现在分组结果里，不会被那条断言抓到——核实方 M-drop
// （每 5 次调用直接丢 1 次）下这条用例仍然全绿，证明查不出漏拍。已经在
// `runAbsoluteCountRateModRegression` 内部补上照 280BPM+DT 用例同款的网格连续性检查（`missing`）。
// -------------------------------------------------------------------------------------------

interface AbsoluteCountRateModOpts {
  readonly modChip: string
  readonly fixtureName: string
  readonly label: string
}

/** AS/WU 下"每拍恰好一声"绝对计数回归——两条用例共用同一套流程，只是挂的 mod 不同。 */
async function runAbsoluteCountRateModRegression(page: import('@playwright/test').Page, opts: AbsoluteCountRateModOpts): Promise<void> {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installMetronomeStartCapture(page)
  await gotoSongSelect(page)

  const BEAT_LENGTH_MS = 500
  const circles: CircleFixture[] = Array.from({ length: 20 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + (i % 3) * 90,
    timeMs: 500 + i * 750,
  }))
  const osu = buildOsu(circles, BEAT_LENGTH_MS).replace('HPDrainRate:5', 'HPDrainRate:0')
  const osz = buildOsz(osu, opts.fixtureName, 17000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: opts.fixtureName.replace(/\.osu$/, '.osz'), mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)
  await openSongSelectMods(page)
  const rateChip = page.getByTestId(`mod-chip-${opts.modChip}`)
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
    const actualTrackTimeMs = await waitUntilTrackTimeReal(page, c.timeMs)
    if (actualTrackTimeMs - c.timeMs <= OVERSHOOT_SKIP_THRESHOLD_MS) {
      const canvas = transform.toCanvas(c.x, c.y)
      await clickAt(page, box.left + canvas.x, box.top + canvas.y)
    }
  }
  await page.waitForTimeout(500)

  const { starts, stops } = await page.evaluate(() => {
    const w = window as unknown as {
      __owMetronomeStartCalls?: readonly MetronomeStartRecord[]
      __owMetronomeStopCalls?: readonly MetronomeStopRecord[]
    }
    return { starts: w.__owMetronomeStartCalls ?? [], stops: w.__owMetronomeStopCalls ?? [] }
  })
  expect(starts.length, '这份夹具应该捕获到相当数量的节拍器点击').toBeGreaterThan(10)

  const beats = groupStartsByBeat(starts, stops, BEAT_LENGTH_MS, 1)
  const sortedKeys = [...beats.keys()].sort((a, b) => a - b)
  const inner = sortedKeys.slice(2, -2) // 排除首尾各 2 拍，避开起播/收尾的边界效应。
  expect(inner.length, '排除边界拍之后应该仍有足够样本核对绝对计数').toBeGreaterThan(5)

  // 24d 号票修复轮 4（核实第 3 轮缺陷 1）：原来只统计"有 start() 记录的拍"里 `sounded!==1` 的情形，
  // 查不出"整拍完全没有任何调用记录"这种漏拍——核实方 M-drop（每 5 次调用直接丢 1 次）下这条
  // 用例仍然全绿就是因为漏拍的那一拍根本不出现在 `beats` 这个 Map 里，不会被上面的 `wrong` 过滤
  // 抓到。照 280BPM+DT 用例的网格连续性检查补上：在 `inner` 的最早/最晚拍点之间，按 `BEAT_LENGTH_MS`
  // 步长重建理论上应该出现的每一个拍点，核对是否都在 `beats` 里有记录。
  const first = inner[0]!
  const last = inner[inner.length - 1]!
  const expectedBeatCount = Math.round((last - first) / BEAT_LENGTH_MS) + 1
  const present = new Set(inner)
  const missing: number[] = []
  for (let n = 0; n < expectedBeatCount; n++) {
    const k = first + n * BEAT_LENGTH_MS
    if (!present.has(k)) missing.push(k)
  }
  expect(missing.length, `${opts.label}：观测窗口内 ${expectedBeatCount} 个理论拍点里缺了 ${missing.length} 个（完全没有调用记录）：${JSON.stringify(missing)}`).toBe(0)

  const wrong = inner.filter((k) => beats.get(k)!.sounded !== 1).map((k) => ({ beat: k, ...beats.get(k)! }))
  expect(
    wrong.length,
    `${opts.label}：以下拍点真正发声次数不是恰好 1 次：${JSON.stringify(wrong)}`,
  ).toBe(0)

  expect(errors, `${opts.label} 绝对计数回归用例有页面错误:\n${errors.join('\n')}`).toEqual([])
}

test('osu MU+AS：Adaptive Speed 每帧重锚下节拍器每拍恰好一声（核实方缺陷 3 回归，AS 曾几乎每拍两/三声）', async ({ page }) => {
  await runAbsoluteCountRateModRegression(page, { modChip: 'as', fixtureName: 'asexact24d.osu', label: 'AS' })
})

test('osu MU+WU：Wind Up 平滑变速下节拍器每拍恰好一声', async ({ page }) => {
  await runAbsoluteCountRateModRegression(page, { modChip: 'wu', fixtureName: 'wuexact24d.osu', label: 'WU' })
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 6（核实第 5 轮缺陷「MU 重开卡死」，既有生产缺陷，24b 的代码，修法在 24d 的
// AudioClock.ts 地盘内）：MU 的连击音量曲线（`Gameplay.svelte` `applyMutedVolumesForCombo()` →
// `AudioClock.rampVolumeToCurve()`，500ms `setValueCurveAtTime`）还没走完时，如果重开
// （`requestRestart()` → `armRulesetForRun()` → `setUpMutedMod()` → `clock.setVolume(1)`）—
// `setVolume()` 修复前没有先 `cancelScheduledValues`，Web Audio 规范不允许新的自动化事件起点
// 落在一段仍生效的 `setValueCurveAtTime` 区间内，同步抛 `InvalidStateError`；`requestRestart()`
// 没有任何 catch，异常从 `playState` 已经置成 `'loading'` 之后的同步代码路径里抛出，整局卡死出
// 不来（核实方 3/3 复现）。构造：开 MU，第二个物件故意不点、让它自然 miss（combo 归零触发曲线），
// 在曲线走完之前（对象名义时刻之后约 250ms，远小于 500ms 曲线时长）立刻暂停、立刻重开。
// -------------------------------------------------------------------------------------------
test('MU 重开卡死回归（核实第 5 轮既有缺陷）：连击音量曲线还没走完时暂停→重开，新局必须正常开始、不卡在 loading', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const MISS_OBJECT_TIME_MS = 1500
  const circles: CircleFixture[] = [
    { x: 200, y: 200, timeMs: 500 }, // 先点一个，拿到 combo>0，miss 才有"归零"这个落差可看。
    { x: 200, y: 200, timeMs: MISS_OBJECT_TIME_MS }, // 故意不点，让它自然 miss。
    { x: 200, y: 200, timeMs: 4000 }, // 收尾用，不强求点到，只是让整局别在 miss 那个物件后立刻判完。
  ]
  const osz = buildOsz(buildOsu(circles, 500), 'murestart24d.osu', 8000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'murestart24d.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const muChip = page.getByTestId('mod-chip-mu')
  await muChip.click()
  await expect(muChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  // 第一个物件正常点掉，拿到 combo=1。
  await waitUntilTrackTimeReal(page, circles[0]!.timeMs)
  const canvas0 = transform.toCanvas(circles[0]!.x, circles[0]!.y)
  await clickAt(page, box.left + canvas0.x, box.top + canvas0.y)

  // 第二个物件故意不点——等它自然 miss。不用固定墙钟延迟猜时机：本夹具 OverallDifficulty:0，
  // Meh 命中窗口 200ms（`difficultyRanges.ts` MEH_WINDOW_RANGE.min），"等固定 +250ms" 只比这个
  // 窗口宽 50ms，4 道并发下 IPC 抖动可能让实际暂停时刻已经吃掉大半个 500ms 曲线窗口——改成直接
  // 轮询 `hud-combo` 文本变回 "0x"，那是 miss 真正被判定、连击音量曲线真正排上的那一帧，之后还有
  // 完整的 500ms 可用。
  await waitUntilTrackTimeReal(page, MISS_OBJECT_TIME_MS)
  await expect(page.getByTestId('hud-combo')).toHaveText('0x', { timeout: 5000 })

  // 立刻暂停、立刻重开——越快越好，这是一场"赶在 500ms 曲线走完之前"的真实竞态，不额外插入等待。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('pause-restart').click()

  // 核心断言：新的一局必须正常起播，不能卡在 loading。
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 5000 })

  expect(errors, `MU 重开卡死回归用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
