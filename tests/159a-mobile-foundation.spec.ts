// #159 第 1、2 节：移动端底座（安全区变量、PWA 清单与 service worker 的注册条件、触屏设置项）与「模式与设备不合」的提示条。
//
// 移动仿真：竖屏 390×844（iPhone 一类），横屏 844×390；`hasTouch` + `isMobile` 让 Chromium 报粗指针、没有精确指针，设备档案判成触屏
// （`src/platform/deviceProfile.ts`，main.ts 写到 `<html data-input>` 上）。转屏用 `page.setViewportSize`（设备档案监听 resize）。
//
// service worker 只在发布构建里注册（`src/platform/serviceWorker.ts`：带测试钩子的 e2e 构建不注册，免得 `page.route` 拦不到、缓存串用例）。
// 所以：普通 e2e 构建里核对「没有注册」；`e2e.mjs --release`（OW_E2E_RELEASE=1）下核对注册了、作用域是站点根。注册条件本身由单测覆盖。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'

const RELEASE = process.env.OW_E2E_RELEASE === '1'
const PORTRAIT = { width: 390, height: 844 }
const LANDSCAPE = { width: 844, height: 390 }

test.use({ viewport: PORTRAIT, hasTouch: true, isMobile: true, deviceScaleFactor: 3 })

/** 应用级菜单光标这一帧写进节点的不透明度（测试钩子 `window.__owMenuCursor`，`src/shell/MenuCursor.svelte`）。 */
async function menuCursorAlpha(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owMenuCursor: () => { alpha: number } }).__owMenuCursor().alpha)
}

/** 根元素上的设备档案（main.ts 写的）。 */
async function deviceAttrs(page: Page): Promise<{ input: string | undefined; orientation: string | undefined }> {
  return page.evaluate(() => ({ input: document.documentElement.dataset.input, orientation: document.documentElement.dataset.orientation }))
}

