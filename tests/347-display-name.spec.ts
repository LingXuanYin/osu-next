// 347：用户看得到的项目名改成 su!webo（票面 `.scratch/rebuild/issues/347-rename-display-su-webo.md`）。
//
// 断言：标签页标题（`index.html` 的 `<title>`；headless 截不到标签栏，这里只读 `document.title`）、主菜单字样、设置页「了解 su!webo」一行。
// 启动期副本的字样（`src/boot/BootPrecompile.svelte`）不可见，而且它的 logo 部分要等预编队列挂到第四组才出现，端到端里不稳定地到不了，
// 所以它的字样与字号由静态用例守着（`src/boot/bootPrecompileLogoFace.test.mts`），这里不再观察它。
//
// 测量（只记录、不断言）：同一父元素下两种写法各量一次宽度，比值是字号重调的依据。
// 截图（只写文件、不断言观感）：设了 `OW_ARTIFACT_DIR` 时写进 `347/`。DPR 4 拍主菜单字样与设置页「了解 su!webo」一行；
// CSS 像素拍片头前几帧（启动期先是加载圈，看有没有字样）。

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
  test.use({ deviceScaleFactor: 4 })

  test('片头前几帧（CSS 像素）、主菜单字样（DPR 4）、设置页「了解 su!webo」一行（DPR 4）', async ({ page }, testInfo) => {
    const dir = artifactDir(testInfo)
    await page.goto('/')
    for (const ms of [1200, 2400, 3600]) {
      await page.waitForTimeout(1200)
      await page.screenshot({ path: join(dir, `intro-${ms}ms.png`), scale: 'css' })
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
