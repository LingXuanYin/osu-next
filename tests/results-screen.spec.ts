// 31 号票：结算页判定明细/时间分布/热力图/跨两局冻结文本契约。
//
// 接线（`mode`/`circleSize`/`scoreResultCounts`/`maximumResultCounts`/`hitEvents` 传进 `<Results>`）早已落地：这份 spec 现在照常跑、而且过（20e 第二阶段 2/2，DEBTS D293）。
// 它不是「只写、不跑」的票面所有权约束留下的，旧的说明已作废；46g 第二阶段的回归清单里有它，读这份注释的人不要以为它不在回归里。
//
// 沿用 `gameplay-osu-tracer.spec.ts` 的合成谱面手法（不用真实社区谱面，不违反素材边界）。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn, type PreciseActionTarget } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'
import { decodePng } from './helpers/pngTools'
import { HEATMAP_GRID_SIZE, isHeatmapCellInHitZone } from '../src/screens/resultsHeatmap.ts'
import { buildSolidColorPng } from './helpers/pngTools'
import { importSkinViaSettings } from './helpers/skinImport'
import { selectOption } from './helpers/dropdown'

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
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'results.osz',
    mimeType: 'application/octet-stream',
    buffer: buildTracerOsz(),
  })

  await playOnePerfectRound(page, test.info())
  // #17 PR-1：判定计数从 0 滚到终值（3000 ms OutPow10，第 i 项 450 + 200 i 起），等滚完再读。
  await waitForResultsSettled(page)

  // #17 PR-3：第一次打这张谱面，本局就是个人最佳（官方 `ArgonTotalScorePanel.isScorePersonalBest`，只有一条成绩时也亮）。落库与读成绩库同时进行，
  // 角标靠「本局不在其余成绩里」才亮：这一条同时走通 App 传哈希、结算页读库、`buildScoreContext` 剔掉本局。
  await expect(page.getByTestId('results-personal-best')).toBeVisible()

  // 判定明细：4 个物件全部 Great（46h 去掉了占比与进度条，原 `results-breakdown-percent-great` toHaveText('100%') 删除，计数断言保留）。
  await expect(page.getByTestId('results-breakdown-count-great')).toHaveText('4')

  // Miss 行。原值：`results-breakdown-row-miss` toHaveCount(0)（完美局隐藏 Miss 行，依据是 maximumResultCounts 里没有 Miss 键）
  //   → 新值：Miss 行恒显示，`results-breakdown-count-miss` 的 data-count 为 0。
  //   理由：官方 `Ruleset.cs` 的 `GetHitResultsForDisplay`（`:384`）里 `if (result == HitResult.Miss || validResults.Contains(result))`，
  //   Miss 不论计数是不是 0 都 yield，所以它恒显示（票 46e 第一阶段审查，leader 裁定 1）。
  await expect(page.getByTestId('results-breakdown-row-miss')).toHaveCount(1)
  await expect(page.getByTestId('results-breakdown-count-miss')).toHaveAttribute('data-count', '0')

  // #17 PR-B：数据带的偏差刻度条（G1）读的是同一份命中事件：4 个 Great 都进了 ±1σ 的统计。
  await expect(page.getByTestId('results-deviation-gauge')).toHaveAttribute('data-hits', '4')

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
  // 2026-12-03：「更多统计」抽屉拿掉，UR、平均偏差与热力图随结算页出现即可见（原值：先点成绩卡展开统计面板、断言 `results-statistics` 与 `results-histogram` 可见 →
  //   新值：直接读；理由：抽屉与命中时间分布直方图都已删除，读数移到右半屏「命中分析」面板的刻度条上，testid 与文本格式不变）。
  await expect(page.getByTestId('results-histogram')).toHaveCount(0)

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

/** 17q（Refs #17，方案 1.7）：导入合成谱面、完美演奏一局，停在结算页。 */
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

/** 17q（Refs #17，方案 1.6、1.8）：带滑条（有 tick）和转盘的合成谱面，不操作，放到结束出结算页（判定明细里有 `SPINNER BONUS`）。 */
function buildSpinnerOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[TimingPoints]
0,500,4,2,0,100,1,0

[Metadata]
Title:Results Spinner Fixture
TitleUnicode:Results Spinner Fixture
Artist:17q
ArtistUnicode:17q
Creator:17q
Version:Spinner
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:2

