// 31 号票：结算页判定明细/时间分布/热力图/跨两局冻结文本契约。
//
// 接线（`mode`/`circleSize`/`scoreResultCounts`/`maximumResultCounts`/`hitEvents` 传进 `<Results>`）早已落地：这份 spec 现在照常跑、而且过（20e 第二阶段 2/2，DEBTS D293）。
// 它不是「只写、不跑」的票面所有权约束留下的，旧的说明已作废；46g 第二阶段的回归清单里有它，读这份注释的人不要以为它不在回归里。
//
// 沿用 `gameplay-osu-tracer.spec.ts` 的合成谱面手法（不用真实社区谱面，不违反素材边界）。
import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { waitForResultsSettled } from './helpers/resultsSettled'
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
    // #17 PR-B：准确率在判决块（总分旁），最大连击在数据带（成绩卡），PERFECT 标记从整页根上读。
    const card = document.querySelector('[data-testid="results-card"]') as HTMLElement
    const root = document.querySelector('[data-testid="results"]') as HTMLElement
    const perfect = Array.from(root.querySelectorAll('[data-perfect="true"]')).map((el) => el.querySelector('[data-stat-index]')?.getAttribute('data-stat-index'))
    // 判定格（GREAT、OK、MEH、MISS）的底层：边宽 2u，边色 = 标题字色（同一个判定色，`ArgonScoreStatisticsGrid.cs:418-424`）。
    // #17 PR-B：判定格是数据带中栏的竖列（`.j-cols`）；其余判定（滑条 tick 等）是下面的小条，不是格子。
    const judgements = Array.from(card.querySelectorAll('.j-cols [data-testid^="results-breakdown-row-"]')).map((row) => {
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
      cardTop: card.getBoundingClientRect().top,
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
  // #17 PR-B：评级牌（高 104 个设计稿像素 = 117u）在总分左边、不压总分；判决块整个在数据带上面。
  expect(r.plateHeight, '评级牌真的画出来了').toBeGreaterThan(50 * r.u)
  expect(r.plateRight, '评级牌在总分左边，不压总分').toBeLessThanOrEqual(r.scoreLeft)
  expect(r.heroBottom, '判决块不压进数据带').toBeLessThanOrEqual(r.cardTop)

  expect(errors).toEqual([])
})

test('17q 统计开着：底栏「返回选歌」一下退出；Esc 仍先收统计；「收起」按钮收统计并把焦点交回成绩卡；长标题放得下', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await installTrackTimeCapture(page)

  // 第一轮：统计开着点底栏「返回选歌」，一下就回选歌页（方案 1.8）。放在最前面，前面没有别的断言能先把它挡住。
  await openResultsOnSpinnerMap(page, true)
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-card')).toHaveAttribute('aria-expanded', 'true')
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('results')).toHaveCount(0)

  // 第二轮：同一张谱面再放一遍。
  await openResultsOnSpinnerMap(page, false)
  const card = page.getByTestId('results-card')
  const collapse = page.getByTestId('results-statistics-collapse')

  // 标题小牌（方案 1.6）：转盘奖励（spinner bonus）在两个窗口尺寸下都放得下、两侧留有内边距；窗口改尺寸后重新量，仍放得下。
  const spinnerPill = page.locator('[data-testid="results-card"] .stat-header', { hasText: /spinner bonus|转盘奖励/i }) // 小条名走 i18n（zh 是「转盘奖励」，en 是 Spinner bonus）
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

  // Esc：官方行为不变，先收统计、结算页还在（`ResultsScreen.cs:425-434`）。
  await card.click()
  await expect(card).toHaveAttribute('aria-expanded', 'true')
  await expect(collapse).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(card).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('results')).toBeVisible()

  // 「收起」按钮：只收统计，结算页还在，焦点回到成绩卡而不是丢到 body。
  await card.click()
  await expect(card).toHaveAttribute('aria-expanded', 'true')
  await collapse.focus()
  await collapse.click()
  await expect(card).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('results')).toBeVisible()
  await expect(card).toBeFocused()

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

test('17a 通关进结算页：游玩音轨接着放，评级光晕读它的时间；点「返回选歌」当场停', async ({ page }) => {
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
  await expect(page.getByTestId('results'), '光晕的节拍来自真实音轨的节拍').toHaveClass(/beat-live/)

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
