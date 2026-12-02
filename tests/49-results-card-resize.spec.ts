// 49：结算页统计面板展开时改窗口大小，成绩卡要跟着布局走（官方 `ResultsScreen.cs:440-492`：卡移到容器里的绝对位置 `MoveToX(SIDE_PADDING, 400)`，
// 位置相对容器，容器变大卡跟着；本仓原先在展开那一刻把像素位移存进 transform，之后不再重算，窗口放大后卡停在旧的像素处、盖住统计）。
//
// 期望值：展开后卡的左缘 = `StatisticsPanel.SIDE_PADDING`（20，`latest-20261126` `StatisticsPanel.cs:35`；10a2 前是 pinned 的 30）个官方单位 × 当前 `--u`；
// 两种状态下卡的右缘都不压进统计内容。
// #17 PR-2：版式换成官方 V2（`Skinning/ArgonSkin.cs:288-311`）：成绩卡就是左列的统计格（左 20、宽 600），收起时也贴在 20u，不再居中；
// 统计面板的内距左 700u（让过左列最宽的总分面板）。收起时改读右侧的评级盘：贴滚动区右缘（`ArgonScoreRankDisplay.cs:75`，`Anchor.CentreRight`），且不压左列。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'

/**
 * 官方 `StatisticsPanel.SIDE_PADDING`，官方单位。10a2：20 是官方 `latest-20261126` 的值（`StatisticsPanel.cs:35`，commit 49ebb6e，ppy/osu PR 38643），
 * 展开时卡停在 `MoveToX(SIDE_PADDING)`（`ResultsScreen.cs:455`）；原 pinned-b11b274d 是 30（`StatisticsPanel.cs:34`）。不是回归。
 */
const SIDE_PADDING_U = 20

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

/** 等入场、开合动画都走完、布局稳定（连续两帧读数相同）。 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const els = [document.querySelector('main'), document.querySelector('[data-testid="results-card"]'), document.querySelector('[data-testid="results-statistics"]')]
    const done = Promise.all(els.flatMap((el) => (el instanceof HTMLElement ? el.getAnimations().map((a) => a.finished.catch(() => undefined)) : [])))
    await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 3000))])
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
}

interface CardReading {
  u: number
  left: number
  right: number
  width: number
  /** 滚动区内容区（不含滚动条与内距）的中线。 */
  scrollCentre: number
  statisticsLeft: number
  expanded: string | null
  /** 滚动区内容区的右缘，与评级盘的左右缘。 */
  scrollRight: number
  discLeft: number
  discRight: number
  /** 左列最右的那块（总分面板）的右缘。 */
  columnRight: number
}

async function readCard(page: Page): Promise<CardReading> {
  return page.evaluate((): CardReading => {
    const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u'))
    const card = document.querySelector<HTMLElement>('[data-testid="results-card"]')!
    const scroll = document.querySelector<HTMLElement>('[data-testid="results-scroll"]')!
    const stats = document.querySelector<HTMLElement>('[data-testid="results-statistics"] .stat-items')!
    const c = card.getBoundingClientRect()
    const s = scroll.getBoundingClientRect()
    const disc = document.querySelector<HTMLElement>('[data-testid="results-accuracy-circle"]')!.getBoundingClientRect()
    const score = document.querySelector<HTMLElement>('[data-testid="results-score"]')!.getBoundingClientRect()
    return {
      u,
      left: c.left,
      right: c.right,
      width: c.width,
      scrollCentre: s.left + scroll.clientWidth / 2,
      statisticsLeft: stats.getBoundingClientRect().left,
      expanded: card.getAttribute('aria-expanded'),
      scrollRight: s.left + scroll.clientWidth,
      discLeft: disc.left,
      discRight: disc.right,
      columnRight: score.right,
    }
  })
}

async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height })
  await settle(page)
}

function expectDocked(r: CardReading, label: string): void {
  expect(r.expanded, `${label}：卡应是展开统计的状态`).toBe('true')
  expect(Math.abs(r.left - SIDE_PADDING_U * r.u), `${label}：卡左缘 ${r.left} 应为 ${SIDE_PADDING_U}u = ${SIDE_PADDING_U * r.u}`).toBeLessThanOrEqual(0.5)
  expect(r.right, `${label}：卡右缘 ${r.right} 不得压进统计内容（左 ${r.statisticsLeft}）`).toBeLessThanOrEqual(r.statisticsLeft + 0.5)
}

function expectAtRest(r: CardReading, label: string): void {
  expect(r.expanded, `${label}：卡应是收起的状态`).toBe('false')
  expect(Math.abs(r.left - SIDE_PADDING_U * r.u), `${label}：卡左缘 ${r.left} 应为 ${SIDE_PADDING_U}u = ${SIDE_PADDING_U * r.u}`).toBeLessThanOrEqual(0.5)
  expect(Math.abs(r.discRight - r.scrollRight), `${label}：评级盘右缘 ${r.discRight} 应贴滚动区右缘 ${r.scrollRight}`).toBeLessThanOrEqual(1)
  expect(r.discLeft, `${label}：评级盘左缘 ${r.discLeft} 不得压进左列（总分右缘 ${r.columnRight}）`).toBeGreaterThanOrEqual(r.columnRight)
}

test('结算页：统计展开后放大窗口，成绩卡左缘仍是 20u 且不压统计；缩小回去、收起后再改尺寸，卡在 20u、评级盘贴右缘', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await autoplayToResults(page)

  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await settle(page)
  expectDocked(await readCard(page), '1280×720 展开')

  await resize(page, 1920, 1080)
  const big = await readCard(page)
  expect(big.u, '1920×1080 的 --u 应大于 1280×720 的').toBeGreaterThan(1.3)
  expectDocked(big, '展开后放大到 1920×1080')

  await resize(page, 1280, 720)
  expectDocked(await readCard(page), '展开后缩回 1280×720')

  // 收起：卡仍在 20u，评级盘回到右缘；在收起状态下改尺寸同样。
  await page.getByTestId('results-card').click()
  await settle(page)
  expectAtRest(await readCard(page), '1280×720 收起')
  await resize(page, 1920, 1080)
  expectAtRest(await readCard(page), '收起后放大到 1920×1080')

  // 收起状态放大后再展开：目标仍是 20u。
  await page.getByTestId('results-card').click()
  await settle(page)
  expectDocked(await readCard(page), '1920×1080 再展开')
  await resize(page, 1280, 720)
  expectDocked(await readCard(page), '1920×1080 再展开后缩回 1280×720')
  expect(errors).toEqual([])
})
