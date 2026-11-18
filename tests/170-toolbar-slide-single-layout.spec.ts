// 170：工具栏滑入 / 滑出的 500 ms 里，每帧布局只算一遍。
//
// 163 的诊断说「`App.stepToolbarTween` 写舞台尺寸，`SharedLogo` 每帧读几何，同一个 rAF 里先写后读」。读法核对后不是这样（见报告 170 节）：
// 共享 logo 的读在 `frameReads` 读取段里，排在每帧所有写入之前。真正让一帧算两遍布局的是：滑动期间有「主线程上的布局动画」在渲染更新的最前面
// （rAF 回调之前）走一步——通知托盘的 `top` 用 WAAPI 补间（`NotificationTray.svelte`，点唱机浮层开着时同理）——它把布局弄脏，
// 读取段的第一次读就得把布局算一遍（强制）；之后 `App.stepToolbarTween` 写舞台的 `width` / `height`、托盘 / 抽屉的 `top` 又把它弄脏，帧末再算一遍。
// 修法：这些跟着工具栏走的偏移不再另起主线程动画，全部由 `App.stepToolbarTween` 在读取段之后的 rAF 里按同一个进度写（官方也是每帧按工具栏位置写
// `overlayOffsetContainer` 的上内边距，`OsuGame.cs:1720-1723`），一帧只剩帧末那一遍布局。
//
// 量法：trace（`helpers/frameLayoutTrace.ts`）数每帧的 `Layout` 事件。窗口 = 滑动开始后 520 ms。判据：一帧布局超过一遍的帧不超过 10%。
//   - 判的是菜单静止时的两条滑动：Ctrl+T 收起、Ctrl+T 再出现（`toolbarVisibility` 的 hiddenByUser）。
//   - 点 logo 展开那一条只记录不判：展开的头 400 ms 里主菜单自己的按钮行还在跑 `width` / `margin` 的主线程 WAAPI（`mm-button`，官方展开动画），
//     它在 rAF 之前弄脏布局，与工具栏无关，每帧两遍布局是它造成的（见报告 170 节「范围外」）；冷启动那一次还有首次长帧（窗口里只有 2–4 帧）。
// 两条判据用例测量前各先在同一浏览器里走一遍（`warmUp`，同 182，246）：239 的回归只在暖浏览器里红（`close-2026-11-14/c-2layout.md`「170 为什么单跑绿」），冷的那一遍抓不到。
// 读数写进 annotation `170` 与 `OW_ARTIFACT_DIR`。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Browser, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { freshPage } from './helpers/toolbarShowProbe'
import { markWhenToolbarShown, startFrameTrace, stopFrameTrace, type FrameTraceSummary } from './helpers/frameLayoutTrace'

test.use({ storageState: parallaxOffAtBoot })

/** 不装 163 的读接口包装（它自己会让每次读多一层，这里量的是产品本身）。 */
async function toInitial(page: Page): Promise<void> {
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
}

const WINDOW_MS = 520
/** 一帧布局超过一遍的帧占比上限。 */
const OVER_ONE_SHARE = 0.1

/** 点 logo 展开主菜单、工具栏出现，等一切停稳。 */
async function expandAndSettle(page: Page): Promise<void> {
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await page.waitForTimeout(1800)
}

/** 点 logo 展开（头 400 ms 里主菜单自己的动画在跑），量工具栏滑入的窗口。只记录。 */
async function clickSlideIn(page: Page, browser: Browser): Promise<FrameTraceSummary> {
  await toInitial(page)
  await page.waitForTimeout(1500) // 过了开机的长帧
  await startFrameTrace(browser, page)
  await markWhenToolbarShown(page)
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await page.waitForTimeout(WINDOW_MS + 250)
  return stopFrameTrace(browser, WINDOW_MS)
}