[HitObjects]
100,100,1500,1,0,0:0:0:0:
200,100,2000,2,0,L|400:100,1,280
256,192,3500,12,0,6500,0:0:0:0:
300,300,7000,1,0,0:0:0:0:
`
  const wavDataUri = synthSoundDataUri({ durationMs: 40_000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'spinner.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 导入（只第一次，之后重新载入页面、谱面库在 IndexedDB 里还在）并开始：谱面放完没有任何输入，结算页自己出现。时长由谱面决定，不靠输入时机。 */
async function openResultsOnSpinnerMap(page: import('@playwright/test').Page, importFirst: boolean): Promise<void> {
  await gotoSongSelect(page)
  if (importFirst) {
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'spinner.osz', mimeType: 'application/octet-stream', buffer: buildSpinnerOsz() })
  }
  const start = page.getByTestId('start-difficulty').first()
  await expect(start).toBeVisible({ timeout: 30_000 })
  await start.click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })
}

test('17q 底栏：回放与重试的色条不同、各有图标', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openResultsAfterPerfectRound(page)

  // #17 PR-B：底栏三钮统一为石墨底，两个按钮靠左侧色条的颜色区分（方案 1.7 的「分开配色」落在色条上）。
  const barColour = (testId: string): Promise<string> =>
    page.getByTestId(testId).locator('.bb-bar').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(await barColour('results-replay'), '回放与重试不能是同一个色条颜色（方案 1.7）').not.toBe(await barColour('results-retry'))
  await expect(page.getByTestId('results-replay-icon')).toBeVisible()
  await expect(page.getByTestId('results-retry-icon')).toBeVisible()

  expect(errors).toEqual([])
})

test('17b V2 版式：全中一局准确率与连击两格描 PERFECT 边，判定格描判定色的边；总分与统计值用 Manrope Variable 且字体已加载；评级牌在总分左边、不压数据带', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await openResultsAfterPerfectRound(page)
  await waitForResultsSettled(page)

  const r = await page.evaluate(async () => {
    await document.fonts.ready
    const u = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u'))
    // #17 PR-B：准确率在判决块（总分旁），最大连击在右半屏的「命中分析」面板里，PERFECT 标记从整页根上读。判定格在左半屏的「判定」面板里。
    const pane = document.querySelector('[data-testid="results-pane-judgements"]') as HTMLElement
    const root = document.querySelector('[data-testid="results"]') as HTMLElement
    const perfect = Array.from(root.querySelectorAll('[data-perfect="true"]')).map((el) => el.querySelector('[data-stat-index]')?.getAttribute('data-stat-index'))
    // 判定格（GREAT、OK、MEH、MISS）的底层：边宽 2u，边色 = 标题字色（同一个判定色，`ArgonScoreStatisticsGrid.cs:418-424`）。
    // #17 PR-B：判定格是「判定」面板里的竖列（`.j-cols`）；其余判定（滑条 tick 等）是下面的小条，不是格子。
    const judgements = Array.from(pane.querySelectorAll('.j-cols [data-testid^="results-breakdown-row-"]')).map((row) => {
      const bg = getComputedStyle(row.querySelector('.cell-bg') as Element)
      return { border: Number.parseFloat(bg.borderTopWidth), borderColour: bg.borderTopColor, textColour: getComputedStyle(row.querySelector('.stat-header-text') as Element).color }
    })
    const score = document.querySelector('[data-testid="results-score"]') as HTMLElement
    const plate = document.querySelector('[data-testid="results-rank-reveal"]')!.getBoundingClientRect()
    const hero = document.querySelector('[data-testid="results-hero"]')!.getBoundingClientRect()
    return {
      u,
      perfect,
      judgements,
      scoreFont: getComputedStyle(score).fontFamily,
      manropeLoaded: document.fonts.check('700 86px "Manrope Variable"') && document.fonts.check('600 36px "Manrope Variable"'),
      plateRight: plate.right,
      plateHeight: plate.height,
      scoreLeft: score.getBoundingClientRect().left,
      heroBottom: hero.bottom,
      cardTop: pane.getBoundingClientRect().top,
    }
  })
  expect(r.perfect, '全中一局：准确率（0）与最大连击（1）两格描 PERFECT 边，别的格不描').toEqual(['0', '1'])
  expect(r.judgements.length, '判定格都在').toBeGreaterThanOrEqual(4)
  for (const j of r.judgements) {
    // Chromium 把边宽向下取整到整设备像素（1280×720 下 2u = 1.78 px 画成 1 px），所以容差是 1 px，并要求确实画了边。
    expect(j.border, '判定格有边').toBeGreaterThanOrEqual(1)
    expect(Math.abs(j.border - 2 * r.u), '判定格的边宽 2u（取整到设备像素）').toBeLessThan(1)
    expect(j.borderColour, '判定格的边色与标题同一个判定色').toBe(j.textColour)
  }
  expect(r.scoreFont, '总分的字族是 Manrope Variable').toMatch(/^"?Manrope Variable"?,/)
  expect(r.manropeLoaded, 'Manrope Variable 的 700 与 600 两档都已加载（不是回落字体）').toBe(true)
  // #17 PR-B：评级牌（高 104 个设计稿像素 = 117u）在总分左边、不压总分；判决块整个在下半屏的面板上面。
  expect(r.plateHeight, '评级牌真的画出来了').toBeGreaterThan(50 * r.u)
  expect(r.plateRight, '评级牌在总分左边，不压总分').toBeLessThanOrEqual(r.scoreLeft)
  expect(r.heroBottom, '判决块不压进下半屏的判定面板').toBeLessThanOrEqual(r.cardTop)

  expect(errors).toEqual([])
})

test('17q 底栏「返回选歌」一下退出；Esc 也直接退出；长标题放得下', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await installTrackTimeCapture(page)

  // 原值：统计面板开着时点底栏「返回选歌」一下退出、Esc 先收统计、「收起」按钮收统计并把焦点交回成绩卡 → 新值：没有统计面板，这三条里只剩「返回选歌」与 Esc 都直接退出；
  // 理由：2026-12-03 拿掉了「更多统计」抽屉（官方 `OnBackButton` 先收面板的那一步不再有东西可收，`resultsBack.ts`、`Results.svelte` 的 `exitNow`）。
  // 第一轮：点底栏「返回选歌」，一下就回选歌页。
  await openResultsOnSpinnerMap(page, true)
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('results')).toHaveCount(0)

  // 第二轮：同一张谱面再放一遍。
  await openResultsOnSpinnerMap(page, false)

  // 标题小牌（方案 1.6）：转盘奖励（spinner bonus）在两个窗口尺寸下都放得下、两侧留有内边距；窗口改尺寸后重新量，仍放得下。
  const spinnerPill = page.locator('[data-testid="results-pane-judgements"] .stat-header', { hasText: /spinner bonus|转盘奖励/i }) // 小条名走 i18n（zh 是「转盘奖励」，en 是 Spinner bonus）
  const pillFits = (): Promise<{ overflow: boolean; insetOk: boolean }> =>
    spinnerPill.evaluate((pill) => {
      const text = pill.querySelector('.stat-header-text') as HTMLElement
      const p = pill.getBoundingClientRect()
      const t = text.getBoundingClientRect()
      const pad = Number.parseFloat(getComputedStyle(pill).paddingLeft)
      return {
        overflow: pill.scrollWidth > pill.clientWidth || text.scrollWidth > text.clientWidth,
        insetOk: pad > 0 && t.left - p.left >= pad - 0.5 && p.right - t.right >= pad - 0.5,
      }
    })
  for (const size of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size)
    await expect.poll(pillFits, { message: `${size.width}x${size.height}：SPINNER BONUS 小牌` }).toEqual({ overflow: false, insetOk: true })
  }

  // Esc：没有统计面板可先收，直接退出。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results-statistics')).toHaveCount(0)

  expect(errors).toEqual([])
})

// ---- #17 PR-1：揭晓与声音 ----

interface UiSoundEventRaw {
  kind: string
  tag: string
  pitch: number
  volume: number
  atMs: number
}

async function readUiSoundEvents(page: import('@playwright/test').Page): Promise<UiSoundEventRaw[]> {
  return page.evaluate(() => (window as unknown as { __owUiSounds: () => { events: UiSoundEventRaw[] } }).__owUiSounds().events.map((e) => ({ kind: e.kind, tag: e.tag, pitch: e.pitch, volume: e.volume, atMs: e.atMs })))
}

test('17a 入场：整页不淡入、只有底栏自己淡入；成绩卡出现时只响 top-appear（panel-focus 不响）；填环期间打点音在评级落下前、音高与音量只升不降', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openResultsAfterPerfectRound(page)
  await waitForResultsSettled(page)

  const animationNames = await page.evaluate(() => ({
    main: getComputedStyle(document.querySelector('[data-testid="results"]') as Element).animationName,
    footer: getComputedStyle(document.querySelector('[data-testid="results-bottom-bar"]') as Element).animationName,
    footerDuration: getComputedStyle(document.querySelector('[data-testid="results-bottom-bar"]') as Element).animationDuration,
  }))
  expect(animationNames.main, '结算页根节点没有整页入场动画（官方没有整页淡入）').toBe('none')
  expect(animationNames.footer, '底栏自己淡入（Svelte 会给关键帧名加作用域前缀）').toMatch(/results-footer-in$/)
  expect(animationNames.footerDuration, '底栏淡入 250 ms（官方 `ResultsScreen.cs:403`）').toBe('0.25s')

  const events = (await readUiSoundEvents(page)).filter((e) => e.kind === 'play')
  const top = events.filter((e) => e.tag === 'results-top-appear')
  expect(top, 'top-appear 响一次').toHaveLength(1)
  expect(events.filter((e) => e.tag === 'results-panel-focus'), 'panel-focus 第一张卡官方不响（`ScorePanel.cs:208-216`）').toHaveLength(0)

  const ticks = events.filter((e) => e.tag === 'results-score-tick')
  const impact = events.find((e) => e.tag === 'results-impact')
  expect(ticks.length, '填环期间有打点音').toBeGreaterThanOrEqual(5)
  expect(impact, '评级落下的 impact').toBeDefined()
  expect(Math.max(...ticks.map((e) => e.atMs)), '评级落下之后不再打点').toBeLessThanOrEqual(impact!.atMs)
  for (let i = 1; i < ticks.length; i++) {
    expect(ticks[i]!.pitch, '音高随填充只升不降').toBeGreaterThanOrEqual(ticks[i - 1]!.pitch)
    expect(ticks[i]!.volume, '音量只升不降').toBeGreaterThanOrEqual(ticks[i - 1]!.volume)
  }
  expect(ticks[0]!.volume, '起始音量 0.6').toBeCloseTo(0.6, 1)
  expect(errors).toEqual([])
})

test('17a 通关进结算页：游玩音轨接着放，点「返回选歌」当场停', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await openResultsOnSpinnerMap(page, true)

  const read = (): Promise<{ state: string; trackTimeMs: number | null }> =>
    page.evaluate(() => (window as unknown as { __owResultsTrack: () => { state: string; trackTimeMs: number | null } }).__owResultsTrack())
  const first = await read()
  expect(first.state, '结算页上音轨还在放（夹具音频 40 s，物件到 7 s，通关时还剩 30 多秒，与跑得多快无关）').toBe('playing')
  expect(first.trackTimeMs).not.toBeNull()
  await expect.poll(async () => (await read()).trackTimeMs ?? -1, { message: '音轨在往前走' }).toBeGreaterThan(first.trackTimeMs!)
  // 2026-12-03（#17）：原先在这里还断言 `<main>` 带 `beat-live`（评级牌顶边高光读音轨节拍）。高光与结算页的 `attachBeatSync` 一起拿掉了（所有者：去掉所有装饰性光效），这一条随之删除；音轨本身的状态与时间仍由上面几条断言。

  // 工具栏的音乐按钮 / Now Playing 管着这首歌（官方里它就是 `CurrentTrack`）：暂停、继续，再点「下一首」把它换掉。
  await page.getByTestId('toolbar-jukebox-toggle').click()
  const playPause = page.getByTestId('jukebox-play-pause')
  await expect(playPause).toBeEnabled()
  await playPause.click()
  await expect.poll(async () => (await read()).trackTimeMs, { message: '暂停后节拍读不到时间' }).toBeNull()
  expect((await read()).state, '暂停的仍是手里那条').toBe('playing')
  await playPause.click()
  await expect.poll(async () => (await read()).trackTimeMs, { message: '继续后接着走' }).not.toBeNull()
  await page.getByTestId('jukebox-next').click()
  expect((await read()).state, '下一首把结算页的歌停掉').toBe('idle')
  await page.getByTestId('toolbar-jukebox-toggle').click() // 收起浮层，免得下面那一下点击只是点掉浮层
  await expect(page.getByTestId('jukebox-popover')).toHaveAttribute('data-open', 'false')

  await page.getByTestId('results-back').click()
  expect((await read()).state, '点返回当场不再是在放').toBe('idle')
  await expect(page.getByTestId('song-select')).toBeVisible()
  expect((await read()).state).toBe('idle')
  expect(errors).toEqual([])
})

// -------------------- merged from tests/323-results-chart-heights.spec.ts --------------------
test.describe('323-results-chart-heights', () => {
  // 323：结算页统计图的高度对齐官方。
  // 2026-12-03（#17，所有者对预览的反馈）：「更多统计」抽屉与时序直方图拿掉，下半屏改成左「判定」、右「命中分析」两块分开的面板（`Results.svelte`）。
  // 原先量的东西随之不存在，这里换成同一类几何断言，对象是新版式：
  //   旧：直方图高 150u（`OsuRuleset.cs:370` 等，`latest-20261126`）、osu 热力图高 191u（`OsuRuleset.cs:382`）、卡片宽 = 面板内容宽的 0.5 / 1（`StatisticItemContainer.cs:31`）。
  //   新：热力图是正方形（官方 `AccuracyHeatmap.cs:70` 的 FillMode.Fit，边长由列宽给，不再是 191u）；两块面板各自完整落在滚动区内、互不相交、中间有竖缝；
  //       页面没有纵向滚动；直方图与统计抽屉不在 DOM 里。
  //   原因：直方图的信息（中心 / 离散 / 300 判定窗）已由命中时序刻度条（G1）给出，UR 与平均偏差只在刻度条上出现一次；抽屉的内容已摊进两块面板。
  // 谱面是自造的短谱（圆 / 咚 / 四键，纯 ASCII），靠选歌页 Ctrl+Enter 的 autoplay 打满、不按键，结算页里有命中事件可画。

  type Mode = 'osu' | 'taiko' | 'mania'

  const MODE_CODE: Record<Mode, number> = { osu: 0, taiko: 1, mania: 3 }

  /** 8 个物件，间隔 400 ms，从 3000 ms 起；autoplay 在 5800 ms 前后打完，音轨 7000 ms 足够。 */
  const NOTE_TIMES_MS = [3000, 3400, 3800, 4200, 4600, 5000, 5400, 5800] as const

  function noteLine(mode: Mode, i: number, t: number): string {
    if (mode === 'mania') return `${64 + 128 * (i % 4)},192,${t},1,0,0:0:0:0:` // 4K：x = 128·列 + 64
    if (mode === 'taiko') return `256,192,${t},1,0,0:0:0:0:`
    return `${i % 2 === 0 ? 120 : 392},${i % 3 === 0 ? 120 : 264},${t},1,0,0:0:0:0:` // osu 圆，四个位置轮换
  }

  function mapOsz(mode: Mode, setId: number): Buffer {
    const text = [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.wav',
      `Mode: ${MODE_CODE[mode]}`,
      'StackLeniency: 0',
      '',
      '[Metadata]',
      `Title:323 ${mode}`,
      `TitleUnicode:323 ${mode}`,
      'Artist:323',
      'ArtistUnicode:323',
      'Creator:323',
      'Version:Fixture',
      'Tags:',
      'BeatmapID:0',
      `BeatmapSetID:${setId}`,
      '',
      '[Difficulty]',
      'HPDrainRate:0',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:9',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[TimingPoints]',
      '0,500,4,1,0,100,1,0',
      '',
      '[HitObjects]',
      ...NOTE_TIMES_MS.map((t, i) => noteLine(mode, i, t)),
      '',
    ].join('\n')
    return buildOsz22h4(`323-${mode}`, text, 7000)
  }

  /** 从真实入口开一局 autoplay（选歌页 Ctrl+Enter，官方 `SoloSongSelect.cs:97-127`），等结算页出现。 */
  async function autoplayToResults(page: Page, mode: Mode, setId: number): Promise<void> {
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: `323-${mode}.osz`, mimeType: 'application/octet-stream', buffer: mapOsz(mode, setId) })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.keyboard.press('Control+Enter')
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 120_000 })
  }

  /** 连续两帧：让 `resize` 写入的 `--u` 与布局都走完。 */
  async function nextFrames(page: Page): Promise<void> {
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  }

  interface Box {
    left: number
    top: number
    right: number
    bottom: number
  }

  interface Layout {
    scroll: Box & { scrollHeight: number; clientHeight: number }
    left: Box | null
    right: Box | null
    heatmap: { width: number; height: number } | null
    drawerOrHistogram: number
  }

  async function layout(page: Page): Promise<Layout> {
    return page.evaluate(() => {
      const box = (sel: string): Box | null => {
        const el = document.querySelector<HTMLElement>(sel)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
      }
      const scrollEl = document.querySelector<HTMLElement>('.results-scroll')!
      const sr = scrollEl.getBoundingClientRect()
      const heat = document.querySelector<HTMLElement>('[data-testid="results-heatmap"]')?.getBoundingClientRect() ?? null
      return {
        scroll: { left: sr.left, top: sr.top, right: sr.right, bottom: sr.bottom, scrollHeight: scrollEl.scrollHeight, clientHeight: scrollEl.clientHeight },
        left: box('[data-testid="results-pane-judgements"]'),
        right: box('[data-testid="results-pane-analysis"]'),
        heatmap: heat ? { width: heat.width, height: heat.height } : null,
        drawerOrHistogram: document.querySelectorAll('[data-testid="results-statistics"], [data-testid="results-histogram"]').length,
      }
    })
  }

  /** 面板带入场动画（按结算页时钟的逐格淡入 / 位移）：连续两次读数一致才算落定。 */
  async function settledLayout(page: Page): Promise<Layout> {
    let prev = JSON.stringify(await layout(page))
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(150)
      const next = JSON.stringify(await layout(page))
      if (next === prev) return JSON.parse(next) as Layout
      prev = next
    }
    return JSON.parse(prev) as Layout
  }

  async function expectSplitLayout(page: Page, mode: Mode): Promise<void> {
    const g = await settledLayout(page)
    expect(g.drawerOrHistogram, '统计抽屉与时序直方图都已拿掉').toBe(0)
    expect(g.left, '左「判定」面板').not.toBeNull()
    expect(g.right, '右「命中分析」面板').not.toBeNull()
    const l = g.left!
    const r = g.right!
    expect(l.right, `${mode}：两块面板之间应有竖缝（左右缘 ${l.right} / ${r.left}）`).toBeLessThan(r.left)
    for (const [name, b] of [['左', l], ['右', r]] as const) {
      expect(b.left, `${mode}：${name}面板不越出滚动区左缘`).toBeGreaterThanOrEqual(g.scroll.left - 0.5)
      expect(b.right, `${mode}：${name}面板不越出滚动区右缘`).toBeLessThanOrEqual(g.scroll.right + 0.5)
      expect(b.bottom, `${mode}：${name}面板不越出滚动区下缘`).toBeLessThanOrEqual(g.scroll.bottom + 0.5)
    }
    expect(Math.abs(l.top - r.top), `${mode}：两块等高对齐（顶边）`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(l.bottom - r.bottom), `${mode}：两块等高对齐（底边）`).toBeLessThanOrEqual(0.5)
    expect(g.scroll.scrollHeight, `${mode}：结算页没有纵向滚动`).toBeLessThanOrEqual(g.scroll.clientHeight + 1)
    if (mode === 'osu') {
      expect(g.heatmap, '热力图应当渲染出来').not.toBeNull()
      expect(Math.abs(g.heatmap!.width - g.heatmap!.height), `热力图应保持正方形（宽 ${g.heatmap!.width}px，高 ${g.heatmap!.height}px）`).toBeLessThanOrEqual(0.5)
    }
  }

  for (const [mode, setId] of [['taiko', 323002], ['mania', 323003], ['osu', 323001]] as const) {
    test(`${mode}（自动打）：左「判定」右「命中分析」两块分开、不滚动（1280×720 与 1920×1080）`, async ({ page }) => {
      test.setTimeout(300_000)
      const errors = collectPageErrors(page)
      await page.setViewportSize({ width: 1280, height: 720 })
      await autoplayToResults(page, mode, setId)
      await nextFrames(page)
      await expectSplitLayout(page, mode)

      await page.setViewportSize({ width: 1920, height: 1080 })
      await nextFrames(page)
      await expectSplitLayout(page, mode)
      expect(errors).toEqual([])
    })
  }
})

// -------------------- merged from tests/5-results-chart-details.spec.ts --------------------
test.describe('5-results-chart-details', () => {
  // 5 号票（原仓内工单 336）：结算页统计图补齐官方的细节。留下的一处，出处（pinned-b11b274d）：
  //   · 热力图底盘：`osu.Game.Rulesets.Osu/Statistics/AccuracyHeatmap.cs:65-171`（深色内圆 + 白描边、±45° 辅线、Overshoot / Undershoot）。
  // 2026-12-03（#17，所有者对预览的反馈）：「更多统计」抽屉与时序直方图拿掉，下半屏改成左「判定」、右「命中分析」两块面板。原先另两处随之不存在，不是回归：
  //   · 直方图轴行（`HitEventTimingDistributionGraph.cs:140-156`，13u 轴行 + 粉色中线 + 150u 总高）、柱列与圆头；mania 的那条用例整条删掉（它只剩直方图可测）；
  //   · 统计项目的分层与面板几何（`StatisticItemContainer.cs` 的内外 Padding、面板内距 20u、单列表、卡片圆角 20）：面板与卡片已不在 DOM 里。
  //   热力图底盘的几何不变，但边长不再是官方的 191u（原值：`results-heatmap` 宽 = 191u → 新值：边长由右块里热力图列的宽给，保持正方形）；底盘各读数点本来就按 191 的 viewBox 比例推，线宽 / 文字这些绝对数在
  //   `viewBox` 里仍与官方同单位，所以像素读数的断言只把「按 u 换算」改成「按当前边长换算」，其余原样。
  // 谱面沿用 323 的自造短谱，靠选歌页 Ctrl+Enter 的 autoplay 打满；
  // 真实演奏的偏差分布与 × 脱靶点由视觉循环看（`tests/helpers` 里没有能稳定造出脱靶区命中的夹具：圈内点击最大归一化距离恰为 1，落不到 0.8 的内圆之外）。

  type Mode = 'osu' | 'mania'

  const MODE_CODE: Record<Mode, number> = { osu: 0, mania: 3 }
  const NOTE_TIMES_MS = [3000, 3400, 3800, 4200, 4600, 5000, 5400, 5800] as const

  function noteLine(mode: Mode, i: number, t: number): string {
    if (mode === 'mania') return `${64 + 128 * (i % 4)},192,${t},1,0,0:0:0:0:`
    return `${i % 2 === 0 ? 120 : 392},${i % 3 === 0 ? 120 : 264},${t},1,0,0:0:0:0:`
  }

  function mapOsz(mode: Mode, setId: number): Buffer {
    const text = [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.wav',
      `Mode: ${MODE_CODE[mode]}`,
      'StackLeniency: 0',
      '',
      '[Metadata]',
      `Title:5 ${mode}`,
      `TitleUnicode:5 ${mode}`,
      'Artist:5',
      'ArtistUnicode:5',
      'Creator:5',
      'Version:Fixture',
      'Tags:',
      'BeatmapID:0',
      `BeatmapSetID:${setId}`,
      '',
      '[Difficulty]',
      'HPDrainRate:0',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:9',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[TimingPoints]',
      '0,500,4,1,0,100,1,0',
      '',
      '[HitObjects]',
      ...NOTE_TIMES_MS.map((t, i) => noteLine(mode, i, t)),
      '',
    ].join('\n')
    return buildOsz22h4(`5-${mode}`, text, 7000)
  }

  async function autoplayToResults(page: Page, mode: Mode, setId: number): Promise<void> {
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: `5-${mode}.osz`, mimeType: 'application/octet-stream', buffer: mapOsz(mode, setId) })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.keyboard.press('Control+Enter')
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 120_000 })
  }

  async function nextFrames(page: Page): Promise<void> {
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  }

  /** 等入场动画走完（面板按结算页时钟逐格入场）、布局稳定。原先这里先点成绩卡展开统计面板；抽屉拿掉后结算页一出现热力图就在。 */
  async function settleResults(page: Page): Promise<void> {
    await page.evaluate(async () => {
      const els = [document.querySelector('main'), document.querySelector('[data-testid="results-pane-analysis"]')]
      const done = Promise.all(els.flatMap((el) => (el instanceof HTMLElement ? el.getAnimations().map((a) => a.finished.catch(() => undefined)) : [])))
      await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 3000))])
    })
    await nextFrames(page)
    // 面板的入场是按结算页时钟逐格淡入 / 位移：读像素前等它落定（不透明、无位移）。
    await expect.poll(() => page.getByTestId('results-pane-analysis').evaluate((el) => getComputedStyle(el).opacity), { timeout: 15_000 }).toBe('1')
  }

  interface HeatmapReading {
    u: number
    box: { left: number; top: number; width: number; height: number }
    cellsGridBox: { left: number; top: number; width: number; height: number }
    discOutline: { left: number; top: number; width: number; height: number }
    over: { text: string; left: number; bottom: number }
    under: { text: string; right: number; top: number }
    overFont: number
  }

  async function readHeatmap(page: Page): Promise<HeatmapReading> {
    return page.evaluate((): HeatmapReading => {
      const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u'))
      const rect = (el: Element) => {
        const r = el.getBoundingClientRect()
        return { left: r.left, top: r.top, width: r.width, height: r.height }
      }
      const heat = document.querySelector<HTMLElement>('[data-testid="results-heatmap"]')!
      const texts = Array.from(heat.querySelectorAll<SVGTextElement>('text'))
      const over = texts.find((t) => t.textContent === 'Overshoot')!
      const under = texts.find((t) => t.textContent === 'Undershoot')!
      const ob = over.getBoundingClientRect()
      const ub = under.getBoundingClientRect()
      return {
        u,
        box: rect(heat),
        cellsGridBox: rect(heat.querySelector('.heatmap-grid')!),
        discOutline: rect(heat.querySelector('[data-testid="results-heatmap-disc-outline"]')!),
        over: { text: over.textContent ?? '', left: ob.left, bottom: ob.bottom },
        under: { text: under.textContent ?? '', right: ub.right, top: ub.top },
        overFont: parseFloat(getComputedStyle(over).fontSize),
      }
    })
  }

  type Rgb = [number, number, number]

  /**
   * 10a2：热力图边长 = 官方 `150 + 15 + FONT_SIZE × 2` = 191（`latest-20261126` `OsuRuleset.cs:382`，commit 49ebb6e；原 pinned-b11b274d 是 250）。
   * 底盘的几何按边长等比（内圆 0.8 倍、辅线 1.0 倍边长），线宽 2、文字 12、箭头臂 10 是绝对数；下面的读数点都用 BOX 推出，不写死 250 时的数。
   */
  const BOX = 150 + 15 + 13 * 2
  const CENTRE = BOX / 2
  /** 内圆半径 = 边长 × 0.8 / 2（`AccuracyHeatmap.cs:83`）。 */
  const DISC_R = (BOX * 0.8) / 2
  /** 辅线半长 = (边长 − 内边距 1 × 2) × 1.0 / 2（`:96`、`:110`）。 */
  const HALF = (BOX - 2) / 2

  /** 截热力图所在区域，返回按「官方 191 单位」取点的函数：点周围 3×3 像素里每个通道的最大值与正中像素。 */
  async function heatmapPixels(page: Page, box: HeatmapReading['box']): Promise<(ux: number, uy: number) => { centre: Rgb; max: Rgb }> {
    const x0 = Math.floor(box.left) - 40
    const y0 = Math.floor(box.top) - 40
    const png = decodePng(await page.screenshot({ clip: { x: x0, y: y0, width: Math.ceil(box.width) + 80, height: Math.ceil(box.height) + 80 } }))
    const s = box.width / BOX
    return (ux, uy) => {
      const px = Math.round(box.left - x0 + ux * s)
      const py = Math.round(box.top - y0 + uy * s)
      const centre = png.getPixel(px, py).slice(0, 3) as Rgb
      const max: Rgb = [0, 0, 0]
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const p = png.getPixel(px + dx, py + dy)
          for (let c = 0; c < 3; c++) max[c] = Math.max(max[c]!, p[c]!)
        }
      }
      return { centre, max }
    }
  }

  function expectNear(actual: Rgb, want: Rgb, tol: number, what: string): void {
    for (let c = 0; c < 3; c++) expect(Math.abs(actual[c]! - want[c]!), `${what}：通道 ${c} 应约为 ${want[c]}，实际 ${actual.join(',')}`).toBeLessThanOrEqual(tol)
  }

  async function expectHeatmapBase(page: Page): Promise<void> {
    // 10a2：统计面板不再自己滚动（官方去掉了 `OsuScrollContainer`），但项目超出时结算页的滚动区会滚：先把热力图滚到视口正中，像素读数要整张图（连同四周）都在视口里。
    await page.getByTestId('results-heatmap').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await nextFrames(page)
    const g = await readHeatmap(page)
    const s = g.box.width / BOX // 屏幕像素 / 官方 191 边长的一个单位
    // 边长 = 右块里热力图列的宽 − 盒内左右余量（`Results.svelte`：列 212 设计稿像素、`.rp-heat-box` 左 38 / 右 10 → 164；两个测试窗口都是 16:9，不走窄屏规则），1 设计稿像素 = 1.125u。
    // 上限就是这个值，下限取它的 90%：缩小一成以上（列变窄、余量变大）都会红。
    const wantWidth = (212 - 38 - 10) * 1.125 * g.u
    expect(g.box.width, `热力图边长应约为 ${wantWidth.toFixed(1)}px（实际 ${g.box.width}px）`).toBeGreaterThanOrEqual(wantWidth * 0.9)
    expect(g.box.width, `热力图边长不应超过 ${wantWidth.toFixed(1)}px（实际 ${g.box.width}px）`).toBeLessThanOrEqual(wantWidth + 0.5)
    expect(Math.abs(g.box.height - g.box.width)).toBeLessThanOrEqual(0.5)
    // 点阵铺满同一个正方形（`:172-180`）。
    expect(Math.abs(g.cellsGridBox.width - g.box.width)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(g.cellsGridBox.height - g.box.height)).toBeLessThanOrEqual(0.5)
    // 内圆（渲染后的外框）：描边圆画在内圆里面，直径 = 0.8 × 191 − 描边 2 = 150.8u，圆心在正方形正中（`:83-86`）。
    const outlineW = 2 * DISC_R - 2
    expect(Math.abs(g.discOutline.width - outlineW * s), `描边圆外框宽应为 ${outlineW}u = ${(outlineW * s).toFixed(2)}px，实际 ${g.discOutline.width}px`).toBeLessThanOrEqual(1)
    expect(Math.abs(g.discOutline.left + g.discOutline.width / 2 - (g.box.left + g.box.width / 2))).toBeLessThanOrEqual(0.5)
    expect(Math.abs(g.discOutline.top + g.discOutline.height / 2 - (g.box.top + g.box.height / 2))).toBeLessThanOrEqual(0.5)

    // 按渲染出来的像素读：内圆填色 #202624（`:90`）、白描边（`:86`）、辅线（斜线 alpha 1、反斜线 alpha 0.6，`:113`）、箭头（`:145-166`）。
    // 自动打的全部命中都落在正中格，圆盘其余部分没有点、没有 ×，读到的就是底盘本身。
    const at = await heatmapPixels(page, g.box)
    const DISC: Rgb = [0x20, 0x26, 0x24]
    for (const [ux, uy] of [
      [CENTRE, CENTRE - 0.6 * DISC_R],
      [CENTRE, CENTRE + 0.6 * DISC_R],
      [CENTRE - 0.6 * DISC_R, CENTRE],
      [CENTRE + 0.6 * DISC_R, CENTRE],
    ] as const) {
      expectNear(at(ux, uy).centre, DISC, 3, `内圆填色 (${ux}, ${uy})`)
    }
    // 圆外不是内圆的颜色（三通道绝对差之和 ≥ 6）。原先只比蓝通道（≥ 6）：旧底带紫、蓝通道比填色高得多；换成深石墨底之后蓝通道只差 3 左右，单通道读不出区别，改比三个通道。
    const outside = at(CENTRE, CENTRE - DISC_R - 8).centre
    expect(Math.abs(outside[0] - DISC[0]) + Math.abs(outside[1] - DISC[1]) + Math.abs(outside[2] - DISC[2]), '圆外不应是内圆填色').toBeGreaterThanOrEqual(6)
    // 白描边：圆盘最上缘（r = R − 1）是白的，往里 7u 又回到填色（描边只有 2u 粗）。
    expect(Math.min(...at(CENTRE, CENTRE - (DISC_R - 1)).max), '描边应是白色').toBeGreaterThanOrEqual(215)
    expectNear(at(CENTRE, CENTRE - (DISC_R - 8)).centre, DISC, 3, '描边内侧')
    // 斜线（右上—左下）：白，且伸出圆外（局部坐标 (0, −(HALF − 6)) 即屏幕离圆心 HALF − 6 > R）。
    const d = Math.SQRT1_2
    const along = 0.6 * DISC_R
    expect(Math.min(...at(CENTRE + along * d, CENTRE - along * d).max), '斜线').toBeGreaterThanOrEqual(215)
    expect(Math.min(...at(CENTRE + (HALF - 6) * d, CENTRE - (HALF - 6) * d).max), '斜线伸出圆外').toBeGreaterThanOrEqual(215)
    // 反斜线（左上—右下）：alpha 0.6 的白压在 #202624 上 ≈ (166, 168, 167)；不是 1（255）也不是 0（32）。
    const back = at(CENTRE - along * d, CENTRE - along * d).max
    for (let c = 0; c < 3; c++) expect(back[c]!, `反斜线通道 ${c}：${back.join(',')}`).toBeGreaterThanOrEqual(150)
    for (let c = 0; c < 3; c++) expect(back[c]!, `反斜线通道 ${c}：${back.join(',')}`).toBeLessThanOrEqual(190)
    // 箭头在斜线的右上端（局部尖 (0, −HALF)，屏幕 (C + HALF·sin45, C − HALF·cos45)），两臂各长 10、互相垂直：
    // 一臂从尖向左（水平），一臂从尖向下（竖直）。取两臂的中点（离尖 5）；斜线的左下端没有箭头。
    const tipX = CENTRE + HALF * d
    const tipY = CENTRE - HALF * d
    expect(Math.min(...at(tipX - 5, tipY).max), '箭头横臂').toBeGreaterThanOrEqual(215)
    expect(Math.min(...at(tipX, tipY + 5).max), '箭头竖臂').toBeGreaterThanOrEqual(215)
    expect(Math.max(...at(CENTRE - HALF * d + 5, CENTRE + HALF * d).centre), '左下端不应有横臂').toBeLessThan(100)
    expect(Math.max(...at(CENTRE - HALF * d, CENTRE + HALF * d - 5).centre), '左下端不应有竖臂').toBeLessThan(100)

    // 文字 12（`:126`）、水平（`-rotation` 抵消容器转角）：Overshoot 的左下角在 (C + HALF·sin45 + 2, C − HALF·cos45 − 2)，
    // Undershoot 的右上角在 (C − HALF·sin45 − 2, C + HALF·cos45 + 2)（`:128-143`）。
    // 容差 1.2 个单位（原 0.9u，换算单位从 `--u` 改成当前边长的单位 `s`：边长不再是 191u，文字 bbox 的亚像素取整残差在 0.9 左右）仍小于内边距 2 个单位：没有内边距（偏 2 个单位）会超差。
    expect(g.overFont).toBe(12)
    expect(g.over.text).toBe('Overshoot')
    expect(g.under.text).toBe('Undershoot')
    const dd = HALF * Math.SQRT1_2
    const tol = 1.2 * s
    console.log(
      `RESID(u) over.left ${(g.over.left - (g.box.left + (CENTRE + dd + 2) * s)) / g.u} over.bottom ${(g.over.bottom - (g.box.top + (CENTRE - dd - 2) * s)) / g.u} under.right ${(g.under.right - (g.box.left + (CENTRE - dd - 2) * s)) / g.u} under.top ${(g.under.top - (g.box.top + (CENTRE + dd + 2) * s)) / g.u}`,
    )
    expect(Math.abs(g.over.left - (g.box.left + (CENTRE + dd + 2) * s)), 'Overshoot 左缘').toBeLessThanOrEqual(tol)
    expect(Math.abs(g.over.bottom - (g.box.top + (CENTRE - dd - 2) * s)), 'Overshoot 下缘').toBeLessThanOrEqual(tol)
    expect(Math.abs(g.under.right - (g.box.left + (CENTRE - dd - 2) * s)), 'Undershoot 右缘').toBeLessThanOrEqual(tol)
    expect(Math.abs(g.under.top - (g.box.top + (CENTRE + dd + 2) * s)), 'Undershoot 上缘').toBeLessThanOrEqual(tol)
  }

  test('osu（自动打）：热力图有官方底盘（1280×720 与 1920×1080）', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: 1280, height: 720 })
    await autoplayToResults(page, 'osu', 5001)
    await settleResults(page)
    await expectHeatmapBase(page)

    await page.setViewportSize({ width: 1920, height: 1080 })
    await nextFrames(page)
    await expectHeatmapBase(page)
    expect(errors).toEqual([])
  })

  // ---- 脱靶点 ×（`AccuracyHeatmap.cs:318-336` 的 `MissPoint`：× 图标、alpha 0.8，有计数才出现） ----
  // 自动打的命中都落在正中格，出不了脱靶区的点；这里手动打一局：落点与时刻都有确定的偏差，
  // 热力图记的是判定时刻光标所在的位置（`OsuRuleset.ts` 的 `cursorAtHit`），光标在两次点击之间的移动让个别点落在内圆之外。
  // 夹具与偏差全是确定的（同样的输入每次得到同样的点），不靠随机。
  const MANUAL_N = 44
  const MANUAL_START = 1500
  const MANUAL_GAP = 260

  function manualCircle(i: number): { x: number; y: number } {
    const a = i * 0.9
    return { x: Math.round(256 + 190 * Math.cos(a)), y: Math.round(192 + 130 * Math.sin(a * 1.3)) }
  }

  function manualWobble(i: number, k: number): number {
    return Math.sin(i * 12.9898 + k * 78.233) * 0.5 + Math.cos(i * 3.1 + k) * 0.5
  }

  function manualOsz(): Buffer {
    const lines = Array.from({ length: MANUAL_N }, (_, i) => {
      const c = manualCircle(i)
      return `${c.x},${c.y},${MANUAL_START + i * MANUAL_GAP},1,0,0:0:0:0:`
    })
    const text = [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.wav',
      'Mode: 0',
      'StackLeniency: 0',
      '',
      '[Metadata]',
      'Title:5 manual',
      'TitleUnicode:5 manual',
      'Artist:5',
      'ArtistUnicode:5',
      'Creator:5',
      'Version:V',
      'Tags:',
      'BeatmapID:0',
      'BeatmapSetID:5003',
      '',
      '[Difficulty]',
      'HPDrainRate:0',
      'CircleSize:4',
      'OverallDifficulty:0',
      'ApproachRate:9',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[TimingPoints]',
      '0,500,4,1,0,100,1,0',
      '',
      '[HitObjects]',
      ...lines,
      '',
    ].join('\n')
    return buildOsz22h4('5-manual', text, 14000)
  }

  test('osu（手动局）：脱靶区有计数的格子画 ×，× 在对应格子里、在内圆之外', async ({ page }, testInfo) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: 1280, height: 720 })
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '5-manual.osz', mimeType: 'application/octet-stream', buffer: manualOsz() })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    await expect(page.getByTestId('hud-health')).toBeVisible()
    const stage = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const r = el.getBoundingClientRect()
      return { w: el.clientWidth, h: el.clientHeight, left: r.left, top: r.top }
    })
    const transform = createOsuPlayfieldTransform(stage.w, stage.h)
    const targets: PreciseActionTarget[] = Array.from({ length: MANUAL_N }, (_, i) => {
      const c = manualCircle(i)
      const p = transform.toCanvas(c.x + manualWobble(i, 1) * 36, c.y + manualWobble(i, 2) * 36)
      const dt = Math.round(manualWobble(i, 3) * 70 + (i % 5 === 0 ? 30 : -6))
      return { kind: 'click', clientX: stage.left + p.x, clientY: stage.top + p.y, timeMs: MANUAL_START + i * MANUAL_GAP + dt }
    })
    await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: 60 })
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
    await settleResults(page)
    await page.getByTestId('results-heatmap').scrollIntoViewIfNeeded()
    await nextFrames(page)

    const reading = await page.evaluate(() => {
      const heat = document.querySelector<HTMLElement>('[data-testid="results-heatmap"]')!
      const hb = heat.getBoundingClientRect()
      const cells = Array.from(heat.querySelectorAll<HTMLElement>('.heatmap-cell'))
      const marks = Array.from(heat.querySelectorAll<SVGElement>('.heatmap-miss-mark')).map((m) => {
        const cell = m.closest<HTMLElement>('.heatmap-cell')!
        const mr = m.getBoundingClientRect()
        const cr = cell.getBoundingClientRect()
        return {
          row: Number(cell.dataset.row),
          col: Number(cell.dataset.col),
          count: Number(cell.dataset.count),
          hitZoneClass: cell.classList.contains('heatmap-cell-hit-zone'),
          opacity: parseFloat(getComputedStyle(m).opacity),
          stroke: getComputedStyle(m.querySelector('path')!).stroke,
          centre: { x: mr.left + mr.width / 2, y: mr.top + mr.height / 2 },
          cellCentre: { x: cr.left + cr.width / 2, y: cr.top + cr.height / 2 },
          size: mr.width,
        }
      })
      const outOfZoneWithCount = cells.filter((c) => !c.classList.contains('heatmap-cell-hit-zone') && Number(c.dataset.count) > 0).length
      return { box: { left: hb.left, top: hb.top, width: hb.width, height: hb.height }, marks, outOfZoneWithCount }
    })
    expect(reading.marks.length, '手动局应当至少有一个落在内圆之外的点，× 要画出来').toBeGreaterThanOrEqual(1)
    // 一个有计数的脱靶区格子一个 ×，没有计数的不画；命中区的格子不画 ×。
    expect(reading.marks.length).toBe(reading.outOfZoneWithCount)
    const cellPx = reading.box.width / HEATMAP_GRID_SIZE
    const unitPx = reading.box.width / BOX
    const at = await heatmapPixels(page, reading.box)
    for (const m of reading.marks) {
      const where = `格 [${m.row}][${m.col}]`
      expect(m.hitZoneClass, `${where} 是命中区，不该有 ×`).toBe(false)
      expect(isHeatmapCellInHitZone(m.row, m.col), `${where} 应当在内圆之外`).toBe(false)
      expect(m.count, where).toBeGreaterThan(0)
      // 固定 alpha 0.8（`:333`），有笔画色。
      expect(m.opacity).toBeCloseTo(0.8, 2)
      expect(m.stroke).not.toBe('none')
      // × 在自己的格子里（正中偏差不到 1px），不比格子大。
      expect(Math.abs(m.centre.x - m.cellCentre.x), `${where} 横向`).toBeLessThanOrEqual(1)
      expect(Math.abs(m.centre.y - m.cellCentre.y), `${where} 纵向`).toBeLessThanOrEqual(1)
      expect(m.size).toBeLessThanOrEqual(cellPx + 0.5)
      // 方位：格子正中到热力图正中的距离在内圆之外（官方 `isHit` 的 `Distance(c + 0.5, 33 / 2) <= 33 / 2 × 0.8`，`:195`），且在正方形之内。
      const dist = Math.hypot(m.cellCentre.x - (reading.box.left + reading.box.width / 2), m.cellCentre.y - (reading.box.top + reading.box.height / 2))
      expect(dist, `${where} 离中心`).toBeGreaterThan(13.2 * cellPx - 1)
      expect(dist).toBeLessThan((reading.box.width / 2) * Math.SQRT2)
      // 渲染出来确实是橙红色笔画（脱靶令牌色），不是背景：× 的两笔在格子正中相交。
      // 原先只取正中那一个像素；格子随热力图缩小到约 5 px 后，正中那个像素常被白描边 / 辅线的抗锯齿盖掉一部分（实测 231,191,161）。
      // 改为在格子内按单位坐标取 5 × 5 个像素，只要有一个像素是橙红的（红 ≥ 150、蓝 ≤ 130）即可；整格都读不到橙红仍会红。
      const cx = (m.centre.x - reading.box.left) / unitPx
      const cy = (m.centre.y - reading.box.top) / unitPx
      const step = (cellPx / unitPx) / 5
      const seen: string[] = []
      let orange = false
      for (let iy = -2; iy <= 2; iy++) {
        for (let ix = -2; ix <= 2; ix++) {
          const px = at(cx + ix * step, cy + iy * step).centre
          seen.push(px.join(','))
          if (px[0] >= 150 && px[2] <= 130) orange = true
        }
      }
      expect(orange, `${where} 格内应有橙红像素，读到 ${seen.join(' | ')}`).toBe(true)
    }
    expect(errors).toEqual([])
  })

  // 75：结算页上纯滚轮不调音量，Alt+滚轮调。官方 `ResultsScreen.OnScroll`（`ResultsScreen.cs:524-531`，pinned-b11b274d）非 Alt 一律收下（「照 stable，只有 Alt+滚轮调音量」）；
  // 统计面板展开时成绩面板列表不收输入（`ResultsScreen.cs:462`），滚轮由统计面板里的滚动容器收（pinned 的 `StatisticsPanel.cs:145`；latest-20261126 里由 `VerticalScrollContainer` 收，`:528`）。
  // 此前本仓只在「指针下有真的溢出的滚动容器」时才让开，统计面板展开后 `.results-scroll` 没有溢出（scrollHeight = clientHeight），滚轮落到音量上（实测 1280×720）。
  // 拔线：`decideWheelVolume` 的结算页分支改回「都调」→ 第一处断言红（浮层出现）。
  test('osu（自动打）：结算页统计图（热力图）与成绩面板上的纯滚轮不调音量，Alt+滚轮调', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: 1280, height: 720 })
    await autoplayToResults(page, 'osu', 5002)
    await settleResults(page)
    const scroll = await page.getByTestId('results-scroll').evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }))
    expect(scroll.scrollHeight, '结算页的滚动区没有溢出（issue 的情形）').toBeLessThanOrEqual(scroll.clientHeight)
    const overlay = page.getByTestId('volume-overlay')
    await expect(overlay).toHaveAttribute('data-visible', 'false')
    const centreOf = async (testId: string): Promise<{ x: number; y: number }> => {
      const box = await page.getByTestId(testId).boundingBox()
      if (!box) throw new Error(`${testId} 不可见`)
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }

    // 音量总线的读数（`__owAudioBusVolumes`，读 `audioManager.volumes`；与 `38f-global-actions.spec.ts` 同一个钩子）。浮层「隐藏时第一格只出浮层、第二格起才改音量」，所以每处滚两格，
    // 浮层没出现、各条总线的值都没变才算数。
    const readBuses = (): Promise<unknown> => page.evaluate(() => (window as unknown as { __owAudioBusVolumes: () => unknown }).__owAudioBusVolumes())
    const busesBefore = JSON.stringify(await readBuses())

    // 右块里的热力图（正中）与左块的判定面板（原先是展开的统计面板与成绩卡）：纯滚轮，浮层不出现、音量不变（等过浮层的 100 ms 淡入再读）。
    for (const testId of ['results-heatmap', 'results-pane-judgements']) {
      const at = await centreOf(testId)
      await page.mouse.move(at.x, at.y)
      for (const notch of [1, 2]) {
        await page.mouse.wheel(0, 100)
        await page.waitForTimeout(400)
        // 读一次，不用会重试的断言：浮层出现后约 1 s 自己收起，重试会等到它收起而放过这一格。
        expect(await overlay.getAttribute('data-visible'), `${testId} 上第 ${notch} 格纯滚轮：浮层`).toBe('false')
        expect(JSON.stringify(await readBuses()), `${testId} 上第 ${notch} 格纯滚轮：音量`).toBe(busesBefore)
      }
    }

    // Alt+滚轮放行给音量（官方 `ResultsScreen.OnScroll` 在 Alt 时 `base.OnScroll`；latest 的全局 Alt+滚轮，`OsuGame.cs:1165`）。
    const at = await centreOf('results-heatmap')
    await page.mouse.move(at.x, at.y)
    await page.keyboard.down('Alt')
    await page.mouse.wheel(0, 100)
    await page.keyboard.up('Alt')
    await expect(overlay, 'Alt+滚轮').toHaveAttribute('data-visible', 'true')
    expect(errors).toEqual([])
  })
})

// -------------------- merged from tests/49-results-card-resize.spec.ts --------------------
test.describe('49-results-card-resize', () => {
  // 49：改窗口大小，结算页的版式要跟着布局走（官方 `ResultsScreen.cs:440-492`：位置相对容器，容器变大内容跟着；本仓原先在展开统计那一刻把像素位移存进 transform，之后不再重算，窗口放大后卡停在旧的像素处、盖住统计）。
  //
  // 2026-12-03（#17，所有者对预览的反馈）：「更多统计」抽屉拿掉，成绩卡 / 数据带 / 展开状态都不存在了（原值：展开 / 收起两种状态下数据带在原位、统计内容不压数据带、判决块不压数据带 →
  // 新值：改窗口大小的各个尺寸下，下半屏的两块面板（左「判定」、右「命中分析」）在原位 —— 左缘 28 个设计稿像素、底边距滚动区底 12 个设计稿像素，判决块（评级牌 + 总分）的底不压进面板；
  // 理由：被测的「改尺寸后位置跟着布局重算」这件事还在，只是对象从数据带换成了两块面板，展开 / 收起这条轴随抽屉一起没了）。
  // 判决块与右上本地成绩卡那一栏的横向关系只在 17:10 及更宽的窗口成立（更窄时判决块整块下移到卡的下面，`Results.svelte` 的 `max-aspect-ratio: 17/10`）。

  const NOTE_TIMES_MS = [3000, 3400, 3800, 4200] as const

  function mapOsz(setId: number): Buffer {
    const text = [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.wav',
      'Mode: 0',
      'StackLeniency: 0',
      '',
      '[Metadata]',
      'Title:49 card resize',
      'TitleUnicode:49 card resize',
      'Artist:49',
      'ArtistUnicode:49',
      'Creator:49',
      'Version:Fixture',
      'Tags:',
      'BeatmapID:0',
      `BeatmapSetID:${setId}`,
      '',
      '[Difficulty]',
      'HPDrainRate:0',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:9',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[TimingPoints]',
      '0,500,4,1,0,100,1,0',
      '',
      '[HitObjects]',
      ...NOTE_TIMES_MS.map((t, i) => `${i % 2 === 0 ? 120 : 392},${i % 3 === 0 ? 120 : 264},${t},1,0,0:0:0:0:`),
      '',
    ].join('\n')
    return buildOsz22h4('49-card', text, 6000)
  }

  async function autoplayToResults(page: Page): Promise<void> {
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '49-card.osz', mimeType: 'application/octet-stream', buffer: mapOsz(4901) })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.keyboard.press('Control+Enter')
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 120_000 })
  }

  /** 等入场动画走完、布局稳定（连续两帧读数相同）。 */
  async function settle(page: Page): Promise<void> {
    await page.evaluate(async () => {
      const els = [document.querySelector('main'), document.querySelector('[data-testid="results-pane-judgements"]'), document.querySelector('[data-testid="results-pane-analysis"]')]
      const done = Promise.all(els.flatMap((el) => (el instanceof HTMLElement ? el.getAnimations().map((a) => a.finished.catch(() => undefined)) : [])))
      await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 3000))])
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    })
    // 面板的入场是按结算页时钟逐格位移 / 淡入（不是 CSS 动画，`getAnimations()` 看不见）：连续两次读数相同才算落定。
    const rects = (): Promise<string> =>
      page.evaluate(() =>
        ['results-pane-judgements', 'results-pane-analysis', 'results-hero']
          .map((id) => JSON.stringify(document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect()))
          .join('|'),
      )
    let prev = await rects()
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(150)
      const next = await rects()
      if (next === prev) return
      prev = next
    }
  }

  interface Reading {
    u: number
    left: number
    right: number
    top: number
    bottom: number
    scrollBottom: number
    scrollRight: number
    heroBottom: number
    heroRight: number
  }

  /** 设计稿像素 → 官方单位（`Results.svelte` 的 `--k`）。 */
  const K_PER_U = 1.125

  async function read(page: Page): Promise<Reading> {
    return page.evaluate((): Reading => {
      const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u'))
      const scroll = document.querySelector<HTMLElement>('[data-testid="results-scroll"]')!
      const l = document.querySelector<HTMLElement>('[data-testid="results-pane-judgements"]')!.getBoundingClientRect()
      const r = document.querySelector<HTMLElement>('[data-testid="results-pane-analysis"]')!.getBoundingClientRect()
      const s = scroll.getBoundingClientRect()
      const hero = document.querySelector<HTMLElement>('[data-testid="results-hero"]')!.getBoundingClientRect()
      return {
        u,
        left: l.left,
        right: r.right,
        top: Math.min(l.top, r.top),
        bottom: Math.max(l.bottom, r.bottom),
        scrollBottom: s.top + scroll.clientHeight,
        scrollRight: s.left + scroll.clientWidth,
        heroBottom: hero.bottom,
        heroRight: hero.right,
      }
    })
  }

  async function resize(page: Page, width: number, height: number): Promise<void> {
    await page.setViewportSize({ width, height })
    await settle(page)
  }

  function expectInPlace(r: Reading, label: string): void {
    const k = K_PER_U * r.u
    expect(Math.abs(r.left - 28 * k), `${label}：左面板左缘 ${r.left} 应为 28 个设计稿像素 = ${28 * k}`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(r.scrollRight - r.right - 28 * k), `${label}：右面板右缘距滚动区右 ${r.scrollRight - r.right} 应为 ${28 * k}`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(r.scrollBottom - r.bottom - 12 * k), `${label}：面板底边距滚动区底 ${r.scrollBottom - r.bottom} 应为 ${12 * k}`).toBeLessThanOrEqual(0.5)
    expect(r.heroBottom, `${label}：判决块（评级牌 + 总分）的底 ${r.heroBottom} 不得压进面板（顶 ${r.top}）`).toBeLessThanOrEqual(r.top)
  }

  function expectBesideCarousel(r: Reading, label: string): void {
    // 横向：判决块不压进右上本地成绩卡的那一栏（贴滚动区右缘、宽 420 个设计稿像素；autoplay 的局不显示那几张卡，栏位照算）。
    const carouselLeft = r.scrollRight - 420 * K_PER_U * r.u
    expect(r.heroRight, `${label}：判决块右缘 ${r.heroRight} 不得压进右上成绩卡那一栏（左缘 ${carouselLeft}）`).toBeLessThanOrEqual(carouselLeft)
  }

  test('结算页：改窗口大小（1280×720 → 1920×1080 → 1280×720 → 1024×768），两块面板留在原位、判决块不压面板', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: 1280, height: 720 })
    await autoplayToResults(page)
    await settle(page)
    const small = await read(page)
    expectInPlace(small, '1280×720')
    expectBesideCarousel(small, '1280×720')

    await resize(page, 1920, 1080)
    const big = await read(page)
    expect(big.u, '1920×1080 的 --u 应大于 1280×720 的').toBeGreaterThan(1.3)
    expectInPlace(big, '放大到 1920×1080')
    expectBesideCarousel(big, '放大到 1920×1080')

    await resize(page, 1280, 720)
    expectInPlace(await read(page), '缩回 1280×720')

    // 4:3：判决块下移到右上成绩卡的下面，面板的位置规则不变。
    await resize(page, 1024, 768)
    expectInPlace(await read(page), '1024×768')
    await resize(page, 1280, 720)
    expectInPlace(await read(page), '回到 1280×720')
    expect(errors).toEqual([])
  })
})

// -------------------- merged from tests/13rk-results-keyboard.spec.ts --------------------
test.describe('13rk-results-keyboard', () => {
  // #13（结算页键盘）：官方 `ResultsScreen.cs:493-514` 的 `OnPressed`：
  //   - `QuickExit`（缺省 Ctrl+`）一按就退出结算页（回选歌页），走改键表；
  //   - `Select`（缺省 Space / Enter / 小键盘 Enter）原本在页面任何位置切换统计面板。所有者 2026-12-03 拿掉了「更多统计」抽屉，没有可切的东西，结算页不再接这个键
  //     （原值：Space / Enter 切换成绩卡的 aria-expanded 与统计面板 → 新值：不改变页面，Enter / Space 回到浏览器原生行为，激活有焦点的按钮；理由：抽屉与成绩卡按钮都已删除）。

  const NOTE_TIMES_MS = [3000, 3400, 3800, 4200] as const

  function mapOsz(setId: number): Buffer {
    const text = [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.wav',
      'Mode: 0',
      'StackLeniency: 0',
      '',
      '[Metadata]',
      'Title:13rk results keys',
      'TitleUnicode:13rk results keys',
      'Artist:13rk',
      'ArtistUnicode:13rk',
      'Creator:13rk',
      'Version:Fixture',
      'Tags:',
      'BeatmapID:0',
      `BeatmapSetID:${setId}`,
      '',
      '[Difficulty]',
      'HPDrainRate:0',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:9',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[TimingPoints]',
      '0,500,4,1,0,100,1,0',
      '',
      '[HitObjects]',
      ...NOTE_TIMES_MS.map((t, i) => `${i % 2 === 0 ? 120 : 392},${i % 3 === 0 ? 120 : 264},${t},1,0,0:0:0:0:`),
      '',
    ].join('\n')
    return buildOsz22h4('13rk-keys', text, 6000)
  }

  async function autoplayToResults(page: Page): Promise<void> {
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '13rk-keys.osz', mimeType: 'application/octet-stream', buffer: mapOsz(1301) })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.keyboard.press('Control+Enter')
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 120_000 })
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
  }

  test('结算页：Space / Enter 不再切换任何东西；焦点在「返回选歌」上按 Enter 照常激活它', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await autoplayToResults(page)
    await expect(page.getByTestId('results-statistics')).toHaveCount(0)
    expect(await page.evaluate(() => document.activeElement === document.body), '起点：焦点在 body 上').toBe(true)

    for (const key of ['Space', 'Enter', 'NumpadEnter']) {
      await page.keyboard.press(key)
      await page.waitForTimeout(250)
      await expect(page.getByTestId('results'), `${key} 不该让结算页发生任何变化`).toBeVisible()
    }
    await expect(page.getByTestId('results-statistics')).toHaveCount(0)

    await page.getByTestId('results-back').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 5000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible()
    expect(errors).toEqual([])
  })

  test('结算页：文本框里敲的空格与回车不被 Select 截走', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await autoplayToResults(page)
    // 本屏没有文本框；插一个临时的，验证焦点在文本框时按键归文本框。
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'text'
      input.id = 'rk-probe'
      document.body.appendChild(input)
      input.focus()
    })
    await page.keyboard.type('a b')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(400)
    expect(await page.locator('#rk-probe').inputValue()).toBe('a b')
    await expect(page.getByTestId('results')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('结算页：QuickExit（Ctrl+`）按一下就回选歌页', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await autoplayToResults(page)
    await page.keyboard.press('Control+Backquote')
    await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 5000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible()
    expect(errors).toEqual([])
  })
})

