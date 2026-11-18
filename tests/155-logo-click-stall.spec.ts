// 155：主菜单点 logo（Initial → TopLevel）之后，点击之后的头几帧不被主线程长任务推迟。
//
// 官方 `ButtonSystem.cs:435` 的 `updateLogoState` 在点击当帧完成，下一帧就在走展开。远端（RTX 4090 D）上 05d 的探针读到点击之后第一帧读完几何的
// `performance.now()` 常落在 140–195 ms（正常 35–60 ms），点击后 400 ms 内超出两帧的停顿合计 83–283 ms（c-tests 报告 94 节）。
//
// 量法与 05d 相同：进主菜单、Initial 态画面停稳（连续 6 帧 logo 尺寸不变）就在一次 rAF 回调里派发 pointerdown / pointerup / click（05d 不另外等，
// 停顿也只在这个时机出现：先等 2.5 s 再点，改前远端 ×20 读不到停顿），以这次回调的帧时间戳为零点。
//   firstFrame：点击之后第一帧读完几何的 `performance.now()` − 零点；
//   stall：点击后 400 ms 内每个帧间隔超出 2g 的部分之和（g = 点击前采样的帧间隔中位数），同 05d 的 `stallExcess`；
//   longTasks / loafs：点击后 600 ms 内 ≥ 50 ms 的主线程任务与长动画帧（带脚本归因，`helpers/longTaskProbe.ts`）。
//   cold：新浏览器里的第一次（`--repeat-each` 每轮是新 worker、新浏览器，`tools/local/README.md`「量长帧先分冷暖」）；
//   warm：同一浏览器先开一个上下文走完一遍「进主菜单 → 点 logo 展开」，关掉，再在新上下文里量。
// 读数写进 annotation `155` 与 `OW_ARTIFACT_DIR`。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Browser, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { installLongTaskProbe, readLongTasks } from './helpers/longTaskProbe'

// 与 05d 同一开机条件（菜单视差关着）。
test.use({ storageState: parallaxOffAtBoot })

const ART = process.env.OW_ARTIFACT_DIR

/**
 * 单次判据只拦粗的回归（ms）：点击之后第一帧、与 400 ms 内的停顿合计。
 * 远端 ×20 的读数（报告 155 节）：冷浏览器点击前的帧间隔本身就有 50–100 ms（GPU 首次编译，142 的裁定），点击 → 第一帧改后 p95 78.5、最大 108.7，单次卡 60 会误报；
 * 暖浏览器改前每次都有一段 73–117 ms 的无脚本长帧（favicon 光栅化），但落在第一帧之后，停顿合计 33–83 ms，改后 18/20 次为 0–17。
 * 「图标不能重」这条原因由 `src/faviconRaster.test.mts` 逐条拦，这里留读数、拦 200 ms 以上的退化。
 */
const FIRST_FRAME_BOUND_MS = 200
const STALL_BOUND_MS = 200

interface Reading {
  /** 点击前的帧间隔中位数（ms）。 */
  readonly g: number
  /** 点击 → 点击之后第一帧读完几何（ms）。 */
  readonly firstFrame: number
  /** 点击后 400 ms 内超出 2g 的帧间隔之和（ms）。 */
  readonly stall: number
  /** 点击之后 600 ms 内最大的帧间隔（ms）与它的起点（相对零点）。 */
  readonly maxGap: number
  readonly maxGapAt: number
  /** 菜单出现 → 点击（ms）。 */
  readonly menuToClick: number
}

async function toInitial(page: Page): Promise<number> {
  await page.addInitScript(installLongTaskProbe)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  return page.evaluate(() => performance.now())
}