/** 菜单已经停稳，Ctrl+T 切换一次工具栏，量接下来 520 ms。 */
async function toggleSlide(page: Page, browser: Browser, expectShown: boolean): Promise<FrameTraceSummary> {
  await startFrameTrace(browser, page)
  await page.evaluate(() => performance.mark('ow-window'))
  await page.keyboard.press('Control+t')
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', String(expectShown))
  await page.waitForTimeout(WINDOW_MS + 250)
  return stopFrameTrace(browser, WINDOW_MS)
}

/**
 * 测量前在同一浏览器里先把同一条路径走一遍（182 的 `warmUp` 做法），再开新上下文量：展开、收起、再出现，等稳，关掉这次的上下文。
 * 246：两条判据用例原先没有这一步；239 的回归只在暖浏览器里红，冷的那一遍抓不到。
 */
async function warmUp(browser: Browser): Promise<void> {
  const first = await freshPage(browser, test.info())
  await toInitial(first)
  await expandAndSettle(first)
  await first.keyboard.press('Control+t')
  await expect(first.getByTestId('toolbar')).toHaveAttribute('data-shown', 'false')
  await first.waitForTimeout(1500)
  await first.keyboard.press('Control+t')
  await expect(first.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await first.waitForTimeout(800)
  await first.context().close()
}

function record(name: string, s: FrameTraceSummary): void {
  const brief = { frames: s.frameCount, framesOverOne: s.framesOverOne, maxLayoutsPerFrame: s.maxLayoutsPerFrame, totalLayouts: s.totalLayouts, totalWorkMs: s.totalWorkMs, maxWorkMs: s.maxWorkMs }
  test.info().annotations.push({ type: '170', description: `${name} ${JSON.stringify(brief)}` })
  const art = process.env.OW_ARTIFACT_DIR
  if (!art) return
  fs.mkdirSync(art, { recursive: true })
  fs.writeFileSync(path.join(art, `170-${name}-${test.info().repeatEachIndex}.json`), JSON.stringify({ ...brief, frames: s.frames }, null, 1))
}

function expectSingleLayout(s: FrameTraceSummary): void {
  expect(s.frameCount, '窗口里至少该有二三十帧').toBeGreaterThan(15)
  expect(s.framesOverOne / s.frameCount, `一帧布局超过一遍的帧 ${s.framesOverOne}/${s.frameCount}，最大 ${s.maxLayoutsPerFrame}：${JSON.stringify(s.frames.filter((f) => f.layouts > 1))}`).toBeLessThanOrEqual(OVER_ONE_SHARE)
}

test.describe('170 工具栏滑动：每帧布局一遍', () => {
  test('Ctrl+T 收起的 500 ms：每帧一遍', async ({ page, browser }) => {
    await warmUp(browser)
    const errors = collectPageErrors(page)
    await toInitial(page)
    await expandAndSettle(page)
    const summary = await toggleSlide(page, browser, false)
    record('hide', summary)
    expectSingleLayout(summary)
    expect(errors).toEqual([])
  })

  test('Ctrl+T 再出现的 500 ms：每帧一遍', async ({ page, browser }) => {
    await warmUp(browser)
    const errors = collectPageErrors(page)
    await toInitial(page)
    await expandAndSettle(page)
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'false')
    await page.waitForTimeout(1500)
    const summary = await toggleSlide(page, browser, true)
    record('show', summary)
    expectSingleLayout(summary)
    expect(errors).toEqual([])
  })

  test('点 logo 展开（暖）：只记录，主菜单按钮行自己的动画叠在前 400 ms 里', async ({ browser }) => {
    const first = await freshPage(browser, test.info())
    await toInitial(first)
    await first.getByTestId('menu-logo').click()
    await expect(first.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    await first.waitForTimeout(800)
    await first.context().close()

    const page = await freshPage(browser, test.info())
    const errors = collectPageErrors(page)
    record('click-warm', await clickSlideIn(page, browser))
    expect(errors).toEqual([])
    await page.context().close()
  })

  test('点 logo 展开（冷）：只记录', async ({ page, browser }) => {
    const errors = collectPageErrors(page)
    record('click-cold', await clickSlideIn(page, browser))
    expect(errors).toEqual([])
  })
})
