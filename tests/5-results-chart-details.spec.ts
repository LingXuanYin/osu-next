// 5 号票（原仓内工单 336）：结算页统计图补齐官方的细节。三处，每处的官方出处（pinned-b11b274d）：
//   · 直方图轴行：`HitEventTimingDistributionGraph.cs:140-156`（轴行高 `StatisticItem.FONT_SIZE` = 13，`StatisticItem.cs:18`）、`:162-204`（标签）；
//     所以 250u 的图里柱子区是 237u。
//   · 热力图底盘：`osu.Game.Rulesets.Osu/Statistics/AccuracyHeatmap.cs:65-171`（深色内圆 + 白描边、±45° 辅线、Overshoot / Undershoot）。
//   · 统计项目的分层：`StatisticItemContainer.cs:28`、`:50-62`（外 Padding 5、内 Padding 5，标题与内容同层，内容 `Top = 45`）。
// 单位是结算页所在的屏幕层 `--u`。谱面沿用 323 的自造短谱，靠选歌页 Ctrl+Enter 的 autoplay 打满；
// 真实演奏的偏差分布与 × 脱靶点由视觉循环看（`tests/helpers` 里没有能稳定造出脱靶区命中的夹具：圈内点击最大归一化距离恰为 1，落不到 0.8 的内圆之外）。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'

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

async function openStatistics(page: Page): Promise<void> {
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await page.evaluate(async () => {
    const els = [document.querySelector('main'), document.querySelector('[data-testid="results-card"]'), document.querySelector('[data-testid="results-statistics"]')]
    const done = Promise.all(els.flatMap((el) => (el instanceof HTMLElement ? el.getAnimations().map((a) => a.finished.catch(() => undefined)) : [])))
    await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 3000))])
  })
  await nextFrames(page)
}

interface AxisReading {
  u: number
  axisHeight: number
  axisLeft: number
  axisWidth: number
  barsHeight: number
  histogramHeight: number
  histogramPaddingLeft: number
  histogramLeft: number
  labels: { text: string; centreX: number; opacity: number }[]
}

async function readAxis(page: Page): Promise<AxisReading> {
  return page.evaluate((): AxisReading => {
    const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u'))
    const hist = document.querySelector<HTMLElement>('[data-testid="results-histogram"]')!
    const axis = document.querySelector<HTMLElement>('[data-testid="results-histogram-axis"]')!
    const bars = hist.querySelector<HTMLElement>('.histogram-bars')!
    const a = axis.getBoundingClientRect()
    return {
      u,
      axisHeight: a.height,
      axisLeft: a.left,
      axisWidth: a.width,
      barsHeight: bars.getBoundingClientRect().height,
      histogramHeight: hist.getBoundingClientRect().height,
      histogramPaddingLeft: parseFloat(getComputedStyle(hist).paddingLeft),
      histogramLeft: hist.getBoundingClientRect().left,
      labels: Array.from(axis.querySelectorAll<HTMLElement>('.histogram-axis-label')).map((el) => {
        const r = el.getBoundingClientRect()
        return { text: el.textContent ?? '', centreX: r.left + r.width / 2, opacity: parseFloat(getComputedStyle(el).opacity) }
      }),
    }
  })
}

async function expectAxis(page: Page, mode: Mode): Promise<void> {
  const g = await readAxis(page)
  const u = g.u
  // 轴行高 13u（`:153`），柱子区 = 250 − 13 = 237u，整个图仍是 250u（323）。
  expect(Math.abs(g.axisHeight - 13 * u), `${mode}：轴行应为 13u = ${(13 * u).toFixed(2)}px，实际 ${g.axisHeight}px`).toBeLessThanOrEqual(0.5)
  expect(Math.abs(g.barsHeight - 237 * u), `${mode}：柱子区应为 237u = ${(237 * u).toFixed(2)}px，实际 ${g.barsHeight}px`).toBeLessThanOrEqual(0.5)
  expect(Math.abs(g.histogramHeight - 250 * u), `${mode}：整个图应为 250u，实际 ${g.histogramHeight}px`).toBeLessThanOrEqual(0.5)
  // 左右各 5 的内边距（`:133`）。
  expect(Math.abs(g.histogramPaddingLeft - 5 * u)).toBeLessThanOrEqual(0.5)

  // 自造短谱的最大偏差远小于 50 ms，binSize = 1 → 标签是 ±10…±50（`:164-166`、`:189`、`:200`）。
  expect(g.labels.map((l) => l.text)).toEqual(['0', '-10', '+10', '-20', '+20', '-30', '+30', '-40', '+40', '-50', '+50'])
  // 每个标签以自己的正中为锚点，落在轴宽的 0.5 ± 位置 / 2 处（`:187`、`:198`），alpha = 1 − 位置 × 0.8（`:180`）。
  for (let i = 1; i <= 5; i++) {
    const position = i / 5
    const minus = g.labels[2 * i - 1]!
    const plus = g.labels[2 * i]!
    expect(Math.abs(minus.centreX - (g.axisLeft + g.axisWidth * (0.5 - position / 2))), minus.text).toBeLessThanOrEqual(1)
    expect(Math.abs(plus.centreX - (g.axisLeft + g.axisWidth * (0.5 + position / 2))), plus.text).toBeLessThanOrEqual(1)
    expect(Math.abs(minus.opacity - (1 - position * 0.8)), minus.text).toBeLessThanOrEqual(0.01)
    expect(Math.abs(plus.opacity - (1 - position * 0.8)), plus.text).toBeLessThanOrEqual(0.01)
  }
  expect(Math.abs(g.labels[0]!.centreX - (g.axisLeft + g.axisWidth / 2))).toBeLessThanOrEqual(1)
}

