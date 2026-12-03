// 49：改窗口大小，结算页的版式要跟着布局走（官方 `ResultsScreen.cs:440-492`：位置相对容器，容器变大内容跟着；本仓原先在展开统计那一刻把像素位移存进 transform，之后不再重算，窗口放大后卡停在旧的像素处、盖住统计）。
//
// 2026-12-03（#17，所有者对预览的反馈）：「更多统计」抽屉拿掉，成绩卡 / 数据带 / 展开状态都不存在了（原值：展开 / 收起两种状态下数据带在原位、统计内容不压数据带、判决块不压数据带 →
// 新值：改窗口大小的各个尺寸下，下半屏的两块面板（左「判定」、右「命中分析」）在原位 —— 左缘 28 个设计稿像素、底边距滚动区底 12 个设计稿像素，判决块（评级牌 + 总分）的底不压进面板；
// 理由：被测的「改尺寸后位置跟着布局重算」这件事还在，只是对象从数据带换成了两块面板，展开 / 收起这条轴随抽屉一起没了）。
// 判决块与右上本地成绩卡那一栏的横向关系只在 17:10 及更宽的窗口成立（更窄时判决块整块下移到卡的下面，`Results.svelte` 的 `max-aspect-ratio: 17/10`）。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'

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