test.describe('触屏竖屏', () => {
  test('竖屏选 osu! 出「请横屏」提示条；转横屏后自动消失；转回来再出现，可以手动关掉', { tag: '@core' }, async ({ page }) => {
    await gotoSongSelect(page)
    expect(await deviceAttrs(page)).toEqual({ input: 'touch', orientation: 'portrait' })

    const banner = page.getByTestId('mode-fit-banner')
    await expect(banner).toBeVisible()
    await expect(banner).toHaveAttribute('data-advice', 'osu:rotate-landscape')
    await expect(banner).not.toBeEmpty()

    // 不挡操作：提示条之外的点击照常落到下面的屏幕（提示条层不接指针）。
    const layerPointer = await banner.evaluate((el) => getComputedStyle(el.parentElement!).pointerEvents)
    expect(layerPointer).toBe('none')

    await page.setViewportSize(LANDSCAPE)
    await expect.poll(() => deviceAttrs(page)).toEqual({ input: 'touch', orientation: 'landscape' })
    await expect(banner).toHaveCount(0)

    await page.setViewportSize(PORTRAIT)
    await expect(banner).toBeVisible()
    await page.getByTestId('mode-fit-banner-dismiss').click()
    await expect(banner).toHaveCount(0)
    // 关掉的是「这一次」：同一方向上不再出现。
    await page.waitForTimeout(300)
    await expect(banner).toHaveCount(0)
  })

  test('手指点按、拖动时不显示应用级菜单光标（官方 GlobalCursorDisplay：触屏来源且「触屏时显示光标」关着时收起）', async ({ page }) => {
    await gotoSongSelect(page)
    await page.touchscreen.tap(200, 600)
    await page.waitForTimeout(400)
    await page.touchscreen.tap(220, 640)
    await expect.poll(() => menuCursorAlpha(page)).toBe(0)
    // 一直保持收起（不是淡入中间态被读到 0）。
    await page.waitForTimeout(600)
    expect(await menuCursorAlpha(page)).toBe(0)
  })

  test('主菜单上从不出现提示条（不碰许可证归属块）', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(500)
    await expect(page.getByTestId('mode-fit-banner')).toHaveCount(0)
  })

  test('安全区：viewport 带 viewport-fit=cover，--safe-* 变量有值（缺省 0）；注入刘海 / 横条之后提示条让开顶部安全区', async ({ page }) => {
    await gotoSongSelect(page)
    const viewport = await page.locator('meta[name="viewport"]').getAttribute('content')
    expect(viewport).toContain('viewport-fit=cover')

    const readSafe = (): Promise<Record<string, string>> =>
      page.evaluate(() => {
        const probe = document.createElement('div')
        probe.style.cssText = 'position:fixed;padding:var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left)'
        document.body.append(probe)
        const cs = getComputedStyle(probe)
        const out = { top: cs.paddingTop, right: cs.paddingRight, bottom: cs.paddingBottom, left: cs.paddingLeft }
        probe.remove()
        return out
      })
    expect(await readSafe()).toEqual({ top: '0px', right: '0px', bottom: '0px', left: '0px' })

    // 根容器高度 = 视口高（dvh）。
    const appHeight = await page.evaluate(() => document.getElementById('app')!.getBoundingClientRect().height)
    expect(appHeight).toBeGreaterThanOrEqual(PORTRAIT.height - 1)

    const bannerTopBefore = await page.getByTestId('mode-fit-banner').evaluate((el) => el.getBoundingClientRect().top)
    const client = await page.context().newCDPSession(page)
    const override = await client
      .send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: 47, bottom: 34, left: 0, right: 0 } } as never)
      .then(() => true)
      .catch((err: unknown) => String(err))
    if (override !== true) {
      test.info().annotations.push({ type: 'safe-area-override', description: `CDP 不支持安全区仿真，只核对了缺省值：${override}` })
      return
    }
    await expect.poll(readSafe).toEqual({ top: '47px', right: '0px', bottom: '34px', left: '0px' })
    const bannerTopAfter = await page.getByTestId('mode-fit-banner').evaluate((el) => el.getBoundingClientRect().top)
    expect(bannerTopAfter - bannerTopBefore).toBeCloseTo(47, 0)
  })

  test('触屏设置：图形 > 渲染里有「流畅优先」开关，缺省开', async ({ page }) => {
    await gotoSongSelect(page)
    await page.keyboard.press('Control+o')
    const toggle = page.getByTestId('settings-touch-performance-toggle')
    await expect(toggle).toBeAttached({ timeout: 10_000 })
    await expect(toggle).toBeChecked()
  })
})

test.describe('触屏横屏', () => {
  test.use({ viewport: LANDSCAPE })

  test('横屏选 osu! 不提示；切到 catch 提示需要键盘', async ({ page }) => {
    await gotoSongSelect(page)
    expect(await deviceAttrs(page)).toEqual({ input: 'touch', orientation: 'landscape' })
    await page.waitForTimeout(300)
    await expect(page.getByTestId('mode-fit-banner')).toHaveCount(0)
    await page.getByTestId('toolbar-ruleset-catch').click()
    const banner = page.getByTestId('mode-fit-banner')
    await expect(banner).toBeVisible()
    await expect(banner).toHaveAttribute('data-advice', 'catch:needs-keyboard')
    await page.getByTestId('toolbar-ruleset-mania').click()
    await expect(banner).toHaveCount(0)
  })
})

test.describe('桌面（没有触屏）', () => {
  test.use({ viewport: PORTRAIT, hasTouch: false, isMobile: false, deviceScaleFactor: 1 })

  test('窗口拉成竖长条也判成桌面：不出提示条，设置里没有触屏专用项', async ({ page }) => {
    await gotoSongSelect(page)
    expect(await deviceAttrs(page)).toEqual({ input: 'desktop', orientation: 'portrait' })
    await page.waitForTimeout(300)
    await expect(page.getByTestId('mode-fit-banner')).toHaveCount(0)
    // 鼠标来源：菜单光标照常显示（桌面不变）。
    await page.mouse.move(200, 600)
    await page.mouse.move(220, 620)
    await expect.poll(() => menuCursorAlpha(page)).toBe(1)
    await page.keyboard.press('Control+o')
    await expect(page.getByTestId('settings-fps-toggle')).toBeAttached({ timeout: 10_000 })
    await expect(page.getByTestId('settings-touch-performance-toggle')).toHaveCount(0)
    await expect(page.getByTestId('settings-fullscreen')).toHaveCount(0)
  })
})

