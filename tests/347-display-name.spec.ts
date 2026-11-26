// 347：用户看得到的项目名改成 su!webo（票面 `.scratch/rebuild/issues/347-rename-display-su-webo.md`）。
//
// 断言：标签页标题（`index.html` 的 `<title>`；headless 截不到标签栏，这里只读 `document.title`）、主菜单字样、设置页「了解 su!webo」一行。
// 启动期副本的字样（`src/boot/BootPrecompile.svelte`）不可见：它的 logo 部分要等预编队列挂到第四组才出现，应用挂上、放行四帧后就卸掉；
// 红提交的首访端到端里一次也没观察到它，所以它的字样与字号由静态用例守着（`src/boot/bootPrecompileLogoFace.test.mts`），这里不再观察它。
//
// 测量（只记录、不断言）：同一父元素下两种写法各量一次宽度，比值是字号重调的依据。
// 测量与截图是取证用例，只在设了 `OW_347_SHOTS` 时跑（证据已入库，常规回归不跑）；写进 `OW_ARTIFACT_DIR` 的 `347/`。DPR 4 拍主菜单字样与设置页「了解 su!webo」一行；
// CSS 像素拍片头前几帧（先是加载圈，之后是球与字样），3.6 s 与 4.8 s 另拍球心 480 CSS px 的 DPR 4 裁切；
// 另拍 1920×1080、1024×768 的主菜单字样，以及英文界面的设置页一行。

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, revealToolbar } from './helpers/navigation'

const NAME = 'su!webo'

function artifactDir(testInfo: TestInfo): string {
  const dir = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '347') : testInfo.outputPath()
  mkdirSync(dir, { recursive: true })
  return dir
}

/** 主菜单已可见（Initial）时打开设置页。 */
async function openSettings(page: Page): Promise<void> {
  await revealToolbar(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>('.settings-overlay')?.getAnimations().length ?? 0), { timeout: 8000 }).toBe(0)
}

test.describe('347 项目名 su!webo', () => {
  test('标签页标题是 su!webo（index.html 的 <title>）', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveTitle(NAME)
  })

  test('主菜单字样是 su!webo', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoMainMenuInitial(page)
    await expect(page.getByTestId('menu-logo').locator('.menu-logo-face')).toHaveText(NAME)
    expect(errors).toEqual([])
  })

  test('设置页「了解 su!webo」一行含 su!webo', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoMainMenuInitial(page)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-learn-more')).toContainText(NAME)
    expect(errors).toEqual([])
  })

  test('测量：同一父元素下两种写法的字样宽与球径（只记录，不断言）', async ({ page }, testInfo) => {
    test.skip(!process.env.OW_347_SHOTS, '取证用例：只在设了 OW_347_SHOTS 时跑')
    await gotoMainMenuInitial(page)
    const m = await page.evaluate(async () => {
      await document.fonts.ready
      const face = document.querySelector<HTMLElement>('[data-testid="menu-logo"] .menu-logo-face')!
      const visual = document.querySelector<HTMLElement>('[data-testid="menu-logo-visual"]')!
      const widths: Record<string, number> = {}
      for (const text of ['suwebo', 'su!webo']) {
        const probe = face.cloneNode(true) as HTMLElement
        probe.textContent = text
        probe.setAttribute('aria-hidden', 'true')
        probe.style.position = 'absolute'
        probe.style.visibility = 'hidden'
        probe.style.left = '0'
        probe.style.top = '0'
        probe.style.whiteSpace = 'nowrap'
        face.parentElement!.appendChild(probe)
        widths[text] = probe.getBoundingClientRect().width
        probe.remove()
      }
      const cs = getComputedStyle(face)
      return {
        title: document.title,
        widths,
        ratio_suwebo_over_su_webo: widths['suwebo']! / widths['su!webo']!,
        faceFontSize: face.style.fontSize,
        faceFontWeight: cs.fontWeight,
        faceFontFamily: cs.fontFamily,
        faceRectW: face.getBoundingClientRect().width,
        ballRectW: visual.getBoundingClientRect().width,
        visualTransform: getComputedStyle(visual).transform,
        poppinsFaces: [...document.fonts].filter((f) => f.family.includes('Poppins')).map((f) => `${f.weight}:${f.status}`),
      }
    })
    const dir = artifactDir(testInfo)
    const body = JSON.stringify(m, null, 1)
    writeFileSync(join(dir, 'measure.json'), body)
    await testInfo.attach('measure.json', { body, contentType: 'application/json' })
  })
})

test.describe('347 截图（只写文件）', () => {
  test.skip(!process.env.OW_347_SHOTS, '取证用例：只在设了 OW_347_SHOTS 时跑')
  test.use({ deviceScaleFactor: 4 })

  test('片头前几帧（CSS 像素）、主菜单字样（DPR 4）、设置页「了解 su!webo」一行（DPR 4）', async ({ page }, testInfo) => {
    const dir = artifactDir(testInfo)
    await page.goto('/')
    for (const ms of [1200, 2400, 3600, 4800]) {
      await page.waitForTimeout(1200)
      await page.screenshot({ path: join(dir, `intro-${ms}ms.png`), scale: 'css' })
      if (ms >= 3600) await page.screenshot({ path: join(dir, `intro-${ms}ms-center-dpr4.png`), clip: { x: 400, y: 120, width: 480, height: 480 } })
    }
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('menu-logo')).toBeVisible()
    await page.getByTestId('menu-logo').screenshot({ path: join(dir, 'menu-logo-dpr4.png') })
    await openSettings(page)
    const row = page.getByTestId('settings-link-learn-more')
    await expect(row).toContainText(NAME)
    await row.screenshot({ path: join(dir, 'settings-learn-more-dpr4.png') })
  })
})

test.describe('347 截图：视口与英文（只写文件）', () => {
  test.skip(!process.env.OW_347_SHOTS, '取证用例：只在设了 OW_347_SHOTS 时跑')
  for (const [width, height] of [[1920, 1080], [1024, 768]] as const) {
    test.describe(`视口 ${width}×${height}`, () => {
      test.use({ viewport: { width, height }, deviceScaleFactor: 4 })

      test(`主菜单字样（${width}×${height}，DPR 4）`, async ({ page }, testInfo) => {
        const dir = artifactDir(testInfo)
        await gotoMainMenuInitial(page)
        await expect(page.getByTestId('menu-logo').locator('.menu-logo-face')).toHaveText(NAME)
        await page.getByTestId('menu-logo').screenshot({ path: join(dir, `menu-logo-${width}x${height}-dpr4.png`) })
      })
    })
  }

  test.describe('英文界面', () => {
    test.use({ locale: 'en-US', deviceScaleFactor: 4 })

    test('设置页「Learn more about su!webo」一行（DPR 4）', async ({ page }, testInfo) => {
      const dir = artifactDir(testInfo)
      await gotoMainMenuInitial(page)
      await openSettings(page)
      const row = page.getByTestId('settings-link-learn-more')
      await expect(row).toContainText(NAME)
      await row.screenshot({ path: join(dir, 'settings-learn-more-en-dpr4.png') })
    })
  })
})
