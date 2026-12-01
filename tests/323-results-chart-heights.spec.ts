// 323：结算页统计图的高度对齐官方。
// 10a2：数值跟官方 `latest-20261126`（commit 49ebb6e，ppy/osu PR 38643）改成新的，不是回归：直方图 `Height = 150`（原 pinned-b11b274d 的 250），
//   osu `OsuRuleset.cs:370`、taiko `TaikoRuleset.cs:297`、mania `ManiaRuleset.cs:439`；osu 热力图 `Height = 150 + 15 + StatisticItem.FONT_SIZE * 2` = 191
//   （`OsuRuleset.cs:382`，原 250）。宽度：osu 的判定分布与热力图都是半宽（`fullWidth: false`，`OsuRuleset.cs:378`、`:383`），taiko / mania 的判定分布整宽（缺省 `fullWidth = true`）。
// 单位是结算页所在的屏幕层 `--u`（46c 裁定）。
// 5 号票：官方这 150 里含底部一行 13 的轴标签（`HitEventTimingDistributionGraph.cs:154`），`results-histogram` 量的是含轴行的整体，仍是 150u；
// 柱子区 137u 与轴行 13u 在 `5-results-chart-details.spec.ts` 里量。
// 谱面是自造的短谱（圆 / 咚 / 四键，纯 ASCII），靠选歌页 Ctrl+Enter 的 autoplay 打满、不按键，统计面板里有命中事件可画。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'

/** 官方直方图高 `Height = 150`（`latest-20261126`，commit 49ebb6e；旧钉点 250），单位是 `--u`。 */
const OFFICIAL_HISTOGRAM_HEIGHT_U = 150
/** 官方热力图高 `150 + 15 + FONT_SIZE * 2`（`OsuRuleset.cs:382`；旧钉点 250）。 */
const OFFICIAL_HEATMAP_HEIGHT_U = 150 + 15 + 13 * 2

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
  /** 统计面板里每一项卡片的宽（`.stat-card`，不含外层 5 的内距）与面板内容宽（`.stat-items`）。 */
  cards: { testid: string; width: number; left: number; top: number }[]
  itemsWidth: number
}

async function chartGeometry(page: Page): Promise<ChartGeometry> {
  return page.evaluate(() => {
    const hist = document.querySelector<HTMLElement>('[data-testid="results-histogram"]')
    const heat = document.querySelector<HTMLElement>('[data-testid="results-heatmap"]')
    const h = hist?.getBoundingClientRect() ?? null
    const k = heat?.getBoundingClientRect() ?? null
    const items = document.querySelector<HTMLElement>('[data-testid="results-statistics"] .stat-items')!
    return {
      u: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')),
      histogram: h ? h.height : null,
      heatmap: k ? { width: k.width, height: k.height } : null,
      cards: Array.from(items.querySelectorAll<HTMLElement>('.stat-item')).map((el) => {
        const r = el.getBoundingClientRect()
        return { testid: el.dataset.testid ?? '', width: r.width, left: r.left, top: r.top }
      }),
      itemsWidth: items.getBoundingClientRect().width,
    }
  })
}

function expectOfficialChartHeight(actualPx: number | null, u: number, what: string, wantU: number): void {
  expect(actualPx, `${what} 应当渲染出来（有命中事件）`).not.toBeNull()
  const wantPx = wantU * u
  expect(Math.abs(actualPx! - wantPx), `${what}：应为官方 ${wantU}u = ${wantPx.toFixed(2)}px（u = ${u.toFixed(5)}），实际 ${actualPx}px`).toBeLessThanOrEqual(0.5)
}

async function expectChartsAtOfficialHeight(page: Page, mode: Mode): Promise<void> {
  const g = await chartGeometry(page)
  expectOfficialChartHeight(g.histogram, g.u, `直方图（${mode}，Timing Distribution，150）`, OFFICIAL_HISTOGRAM_HEIGHT_U)
  if (mode === 'osu') {
    expectOfficialChartHeight(g.heatmap?.height ?? null, g.u, '热力图（osu，Accuracy Heatmap，OsuRuleset.cs:382）', OFFICIAL_HEATMAP_HEIGHT_U)
    expect(g.heatmap, '热力图应当渲染出来').not.toBeNull()
    expect(Math.abs(g.heatmap!.width - g.heatmap!.height), `热力图应保持正方形（宽 ${g.heatmap!.width}px，高 ${g.heatmap!.height}px）`).toBeLessThanOrEqual(0.5)
  }
  // 卡宽（`StatisticItemContainer.cs:31`）：osu 的判定分布与热力图都是 0.5（`fullWidth: false`），并排在同一行；taiko / mania 的判定分布是 1（缺省整宽）。
  // `.stat-item` 的宽包含外层 Padding 5，所以按面板内容宽的比例量。
  const want = mode === 'osu' ? ['results-timing-stats', 'results-heatmap-panel'] : ['results-timing-stats']
  expect(g.cards.map((c) => c.testid), `${mode}：统计面板里的项目`).toEqual(want)
  const ratio = mode === 'osu' ? 0.5 : 1
  for (const c of g.cards) expect(Math.abs(c.width - g.itemsWidth * ratio), `${mode} ${c.testid}：宽应为面板内容宽的 ${ratio}（${(g.itemsWidth * ratio).toFixed(2)}px），实际 ${c.width}px`).toBeLessThanOrEqual(0.5)
  if (mode === 'osu') expect(Math.abs(g.cards[0]!.top - g.cards[1]!.top), 'osu：判定分布与热力图在同一行（顶对齐）').toBeLessThanOrEqual(0.5)
}

test('taiko（自动打）：直方图高 = 150u、卡片整宽（1280×720 与 1920×1080）', async ({ page }) => {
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

test('mania（自动打）：直方图高 = 150u、卡片整宽（1280×720 与 1920×1080）', async ({ page }) => {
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

// 10a2：osu 的判定分布与热力图都是半宽卡（官方 `latest-20261126` `OsuRuleset.cs:378`、`:383` 的 `fullWidth: false`），并排一行；热力图高 191u。
test('osu（自动打）：直方图高 = 150u、热力图高 = 191u，两张半宽卡并排（1280×720 与 1920×1080）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await autoplayToResults(page, 'osu', 323001)
  await openStatistics(page)
  await expectChartsAtOfficialHeight(page, 'osu')

  await page.setViewportSize({ width: 1920, height: 1080 })
  await nextFrames(page)
  await expectChartsAtOfficialHeight(page, 'osu')
  expect(errors).toEqual([])
})