async function expectItemLayering(page: Page): Promise<void> {
  const g = await page.evaluate(() => {
    const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u'))
    return {
      u,
      items: Array.from(document.querySelectorAll<HTMLElement>('.stat-item')).map((el) => {
        const content = el.querySelector<HTMLElement>('.stat-item-content')!
        const header = el.querySelector<HTMLElement>('.stat-item-header')!
        const title = el.querySelector<HTMLElement>('.stat-item-title')!
        const box = el.getBoundingClientRect()
        // 图表项（直方图、热力图）量图本身；其余项（数值表、提示）量内容层顶加它的上内距。
        const chart = el.querySelector<HTMLElement>('[data-testid="results-histogram"], [data-testid="results-heatmap"]')
        const contentTop = content.getBoundingClientRect().top + parseFloat(getComputedStyle(content).paddingTop)
        return {
          testid: el.dataset.testid ?? '',
          graphTop: (chart ? chart.getBoundingClientRect().top : contentTop) - box.top,
          headerTop: header.getBoundingClientRect().top - box.top,
          headerWidth: header.getBoundingClientRect().width,
          titleWidth: title.getBoundingClientRect().width,
          boxWidth: box.width,
        }
      }),
    }
  })
  expect(g.items.length).toBeGreaterThan(0)
  for (const it of g.items) {
    // 内层 Padding 5 + 内容 Top 45 = 50u（`StatisticItemContainer.cs:50`、`:60`）；官方外层 Padding 5 在本仓是 `.stat-item` 的 margin，
    // 所以从项目外沿算是 55u。标题与内容同层，不把内容往下推（旧版 101u）。
    expect(Math.abs(it.graphTop - 50 * g.u), `${it.testid}：内容顶应离项目框顶 50u = ${(50 * g.u).toFixed(2)}px，实际 ${it.graphTop}px`).toBeLessThanOrEqual(0.5)
    // 标题在内层 Padding 5 + Margin Top 5 = 10u 处（`StatisticItemHeader.cs:46`）。
    expect(Math.abs(it.headerTop - 10 * g.u), `${it.testid}：标题块顶应离项目框顶 10u`).toBeLessThanOrEqual(0.5)
    // 下划线宽 = 标题文字宽（`:58`，`RelativeSizeAxes = X` 在 `AutoSizeAxes = Both` 的容器里），不铺满项目。
    expect(Math.abs(it.headerWidth - it.titleWidth), `${it.testid}：标题块宽应等于文字宽`).toBeLessThanOrEqual(0.5)
    expect(it.headerWidth).toBeLessThan(it.boxWidth / 2)
  }
}

interface HeatmapReading {
  u: number
  box: { left: number; top: number; width: number; height: number }
  cellsGridBox: { left: number; top: number; width: number; height: number }
  disc: { cx: number; cy: number; r: number; stroke: string; strokeWidth: number }
  guideSlash: { x1: number; y1: number; x2: number; y2: number }
  guideBackslashOpacity: number
  slashOpacity: number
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
    const outline = heat.querySelector<SVGCircleElement>('[data-testid="results-heatmap-disc-outline"]')!
    const slash = heat.querySelector<SVGLineElement>('[data-testid="results-heatmap-guide-slash"]')!
    const back = heat.querySelector<SVGLineElement>('[data-testid="results-heatmap-guide-backslash"]')!
    const texts = Array.from(heat.querySelectorAll<SVGTextElement>('text'))
    const over = texts.find((t) => t.textContent === 'Overshoot')!
    const under = texts.find((t) => t.textContent === 'Undershoot')!
    const ob = over.getBoundingClientRect()
    const ub = under.getBoundingClientRect()
    return {
      u,
      box: rect(heat),
      cellsGridBox: rect(heat.querySelector('.heatmap-grid')!),
      disc: {
        cx: outline.cx.baseVal.value,
        cy: outline.cy.baseVal.value,
        r: outline.r.baseVal.value,
        stroke: outline.getAttribute('stroke') ?? '',
        strokeWidth: parseFloat(outline.getAttribute('stroke-width') ?? '0'),
      },
      guideSlash: { x1: slash.x1.baseVal.value, y1: slash.y1.baseVal.value, x2: slash.x2.baseVal.value, y2: slash.y2.baseVal.value },
      guideBackslashOpacity: parseFloat(back.getAttribute('opacity') ?? '1'),
      slashOpacity: parseFloat(slash.getAttribute('opacity') ?? '1'),
      over: { text: over.textContent ?? '', left: ob.left, bottom: ob.bottom },
      under: { text: under.textContent ?? '', right: ub.right, top: ub.top },
      overFont: parseFloat(getComputedStyle(over).fontSize),
    }
  })
}