/** 画面停稳（连续 6 帧 logo 尺寸不变）之后在一次 rAF 回调里点 logo，采点击之后 600 ms 的帧。 */
async function clickAndMeasure(page: Page, menuAt: number): Promise<{ reading: Reading; dispatchT: number }> {
  const r = await page.evaluate(
    () =>
      new Promise<{ before: number[]; after: { t: number; pn: number }[]; dispatchT: number }>((resolve) => {
        const logo = document.querySelector<HTMLElement>('[data-testid="menu-logo"]')!
        // 223：logo 的布局盒（`.menu-logo-wrap`）在动画途中是布局基准、不跟着变，看得见的尺寸是按钮带变换的盒子。
        const wrap = logo
        let stable = 0
        let lastW = -1
        let dispatchT = Number.NaN
        const before: number[] = []
        const after: { t: number; pn: number }[] = []
        const step = (t: number): void => {
          const w = wrap.getBoundingClientRect().width
          const pn = performance.now()
          if (Number.isNaN(dispatchT)) {
            before.push(t)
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
              resolve({ before, after, dispatchT })
              return
            }
          }
          requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
  )
  const gaps = r.before.slice(1).map((t, i) => t - r.before[i]!).sort((a, b) => a - b)
  const g = gaps[Math.floor(gaps.length / 2)] ?? 16.7
  let stall = 0
  let maxGap = 0
  let maxGapAt = 0
  let prev = r.dispatchT
  for (const s of r.after) {
    const gap = s.t - prev
    if (s.t - r.dispatchT <= 400) stall += Math.max(0, gap - 2 * g)
    if (gap > maxGap) {
      maxGap = gap
      maxGapAt = prev - r.dispatchT
    }
    prev = s.t
  }
  const round = (x: number): number => Math.round(x * 10) / 10
  return {
    dispatchT: r.dispatchT,
    reading: { g: round(g), firstFrame: round(r.after[0]!.pn - r.dispatchT), stall: round(stall), maxGap: round(maxGap), maxGapAt: round(maxGapAt), menuToClick: round(r.dispatchT - menuAt) },
  }
}

async function freshPage(browser: Browser): Promise<Page> {
  const use = test.info().project.use
  const context = await browser.newContext({ baseURL: use.baseURL, storageState: use.storageState as never, viewport: use.viewport ?? undefined, locale: use.locale })
  return context.newPage()
}

async function record(page: Page, name: string, reading: Reading, dispatchT: number): Promise<void> {
  const tasks = ((await readLongTasks(page)) ?? []).filter((t) => t.start >= dispatchT - 20 && t.start <= dispatchT + 600).map((t) => ({ ...t, start: Math.round(t.start - dispatchT) }))
  const data = { ...reading, tasks }
  test.info().annotations.push({ type: '155', description: `${name} ${JSON.stringify(data)}` })
  if (!ART) return
  fs.mkdirSync(ART, { recursive: true })
  fs.writeFileSync(path.join(ART, `155-${name}-${test.info().repeatEachIndex}.json`), JSON.stringify(data))
}

test.describe('155 点 logo 之后的头几帧', () => {
  test('cold：新浏览器里第一次点 logo（菜单一停稳就点，同 05d）', async ({ page }) => {
    const errors = collectPageErrors(page)
    const menuAt = await toInitial(page)
    const { reading, dispatchT } = await clickAndMeasure(page, menuAt)
    await record(page, 'cold', reading, dispatchT)
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    expect(reading.firstFrame, `点击 → 第一帧：${JSON.stringify(reading)}`).toBeLessThan(FIRST_FRAME_BOUND_MS)
    expect(errors).toEqual([])
  })

  test('warm：同一浏览器先走一遍展开，再在新上下文里点 logo', async ({ browser }) => {
    const first = await freshPage(browser)
    await clickAndMeasure(first, await toInitial(first))
    await first.context().close()

    const page = await freshPage(browser)
    const errors = collectPageErrors(page)
    const menuAt = await toInitial(page)
    const { reading, dispatchT } = await clickAndMeasure(page, menuAt)
    await record(page, 'warm', reading, dispatchT)
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    expect(reading.firstFrame, `点击 → 第一帧：${JSON.stringify(reading)}`).toBeLessThan(FIRST_FRAME_BOUND_MS)
    // 只在暖浏览器里判停顿合计：冷浏览器的 GPU 首次编译会让它偶发 200 ms 以上（142 的裁定）。
    expect(reading.stall, `点击后 400 ms 内的停顿合计：${JSON.stringify(reading)}`).toBeLessThan(STALL_BOUND_MS)
    expect(errors).toEqual([])
    await page.context().close()
  })
})
