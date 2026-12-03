// 5 号票（原仓内工单 336）：结算页统计图补齐官方的细节。三处，每处的官方出处（pinned-b11b274d）：
//   · 直方图轴行：`HitEventTimingDistributionGraph.cs:140-156`（轴行高 `StatisticItem.FONT_SIZE` = 13，`StatisticItem.cs:18`）、`:162-204`（标签）；
//   · 热力图底盘：`osu.Game.Rulesets.Osu/Statistics/AccuracyHeatmap.cs:65-171`（深色内圆 + 白描边、±45° 辅线、Overshoot / Undershoot）。
//   · 统计项目的分层：`StatisticItemContainer.cs`（外 Padding 5、内 Padding 2，标题与内容同层）。
// 10a2：尺寸与分层的数值跟官方 `latest-20261126`（commit 49ebb6e，ppy/osu PR 38643）改成新的，**不是回归**，原 pinned-b11b274d 的旧值在括号里：
//   · 直方图高 150u（原 250），柱子区 137u（原 237）、轴行仍是 13u（`OsuRuleset.cs:370`、`HitEventTimingDistributionGraph.cs:154`）；
//   · 热力图边长 191u = 150 + 15 + 13 × 2（原 250，`OsuRuleset.cs:382`），底盘里的线宽 2、文字 12、箭头臂 10 是官方的绝对数，所以以下读数的坐标按 191 边长算；
//   · 项目分层：内层 Padding 2、内容 Padding 15 / 上 40，所以内容顶离卡片顶 42u（原 50u）；标题是卡片的直接子项，Margin Top 8 / Horizontal 12，所以标题块顶离卡片顶 8u（原 10u）
//     （`StatisticItemContainer.cs:54`、`:61`、`:95-103`）。
// 单位是结算页所在的屏幕层 `--u`。谱面沿用 323 的自造短谱，靠选歌页 Ctrl+Enter 的 autoplay 打满；
// 真实演奏的偏差分布与 × 脱靶点由视觉循环看（`tests/helpers` 里没有能稳定造出脱靶区命中的夹具：圈内点击最大归一化距离恰为 1，落不到 0.8 的内圆之外）。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'
import { decodePng } from './helpers/pngTools'
import { playCirclesPreciselyUntilTimedIn, type PreciseActionTarget } from './helpers/gameplayReady'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HEATMAP_GRID_SIZE, isHeatmapCellInHitZone } from '../src/screens/resultsHeatmap.ts'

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
  labels: { text: string; centreX: number; opacity: number; colour: string }[]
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
        return { text: el.textContent ?? '', centreX: r.left + r.width / 2, opacity: parseFloat(getComputedStyle(el).opacity), colour: getComputedStyle(el).color }
      }),
    }
  })
}

async function expectAxis(page: Page, mode: Mode): Promise<void> {
  const g = await readAxis(page)
  const u = g.u
  // 轴行高 13u（`:154`），柱子区 = 150 − 13 = 137u，整个图是 150u（323；10a2 起，旧钉点 237 / 250）。
  expect(Math.abs(g.axisHeight - 13 * u), `${mode}：轴行应为 13u = ${(13 * u).toFixed(2)}px，实际 ${g.axisHeight}px`).toBeLessThanOrEqual(0.5)
  expect(Math.abs(g.barsHeight - 137 * u), `${mode}：柱子区应为 137u = ${(137 * u).toFixed(2)}px，实际 ${g.barsHeight}px`).toBeLessThanOrEqual(0.5)
  expect(Math.abs(g.histogramHeight - 150 * u), `${mode}：整个图应为 150u，实际 ${g.histogramHeight}px`).toBeLessThanOrEqual(0.5)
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
  // b94ee4d（ppy/osu PR 39073，`HitEventTimingDistributionGraph.cs:174`）：正中的「0」是粉色（`Color4.Pink` = 255, 192, 203），其余标签不是。
  expect(g.labels[0]!.colour, `${mode}：「0」标签应为 Pink`).toBe('rgb(255, 192, 203)')
  for (const l of g.labels.slice(1)) expect(l.colour, `${mode}：${l.text} 不该染粉`).not.toBe('rgb(255, 192, 203)')
}