test.describe('198-legacy-results', () => {
  // #198 档 2：导入的旧版皮肤在「对齐 stable」（缺省）时换用旧皮肤的结算页（官方 tag 2026.1117.0-lazer 的 `Screens/RankingV2/Legacy/*`，
  // 摆放照 `LegacySkin.cs:478-566`）；切到「对齐 lazer」立即回到本仓的结算页。合成皮肤：纯色占位图（不是任何真实皮肤），
  // skin.ini 的 Version 2.5（新版式），带面板、重试 / 回放钮、自动打出来的 X 评级大图与分数字体。

  const NOTE_TIMES_MS = [3000, 3400, 3800, 4200] as const

  function legacyMapOsz(): Buffer {
    const text = [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.wav',
      'Mode: 0',
      'StackLeniency: 0',
      '',
      '[Metadata]',
      'Title:198 legacy results',
      'TitleUnicode:198 legacy results',
      'Artist:198',
      'ArtistUnicode:198',
      'Creator:198',
      'Version:Fixture',
      'Tags:',
      'BeatmapID:0',
      'BeatmapSetID:1981',
      '',
      '[Difficulty]',
      'HPDrainRate:0',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:9',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[TimingPoints]',
      '0,500,4,1,0,100,1,0',
      '',
      '[HitObjects]',
      ...NOTE_TIMES_MS.map((t, i) => `${i % 2 === 0 ? 120 : 392},${i % 3 === 0 ? 120 : 264},${t},1,0,0:0:0:0:`),
      '',
    ].join('\n')
    return buildOsz22h4('198-legacy', text, 6000)
  }

  /** 按钮图 200 × 50、大评级图 100 × 120（都不带 @2x：显示尺寸 = 原生像素个逻辑单位）。 */
  const BUTTON = { w: 200, h: 50 }
  const GRADE = { w: 100, h: 120 }

  /** `panel`：`ranking-panel` 的原生尺寸（缺省 420 × 360；16:9 整屏面板用 1366 × 768）。 */
  function legacySkinOsk(panel: { w: number; h: number } = { w: 420, h: 360 }): Buffer {
    const png = (w: number, h: number, rgba: [number, number, number, number]): Uint8Array => new Uint8Array(buildSolidColorPng(w, h, rgba))
    const files: Record<string, Uint8Array> = {
      'skin.ini': new TextEncoder().encode('[General]\nName: 198 legacy results fixture\nAuthor: suwebo tests\nVersion: 2.5\n'),
      'ranking-panel.png': png(panel.w, panel.h, [20, 30, 60, 220]),
      'ranking-retry.png': png(BUTTON.w, BUTTON.h, [200, 40, 40, 255]),
      'ranking-replay.png': png(BUTTON.w, BUTTON.h, [40, 160, 60, 255]),
      'ranking-X.png': png(GRADE.w, GRADE.h, [230, 190, 40, 255]),
      'hit300.png': png(64, 64, [80, 160, 255, 255]),
    }
    for (const ch of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'x', 'percent', 'dot']) files[`score-${ch}.png`] = png(20, 30, [255, 255, 255, 255])
    return Buffer.from(zipSync(files))
  }

  async function legacySkinAutoplayToResults(page: Page, osk: Buffer = legacySkinOsk()): Promise<void> {
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, osk, '198-legacy.osk')
    await page.getByTestId('osz-file-input').setInputFiles({ name: '198-legacy.osz', mimeType: 'application/octet-stream', buffer: legacyMapOsz() })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    // 关设置页后焦点留在工具栏按钮上，Ctrl+Enter 会被它吃掉（同 `36-replay-mod-display.spec.ts` 的 `startAutoplay170`）。
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Control+Enter')
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 120_000 })
  }

  /** 等结算页的入场缩放走完：舞台的视觉矩形与它的布局尺寸一致（变换中的矩形会把单位、按钮位置读偏）。 */
  async function settleLegacyStage(page: Page): Promise<void> {
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.querySelector('[data-testid="results-legacy"]') as HTMLElement | null
          if (!el) return false
          // 布局尺寸读计算样式（带小数、不受祖先变换影响；`offsetWidth` 是取整的）。
          const r = el.getBoundingClientRect()
          const cs = getComputedStyle(el)
          return Math.abs(r.width - parseFloat(cs.width)) < 0.05 && Math.abs(r.height - parseFloat(cs.height)) < 0.05
        }),
      )
      .toBe(true)
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  }

  /** 旧皮肤结算页上的几何（同一次 evaluate 读）：区域、单位、重试 / 回放钮与大评级图的矩形。 */
  async function legacyGeometry(page: Page) {
    return page.evaluate(() => {
      const rect = (testid: string) => {
        const el = document.querySelector(`[data-testid="${testid}"]`)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
      }
      const root = document.querySelector('[data-testid="results-legacy"]') as HTMLElement
      const area = root.getBoundingClientRect()
      const gradeImg = document.querySelector('[data-testid="results-legacy-grade"] img')
      const g = gradeImg?.getBoundingClientRect()
      return {
        area: { left: area.left, right: area.right, top: area.top, bottom: area.bottom, width: area.width, height: area.height },
        // 单位 = min(舞台宽 / 1024, 视口高 / 768)：舞台从工具栏下沿铺到屏底，下缘就是视口高（同暂停层）。
        lu: Math.min(area.width / 1024, area.bottom / 768),
        footerHeight: document.querySelector('[data-testid="results-bottom-bar"]')?.getBoundingClientRect().height ?? null,
        retry: rect('results-legacy-retry'),
        replay: rect('results-legacy-replay'),
        grade: g ? { cx: (g.left + g.right) / 2, cy: (g.top + g.bottom) / 2, width: g.width, height: g.height } : null,
        gradeSource: document.querySelector('[data-testid="results-legacy-grade"]')?.getAttribute('data-source') ?? null,
        gradeTexture: document.querySelector('[data-testid="results-legacy-grade"]')?.getAttribute('data-rank') ?? null,
        scoreFont: document.querySelector('[data-testid="results-legacy-score"]')?.getAttribute('data-font') ?? null,
        scoreLabel: document.querySelector('[data-testid="results-legacy-score"]')?.getAttribute('aria-label') ?? null,
        nativeRetry: document.querySelectorAll('[data-testid="results-retry"]').length,
        nativeReplay: document.querySelectorAll('[data-testid="results-replay"]').length,
        nativeBody: document.querySelectorAll('[data-testid="results-scroll"]').length,
        back: rect('results-back'),
      }
    })
  }

  /** 页头几行、面板右缘与重试 / 回放钮的命中（同一时刻，一次 evaluate）。 */
  async function legacyChrome(page: Page) {
    return page.evaluate(() => {
      const root = document.querySelector('[data-testid="results-legacy"]') as HTMLElement
      const lines = Array.from(root.querySelectorAll('p')).map((p) => {
        const r = p.getBoundingClientRect()
        // 行盒（`p`）与文字本身的矩形：行盒判相交，文字的左缘判离屏幕左边多远。
        const range = document.createRange()
        range.selectNodeContents(p)
        const t = range.getBoundingClientRect()
        return { text: p.textContent ?? '', box: { left: r.left, top: r.top, bottom: r.bottom }, ink: { left: t.left, top: t.top, bottom: t.bottom } }
      })
      const panel = document.querySelector('[data-testid="results-legacy-panel"]')?.getBoundingClientRect() ?? null
      const hit = (testid: string) => {
        const el = document.querySelector(`[data-testid="${testid}"]`)
        if (!el) return null
        const r = el.getBoundingClientRect()
        const at = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
        return { self: at !== null && el.contains(at), hitTestid: at?.closest('[data-testid]')?.getAttribute('data-testid') ?? null }
      }
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        lines,
        panelRight: panel ? panel.right : null,
        retry: hit('results-legacy-retry'),
        replay: hit('results-legacy-replay'),
      }
    })
  }

  function expectHeaderLinesApart(chrome: Awaited<ReturnType<typeof legacyChrome>>, label: string): void {
    expect(chrome.lines.length, `${label}：页头至少有「艺术家 - 标题」和「谱师」两行`).toBeGreaterThanOrEqual(2)
    for (const line of chrome.lines) expect.soft(line.ink.left, `${label}：「${line.text}」离左缘至少 8 px`).toBeGreaterThanOrEqual(8)
    // 行盒两两不相交（相邻的不交，排序后其余的更不交）。
    const sorted = [...chrome.lines].sort((a, b) => a.box.top - b.box.top)
    for (let i = 1; i < sorted.length; i++) {
      expect.soft(sorted[i]!.box.top, `${label}：「${sorted[i]!.text}」的行不压在「${sorted[i - 1]!.text}」上`).toBeGreaterThanOrEqual(sorted[i - 1]!.box.bottom - 0.5)
    }
  }

  test('页头几行不互相压、离左缘留边；16:9 整屏面板铺到右缘；重试 / 回放钮中心点得到的是它自己', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await legacySkinAutoplayToResults(page, legacySkinOsk({ w: 1366, h: 768 }))
    await expect(page.getByTestId('results-legacy')).toHaveAttribute('data-ready', 'true', { timeout: 10_000 })

    await settleLegacyStage(page)
    const wide = await legacyChrome(page)
    test.info().annotations.push({ type: '1280x720', description: JSON.stringify(wide) })
    expectHeaderLinesApart(wide, '1280×720')
    expect(wide.panelRight, '面板在').not.toBeNull()
    expect.soft(wide.viewport.width - wide.panelRight!, '16:9 面板的右缘到视口右缘不超过 1 px').toBeLessThanOrEqual(1)
    expect.soft(wide.retry?.self, `重试钮中心点命中它自己（实际 ${wide.retry?.hitTestid}）`).toBe(true)
    expect.soft(wide.replay?.self, `回放钮中心点命中它自己（实际 ${wide.replay?.hitTestid}）`).toBe(true)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(async () => (await legacyChrome(page)).viewport.width).toBe(390)
    await settleLegacyStage(page)
    const tall = await legacyChrome(page)
    test.info().annotations.push({ type: '390x844', description: JSON.stringify(tall) })
    expectHeaderLinesApart(tall, '390×844')
    expect.soft(tall.retry?.self, `竖屏：重试钮中心点命中它自己（实际 ${tall.retry?.hitTestid}）`).toBe(true)
    expect.soft(tall.replay?.self, `竖屏：回放钮中心点命中它自己（实际 ${tall.replay?.hitTestid}）`).toBe(true)
    expect(errors).toEqual([])
  })

  test('对齐 stable：导入皮肤的结算页换成旧皮肤版式，按钮与大评级照官方坐标摆，按钮按下去走 menuhit 并重开一局', { tag: '@core' }, async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await legacySkinAutoplayToResults(page)
    await expect(page.getByTestId('results-legacy')).toHaveAttribute('data-ready', 'true', { timeout: 10_000 })

    await settleLegacyStage(page)
    const geo = await legacyGeometry(page)
    expect(geo.nativeBody, '本仓结算页的内容区不在').toBe(0)
    expect(geo.nativeRetry + geo.nativeReplay, '皮肤带了重试、回放钮，底栏的本仓按钮让出来').toBe(0)
    expect(geo.back, '返回钮还在').not.toBeNull()
    expect(geo.gradeSource).toBe('skin')
    expect(geo.gradeTexture).toBe('ranking-X')
    expect(geo.scoreFont, '总分用皮肤的分数字体').toBe('skin')
    expect(geo.scoreLabel).toMatch(/^\d{7,}$/)

    // 重试 / 回放：锚右上、右中原点，y = 360 × 1.6 / 420 × 1.6（`LegacySkin.cs:553-561`）；尺寸 = 图的原生像素个逻辑单位。
    // 舞台铺到屏底、底栏浮在上面：回放钮下缘按官方坐标落进底栏时，两个钮一起往上让，让到底栏上方 4 px（桌面无触屏命中区）。
    const { lu, area } = geo
    expect(geo.footerHeight, '底栏在').not.toBeNull()
    // 底栏高在产品里是取整的 `offsetHeight`，再留 4 px 缝。
    const lift = Math.max(0, (672 + BUTTON.h / 2) * lu - (area.height - Math.round(geo.footerHeight!) - 4))
    for (const [name, box, y] of [['retry', geo.retry, 576], ['replay', geo.replay, 672]] as const) {
      expect(box, `${name} 钮`).not.toBeNull()
      expect(Math.abs(box!.right - area.right), `${name} 钮贴右缘`).toBeLessThan(1)
      expect(Math.abs((box!.top + box!.bottom) / 2 - (area.top + y * lu - lift)), `${name} 钮的中线（上让 ${lift.toFixed(1)} px）`).toBeLessThan(1)
      expect(box!.bottom, `${name} 钮不进底栏`).toBeLessThanOrEqual(area.top + area.height - geo.footerHeight! + 0.5)
      expect(Math.abs(box!.height - BUTTON.h * lu), `${name} 钮高`).toBeLessThan(1)
      expect(Math.abs(box!.width - BUTTON.w * lu), `${name} 钮宽`).toBeLessThan(1)
    }
    // 大评级：锚右上、中心原点，(-120, 200) × 1.6（新版式，`:541-544`）。
    expect(geo.grade).not.toBeNull()
    expect(Math.abs(geo.grade!.cx - (area.right - 192 * lu))).toBeLessThan(1)
    expect(Math.abs(geo.grade!.cy - (area.top + 320 * lu))).toBeLessThan(1)
    expect(Math.abs(geo.grade!.height - GRADE.h * lu)).toBeLessThan(1)

    // 按下重试：放界面音效通道的「确认」（对齐 stable 时映射到皮肤的 menuhit），并照本仓的重试重开一局。
    await page.evaluate(() => (window as unknown as { __owUiSoundsClear: () => void }).__owUiSoundsClear())
    await page.getByTestId('results-legacy-retry').click()
    const events = await page.evaluate(() => (window as unknown as { __owUiSounds: () => { events: { kind: string; sample: string; tag: string }[] } }).__owUiSounds().events)
    expect(events.some((e) => e.kind === 'play' && e.sample === 'confirmSelection' && e.tag === 'results-legacy-retry')).toBe(true)
    await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 10_000 })
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    expect(errors).toEqual([])
  })

  test('结算页上把设置切到「对齐 lazer」立即回到本仓的结算页，再切回 stable 又换回旧皮肤版式', async ({ page }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    await legacySkinAutoplayToResults(page)
    await expect(page.getByTestId('results-legacy')).toHaveAttribute('data-ready', 'true', { timeout: 10_000 })

    const setFidelity = async (value: 'lazer' | 'stable'): Promise<void> => {
      await page.getByTestId('toolbar-settings').click()
      await expect(page.getByTestId('settings-screen')).toBeVisible()
      await selectOption(page.getByTestId('settings-skin-legacy-fidelity'), value)
      const close = page.getByTestId('settings-close')
      if (await close.count()) await close.click()
      else await page.keyboard.press('Escape')
      await expect(page.getByTestId('settings-screen')).toBeHidden()
    }

    await setFidelity('lazer')
    await expect(page.getByTestId('results-legacy')).toHaveCount(0)
    await expect(page.getByTestId('results-scroll')).toBeVisible()
    await expect(page.getByTestId('results-retry')).toBeVisible()
    await expect(page.getByTestId('results-replay')).toBeVisible()
    await expect(page.getByTestId('results-rank')).toBeVisible()

    await setFidelity('stable')
    await expect(page.getByTestId('results-legacy')).toHaveAttribute('data-ready', 'true', { timeout: 10_000 })
    await expect(page.getByTestId('results-retry')).toHaveCount(0)
    await expect(page.getByTestId('results-legacy-replay')).toBeVisible()
    expect(errors).toEqual([])
  })
})
