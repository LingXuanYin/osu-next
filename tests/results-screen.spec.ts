// 31 号票：结算页判定明细/时间分布/热力图/跨两局冻结文本契约。
//
// 接线（`mode`/`circleSize`/`scoreResultCounts`/`maximumResultCounts`/`hitEvents` 传进 `<Results>`）早已落地：这份 spec 现在照常跑、而且过（20e 第二阶段 2/2，DEBTS D293）。
// 它不是「只写、不跑」的票面所有权约束留下的，旧的说明已作废；46g 第二阶段的回归清单里有它，读这份注释的人不要以为它不在回归里。
//
// 沿用 `gameplay-osu-tracer.spec.ts` 的合成谱面手法（不用真实社区谱面，不违反素材边界）。
import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'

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

function buildTracerOsu(): string {
  const objects = CIRCLES.map((c) => `${c.x},${c.y},${c.timeMs},${c === CIRCLES[0] ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Results Screen Fixture
TitleUnicode:Results Screen Fixture
Artist:31 号票
ArtistUnicode:31 号票
Creator:31 号票
Version:Results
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
    'results.osu': new TextEncoder().encode(osuText),
    'audio.wav': wavBytes,
  })
  return Buffer.from(zipped)
}

/** 完美演奏一局：导入谱面 → 开始 → 精确点击全部命中圈 → 等结算页出现。可重复调用（每次都是新一局）。
 *
 * 02b 号票收口轮（2026-09-23）：原先"整段调度在一次 page.evaluate 里用 rAF 轮询
 * __owCurrentTrackTimeMs() 等到每个圆圈的命名时刻再派发真实点击"的写法与
 * `gameplay-osu-tracer.spec.ts` 曾经的写法完全同形、断言同样精确到 Great 级别（本文件下方
 * 两处都断言 `results-rank` 全等 'SS'）——GPU 并发争用下同样会让点击落点比命名时刻晚，完美演奏
 * 判不出 SS。改用共用的 `playCirclesPreciselyUntilTimedIn()`（`tests/helpers/gameplayReady.ts`，
 * 前进式确定性 seek + 先证明再算数 + 经选歌页整局重开，详见该函数头注释），不再各自维护一份。 */
async function playOnePerfectRound(page: import('@playwright/test').Page, testInfo: import('@playwright/test').TestInfo): Promise<void> {
  const startButton = page.getByTestId('start-difficulty')
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stage = page.getByTestId('playfield-stage')
  await expect(stage).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })

  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = CIRCLES.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { kind: 'click' as const, clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })

  // 与夹具 OverallDifficulty:0 一致，不手写常量——见 difficultyRanges.ts GREAT_WINDOW_RANGE。
  const greatWindowMs = odToHitWindows(0).great
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: greatWindowMs - 15 })

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })
}

test('osu! 完美演奏：判定明细/时间分布/UR/热力图都渲染出与真实数据一致的内容', { tag: '@core' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'results.osz',
    mimeType: 'application/octet-stream',
    buffer: buildTracerOsz(),
  })

  await playOnePerfectRound(page, test.info())

  // 判定明细：4 个物件全部 Great（46h 去掉了占比与进度条，原 `results-breakdown-percent-great` toHaveText('100%') 删除，计数断言保留）。
  await expect(page.getByTestId('results-breakdown-count-great')).toHaveText('4')

  // Miss 行。原值：`results-breakdown-row-miss` toHaveCount(0)（完美局隐藏 Miss 行，依据是 maximumResultCounts 里没有 Miss 键）
  //   → 新值：Miss 行恒显示，`results-breakdown-count-miss` 的 data-count 为 0。
  //   理由：官方 `Ruleset.cs` 的 `GetHitResultsForDisplay`（`:384`）里 `if (result == HitResult.Miss || validResults.Contains(result))`，
  //   Miss 不论计数是不是 0 都 yield，所以它恒显示（票 46e 第一阶段审查，leader 裁定 1）。
  await expect(page.getByTestId('results-breakdown-row-miss')).toHaveCount(1)
  await expect(page.getByTestId('results-breakdown-count-miss')).toHaveAttribute('data-count', '0')

  // 时间分布 / UR / 平均偏差。
  //
  // ⚠️ **这里刻意不断言 UR == 0.00**：本条原先写的是「完美演奏、零偏移 ⇒ UR≈0、平均偏差 0.00ms」，
  // 但那在真实浏览器里**物理上做不到**——实测 UR 稳定落在 77~78（即偏移标准差约 7.7ms），
  // 那是 headless Chromium 的输入调度抖动，不是判定或 UR 公式错了（同一份演奏在 tracer 用例里
  // 判出的仍是全 Great、分数与计分模块严格相等）。而 CLAUDE.md 明确把「输入延迟的绝对毫秒值」
  // 列为**本机不可信**的量。写这条断言的人自己也说明了没跑过 playwright。
  //
  // ⇒ 断言收敛到**本机真正可信的部分**：UR 是个有限数、且小到与"全 Great"自洽
  //（Great 窗口量级 80ms ⇒ 标准差远小于它）；平均偏差没有系统性偏置。
  // 303：统计面板默认隐藏，先点已展开的成绩卡把它展开（官方 `ScorePanel.OnClick` → `StatisticsPanel` 切换，`ResultsScreen.cs:136`）。
  //   原值：统计区随结算页出现即可见（无点击）→ 新值：先点卡，再断言统计面板可见；理由：官方 `StatisticsPanel` 的 `StartHidden`（`:45`）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await expect(page.getByTestId('results-histogram')).toBeVisible()

  const urText = await page.getByTestId('results-unstable-rate').textContent()
  const ur = Number.parseFloat((urText ?? '').replace(/[^\d.]/g, ''))
  expect(Number.isFinite(ur), `UR 应该是个有限数，实际读到 ${urText}`).toBe(true)
  expect(ur, `全 Great 的演奏 UR 不该达到 Great 窗口量级，实际 ${ur}`).toBeLessThan(200)

  const avgText = await page.getByTestId('results-average-error').textContent()
  const avg = Number.parseFloat((avgText ?? '').replace(/[^\d.-]/g, ''))
  expect(Number.isFinite(avg), `平均偏差应该是个有限数，实际读到 ${avgText}`).toBe(true)
  expect(Math.abs(avg), `平均偏差不该有系统性偏置，实际 ${avg}ms`).toBeLessThan(30)

  // 热力图：命中都精确落在物件中心 ⇒ 全部计入正中格 [16][16]，其余格全 0。
  //
  // ⚠️ **计数是 3 不是 4**，这是官方行为不是漏掉一次：`AccuracyHeatmap.CreateFromScore` 里
  // `if (e.LastHitObject == null || e.Position == null) continue`——**第一个物件没有"上一个物件"**，
  // 而热力图的整个坐标系就是「相对于走到这个物件所做的那次移动」建立的，没有上一个物件就
  // 无从定义方向。所以 4 个物件只有后 3 个进得了热力图。
  //（本条原先断言 4，是写测试时按"打了几下就该有几个点"想当然，没有核对官方的过滤条件。）
  const heatmap = page.getByTestId('results-heatmap')
  await expect(heatmap).toBeVisible()
  const centreCell = heatmap.locator('[data-row="16"][data-col="16"]')
  await expect(centreCell).toHaveAttribute('data-count', '3')
  const nonCentreCount = await heatmap.locator('[data-count]:not([data-row="16"][data-col="16"])').evaluateAll(
    (cells) => cells.filter((c) => c.getAttribute('data-count') !== '0').length,
  )
  expect(nonCentreCount, '除正中格外不应该有任何格子有计数').toBe(0)

  expect(errors).toEqual([])
})

/** 17q（Refs #17，方案 1.6–1.8）的两条用例共用：导入合成谱面、完美演奏一局，停在结算页。 */
async function openResultsAfterPerfectRound(page: import('@playwright/test').Page): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'results.osz',
    mimeType: 'application/octet-stream',
    buffer: buildTracerOsz(),
  })
  await playOnePerfectRound(page, test.info())
}

test('17q 底栏：回放与重试底色不同、各有图标，蓝色不是官方蓝', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openResultsAfterPerfectRound(page)

  const faceColour = (testId: string): Promise<string> =>
    page.getByTestId(testId).locator('.bb-face').evaluate((el) => getComputedStyle(el).backgroundColor)
  const replay = await faceColour('results-replay')
  const retry = await faceColour('results-retry')
  expect(replay, '回放与重试不能是同一个底色（方案 1.7）').not.toBe(retry)
  // 官方 Blue3 #3399cc、Blue1 #66ccff：蓝色系不精确复制（docs/asset-rules.md「色值」）。
  for (const official of ['rgb(51, 153, 204)', 'rgb(102, 204, 255)']) {
    expect(retry).not.toBe(official)
    expect(replay).not.toBe(official)
  }
  await expect(page.getByTestId('results-replay-icon')).toBeVisible()
  await expect(page.getByTestId('results-retry-icon')).toBeVisible()

  expect(errors).toEqual([])
})

test('17q 统计开着：底栏「返回选歌」一下退出；Esc 仍先收统计；右上「收起」按钮收统计', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openResultsAfterPerfectRound(page)
  const card = page.getByTestId('results-card')
  const collapse = page.getByTestId('results-statistics-collapse')

  // Esc：官方行为不变，先收统计、结算页还在（`ResultsScreen.cs:425-434`）。
  await card.click()
  await expect(card).toHaveAttribute('aria-expanded', 'true')
  await expect(collapse).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(card).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('results')).toBeVisible()

  // 「收起」按钮：只收统计，结算页还在。
  await card.click()
  await expect(card).toHaveAttribute('aria-expanded', 'true')
  await collapse.click()
  await expect(card).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('results')).toBeVisible()

  // 底栏「返回选歌」：统计开着也只点一下就退出（方案 1.8）。
  await card.click()
  await expect(card).toHaveAttribute('aria-expanded', 'true')
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('results')).toHaveCount(0)

  expect(errors).toEqual([])
})
