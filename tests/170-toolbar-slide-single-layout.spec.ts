// 170：工具栏滑入的 500 ms 里，每帧布局只算一遍。
//
// 163 的诊断说「`App.stepToolbarTween` 写舞台尺寸，`SharedLogo` 每帧读几何，同一个 rAF 里先写后读」。读法核对后不是这样（见报告 170 节）：
// 共享 logo 的读在 `frameReads` 读取段里，排在每帧所有写入之前。真正让一帧算两遍布局的是：滑动期间有「主线程上的布局动画」在渲染更新的最前面
// （rAF 回调之前）走一步——通知托盘的 `top` 用 WAAPI 补间（`NotificationTray.svelte`，点唱机浮层开着时同理）——它把布局弄脏，
// 读取段的第一次读就得把布局算一遍（强制）；之后 `App.stepToolbarTween` 写舞台的 `width` / `height`、托盘 / 抽屉的 `top` 又把它弄脏，帧末再算一遍。
// 修法：这些跟着工具栏走的偏移不再另起主线程动画，全部由 `App.stepToolbarTween` 在读取段之后的 rAF 里按同一个进度写（官方也是每帧按工具栏位置写
// `overlayOffsetContainer` 的上内边距，`OsuGame.cs:1720-1723`），一帧只剩帧末那一遍布局。
//
// 量法：trace（`helpers/frameLayoutTrace.ts`）数每帧的 `Layout` 事件。窗口 = 工具栏 `data-shown` 变 true 之后 520 ms。
// 冷 / 暖各一档（`tools/local/README.md`「量长帧先分冷暖」）。读数写进 annotation `170` 与 `OW_ARTIFACT_DIR`。
// 判据：一帧布局超过一遍的帧不超过 10%（留给偶发的字体 / 解码任务插进来的一次），最大值只记录。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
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

async function slideIn(page: Page, browser: import('@playwright/test').Browser): Promise<FrameTraceSummary> {
  await toInitial(page)
  await page.waitForTimeout(1500) // 过了开机的长帧
  await startFrameTrace(browser, page)
  await markWhenToolbarShown(page)
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await page.waitForTimeout(WINDOW_MS + 250)
  return stopFrameTrace(browser, WINDOW_MS)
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

test.describe('170 工具栏滑入：每帧布局一遍', () => {
  test('cold：新浏览器里第一次点 logo', async ({ page, browser }) => {
    const errors = collectPageErrors(page)
    const summary = await slideIn(page, browser)
    record('cold', summary)
    expectSingleLayout(summary)
    expect(errors).toEqual([])
  })

  test('warm：同一浏览器先走一遍展开，再在新上下文里点 logo', async ({ browser }) => {
    const first = await freshPage(browser, test.info())
    await toInitial(first)
    await first.getByTestId('menu-logo').click()
    await expect(first.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    await first.waitForTimeout(800)
    await first.context().close()

    const page = await freshPage(browser, test.info())
    const errors = collectPageErrors(page)
    const summary = await slideIn(page, browser)
    record('warm', summary)
    expectSingleLayout(summary)
    expect(errors).toEqual([])
    await page.context().close()
  })

  test('Ctrl+T 收起的 500 ms 同样每帧一遍', async ({ page, browser }) => {
    const errors = collectPageErrors(page)
    await toInitial(page)
    await page.getByTestId('menu-logo').click()
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    await page.waitForTimeout(1500)
    await startFrameTrace(browser, page)
    await page.evaluate(() => performance.mark('ow-window'))
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'false')
    await page.waitForTimeout(WINDOW_MS + 250)
    const summary = await stopFrameTrace(browser, WINDOW_MS)
    record('hide', summary)
    expectSingleLayout(summary)
    expect(errors).toEqual([])
  })
})
