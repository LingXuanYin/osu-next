// 347：用户看得到的项目名改成 su!webo（票面 `.scratch/rebuild/issues/347-rename-display-su-webo.md`）。
//
// 断言三处：标签页标题（`index.html` 的 `<title>`；headless 截不到标签栏，这里只读 `document.title`）、主菜单字样、
// 首访时挂上的启动期副本的字样。启动期副本（`src/boot/BootPrecompile.svelte`）不可见（透明度 0.001、`inert`），只在这个浏览器
// 第一次打开时挂上，所以首访用例在页内用 MutationObserver 记下每一次挂上的字样元素，不靠挂上之后它还在不在。
//
// 测量（只记录、不断言）：同一父元素下两种写法各量一次宽度，它们的比值是字号重调的依据。
// 截图（只写文件、不断言观感）：设了 `OW_ARTIFACT_DIR` 时写进 `347/`，DPR 4 拍主菜单字样与设置页「了解 su!webo」一行，DPR 1 拍片头一帧。

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, revealToolbar } from './helpers/navigation'

const NAME = 'su!webo'

/** 页内记录：带字样 class 的元素每次挂上时，记下它的 class、文字、内联字号，以及是否落在 `inert` 之内。在应用脚本之前装上。 */
const RECORD_FACES = `(() => {
  const SEL = '.logo-face, .menu-logo-face';
  const seen = [];
  window.__ow347 = seen;
  const take = (el) => seen.push({ cls: el.className, text: el.textContent, fontSize: el.style.fontSize, inert: el.closest('[inert]') !== null });
  const scan = (n) => { if (n instanceof Element) { if (n.matches(SEL)) take(n); n.querySelectorAll(SEL).forEach(take); } };
  new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) scan(n); }).observe(document, { childList: true, subtree: true });
})();`

interface Seen {
  cls: string
  text: string | null
  fontSize: string
  inert: boolean
}

async function readSeen(page: Page): Promise<Seen[]> {
  return page.evaluate(() => (window as unknown as { __ow347?: Seen[] }).__ow347 ?? [])
}

/** 首访的浏览器：向导已走完，但没有 260 的预编记录，启动期副本会挂上（取当前配置的 `baseURL`）。 */
async function firstVisitAtBoot({ baseURL }: { baseURL: string | undefined }, use: (state: never) => Promise<void>): Promise<void> {
  await use(firstRunDismissedStorage(new URL(baseURL!).origin, {}, { precompiled: false }) as never)
}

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
        poppins900Loaded: document.fonts.check('900 16px Poppins'),
        poppinsFaces: [...document.fonts].filter((f) => f.family.includes('Poppins')).map((f) => `${f.weight}:${f.status}`),
      }
    })
    const dir = artifactDir(testInfo)
    const body = JSON.stringify(m, null, 1)
    writeFileSync(join(dir, 'measure.json'), body)
    await testInfo.attach('measure.json', { body, contentType: 'application/json' })
  })
})

test.describe('347 启动期副本（首访）', () => {
  test.use({ storageState: firstVisitAtBoot })

  test('启动期副本与主菜单字样的文字都是 su!webo', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(RECORD_FACES)
    await gotoMainMenuInitial(page)
    const seen = await readSeen(page)
    const copies = seen.filter((s) => s.cls === 'logo-face')
    const faces = seen.filter((s) => s.cls === 'menu-logo-face')
    expect(copies.length, '首访应挂上启动期副本（BootPrecompile）的字样').toBeGreaterThan(0)
    expect(copies.map((s) => s.text)).toEqual(copies.map(() => NAME))
    expect(copies.every((s) => s.inert), '启动期副本落在 inert 之内（不可见、不进读屏）').toBe(true)
    expect(faces.length, '主菜单字样挂上过').toBeGreaterThan(0)
    expect(faces.map((s) => s.text)).toEqual(faces.map(() => NAME))
    expect(errors).toEqual([])
  })
})

test.describe('347 截图（只写文件）', () => {
  test.use({ deviceScaleFactor: 4 })

  test('主菜单字样（DPR 4）、设置页「了解 su!webo」一行（DPR 4）、片头一帧（CSS 像素）', async ({ page }, testInfo) => {
    const dir = artifactDir(testInfo)
    await page.goto('/')
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(dir, 'intro-1200ms.png'), scale: 'css' })
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('menu-logo')).toBeVisible()
    await page.getByTestId('menu-logo').screenshot({ path: join(dir, 'menu-logo-dpr4.png') })
    await openSettings(page)
    const row = page.getByTestId('settings-link-learn-more')
    await expect(row).toContainText(NAME)
    await row.screenshot({ path: join(dir, 'settings-learn-more-dpr4.png') })
  })

  test('设置页「了解 su!webo」一行含 su!webo', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoMainMenuInitial(page)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-learn-more')).toContainText(NAME)
    expect(errors).toEqual([])
  })
})
