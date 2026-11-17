// 182：点 logo 展开主菜单按钮行时，每帧布局只算一遍。
//
// 现象（170 范围外发现）：展开的头约 650 ms（`--mm-expand-delay` 150 ms + `--duration-menu-expand` 500 ms）里，`.mm-button` 的 `width` / `margin` 是 CSS 过渡，
// 它们在渲染更新里先于 rAF 回调走一步、把布局弄脏；`SharedLogo` 与按钮自己在 rAF 前的读取段里读几何，第一次读就把布局提前算掉，rAF 里的写入又把它弄脏，帧末再算一遍：每帧两遍。
// 修法：宽度与负外边距跟 hover 放大一样由按钮的 rAF 在读取段之后逐帧写（官方 `background.ResizeTo(initialSize, 500, OutExpo)`，`MainMenuButton.cs:346-349`），CSS 只留不碰布局的 opacity 过渡。
//
// 量法：同 170（`helpers/frameLayoutTrace.ts` 逐帧数页面文档的 `Layout`，不含 favicon 图像文档）。窗口 = 页面收到 click 那一刻打的 mark 起 650 ms（见 `clickExpand`）。判据：窗口内平均每帧布局数 ≤ 1.03（182 起 1.5–1.8 → 1.00–1.10；票面 191 要求收紧到 1.1，修后远端 ×20 暖档每次恰好 1.000，而把 191 的三处产品改动撤回的变体是 1.06–1.12（×20，只有 1 次超过 1.1），1.1 拦不住，所以取 1.03。191 起：favicon 文档与测试自己的轮询不再算进来，`.mm-area` 淡入结束、工具栏出现、时钟整秒三处各多一遍布局修掉，远端 ×20 暖档每次恰好 1.000）。
// 指针：点完立刻把指针移到空白处再量。指针停在 logo 中心时，展开的按钮在指针底下长出来，浏览器要为悬停补发 pointerenter / leave，
// 每次补发前先把布局算掉（trace 里这几帧的第一遍 Layout 在 pointer 事件派发之前，不是脚本读出来的），再加上按钮悬停放大的起止，窗口里有 3–4 帧多一遍；
// 这是浏览器的悬停更新，与 WAAPI 的每帧两遍无关，单列「指针停在 logo 上」一档只记录。
// 冷 / 暖分档（`tools/local/README.md`「量长帧先分冷暖」）：暖 = 同一浏览器先走一遍再开新上下文，判；冷 = 新浏览器第一次，只记录。
// 读数写进 annotation `182` 与 `OW_ARTIFACT_DIR`。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Browser, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { freshPage } from './helpers/toolbarShowProbe'
import { startFrameTrace, stopFrameTrace, type FrameTraceSummary } from './helpers/frameLayoutTrace'

test.use({ storageState: parallaxOffAtBoot })

const WINDOW_MS = 650
/** 窗口内平均每帧布局数上限（182 之前 1.5–1.8；191 修后恰好 1.000）。 */
const MEAN_LAYOUTS_MAX = 1.03

async function toInitial(page: Page): Promise<void> {
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
}

/**
 * 点 logo 展开并量 650 ms。`pointerAway`：点完把指针移到空白处（见文件头）。
 * 191：窗口起点 = 页面收到 click 的那一刻（捕获阶段打 mark），窗口里不放 Playwright 自己的轮询：
 * `locator.click()` 的可操作性检查（可见、稳定）每帧在 rAF 里读包围盒，`expect(...).toHaveCSS` 每隔 100 / 250 / 500 ms 读一次计算样式，
 * 页面上有脏样式时这些读都会把样式与布局提前算掉，下一次写入再弄脏，帧末又一遍——量到的是测试自己造成的第二遍布局（trace 里 FORCED 的栈在 `computeBox` / `isElementVisible` / `expect`）。
 * 展开完成与否在窗口结束之后再断言。
 */
async function clickExpand(page: Page, browser: Browser, pointerAway: boolean): Promise<FrameTraceSummary> {
  await toInitial(page)
  await page.waitForTimeout(1500) // 过了开机的长帧
  await startFrameTrace(browser, page)
  await page.evaluate(() => window.addEventListener('click', () => performance.mark('ow-window'), { capture: true, once: true }))
  await page.getByTestId('menu-logo').click()
  if (pointerAway) await page.mouse.move(40, 600)
  await page.waitForTimeout(WINDOW_MS + 300)
  const summary = await stopFrameTrace(browser, WINDOW_MS)
  await expect(page.getByTestId('menu-button-play')).toHaveCSS('opacity', '1')
  return summary
}

async function warmUp(browser: Browser): Promise<void> {
  const first = await freshPage(browser, test.info())
  await toInitial(first)
  await first.getByTestId('menu-logo').click()
  await expect(first.getByTestId('menu-button-play')).toHaveCSS('opacity', '1')
  await first.waitForTimeout(800)
  await first.context().close()
}

function record(name: string, s: FrameTraceSummary): void {
  const mean = s.totalLayouts / Math.max(1, s.frameCount)
  const brief = { frames: s.frameCount, meanLayouts: Math.round(mean * 100) / 100, framesOverOne: s.framesOverOne, maxLayoutsPerFrame: s.maxLayoutsPerFrame, totalLayouts: s.totalLayouts, totalWorkMs: s.totalWorkMs, maxWorkMs: s.maxWorkMs }
  test.info().annotations.push({ type: '182', description: `${name} ${JSON.stringify(brief)}` })
  const art = process.env.OW_ARTIFACT_DIR
  if (!art) return
  fs.mkdirSync(art, { recursive: true })
  fs.writeFileSync(path.join(art, `182-${name}-${test.info().repeatEachIndex}.json`), JSON.stringify({ ...brief, frames: s.frames }, null, 1))
}

test.describe('182 点 logo 展开主菜单按钮行：每帧布局一遍', () => {
  test('暖（指针移开）：650 ms 窗口里平均每帧 ≤ 1.03 遍布局', async ({ browser }) => {
    await warmUp(browser)
    const page = await freshPage(browser, test.info())
    const errors = collectPageErrors(page)
    const s = await clickExpand(page, browser, true)
    record('warm', s)
    expect(s.frameCount, '窗口里至少有几帧（防空 trace；远端冷启动后第一遍偶发 200 ms 长帧，窗口只剩 10 帧）').toBeGreaterThan(8)
    const mean = s.totalLayouts / s.frameCount
    expect(mean, `平均每帧 ${mean.toFixed(2)} 遍布局，一帧超过一遍的 ${s.framesOverOne}/${s.frameCount}，最大 ${s.maxLayoutsPerFrame}：${JSON.stringify(s.frames.filter((f) => f.layouts > 1).slice(0, 12))}`).toBeLessThanOrEqual(MEAN_LAYOUTS_MAX)
    expect(errors).toEqual([])
    await page.context().close()
  })

  test('暖（指针停在 logo 上）：只记录', async ({ browser }) => {
    await warmUp(browser)
    const page = await freshPage(browser, test.info())
    const errors = collectPageErrors(page)
    record('warm-parked', await clickExpand(page, browser, false))
    expect(errors).toEqual([])
    await page.context().close()
  })

  test('冷：新浏览器第一次，只记录', async ({ page, browser }) => {
    const errors = collectPageErrors(page)
    record('cold', await clickExpand(page, browser, true))
    expect(errors).toEqual([])
  })
})
