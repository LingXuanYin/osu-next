import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn, waitForGameplayPlaying } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { OsuScoreProcessor } from '../src/scoring/scoreProcessor.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { ScoreRank } from '../src/scoring/rank.ts'
import { createJudgementResult, type JudgementDescriptor } from '../src/scoring/judgementResult.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'

// 16 号票起的核心端到端验收之一：导入 .osz → 选歌 → 游玩 → 判定 → 结算，走**真实用户流程**
// （选歌页自己的文件输入、真实渲染画布、真实合成事件）——不设通往游玩屏的测试专用捷径。
//
// 第 2 次终态核实（opus，2026-09-23）：这句原来写的是「16 号票唯一的端到端验收」——已不属实，
// 改掉而不是恢复：后续票已经在别处新增了别的端到端 spec（`gameplay-real-input.spec.ts`/
// `24b-challenge-mods.spec.ts`/`results-screen.spec.ts`/`local-scores.spec.ts` 等），"唯一"说的
// 是这个仓库某个历史时刻的事实，不是本条用例该守住的不变量——它守住的是"覆盖面最完整"这件事，
// 这句仍然成立，不需要额外证明或恢复什么。
// 唯一的"捷径"是谱面本身：不用真实社区谱面（那会让"完美演奏"的精确点击调度变得又慢又
// 脆弱），改用一份在测试里现造的合成 .osz（几个圆圈 + 手写合成的静音正弦波音频），随仓库 MIT，
// 不违反"真实社区谱面不可提交"的边界（CLAUDE.md）——它完全没有被提交到仓库，是运行期现造的字节。
//
// ── 02b 号票收口轮（2026-09-23）：并入哨兵抓到的同族缺陷 ──
//
// 原设计（整段调度在一次 page.evaluate 里用 rAF 轮询 __owCurrentTrackTimeMs() 等到每个圆圈的
// 命名时刻再派发真实点击）依赖"rAF 回调真的按时被调度"——异构并发批次 H-b02 在 GPU 被 5 个并发
// Playwright worker 争用时，这批 rAF 被整体推迟，点击落点比命名时刻晚，完美演奏被判成 C
// （results-rank 期望 SS 实得 C）。这与 02b 已经修过的其它"等真实播放经过某时刻"竞态同源
// （见 `tests/helpers/gameplayReady.ts` `waitUntilTrackTime()` 头注释）。
//
// 修法：改用共用的 `playCirclesPreciselyUntilTimedIn()`（`tests/helpers/gameplayReady.ts`，
// `window.__owRequestSeek()` 同步、不经过 rAF 调度**前进式**跳到每个圆圈的命名时刻，绝不回退
// seek——回退会触发另案诊断中的陈旧 Miss hitEvents 缺陷，见 `tests/24b-challenge-mods.spec.ts`
// 头注释）。派发点击后"先证明再算数"：读一次实际谱面时刻，overshoot 超出 Great 半窗
// （`odToHitWindows(0).great`，随夹具 OverallDifficulty:0 算，不手写常量）减安全余量就判定这次
// 调度无效——只看派发时刻，不看判定结果（这条用例测的正是判定结果，用判定结果做重试条件会把被测
// 的精度缺陷掩盖掉）。无效时不回退重点同一个圆圈，改成经选歌页整局重开。详见该函数头注释——
// `results-screen.spec.ts` 的完美演奏用例是同一族缺陷、同一次收口，两处共用这一个实现。

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 300 },
  { x: 400, y: 100, timeMs: 900 },
  { x: 100, y: 300, timeMs: 1500 },
  { x: 400, y: 300, timeMs: 2100 },
]

