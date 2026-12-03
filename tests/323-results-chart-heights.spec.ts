// 323：结算页统计图的高度对齐官方。
// 2026-12-03（#17，所有者对预览的反馈）：「更多统计」抽屉与时序直方图拿掉，下半屏改成左「判定」、右「命中分析」两块分开的面板（`Results.svelte`）。
// 原先量的东西随之不存在，这里换成同一类几何断言，对象是新版式：
//   旧：直方图高 150u（`OsuRuleset.cs:370` 等，`latest-20261126`）、osu 热力图高 191u（`OsuRuleset.cs:382`）、卡片宽 = 面板内容宽的 0.5 / 1（`StatisticItemContainer.cs:31`）。
//   新：热力图是正方形（官方 `AccuracyHeatmap.cs:70` 的 FillMode.Fit，边长由列宽给，不再是 191u）；两块面板各自完整落在滚动区内、互不相交、中间有竖缝；
//       页面没有纵向滚动；直方图与统计抽屉不在 DOM 里。
//   原因：直方图的信息（中心 / 离散 / 300 判定窗）已由命中时序刻度条（G1）给出，UR 与平均偏差只在刻度条上出现一次；抽屉的内容已摊进两块面板。
// 谱面是自造的短谱（圆 / 咚 / 四键，纯 ASCII），靠选歌页 Ctrl+Enter 的 autoplay 打满、不按键，结算页里有命中事件可画。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'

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
