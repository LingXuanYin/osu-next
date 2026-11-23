// 323：结算页统计图的高度对齐官方。直方图（osu、taiko、mania）与 osu 的热力图，高度 = 官方的 `Height = 250`（pinned-b11b274d）：
//   osu `OsuRuleset.cs:344`（Timing Distribution）、`:349`（Accuracy Heatmap）；taiko `TaikoRuleset.cs:272`；mania `ManiaRuleset.cs:417`。
// 单位是结算页所在的屏幕层 `--u`（46c 裁定）。热力图是正方形，边长 = min(内容宽, 250u)，与官方 `AccuracyHeatmap` 的 `FillMode.Fit`（`AccuracyHeatmap.cs:70`）一致。
// 谱面是自造的短谱（圆 / 咚 / 四键，纯 ASCII），靠选歌页 Ctrl+Enter 的 autoplay 打满、不按键，统计面板里有命中事件可画。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'

/** 官方图高 `Height = 250`，单位是 `--u`。 */
const OFFICIAL_CHART_HEIGHT_U = 250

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

/** 展开统计面板，并等成绩卡、面板与 `main` 的入场 / 展开动画走完（入场中的 `main` 带 scale，会把量到的高度缩小）。 */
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

interface ChartGeometry {
  /** 当前屏幕层单位（`:root` 的 `--u`，写入值是 `<数>px`，parseFloat 得到单位数）。 */
  u: number
  histogram: number | null
  heatmap: { width: number; height: number } | null
}

async function chartGeometry(page: Page): Promise<ChartGeometry> {
  return page.evaluate(() => {
    const hist = document.querySelector<HTMLElement>('[data-testid="results-histogram"]')
    const heat = document.querySelector<HTMLElement>('[data-testid="results-heatmap"]')
    const h = hist?.getBoundingClientRect() ?? null
    const k = heat?.getBoundingClientRect() ?? null
    return {
      u: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')),
      histogram: h ? h.height : null,
      heatmap: k ? { width: k.width, height: k.height } : null,
    }
  })
}

function expectOfficialChartHeight(actualPx: number | null, u: number, what: string): void {
  expect(actualPx, `${what} 应当渲染出来（有命中事件）`).not.toBeNull()
  const wantPx = OFFICIAL_CHART_HEIGHT_U * u
  expect(Math.abs(actualPx! - wantPx), `${what}：应为官方 250u = ${wantPx.toFixed(2)}px（u = ${u.toFixed(5)}），实际 ${actualPx}px`).toBeLessThanOrEqual(0.5)
}

async function expectChartsAtOfficialHeight(page: Page, mode: Mode): Promise<void> {
  const g = await chartGeometry(page)
  expectOfficialChartHeight(g.histogram, g.u, `直方图（${mode}，Timing Distribution）`)
  if (mode === 'osu') {
    expectOfficialChartHeight(g.heatmap?.height ?? null, g.u, '热力图（osu，Accuracy Heatmap，OsuRuleset.cs:349）')
    expect(g.heatmap, '热力图应当渲染出来').not.toBeNull()
    expect(Math.abs(g.heatmap!.width - g.heatmap!.height), `热力图应保持正方形（宽 ${g.heatmap!.width}px，高 ${g.heatmap!.height}px）`).toBeLessThanOrEqual(0.5)
  }
}

interface PanelLayout {
  /** 结算页整页的横向溢出（scrollWidth - clientWidth，≤ 0 即不溢出）。 */
  pageOverflowX: number
  /** 统计面板自己的横向溢出。 */
  panelOverflowX: number
  /** 统计面板的纵向溢出；> 0 说明内容超出了面板，滚动确实被测到。 */
  panelOverflowY: number
  /** 统计表格的底边到面板可视区底边的距离；≥ 0 即表格在可视区内。 */
  tableInside: number | null
}

async function panelLayout(page: Page, scrollToBottom: boolean): Promise<PanelLayout> {
  return page.evaluate((toBottom: boolean) => {
    const doc = document.documentElement
    const panel = document.querySelector<HTMLElement>('[data-testid="results-statistics"]')!
    if (toBottom) panel.scrollTop = panel.scrollHeight
    const table = panel.querySelector<HTMLElement>('[data-testid="results-statistics-table"]')
    const p = panel.getBoundingClientRect()
    const t = table?.getBoundingClientRect() ?? null
    return {
      pageOverflowX: doc.scrollWidth - doc.clientWidth,
      panelOverflowX: panel.scrollWidth - panel.clientWidth,
      panelOverflowY: panel.scrollHeight - panel.clientHeight,
      tableInside: t ? p.bottom - t.bottom : null,
    }
  }, scrollToBottom)
}

test('osu（自动打）：1280×720 与 1920×1080 下直方图、热力图高 = 250u 且热力图为正方形；1280×720 统计面板内容超出时可滚到底；360×640 不溢出', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await autoplayToResults(page, 'osu', 323001)
  await openStatistics(page)

  await expectChartsAtOfficialHeight(page, 'osu')
  let L = await panelLayout(page, false)
  expect(L.panelOverflowY, '1280×720 下面板内容应当超出（否则滚动没有被测到）').toBeGreaterThan(0)
  L = await panelLayout(page, true)
  expect(L.tableInside, '1280×720 滚到底后统计表格应在面板可视区内').toBeGreaterThanOrEqual(0)

  await page.setViewportSize({ width: 1920, height: 1080 })
  await nextFrames(page)
  await expectChartsAtOfficialHeight(page, 'osu')

  await page.setViewportSize({ width: 360, height: 640 })
  await nextFrames(page)
  L = await panelLayout(page, true)
  expect(L.pageOverflowX, '360×640 结算页不横向溢出').toBeLessThanOrEqual(0)
  expect(L.panelOverflowX, '360×640 统计面板不横向溢出').toBeLessThanOrEqual(0)
  expect(L.tableInside, '360×640 滚到底后统计表格应在面板可视区内').toBeGreaterThanOrEqual(0)
  expect(errors).toEqual([])
})

test('taiko（自动打）：直方图高 = 250u（1280×720 与 1920×1080）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await autoplayToResults(page, 'taiko', 323002)
  await openStatistics(page)
  await expectChartsAtOfficialHeight(page, 'taiko')

  await page.setViewportSize({ width: 1920, height: 1080 })
  await nextFrames(page)
  await expectChartsAtOfficialHeight(page, 'taiko')
  expect(errors).toEqual([])
})

test('mania（自动打）：直方图高 = 250u（1280×720 与 1920×1080）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await autoplayToResults(page, 'mania', 323003)
  await openStatistics(page)
  await expectChartsAtOfficialHeight(page, 'mania')

  await page.setViewportSize({ width: 1920, height: 1080 })
  await nextFrames(page)
  await expectChartsAtOfficialHeight(page, 'mania')
  expect(errors).toEqual([])
})