/** b94ee4d（`HitEventTimingDistributionGraph.cs:275-298`）：正中那根柱子上下各一个粉色小圆头，高 4u，宽 = 柱宽；上一个底边在柱列顶上 1u，下一个从柱列底往下。 */
async function expectCentreMarks(page: Page, mode: Mode): Promise<void> {
  const g = await page.evaluate(() => {
    const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u'))
    const bars = document.querySelector<HTMLElement>('[data-testid="results-histogram"] .histogram-bars')!
    const all = Array.from(bars.querySelectorAll<HTMLElement>('.histogram-bar'))
    const centre = bars.querySelector<HTMLElement>('.histogram-bar-centre')!
    const b = centre.getBoundingClientRect()
    const mark = (pseudo: string) => {
      const cs = getComputedStyle(centre, pseudo)
      return { height: parseFloat(cs.height), width: parseFloat(cs.width), background: cs.backgroundColor, content: cs.content, top: parseFloat(cs.top), bottom: parseFloat(cs.bottom) }
    }
    return {
      u,
      centreIndex: all.indexOf(centre),
      centreBox: { top: b.top, bottom: b.bottom, width: b.width },
      before: mark('::before'),
      after: mark('::after'),
      centreCount: bars.querySelectorAll('.histogram-bar-centre').length,
    }
  })
  expect(g.centreCount, `${mode}：只有一根正中柱`).toBe(1)
  expect(g.centreIndex, `${mode}：正中柱是第 51 根（下标 50）`).toBe(50)
  for (const [name, m] of [['上', g.before], ['下', g.after]] as const) {
    expect(m.content, `${mode}：${name}圆头应存在`).not.toBe('none')
    expect(m.background, `${mode}：${name}圆头应为 Pink`).toBe('rgb(255, 192, 203)')
    expect(Math.abs(m.height - 4 * g.u), `${mode}：${name}圆头高应为 4u`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(m.width - g.centreBox.width), `${mode}：${name}圆头宽应等于柱宽`).toBeLessThanOrEqual(0.5)
  }
  // 上圆头的底边在柱列顶之上 1u：`bottom` 取到的是离包含块底的距离 = 柱高 + 1u。
  expect(Math.abs(g.before.bottom - (g.centreBox.bottom - g.centreBox.top + 1 * g.u)), `${mode}：上圆头底边应在柱列顶上 1u`).toBeLessThanOrEqual(0.5)
  // 下圆头从柱列底起：`top` = 柱高。
  expect(Math.abs(g.after.top - (g.centreBox.bottom - g.centreBox.top)), `${mode}：下圆头应从柱列底起`).toBeLessThanOrEqual(0.5)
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
        const card = el.querySelector<HTMLElement>('.stat-card')!
        const box = card.getBoundingClientRect()
        // 图表项（直方图、热力图）量图本身；其余项（数值表、提示）量内容层顶加它的上内距。
        const chart = el.querySelector<HTMLElement>('[data-testid="results-histogram"], [data-testid="results-heatmap"]')
        const contentTop = content.getBoundingClientRect().top + parseFloat(getComputedStyle(content).paddingTop)
        return {
          testid: el.dataset.testid ?? '',
          graphTop: (chart ? chart.getBoundingClientRect().top : contentTop) - box.top,
          headerTop: header.getBoundingClientRect().top - box.top,
          headerLeft: header.getBoundingClientRect().left - box.left,
          headerWidth: header.getBoundingClientRect().width,
          titleWidth: title.getBoundingClientRect().width,
          boxWidth: box.width,
        }
      }),
    }
  })
  expect(g.items.length).toBeGreaterThan(0)
  for (const it of g.items) {
    // 10a2（官方 `latest-20261126`，commit 49ebb6e，不是回归）：内层 Padding 2 + 内容 Top 40 = 42u（`StatisticItemContainer.cs:54`、`:61`；旧钉点 5 + 45 = 50u）。
    // 官方外层 Padding 5 在本仓也是 `.stat-item` 的内距，这里量它里面的 `.stat-card`。标题与内容同层，不把内容往下推（旧版 101u）。
    expect(Math.abs(it.graphTop - 42 * g.u), `${it.testid}：内容顶应离卡片顶 42u = ${(42 * g.u).toFixed(2)}px，实际 ${it.graphTop}px`).toBeLessThanOrEqual(0.5)
    // 标题是卡片的直接子项，Margin Top 8、Horizontal 12（`StatisticItemContainer.cs:95-103`；旧钉点内层 Padding 5 + Margin Top 5 = 10u）。
    expect(Math.abs(it.headerTop - 8 * g.u), `${it.testid}：标题块顶应离卡片顶 8u`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(it.headerLeft - 12 * g.u), `${it.testid}：标题块左缘应离卡片左缘 12u`).toBeLessThanOrEqual(0.5)
    // 下划线宽 = 标题文字宽（`:58`，`RelativeSizeAxes = X` 在 `AutoSizeAxes = Both` 的容器里），不铺满项目。
    expect(Math.abs(it.headerWidth - it.titleWidth), `${it.testid}：标题块宽应等于文字宽`).toBeLessThanOrEqual(0.5)
    expect(it.headerWidth).toBeLessThan(it.boxWidth / 2)
  }
}