async function expectHeatmapBase(page: Page): Promise<void> {
  const g = await readHeatmap(page)
  const s = g.box.width / 250 // 屏幕像素 / 官方 250 边长的一个单位
  expect(Math.abs(g.box.width - 250 * g.u), `热力图边长应为 250u，实际 ${g.box.width}px`).toBeLessThanOrEqual(0.5)
  expect(Math.abs(g.box.height - g.box.width)).toBeLessThanOrEqual(0.5)
  // 点阵铺满同一个正方形（`:172-180`）。
  expect(Math.abs(g.cellsGridBox.width - g.box.width)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(g.cellsGridBox.height - g.box.height)).toBeLessThanOrEqual(0.5)
  // 内圆：直径 = 0.8 × 250（`:83`）→ 白描边圆在 r = 100 − 1（描边 2 画在内圆里，`:85-86`）。
  expect(g.disc.cx).toBe(125)
  expect(g.disc.cy).toBe(125)
  expect(g.disc.r).toBe(99)
  expect(g.disc.strokeWidth).toBe(2)
  expect(g.disc.stroke.toLowerCase()).toBe('#fff')
  // 辅线：半长 124（`:96`、`:110`），反斜线 alpha 0.6、斜线 alpha 1（`:113`）。
  expect(Math.abs(g.guideSlash.y2 - g.guideSlash.y1)).toBe(2 * 123)
  expect(g.guideBackslashOpacity).toBe(0.6)
  expect(g.slashOpacity).toBe(1)
  // 文字 12（`:126`）、水平（`-rotation` 抵消容器转角）：Overshoot 的左下角在 (125 + 124·sin45 + 2, 125 − 124·cos45 − 2)，Undershoot 的右上角在 (125 − 124·sin45 − 2, 125 + 124·cos45 + 2)（`:128-143`）。
  expect(g.overFont).toBe(12)
  expect(g.over.text).toBe('Overshoot')
  expect(g.under.text).toBe('Undershoot')
  const d = 124 * Math.SQRT1_2
  const tol = 3 * g.u
  expect(Math.abs(g.over.left - (g.box.left + (125 + d + 2) * s)), 'Overshoot 左缘').toBeLessThanOrEqual(tol)
  expect(Math.abs(g.over.bottom - (g.box.top + (125 - d - 2) * s)), 'Overshoot 下缘').toBeLessThanOrEqual(tol)
  expect(Math.abs(g.under.right - (g.box.left + (125 - d - 2) * s)), 'Undershoot 右缘').toBeLessThanOrEqual(tol)
  expect(Math.abs(g.under.top - (g.box.top + (125 + d + 2) * s)), 'Undershoot 上缘').toBeLessThanOrEqual(tol)
}

test('osu（自动打）：直方图有轴行、热力图有官方底盘、项目内容顶在 50u（1280×720 与 1920×1080）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await autoplayToResults(page, 'osu', 5001)
  await openStatistics(page)
  await expectAxis(page, 'osu')
  await expectHeatmapBase(page)
  await expectItemLayering(page)

  await page.setViewportSize({ width: 1920, height: 1080 })
  await nextFrames(page)
  await expectAxis(page, 'osu')
  await expectHeatmapBase(page)
  await expectItemLayering(page)
  expect(errors).toEqual([])
})

test('mania（自动打）：直方图有轴行，项目内容顶在 50u（1280×720 与 1920×1080）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await autoplayToResults(page, 'mania', 5002)
  await openStatistics(page)
  await expectAxis(page, 'mania')
  await expectItemLayering(page)

  await page.setViewportSize({ width: 1920, height: 1080 })
  await nextFrames(page)
  await expectAxis(page, 'mania')
  await expectItemLayering(page)
  expect(errors).toEqual([])
})