test.describe('PWA', () => {
  test('清单可取到：名字 osu!next，图标都在，相对地址（根域与 /osu-next/ 两种 base 都对）', async ({ page }) => {
    await page.goto('/')
    const href = await page.locator('link[rel="manifest"]').getAttribute('href')
    expect(href).toMatch(/manifest\.webmanifest$/)
    const manifest = await page.evaluate(async (url) => {
      const res = await fetch(url!)
      return { status: res.status, body: (await res.json()) as { name: string; short_name: string; start_url: string; scope: string; icons: { src: string }[] } }
    }, href)
    expect(manifest.status).toBe(200)
    expect(manifest.body.name).toBe('osu!next')
    expect(manifest.body.short_name).toBe('osu!next')
    expect(manifest.body.start_url).toBe('./')
    expect(manifest.body.scope).toBe('./')
    for (const icon of manifest.body.icons) {
      expect(icon.src.startsWith('/'), icon.src).toBe(false)
      const status = await page.evaluate(async (src) => (await fetch(new URL(src, new URL(document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href)))).status, icon.src)
      expect(status, icon.src).toBe(200)
    }
    const swStatus = await page.evaluate(async () => (await fetch('sw.js')).status)
    expect(swStatus).toBe(200)
  })

  test('service worker：e2e 构建（带测试钩子）不注册；发布构建注册在站点根', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('main-menu').or(page.getByTestId('intro-screen'))).toBeVisible({ timeout: 30_000 })
    if (!RELEASE) {
      await page.waitForTimeout(1000)
      const count = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)
      expect(count).toBe(0)
      return
    }
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)
    expect(new URL(scope).pathname).toBe('/')
  })
})

// 视觉验证用的截图（不断言像素，图由人看）：写进本次运行的结果目录（`.tmp/<槽位>-results/`）。
test.describe('截图', () => {
  test('竖屏提示条、横屏 catch 提示条、触屏偏移向导、触屏设置项', async ({ page }) => {
    const shot = (name: string): Promise<Buffer> => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
    await gotoSongSelect(page)
    await expect(page.getByTestId('mode-fit-banner')).toBeVisible()
    await page.waitForTimeout(600)
    await shot('portrait-osu-banner')

    await page.setViewportSize(LANDSCAPE)
    await expect(page.getByTestId('mode-fit-banner')).toHaveCount(0)
    await page.waitForTimeout(600)
    await shot('landscape-osu-no-banner')
    await page.getByTestId('toolbar-ruleset-catch').tap()
    await expect(page.getByTestId('mode-fit-banner')).toBeVisible()
    await page.waitForTimeout(600)
    await shot('landscape-catch-banner')
    await page.getByTestId('toolbar-ruleset-osu').tap()

    await page.keyboard.press('Control+o')
    const perf = page.getByTestId('settings-touch-performance-toggle')
    await expect(perf).toBeAttached({ timeout: 10_000 })
    await perf.scrollIntoViewIfNeeded()
    await page.waitForTimeout(800)
    await shot('landscape-settings-touch-items')

    const wizardButton = page.getByTestId('settings-audio-offset-wizard')
    await wizardButton.scrollIntoViewIfNeeded()
    await wizardButton.tap()
    await expect(page.getByTestId('offset-wizard')).toBeVisible()
    await page.setViewportSize(PORTRAIT)
    await page.waitForTimeout(600)
    await shot('portrait-offset-wizard-intro')
    await page.getByTestId('offset-wizard-start').tap()
    await expect(page.getByTestId('offset-wizard-pad')).toBeVisible({ timeout: 10_000 })
    await page.waitForTimeout(400)
    await shot('portrait-offset-wizard-pad')
    const pad = await page.getByTestId('offset-wizard-pad').boundingBox()
    test.info().annotations.push({ type: 'offset-pad-size', description: `${pad?.width}x${pad?.height}` })
    expect(pad!.width).toBeGreaterThanOrEqual(240)
  })
})