// OD=0：最宽的 Great 半窗（79.5ms），最大化吸收 headless/SwiftShader 环境下 rAF 轮询粒度与
// AudioContext.outputLatency 独立两次读取之间可能存在的抖动余量——本用例只关心"整条链路通不通、
// 数值对不对"，不是 OD 精度本身的验收面（那是 12/16 号票单元测试的职责）。AR=9 给一个较短
// （600ms）但仍然可见的 approach circle 时长，让第一个物件的开局时间落到负数（300-600=-300），
// 端到端覆盖一次"AudioClock 负数谱面时间起播 + trackTime.ts 的 when 锚点修正"这条真实路径。
//
// 第 2 次终态核实（opus，2026-09-23）：原注释只说"顺带覆盖"，02b 收口改用 seek 派发点击之后，
// 这条覆盖变得可疑——本条用例的重试循环 (`playCirclesPreciselyUntilTimedIn`) 一进入就立刻
// `__owRequestSeek(300)`，如果只看行为不看断言，负数窗口理论上可能在还没被观测到之前就被跳过。
// 选择"恢复覆盖"而不是"改说法"：在下面第一次 seek 之前，显式读一次 `window.__owTrackTimeCapture`
// 的原始记录并断言 `whenSec > contextTimeAtStartSec`（`trackTime.ts` 头注释「2026-09-09 修正」段：
// 非延迟起播时两者恒相等，只有真正触发了负数前奏钳位分支时 `whenSec` 才会晚于调用时刻）——这是
// 一个结构性断言，不依赖"读取那一刻真实谱面时间是否还没过 0"这种可能随环境快慢而不稳的活值判断。
function buildTracerOsu(): string {
  const objects = CIRCLES.map((c) => `${c.x},${c.y},${c.timeMs},${c === CIRCLES[0] ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Tracer Bullet Fixture
TitleUnicode:Tracer Bullet Fixture
Artist:16 号票
ArtistUnicode:16 号票
Creator:16 号票
Version:Tracer
Tags:
BeatmapID:0
BeatmapSetID:-1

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

function buildTracerOsz(): Buffer {
  const osuText = buildTracerOsu()
  const wavDataUri = synthSoundDataUri({
    durationMs: 4000,
    layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }],
    volume: 0.05,
  })
  const wavBase64 = wavDataUri.slice('data:audio/wav;base64,'.length)
  const wavBytes = Uint8Array.from(Buffer.from(wavBase64, 'base64'))

  const zipped = zipSync({
    'tracer.osu': new TextEncoder().encode(osuText),
    'audio.wav': wavBytes,
  })
  return Buffer.from(zipped)
}

/** 独立于游玩屏，直接用真实 `OsuScoreProcessor` 模拟"4 个物件全 Great、连击不断"应该得到的
 *  分数/连击/准确率/评级——这是验收条件"连击与准确率与真实模块算出的期望值严格相等"里"真实模块"
 *  的那一半，UI 读数要对它做严格相等断言，不是对着 UI 自己重新推一遍。 */
function computeExpectedPerfectPlay(objectTimes: number[]) {
  const descriptors: JudgementDescriptor[] = objectTimes.map((t) => ({
    maxResult: HitResult.Great,
    hasHitWindows: true,
    endTimeMs: t,
    gameplayRate: 1,
  }))
  const processor = new OsuScoreProcessor()
  processor.applyBeatmap(descriptors)
  for (const t of objectTimes) {
    const jr = createJudgementResult({
      type: HitResult.Great,
      maxResult: HitResult.Great,
      timeOffsetMs: 0,
      endTimeMs: t,
      gameplayRate: 1,
      hasHitWindows: true,
    })
    processor.applyResult(jr)
  }
  return {
    totalScore: processor.totalScore,
    accuracy: processor.accuracy,
    combo: processor.combo,
    highestCombo: processor.highestCombo,
    rank: processor.getRank(),
  }
}

test('导入 → 选歌 → 游玩 → 判定 → 结算：完美演奏全 Great，连击/准确率/分数与真实计分模块严格相等', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const oszBuffer = buildTracerOsz()
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'tracer.osz',
    mimeType: 'application/octet-stream',
    buffer: oszBuffer,
  })

  const startButton = page.getByTestId('start-difficulty')
  await expect(startButton).toBeVisible()
  // 难度名显示在难度行里；`data-testid` 契约未变。
  // 断言仍然落在"玩家看得见自己要打哪张难度"这件事上，而不是删掉它。
  await expect(page.getByTestId('song-select')).toContainText('Tracer')
  await startButton.click()

  const stage = page.getByTestId('playfield-stage')
  await expect(stage).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible() // ruleset+渲染器+时钟均已就绪的信号

  // 见上方"负数起播"头注释：必须在下面第一次 __owRequestSeek() 之前读，否则读到的是 seek 之后
  // 重新起锚的记录，测不出这局自然起播本身有没有触发负数前奏钳位分支。
  const startupCapture = await page.evaluate(() => {
    const capture = (window as unknown as { __owTrackTimeCapture?: { whenSec: number; contextTimeAtStartSec: number } })
      .__owTrackTimeCapture
    return capture ? { whenSec: capture.whenSec, contextTimeAtStartSec: capture.contextTimeAtStartSec } : null
  })
  expect(startupCapture, '前提不成立：hud-health 已可见但 trackTime 还没认定主音轨捕获').not.toBeNull()
  expect(
    startupCapture!.whenSec,
    `第一个物件命名时刻 300ms、AR=9 的 preempt 600ms，起播理应触发负数前奏钳位（whenSec 应晚于 ` +
      `contextTimeAtStartSec=${startupCapture!.contextTimeAtStartSec}），实际 whenSec=${startupCapture!.whenSec}——` +
      '与 contextTimeAtStartSec 相等或更早，说明这一局根本没有走到负数起播这条路径',
  ).toBeGreaterThan(startupCapture!.contextTimeAtStartSec)

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })

  // 与生产代码同一个换算函数（不是重新手推一遍坐标数学）——见 16 号票坐标变换契约。
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = CIRCLES.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { kind: 'click' as const, clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })

  // 与夹具 OverallDifficulty:0 一致，不手写常量——见 difficultyRanges.ts GREAT_WINDOW_RANGE。
  const greatWindowMs = odToHitWindows(0).great
  await playCirclesPreciselyUntilTimedIn(page, targets, test.info(), { maxOvershootMs: greatWindowMs - 15 })

  const results = page.getByTestId('results')
  await expect(results).toBeVisible({ timeout: 10_000 })

  const expected = computeExpectedPerfectPlay(CIRCLES.map((c) => c.timeMs))

  await expect(page.getByTestId('results-rank')).toHaveText('SS')
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-count', String(expected.highestCombo))
  await expect(page.getByTestId('results-score')).toHaveText(Math.round(expected.totalScore).toLocaleString())
  // 期望文本照官方 `FormatUtils.FormatAccuracy`（:22-34）：先 FloorToDecimalDigits(4)（向下取整到百分比两位），不进位。
  await expect(page.getByTestId('results-accuracy')).toHaveText(`${(Math.floor(expected.accuracy * 10000) / 100).toFixed(2)}%`)
  expect(expected.rank).toBe(ScoreRank.X)

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

// ── 第 2 次终态核实（opus，2026-09-23）附加：自然连续播放的时钟漂移检测 ──
//
// 上面那条用例（完美演奏/分数校验）全部改成了"seek 到物件命名时刻再点击"——这个写法本身会不断
// 把判定时钟重新对齐到命名时刻附近（每次 seek 之后 overshoot 都被夹在 Great 半窗以内），不给
// 游戏时钟相对音频漂移任何累积机会。核实方证明了这个洞：把 `AudioClock` 的流逝量乘 1.1 模拟漂移
// 之后，HEAD 版本（纯 rAF 自然轮询，不 seek）3/3 变红，改成本轮 seek 版本之后同一处拔线 3/3 仍然
// 绿（`.tmp/v-02bf2/constructs/mD.log`/`mD2.log`/`mD3.log`）。计分断言本身保留 seek 写法不动
// （leader 裁定：那条断言测的是"分数/连击/准确率与真实计分模块严格相等"，跟这里要测的漂移是两件
// 事，没必要合并成一条又慢又脆弱的巨型用例），这里单独补一条只测"游戏时钟是否相对音频漂移"的用例。
//
// 判据：一段不 seek 的连续自然播放（≥5 秒，本用例唯一物件命名时刻 5600ms，从游玩屏就绪到点击之间
// 全程没有任何 __owRequestSeek 调用）里真实点击这个物件——比较两条彼此独立的时间读数：
//   1. `判定偏移`：ruleset 判定时钟（`Gameplay.svelte` 每帧读 `clock.getCurrentTimeMs()` 喂给
//      `ruleset.applyInput()`）算出、写进 `__owLastHitEvents[].timeOffsetMs` 的偏移；
//   2. `独立测得偏移`：`trackTime.ts` 自己独立拦截 Web Audio 原语、从原始 `ctx.currentTime` +
//      起播锚点重新还原出的音轨时间（派发点击那一刻读 `__owCurrentTrackTimeMs()`）减去物件命名
//      时刻。
// 这两条路径分别是产品判定时钟自己的实现、与测试侧独立重建的还原公式——`trackTime.spec.ts`
// 已经证过两者在"给定同一份起播捕获记录"时逐位相等（"注入页面的拷贝与本模块导出的公式逐位相等"
// 用例），但那条测的是纯函数级别的数学等价，不是"游玩过程中两者是否真的一直读同一份状态"。核实方
// 的拔线构造改的是判定内部时钟本身（`AudioClock.getCurrentTimeMs()` 的流逝量），不触碰
// `trackTime.ts`——两条路径从那一刻起分叉，且分叉量随经过时间线性放大（5.6 秒 × 10% ≈ 560ms），
// 这正是"游戏时钟相对音频漂移"在两条独立观测路径上留下的可观测痕迹；而 seek 版本每隔几百毫秒就把
// 两条路径都重新拉回同一个新锚点附近，分叉从未获得足够时间累积到可断言的量级——这就是它测不出这类
// 漂移的根本原因。
//
// 阈值曾经从 leader 原话给的 20ms 放宽到 100ms（本机实测单槽孤立跑 + 5 槽并发跑各一次，未加任何
// 变异，真实差值落在 21.5~30.9ms，比 20ms 宽，孤立跑同样超）。
//
// 根因是 D13：`AudioClock`（`src/engine/AudioClock.ts` 构造函数）**每个页面的第一局**构造时
// `ctx.outputLatency` 还是 `0`（浏览器还没报出真实输出延迟），旧实现只在构造时冻结这个值一次；
// `trackTime.ts` 的 `armMainTrackCapture` 却在稍晚的主音轨真正起播那一刻当场重读，此时已经变成
// `0.032`——第一局的差恒为 `-32.0`，第 2、3 局（同一页面，`AudioContext` 已经"热"了）两边读到的
// 都已经是 `0.032`，差恒为 `0.0`。
//
// 24d 号票修复轮 2（leader 裁定，2026-09-24）：D13 已在 `AudioClock.ts` 修复——`outputLatencyMs`
// 不再是构造时冻结一次的常量，`play()`/`setRate()` 这些重新起锚的时刻、以及 `AudioContext` 的
// `statechange` 事件都会当场重读活值（见 `AudioClock.ts` 的 `refreshOutputLatency()` 文档）。
// 按票面承诺收回阈值到 leader 原话的 20ms——收回前重新核实过：`AudioClock.test.mts` 新增的
// D13 专项单测（构造时冻结初始值、`play()`/`setRate()` 当场重读）与本票 `tests/24d-clock-
// interpolation.spec.ts` 新增的"同一页面第一局与第二局判定偏移必须一致"端到端用例都已通过。
const DRIFT_ASSERTION_THRESHOLD_MS = 20
const DRIFT_OBJECT: CircleFixture = { x: 256, y: 192, timeMs: 5600 }

function buildDriftOsu(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Tracer Drift Fixture
TitleUnicode:Tracer Drift Fixture
Artist:02b 号票
ArtistUnicode:02b 号票
Creator:02b 号票
Version:Drift
Tags:
BeatmapID:0
BeatmapSetID:-2

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${DRIFT_OBJECT.x},${DRIFT_OBJECT.y},${DRIFT_OBJECT.timeMs},5,0,0:0:0:0:
`
}

function buildDriftOsz(): Buffer {
  const osuText = buildDriftOsu()
  const wavDataUri = synthSoundDataUri({
    durationMs: 8000,
    layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }],
    volume: 0.05,
  })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'drift.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

test('自然连续播放（不 seek）≥5 秒后真实点击：判定偏移与 trackTime 独立测得的偏移一致（时钟漂移检测）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const oszBuffer = buildDriftOsz()
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'drift.osz',
    mimeType: 'application/octet-stream',
    buffer: oszBuffer,
  })

  const startButton = page.getByTestId('start-difficulty')
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stage = page.getByTestId('playfield-stage')
  await expect(stage).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const canvas = transform.toCanvas(DRIFT_OBJECT.x, DRIFT_OBJECT.y)
  const clientX = stageBox.left + canvas.x
  const clientY = stageBox.top + canvas.y

  // 不调用 __owRequestSeek——从游玩屏就绪那一刻起纯自然播放，rAF 轮询真实等到经过 targetMs
  // （5600ms，与就绪时刻之间隔着 ≥5 秒真实连续播放，没有任何 seek 打断），命中即在同一个
  // page.evaluate 调用栈里同步派发点击并读一次 trackTime.ts 独立测得的音轨时间——全程不跨
  // Node<->浏览器往返，避免额外的 IPC 抖动混进本该只反映"时钟漂移"的差值里。
  const dispatch = await page.evaluate(
    ({ targetMs, clientX, clientY }) =>
      new Promise<{ dispatchedAtMs: number }>((resolve, reject) => {
        function poll() {
          const w = window as unknown as {
            __owCurrentTrackTimeMs: () => number
            __owTrackTimeCaptureIsStale?: () => boolean
          }
          if (w.__owTrackTimeCaptureIsStale?.()) {
            reject(new Error('drift 用例：trackTime 捕获还没认定主音轨就开始轮询了'))
            return
          }
          const now = w.__owCurrentTrackTimeMs()
          if (now >= targetMs) {
            // 读数取 dispatchEvent() **之前**这一刻的 now，不是之后——见本条用例头注释「读数锚点」
            // 补记：dispatchEvent() 同步跑完 InputCapture 的整条监听器链（含真实的判定/渲染开销），
            // 在被 4 个并发槽位抢 CPU 时这条链本身可以吃掉两位数毫秒的真实墙钟时间；产品那一侧的
            // `correctedTrackTimeMs()` 用的是事件对象的 `timeStamp`（= new PointerEvent() 构造那一
            // 刻的 performance.now()，与这里的 now 几乎同一时刻）回推时钟读数、并按排队延迟做了
            // 补偿，锚点是"事件发生的那一刻"而不是"整条监听器链处理完的那一刻"——如果这里改成读
            // dispatchEvent() 之后的 now，两侧其实是在比较两个不同时刻的读数，差值会混进"处理这次
            // 点击花了多久"这段无关的墙钟耗时，在并发压力下被放大成假红（W-b1 h1/h2 实测：无变异
            // 21.5ms 越过 20ms 阈值——这不是时钟漂移，是本条用例自己的读数锚点选错了）。
            const dispatchedAtMs = now
            const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
            const eventInit = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
            stageEl.dispatchEvent(new PointerEvent('pointerdown', eventInit))
            stageEl.dispatchEvent(new PointerEvent('pointerup', eventInit))
            resolve({ dispatchedAtMs })
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      }),
    { targetMs: DRIFT_OBJECT.timeMs, clientX, clientY },
  )

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })

  // `__owLastHitEvents` 只在 finishRun 分支才第一次被赋值（见 24b-challenge-mods.spec.ts
  // readHitResults 头注释同一处引用）——等结算页出现再读才稳。
  const hitEvents = await page.evaluate(
    () =>
      (
        window as unknown as {
          __owLastHitEvents?: readonly { timeOffsetMs: number; result: number }[]
        }
      ).__owLastHitEvents ?? [],
  )

  expect(hitEvents.length, `前提不成立：没有任何判定被记录，hitEvents=${JSON.stringify(hitEvents)}`).toBeGreaterThanOrEqual(1)
  expect(
    hitEvents[0]!.result,
    `前提不成立：唯一物件判 Miss(${HitResult.Miss})，测不出真实的判定偏移，实际=${hitEvents[0]!.result}`,
  ).not.toBe(HitResult.Miss)

  const judgedOffsetMs = hitEvents[0]!.timeOffsetMs
  const independentOffsetMs = dispatch.dispatchedAtMs - DRIFT_OBJECT.timeMs
  const driftMs = Math.abs(judgedOffsetMs - independentOffsetMs)
  expect(
    driftMs,
    `判定阶段算出的偏移(${judgedOffsetMs}ms)与 trackTime.ts 独立测得的偏移(${independentOffsetMs}ms)相差 ${driftMs}ms——` +
      '两条本应反映同一个 AudioClock 状态的独立路径分叉了，说明游戏时钟相对音频出现了漂移',
  ).toBeLessThan(DRIFT_ASSERTION_THRESHOLD_MS)

  expect(errors, 'nothing may be silently ignored').toEqual([])
})