/**
 * 10a2（官方 `latest-20261126`，commit 49ebb6e，不是回归）：面板内距、单列表的几何、卡片圆角。没照官方值时这些读数会变，用例变红。
 *  · 面板内距：左右都是 `SIDE_PADDING` = 20（#17 PR-B：V8 版式的成绩卡是底部数据带，不再占左列，统计面板不用再让；官方 V1 的左内距是 `EXPANDED_WIDTH + SIDE_PADDING × 2` = 400，`StatisticsPanel.cs:69-74`，V1 的卡在左边），上下没有；
 *  · 单列表：直方图下面间隔 15（`OsuRuleset.cs:364`）、名字与读数 13（`SimpleStatisticItem.cs:56-67`）、名字左对齐、读数右对齐、两行上下排（`SimpleStatisticTable(1, ...)`）；
 *  · 卡片圆角 20、指数 2.5（`StatisticItemContainer.cs:38-39`）：浏览器支持 `corner-shape` 时是半径 20 的超椭圆，否则是对角线等效的 16.5 的圆弧（见 `StatisticItem.svelte`）。
 */
async function expectPanelGeometry(page: Page, mode: Mode): Promise<void> {
  const g = await page.evaluate(() => {
    const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u'))
    const panel = document.querySelector<HTMLElement>('[data-testid="results-statistics"]')!
    const pcs = getComputedStyle(panel)
    const hist = document.querySelector<HTMLElement>('[data-testid="results-histogram"]')!
    const table = document.querySelector<HTMLElement>('.timing-numbers')!
    const items = Array.from(table.querySelectorAll<HTMLElement>('.timing-item'))
    const rows = items.map((it) => {
      const r = it.getBoundingClientRect()
      const title = it.querySelector<HTMLElement>('.timing-title')!
      const value = it.querySelector<HTMLElement>('.timing-value')!
      return {
        top: r.top,
        left: r.left,
        right: r.right,
        titleLeft: title.getBoundingClientRect().left,
        valueRight: value.getBoundingClientRect().right,
        titleFont: parseFloat(getComputedStyle(title).fontSize),
        valueFont: parseFloat(getComputedStyle(value).fontSize),
        valueWeight: getComputedStyle(value).fontWeight,
        valueTop: value.getBoundingClientRect().top,
        titleTop: title.getBoundingClientRect().top,
      }
    })
    const card = document.querySelector<HTMLElement>('[data-testid="results-timing-stats"] .stat-card')!
    const ccs = getComputedStyle(card)
    return {
      u,
      pad: { left: parseFloat(pcs.paddingLeft), right: parseFloat(pcs.paddingRight), top: parseFloat(pcs.paddingTop), bottom: parseFloat(pcs.paddingBottom) },
      overflowY: pcs.overflowY,
      gapAboveTable: table.getBoundingClientRect().top - hist.getBoundingClientRect().bottom,
      rows,
      radius: parseFloat(ccs.borderTopLeftRadius),
      cornerShape: ccs.getPropertyValue('corner-shape'),
      cornerSupported: CSS.supports('corner-shape', 'superellipse(1.32)'),
    }
  })
  const u = g.u
  expect(Math.abs(g.pad.left - 20 * u), `${mode}：面板左内距应为 20u = ${(20 * u).toFixed(2)}px，实际 ${g.pad.left}px`).toBeLessThanOrEqual(0.5)
  expect(Math.abs(g.pad.right - 20 * u), `${mode}：面板右内距应为 20u，实际 ${g.pad.right}px`).toBeLessThanOrEqual(0.5)
  expect(g.pad.top, `${mode}：面板没有上内距`).toBe(0)
  expect(g.pad.bottom, `${mode}：面板没有下内距`).toBe(0)
  expect(g.overflowY, `${mode}：面板没有自己的滚动容器`).toBe('visible')

  expect(Math.abs(g.gapAboveTable - 15 * u), `${mode}：直方图与表之间应隔 15u = ${(15 * u).toFixed(2)}px，实际 ${g.gapAboveTable}px`).toBeLessThanOrEqual(0.5)
  expect(g.rows.length, `${mode}：单列表两行（平均偏差、UR）`).toBe(2)
  expect(g.rows[1]!.top, `${mode}：两行上下排`).toBeGreaterThan(g.rows[0]!.top + 13 * u)
  for (const r of g.rows) {
    expect(r.titleFont, `${mode}：名字字号 13u`).toBeCloseTo(13 * u, 1)
    expect(r.valueFont, `${mode}：读数字号 13u`).toBeCloseTo(13 * u, 1)
    expect(Number(r.valueWeight), `${mode}：读数粗体`).toBeGreaterThanOrEqual(700)
    expect(Math.abs(r.titleLeft - r.left), `${mode}：名字左对齐`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(r.valueRight - r.right), `${mode}：读数右对齐`).toBeLessThanOrEqual(0.5)
  }

  const wantRadius = g.cornerSupported ? 20 : 16.5
  expect(Math.abs(g.radius - wantRadius * u), `${mode}：卡片圆角应为 ${wantRadius}u = ${(wantRadius * u).toFixed(2)}px，实际 ${g.radius}px`).toBeLessThanOrEqual(0.5)
  if (g.cornerSupported) expect(g.cornerShape, `${mode}：支持 corner-shape 时应画超椭圆`).toContain('superellipse')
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
  expect(Math.abs(g.box.width - BOX * g.u), `热力图边长应为 ${BOX}u，实际 ${g.box.width}px`).toBeLessThanOrEqual(0.5)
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
  // 容差 0.9u 小于内边距 2u 的一半：没有内边距（偏 2u）会超差。
  expect(g.overFont).toBe(12)
  expect(g.over.text).toBe('Overshoot')
  expect(g.under.text).toBe('Undershoot')
  const dd = HALF * Math.SQRT1_2
  const tol = 0.9 * g.u
  console.log(
    `RESID(u) over.left ${(g.over.left - (g.box.left + (CENTRE + dd + 2) * s)) / g.u} over.bottom ${(g.over.bottom - (g.box.top + (CENTRE - dd - 2) * s)) / g.u} under.right ${(g.under.right - (g.box.left + (CENTRE - dd - 2) * s)) / g.u} under.top ${(g.under.top - (g.box.top + (CENTRE + dd + 2) * s)) / g.u}`,
  )
  expect(Math.abs(g.over.left - (g.box.left + (CENTRE + dd + 2) * s)), 'Overshoot 左缘').toBeLessThanOrEqual(tol)
  expect(Math.abs(g.over.bottom - (g.box.top + (CENTRE - dd - 2) * s)), 'Overshoot 下缘').toBeLessThanOrEqual(tol)
  expect(Math.abs(g.under.right - (g.box.left + (CENTRE - dd - 2) * s)), 'Undershoot 右缘').toBeLessThanOrEqual(tol)
  expect(Math.abs(g.under.top - (g.box.top + (CENTRE + dd + 2) * s)), 'Undershoot 上缘').toBeLessThanOrEqual(tol)
}

