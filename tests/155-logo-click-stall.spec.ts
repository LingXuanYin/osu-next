// 155：主菜单点 logo（Initial → TopLevel）之后，点击之后的第一帧不被主线程长任务推迟。
//
// 官方 `ButtonSystem.cs:435` 的 `updateLogoState` 在点击当帧完成，下一帧就在走展开。远端（RTX 4090 D）上本仓点击之后第一帧读完几何的
// `performance.now()` 常落在 140–195 ms（正常 35–60 ms，c-tests 报告 94 节）。取证（`close-2026-11-14/c-perfx.md`）：长任务是渲染进程主线程上的
// favicon 下载（`ImageDownloader`，资源类型 Other）收尾时把 `public/favicon.svg` 整张光栅化（`SVGImage::DataChanged` → `SkCanvas::drawPicture` 96 ms）。
//
// 量法（同 05d 的探针）：画面停稳后在一次 rAF 回调里派发 pointerdown / pointerup / click，以这次回调的帧时间戳为零点；点击之后第一帧在采样读完几何后记
// `performance.now()`，两者之差即「点击 → 第一帧」。另记点击后 600 ms 内的 longtask（≥ 50 ms 的主线程任务）。
//   cold：新浏览器里的第一次点击（`--repeat-each` 每轮是新 worker、新浏览器，`tools/local/README.md`「量长帧先分冷暖」）；
//   warm：同一浏览器先开一个上下文走完一遍「进主菜单 → 点 logo 展开」，关掉，再在新上下文里量。
// 读数写进 annotation `155` 与 `OW_ARTIFACT_DIR`。判据：点击 → 第一帧 < 100 ms（正常读数 35–60 ms，被长任务推迟时 140–195 ms）。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Browser, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'

const ART = process.env.OW_ARTIFACT_DIR

/** 点击 → 第一帧的上界（ms）：正常读数 35–60 ms（远端 16.7 ms 帧、本机 RDP 31 ms 帧都在 2 帧左右），被推迟时 140–195 ms。 */
const FIRST_FRAME_BOUND_MS = 100

interface Reading {
  /** 点击 → 点击之后第一帧读完几何（ms）。 */
  readonly firstFrame: number
  /** 点击之后 600 ms 内最大的帧间隔（ms）。 */
  readonly maxGap: number
  /** 点击之后 600 ms 内的长任务（相对点击的起点、时长，ms）。 */
  readonly longTasks: readonly { start: number; dur: number }[]
}

function installLongTaskLog(): void {
  const w = window as unknown as { __lt155: { start: number; dur: number }[] }
  w.__lt155 = []
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__lt155.push({ start: e.startTime, dur: e.duration })
    }).observe({ type: 'longtask', buffered: true })
  } catch {
    // 不支持 longtask：只记帧
  }
}

async function toInitial(page: Page): Promise<void> {
  await page.addInitScript(installLongTaskLog)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  await page.waitForTimeout(2500)
}

/** 画面停稳（连续 6 帧 logo 尺寸不变）之后在一次 rAF 回调里点 logo，采点击之后 600 ms 的帧。 */
async function clickAndMeasure(page: Page): Promise<Reading> {
  return page.evaluate(
    () =>
      new Promise<Reading>((resolve) => {
        const logo = document.querySelector<HTMLElement>('[data-testid="menu-logo"]')!
        const wrap = document.querySelector<HTMLElement>('.menu-logo-wrap') ?? logo
        let stable = 0
        let lastW = -1
        let dispatchT = Number.NaN
        const after: { t: number; pn: number }[] = []
        const step = (t: number): void => {
          const w = wrap.getBoundingClientRect().width
          const pn = performance.now()
          if (Number.isNaN(dispatchT)) {
            stable = w === lastW ? stable + 1 : 0
            lastW = w
            if (stable >= 6) {
              dispatchT = t
              logo.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
              logo.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }))
              logo.click()
            }
          } else {
            after.push({ t, pn })
            if (t - dispatchT > 600) {
              const gaps = after.map((s, i) => s.t - (i === 0 ? dispatchT : after[i - 1]!.t))
              const lt = (window as unknown as { __lt155: { start: number; dur: number }[] }).__lt155
              resolve({
                firstFrame: Math.round((after[0]!.pn - dispatchT) * 10) / 10,
                maxGap: Math.round(Math.max(...gaps) * 10) / 10,
                longTasks: lt.filter((e) => e.start >= dispatchT - 5 && e.start <= dispatchT + 600).map((e) => ({ start: Math.round(e.start - dispatchT), dur: Math.round(e.dur) })),
              })
              return
            }
          }
          requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
  )
}

async function freshPage(browser: Browser): Promise<Page> {
  const use = test.info().project.use
  const context = await browser.newContext({ baseURL: use.baseURL, storageState: use.storageState as never, viewport: use.viewport ?? undefined, locale: use.locale })
  return context.newPage()
}

function record(name: string, reading: Reading): void {
  test.info().annotations.push({ type: '155', description: `${name} ${JSON.stringify(reading)}` })
  if (!ART) return
  fs.mkdirSync(ART, { recursive: true })
  fs.writeFileSync(path.join(ART, `155-${name}-${test.info().repeatEachIndex}.json`), JSON.stringify(reading))
}

test.describe('155 点 logo 之后的第一帧', () => {
  test('cold：新浏览器里第一次点 logo，点击之后第一帧不被长任务推迟', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toInitial(page)
    const reading = await clickAndMeasure(page)
    record('cold', reading)
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    expect(reading.firstFrame, `点击 → 第一帧 ${reading.firstFrame} ms（长任务 ${JSON.stringify(reading.longTasks)}）`).toBeLessThan(FIRST_FRAME_BOUND_MS)
    expect(errors).toEqual([])
  })

  test('warm：同一浏览器先走一遍展开，再在新上下文里点 logo', async ({ browser }) => {
    const first = await freshPage(browser)
    await toInitial(first)
    await clickAndMeasure(first)
    await first.context().close()

    const page = await freshPage(browser)
    const errors = collectPageErrors(page)
    await toInitial(page)
    const reading = await clickAndMeasure(page)
    record('warm', reading)
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    expect(reading.firstFrame, `点击 → 第一帧 ${reading.firstFrame} ms（长任务 ${JSON.stringify(reading.longTasks)}）`).toBeLessThan(FIRST_FRAME_BOUND_MS)
    expect(errors).toEqual([])
    await page.context().close()
  })
})
