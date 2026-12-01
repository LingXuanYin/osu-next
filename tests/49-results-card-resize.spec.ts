// 49：结算页统计面板展开时改窗口大小，成绩卡要跟着布局走（官方 `ResultsScreen.cs:440-492`：卡移到容器里的绝对位置 `MoveToX(SIDE_PADDING, 400)`，
// 位置相对容器，容器变大卡跟着；本仓原先在展开那一刻把像素位移存进 transform，之后不再重算，窗口放大后卡停在旧的像素处、盖住统计）。
//
// 期望值：展开后卡的左缘 = `StatisticsPanel.SIDE_PADDING`（20，`latest-20261126` `StatisticsPanel.cs:35`；10a2 前是 pinned 的 30）个官方单位 × 当前 `--u`；
// 收起后卡在滚动区里居中；两种状态下卡的右缘都不压进统计内容（面板内距左 400u，`latest-20261126` `StatisticsPanel.cs:69-74`；原 420u）。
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
}

async function readCard(page: Page): Promise<CardReading> {
  return page.evaluate((): CardReading => {
    const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u'))
    const card = document.querySelector<HTMLElement>('[data-testid="results-card"]')!
    const scroll = document.querySelector<HTMLElement>('[data-testid="results-scroll"]')!
    const stats = document.querySelector<HTMLElement>('[data-testid="results-statistics"] .stat-items')!
    const c = card.getBoundingClientRect()
    const s = scroll.getBoundingClientRect()
    return {
      u,
      left: c.left,
      right: c.right,
      width: c.width,
      scrollCentre: s.left + scroll.clientWidth / 2,
      statisticsLeft: stats.getBoundingClientRect().left,
      expanded: card.getAttribute('aria-expanded'),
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

function expectCentred(r: CardReading, label: string): void {
  expect(r.expanded, `${label}：卡应是收起的状态`).toBe('false')
  expect(Math.abs(r.left + r.width / 2 - r.scrollCentre), `${label}：卡中线 ${r.left + r.width / 2} 应在滚动区中线 ${r.scrollCentre}`).toBeLessThanOrEqual(1)
}

test('结算页：统计展开后放大窗口，成绩卡左缘仍是 20u 且不压统计；缩小回去、收起后再改尺寸同理', async ({ page }) => {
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

  // 收起：回到居中；在收起状态下改尺寸仍居中。
  await page.getByTestId('results-card').click()
  await settle(page)
  expectCentred(await readCard(page), '1280×720 收起')
  await resize(page, 1920, 1080)
  expectCentred(await readCard(page), '收起后放大到 1920×1080')

  // 收起状态放大后再展开：目标仍是 20u。
  await page.getByTestId('results-card').click()
  await settle(page)
  expectDocked(await readCard(page), '1920×1080 再展开')
  await resize(page, 1280, 720)
  expectDocked(await readCard(page), '1920×1080 再展开后缩回 1280×720')
  expect(errors).toEqual([])
})