test('osu（自动打）：直方图有轴行与粉色中线、热力图有官方底盘、项目内容顶在 42u（1280×720 与 1920×1080）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await autoplayToResults(page, 'osu', 5001)
  await openStatistics(page)
  await expectAxis(page, 'osu')
  await expectCentreMarks(page, 'osu')
  await expectPanelGeometry(page, 'osu')
  await expectHeatmapBase(page)
  await expectItemLayering(page)

  await page.setViewportSize({ width: 1920, height: 1080 })
  await nextFrames(page)
  await expectAxis(page, 'osu')
  await expectCentreMarks(page, 'osu')
  await expectPanelGeometry(page, 'osu')
  await expectHeatmapBase(page)
  await expectItemLayering(page)
  expect(errors).toEqual([])
})

test('mania（自动打）：直方图有轴行与粉色中线，项目内容顶在 42u（1280×720 与 1920×1080）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await autoplayToResults(page, 'mania', 5002)
  await openStatistics(page)
  await expectAxis(page, 'mania')
  await expectCentreMarks(page, 'mania')
  await expectPanelGeometry(page, 'mania')
  await expectItemLayering(page)

  await page.setViewportSize({ width: 1920, height: 1080 })
  await nextFrames(page)
  await expectAxis(page, 'mania')
  await expectCentreMarks(page, 'mania')
  await expectPanelGeometry(page, 'mania')
  await expectItemLayering(page)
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
  await openStatistics(page)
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
    // 取正中那一个像素（不取邻域最大值：× 常压在白描边上，邻域里的白会盖过它）。
    const px = at((m.centre.x - reading.box.left) / unitPx, (m.centre.y - reading.box.top) / unitPx).centre
    expect(px[0], `${where} 像素 ${px.join(',')}`).toBeGreaterThanOrEqual(150)
    expect(px[2], `${where} 像素 ${px.join(',')}`).toBeLessThanOrEqual(130)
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
  await openStatistics(page)
  const scroll = await page.getByTestId('results-scroll').evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }))
  expect(scroll.scrollHeight, '统计展开后结算页的滚动区没有溢出（issue 的情形）').toBeLessThanOrEqual(scroll.clientHeight)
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

  // 展开的统计面板（热力图正中）与成绩面板：纯滚轮，浮层不出现、音量不变（等过浮层的 100 ms 淡入再读）。
  for (const testId of ['results-heatmap', 'results-card']) {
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
