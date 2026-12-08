// #192 U1: the phone shell. Toolbar (portrait / landscape), one-tap browser fullscreen, the touch pause button in gameplay,
// phone notification banners and panel, close controls on the shell overlays, and the first-run wizard on a portrait phone.
// Fixtures are synthetic (generated audio + hand-written .osu); no community beatmaps.
// Screenshots for the visual loop: set OW_192A_SHOTS to a directory; unset = none.

import { expect, type Browser, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { FIRST_VISIT_STORAGE } from './helpers/firstRunStorage41'
import { maniaMap, osuMap } from './helpers/visibility22h4-fixtures'

const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const
const PORTRAIT = { width: 390, height: 844 } as const
const LANDSCAPE = { width: 844, height: 390 } as const
const DESKTOP = { width: 1280, height: 720 } as const

async function shot(page: Page, name: string): Promise<void> {
  const d = process.env.OW_192A_SHOTS
  if (!d) return
  mkdirSync(d, { recursive: true })
  await page.screenshot({ path: join(d, `${name}.png`) })
}

async function phonePage(browser: Browser, viewport: { width: number; height: number }, baseURL: string | undefined, opts: { firstVisit?: boolean; touch?: boolean } = {}): Promise<Page> {
  const context = await browser.newContext({
    viewport,
    baseURL,
    ...(opts.touch === false ? {} : PHONE),
    ...(opts.firstVisit ? { storageState: FIRST_VISIT_STORAGE } : {}),
  })
  return context.newPage()
}

/** Taps on a touch context (a real finger: pointerType 'touch', so the menu cursor stays hidden), clicks on a desktop one. */
async function press(page: Page, testId: string): Promise<void> {
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0)
  const target = page.getByTestId(testId).first()
  if (touch) await target.tap()
  else await target.click()
}

async function toTopLevelMenu(page: Page): Promise<void> {
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 20_000 })
  if ((await menu.getAttribute('data-stage')) === 'initial') await press(page, 'menu-logo')
  await expect(menu).toHaveAttribute('data-stage', 'topLevel')
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await page.waitForTimeout(800)
}

async function startMap(page: Page, osz: Buffer, name: string): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  const start = page.getByTestId('start-difficulty').first()
  await expect(start).toBeVisible({ timeout: 20_000 })
  await press(page, 'start-difficulty')
  await waitForGameplayPlaying(page)
}

test.describe('screenshots', () => {
  test.skip(!process.env.OW_192A_SHOTS, 'visual loop only')
  test.setTimeout(300_000)

  for (const [tag, viewport] of [['p', PORTRAIT], ['l', LANDSCAPE]] as const) {
    test(`shell ${tag}`, async ({ browser, baseURL }) => {
      const page = await phonePage(browser, viewport, baseURL)
      await toTopLevelMenu(page)
      await shot(page, `${tag}-01-menu-toolbar`)
      if (tag === 'p') {
        await page.getByTestId('toolbar-mode-menu').tap()
        await page.waitForTimeout(400)
        await shot(page, `${tag}-02-mode-menu`)
        await page.getByTestId('toolbar-mode-sheet-close').tap()
        await expect(page.getByTestId('toolbar-mode-sheet')).toHaveCount(0)
      }
      await page.evaluate(() => {
        const push = (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification
        push('Import failed: the archive has no beatmap file.')
        push('Second notice with a slightly longer message so the banner has to wrap onto two lines.')
        push('Third notice')
      })
      await page.waitForTimeout(900)
      await shot(page, `${tag}-03-toasts`)
      await page.getByTestId('toolbar-notifications').tap()
      await page.waitForTimeout(900)
      await shot(page, `${tag}-04-notification-panel`)
      await page.getByTestId('toolbar-notifications').tap()
      await page.waitForTimeout(900)
      await page.getByTestId('toolbar-jukebox-toggle').tap()
      await page.waitForTimeout(900)
      await shot(page, `${tag}-05-jukebox`)
      await page.getByTestId('now-playing-close').tap()
      await page.waitForTimeout(900)
      if (await page.getByTestId('toolbar-user').isVisible()) {
        await page.getByTestId('toolbar-user').tap()
        await page.waitForTimeout(900)
        await shot(page, `${tag}-05b-login`)
      }
      await page.context().close()
    })

    test(`first run ${tag}`, async ({ browser, baseURL }) => {
      const page = await phonePage(browser, viewport, baseURL, { firstVisit: true })
      await page.goto('/')
      await expect(page.getByTestId('first-run-setup')).toBeVisible({ timeout: 25_000 })
      await page.waitForTimeout(1200)
      await shot(page, `${tag}-06-first-run-1`)
      await page.getByTestId('first-run-next').tap()
      await page.waitForTimeout(1200)
      await shot(page, `${tag}-07-first-run-2`)
      await page.context().close()
    })

    test(`gameplay ${tag}`, async ({ browser, baseURL }) => {
      const page = await phonePage(browser, viewport, baseURL)
      const { osz, name } = osuMap(-19201)
      await startMap(page, osz, name)
      await page.waitForTimeout(2500)
      await shot(page, `${tag}-08-gameplay-osu`)
      await page.getByTestId('touch-pause-button').tap()
      await expect(page.getByTestId('pause-menu')).toBeVisible()
      await page.waitForTimeout(600)
      await shot(page, `${tag}-09-pause`)
      // Autoplay (Ctrl+Enter from song select): the same corner pauses the replay clock, then offers resume / quit.
      await page.getByTestId('pause-quit').tap()
      await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
      await page.keyboard.press('Control+Enter')
      await waitForGameplayPlaying(page)
      await page.waitForTimeout(1500)
      await page.getByTestId('touch-pause-button').tap()
      await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'replayPaused')
      await page.waitForTimeout(400)
      await shot(page, `${tag}-09b-autoplay-paused`)
      await page.context().close()
      const page2 = await phonePage(browser, viewport, baseURL)
      const m = maniaMap(-19202)
      await startMap(page2, m.osz, m.name)
      await page2.waitForTimeout(2500)
      await shot(page2, `${tag}-10-gameplay-mania`)
      await page2.context().close()
    })
  }

  test('desktop', async ({ browser, baseURL }) => {
    const page = await phonePage(browser, DESKTOP, baseURL, { touch: false })
    await toTopLevelMenu(page)
    await shot(page, 'd-01-menu-toolbar')
    const { osz, name } = osuMap(-19203)
    await startMap(page, osz, name)
    await page.waitForTimeout(2500)
    await shot(page, 'd-08-gameplay-osu')
    await page.context().close()
  })
})

// ---------------------------------------------------------------------------------------------------------------------------
// @core: the phone shell (portrait 390x844 touch) and the desktop control that must not change.

interface Box { x: number; y: number; w: number; h: number }
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5
const TAP = 44 - 0.5

test.describe('portrait phone', () => {
  test.use({ viewport: PORTRAIT, ...PHONE })

  test('@core #192 U1: portrait toolbar (44 px, no dead gap), fullscreen button, mode sheet, two-banner notifications with 44 px close and swipe-up, panel close, now-playing close, first-run fits', async ({ page, browser, baseURL }) => {
    test.setTimeout(150_000)
    await toTopLevelMenu(page)

    // Toolbar: one row, safe-top + 44 px; every visible button a 44 x 44 target inside the viewport, no two overlapping, the last one at the right edge.
    const bar = await page.evaluate(() => {
      const box = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
      const root = document.querySelector('[data-testid="toolbar"]')!
      const buttons = [...root.querySelectorAll('.toolbar-btn')]
        .filter((b) => b.getBoundingClientRect().width > 0)
        .map((b) => ({ id: b.getAttribute('data-testid') ?? '', ...box(b) }))
      return { vw: innerWidth, bar: box(root), buttons }
    })
    expect(bar.bar.h, 'toolbar height').toBeGreaterThanOrEqual(TAP)
    expect(bar.buttons.map((b) => b.id)).toEqual(expect.arrayContaining(['toolbar-home', 'toolbar-mode-menu', 'toolbar-fullscreen', 'toolbar-notifications', 'toolbar-settings']))
    for (const b of bar.buttons) {
      expect(Math.min(b.w, b.h), `${b.id} ${JSON.stringify(b)}`).toBeGreaterThanOrEqual(TAP)
      expect(b.x, b.id).toBeGreaterThanOrEqual(-0.5)
      expect(b.x + b.w, b.id).toBeLessThanOrEqual(bar.vw + 0.5)
    }
    for (let i = 0; i < bar.buttons.length; i++) for (let j = i + 1; j < bar.buttons.length; j++) expect(overlaps(bar.buttons[i], bar.buttons[j]), `${bar.buttons[i].id} x ${bar.buttons[j].id}`).toBe(false)
    expect(Math.max(...bar.buttons.map((b) => b.x + b.w)), 'no dead gap at the right edge').toBeGreaterThanOrEqual(bar.vw - 8)
    await expect(page.getByTestId('toolbar-fullscreen')).toHaveAttribute('data-mode', /^(toggle|guide)$/)

    // The portrait main menu's mode pill opens the toolbar's mode sheet (the same sheet and the same open state as the toolbar pill).
    await page.getByTestId('menu-mode-pill').tap()
    await expect(page.getByTestId('toolbar-mode-sheet')).toBeVisible()
    await expect(page.getByTestId('toolbar-mode-sheet')).toHaveCount(1)
    await expect(page.getByTestId('toolbar-mode-menu')).toHaveAttribute('aria-expanded', 'true')
    await page.getByTestId('toolbar-mode-sheet-close').tap()
    await expect(page.getByTestId('toolbar-mode-sheet')).toHaveCount(0)
    await expect(page.getByTestId('toolbar-mode-menu')).toHaveAttribute('aria-expanded', 'false')

    // Mode picker: a bottom sheet with 8 rows of at least 44 px; its close button closes it; a row picks the mode and closes it.
    const pill = page.getByTestId('toolbar-mode-menu')
    await pill.tap()
    await expect(page.getByTestId('toolbar-mode-sheet')).toBeVisible()
    const rows = await page.locator('[data-testid^="toolbar-mode-option-"]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
    expect(rows).toHaveLength(8)
    expect(Math.min(...rows), JSON.stringify(rows)).toBeGreaterThanOrEqual(TAP)
    await page.getByTestId('toolbar-mode-sheet-close').tap()
    await expect(page.getByTestId('toolbar-mode-sheet')).toHaveCount(0)
    await pill.tap()
    await page.getByTestId('toolbar-mode-option-mania').tap()
    await expect(page.getByTestId('toolbar-mode-sheet')).toHaveCount(0)
    await expect(pill).toHaveAttribute('data-mode', 'mania')

    // Notifications: full-width banners under the toolbar, two at most, a 44 px close each.
    await page.evaluate(() => {
      const push = (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification
      push('first')
      push('second')
      push('third')
    })
    await page.waitForTimeout(700)
    const banners = await page.evaluate(() => {
      const box = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
      const shown = [...document.querySelectorAll('[data-testid="notification-live-region"] .notification-slot:not([data-leaving])')].filter((s) => s.getBoundingClientRect().height > 0)
      return {
        vw: innerWidth,
        toolbarBottom: document.querySelector('[data-testid="toolbar"]')!.getBoundingClientRect().bottom,
        cards: shown.map((s) => ({ text: s.textContent?.trim() ?? '', card: box(s.querySelector('.notification-item')!), close: box(s.querySelector('.dismiss')!) })),
      }
    })
    expect(banners.cards.map((c) => c.text)).toEqual(expect.arrayContaining(['third', 'second']))
    expect(banners.cards).toHaveLength(2)
    for (const c of banners.cards) {
      expect(c.card.y, 'banner below the toolbar').toBeGreaterThanOrEqual(banners.toolbarBottom - 0.5)
      expect(c.card.w, 'banner spans the width').toBeGreaterThanOrEqual(banners.vw - 2 * 8 - 1)
      expect(Math.min(c.close.w, c.close.h), 'banner close').toBeGreaterThanOrEqual(TAP)
    }
    // Swipe one up: it leaves the tray for the panel (badge unchanged: still unread), the hidden one comes out.
    const trayTexts = () => page.locator('[data-testid="notification-live-region"] .notification-slot:not([data-leaving]) .message').allTextContents()
    const top = page.locator('[data-testid="notification-live-region"] .notification-slot:not([data-leaving]):visible .notification-item').first()
    const swiped = ((await top.locator('.message').textContent()) ?? '').trim()
    const tb = (await top.boundingBox())!
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: tb.x + tb.width / 2, y }] })
    await touch('touchStart', tb.y + tb.height / 2)
    for (let i = 1; i <= 6; i++) await touch('touchMove', tb.y + tb.height / 2 - i * 12)
    // Hold still before lifting (a drag, not a fling): a flung synthetic touch leaves Chromium's gesture pipeline swallowing the next tap's click.
    await page.waitForTimeout(250)
    await touch('touchMove', tb.y + tb.height / 2 - 6 * 12)
    await touch('touchEnd', 0)
    await expect.poll(async () => (await trayTexts()).map((x) => x.trim()).sort()).toEqual(['first', 'second', 'third'].filter((x) => x !== swiped))
    await expect.poll(() => page.locator('[data-testid="notification-live-region"] .notification-slot:not([data-leaving]):visible').count()).toBe(2)
    await expect(page.getByTestId('toolbar-notification-badge')).toHaveText('3')
    // Close with the x right away (the swiped banner is still fading out above): that one leaves the tray.
    const closing = page.locator('[data-testid="notification-live-region"] .notification-slot:not([data-leaving]):visible').first()
    const closed = ((await closing.locator('.message').textContent()) ?? '').trim()
    await closing.locator('.dismiss').tap()
    await expect.poll(async () => (await trayTexts()).map((x) => x.trim())).toEqual(['first', 'second', 'third'].filter((x) => x !== swiped && x !== closed))

    // Panel: full width, an on-screen 44 px close, and a tap below it closes it too.
    await page.getByTestId('toolbar-notifications').tap()
    const panel = page.getByTestId('notification-panel')
    await expect(panel).toHaveAttribute('data-open', 'true')
    const pg = await page.evaluate(() => {
      const r = (id: string) => { const b = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }
      return { vw: innerWidth, panel: r('notification-panel'), close: r('notification-panel-close') }
    })
    expect(pg.panel.w).toBeGreaterThanOrEqual(pg.vw - 1)
    expect(Math.min(pg.close.w, pg.close.h)).toBeGreaterThanOrEqual(TAP)
    await page.getByTestId('notification-panel-close').tap()
    await expect(panel).toHaveAttribute('data-open', 'false')
    await page.getByTestId('toolbar-notifications').tap()
    await expect(panel).toHaveAttribute('data-open', 'true')
    await page.touchscreen.tap(195, 830)
    await expect(panel).toHaveAttribute('data-open', 'false')

    // Jukebox: an on-screen 44 px close.
    await page.getByTestId('toolbar-jukebox-toggle').tap()
    await expect(page.getByTestId('jukebox-popover')).toHaveAttribute('data-open', 'true')
    // The popover pops in from 0.9 scale; read the button once it has settled.
    await expect.poll(async () => { const b = await page.getByTestId('now-playing-close').boundingBox(); return b ? Math.min(b.width, b.height) : 0 }).toBeGreaterThanOrEqual(TAP)
    await page.getByTestId('now-playing-close').tap()
    await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)

    // First run on a portrait phone: every control inside the viewport, a 44 px close, an opaque backdrop.
    const fresh = await browser.newContext({ viewport: PORTRAIT, baseURL, ...PHONE, storageState: FIRST_VISIT_STORAGE })
    const fp = await fresh.newPage()
    await fp.goto('/')
    await expect(fp.getByTestId('first-run-setup')).toBeVisible({ timeout: 25_000 })
    await fp.waitForTimeout(1000)
    for (const step of [0, 1]) {
      if (step === 1) {
        await fp.getByTestId('first-run-next').tap()
        await fp.waitForTimeout(1000)
      }
      const fit = await fp.evaluate(() => {
        const root = document.querySelector('[data-testid="first-run-setup"]')!
        const out = [...root.querySelectorAll('button, input')]
          .map((el) => { const r = el.getBoundingClientRect(); return { label: (el.getAttribute('data-testid') ?? el.textContent ?? '').trim().slice(0, 30), x: r.x, right: r.right, w: r.width, h: r.height } })
          .filter((r) => r.w > 0 && r.h > 0)
        const close = root.querySelector('.frs-close')!.getBoundingClientRect()
        return { vw: innerWidth, out, close: { w: close.width, h: close.height }, backdrop: getComputedStyle(root.querySelector('.frs-backdrop')!).backgroundColor }
      })
      for (const c of fit.out) {
        expect(c.x, `step ${step}: ${c.label}`).toBeGreaterThanOrEqual(-0.5)
        expect(c.right, `step ${step}: ${c.label}`).toBeLessThanOrEqual(fit.vw + 0.5)
      }
      expect(Math.min(fit.close.w, fit.close.h)).toBeGreaterThanOrEqual(TAP)
      expect(fit.backdrop, 'opaque backdrop').toMatch(/^rgb\(/)
    }
    await fresh.close()

    // Desktop control: no fullscreen button, the mode buttons are in the bar.
    const desk = await browser.newContext({ viewport: DESKTOP, baseURL, hasTouch: false, isMobile: false })
    const dp = await desk.newPage()
    await toTopLevelMenu(dp)
    await expect(dp.getByTestId('toolbar-fullscreen')).toHaveCount(0)
    await expect(dp.getByTestId('toolbar-ruleset-osu')).toBeVisible()
    await desk.close()
  })

  test('@core #192 U1: touch pause button: one tap pauses a live Trace run without reaching the play area; autoplay pauses and resumes the replay clock, quit leaves', async ({ page }) => {
    test.setTimeout(150_000)
    await gotoSongSelect(page)
    const { osz, name } = osuMap(-19211)
    await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: osz })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('toolbar-mode-menu').tap()
    await page.getByTestId('toolbar-mode-option-trace').tap()
    await expect(page.getByTestId('toolbar-mode-menu')).toHaveAttribute('data-mode', 'trace')

    // Live Trace run (the whole canvas is a tap zone): the button is a 44 px target in the top centre, clear of every HUD element,
    // and the tap that pauses never reaches the stage.
    await page.getByTestId('start-difficulty').first().tap()
    await waitForGameplayPlaying(page)
    const button = page.getByTestId('touch-pause-button')
    await expect(button).toBeVisible()
    const layout = await page.evaluate(() => {
      const box = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
      const hud = ['hud-health', 'hud-score-box', 'hud-accuracy-box', 'hud-combo-box', 'hud-song-progress', 'hold-for-menu']
        .flatMap((id) => [...document.querySelectorAll(`[data-testid="${id}"]`)])
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => ({ id: el.getAttribute('data-testid'), ...box(el) }))
      const stage = document.querySelector('[data-testid="playfield-stage"]')!
      const w = window as unknown as { __u1StageHits: number }
      w.__u1StageHits = 0
      for (const type of ['pointerdown', 'touchstart', 'mousedown']) stage.addEventListener(type, () => w.__u1StageHits++, true)
      return { vw: innerWidth, button: box(document.querySelector('[data-testid="touch-pause-button"]')!), hud }
    })
    expect(Math.min(layout.button.w, layout.button.h)).toBeGreaterThanOrEqual(TAP)
    expect(Math.abs(layout.button.x + layout.button.w / 2 - layout.vw / 2), 'top centre').toBeLessThan(2)
    for (const h of layout.hud) expect(overlaps(layout.button, h), `pause button x ${h.id}`).toBe(false)
    await button.tap()
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
    await expect(page.getByTestId('pause-quit')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __u1StageHits: number }).__u1StageHits), 'the pause tap is not play input').toBe(0)
    await page.getByTestId('pause-quit').tap()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })

    // Autoplay: tap = replay pause (no pause menu), then resume / quit buttons of the same size.
    await page.keyboard.press('Control+Enter')
    await waitForGameplayPlaying(page)
    await expect(page.getByTestId('touch-pause')).toHaveAttribute('data-phase', 'watching')
    await page.getByTestId('touch-pause-button').tap()
    const gameplay = page.getByTestId('gameplay')
    await expect(gameplay).toHaveAttribute('data-play-state', 'replayPaused')
    await expect(page.getByTestId('pause-quit')).toHaveCount(0)
    for (const id of ['touch-pause-resume', 'touch-pause-quit']) {
      const b = (await page.getByTestId(id).boundingBox())!
      expect(Math.min(b.width, b.height), id).toBeGreaterThanOrEqual(TAP)
    }
    await page.getByTestId('touch-pause-resume').tap()
    await expect(gameplay).toHaveAttribute('data-play-state', 'playing')
    await page.getByTestId('touch-pause-button').tap()
    await expect(gameplay).toHaveAttribute('data-play-state', 'replayPaused')
    await page.getByTestId('touch-pause-quit').tap()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
  })
})

// The portrait toolbar's mode pill never shows a clipped name: at 360 / 375 / 390 / 412 px wide, for every mode and the longest
// translated names (arcade modes in zh / ja; the official names are not translated), the name is either shown whole
// (scrollWidth <= clientWidth) or not shown at all, and then the button's accessible name still carries it.
const ALL_MODES = ['osu', 'taiko', 'catch', 'mania', 'trace', 'dash', 'scanline', 'bounce'] as const
const ARCADE_MODES = ['trace', 'dash', 'scanline', 'bounce'] as const
test('#192 U1: portrait mode pill shows no clipped name at 360 / 375 / 390 / 412 px, every mode, en / zh / ja', async ({ browser, baseURL }) => {
  test.setTimeout(240_000)
  const problems: string[] = []
  for (const [locale, modes] of [['en-US', ALL_MODES], ['zh-CN', ARCADE_MODES], ['ja-JP', ARCADE_MODES]] as const) {
    const context = await browser.newContext({ viewport: PORTRAIT, baseURL, locale, ...PHONE })
    const page = await context.newPage()
    await toTopLevelMenu(page)
    for (const mode of modes) {
      await page.setViewportSize(PORTRAIT)
      await page.getByTestId('toolbar-mode-menu').tap()
      const option = page.getByTestId(`toolbar-mode-option-${mode}`)
      await expect(option).toBeVisible()
      const name = ((await option.textContent()) ?? '').trim()
      expect(name, `${locale} ${mode}: option name`).not.toBe('')
      await option.tap()
      await expect(page.getByTestId('toolbar-mode-sheet')).toHaveCount(0)
      await expect(page.getByTestId('toolbar-mode-menu')).toHaveAttribute('data-mode', mode)
      for (const width of [360, 375, 390, 412]) {
        await page.setViewportSize({ width, height: PORTRAIT.height })
        const r = await page.evaluate(() => {
          const btn = document.querySelector('[data-testid="toolbar-mode-menu"]')!
          const label = btn.querySelector('.mode-pill-label') as HTMLElement | null
          const lb = label?.getBoundingClientRect()
          const cs = label ? getComputedStyle(label) : null
          const shown = !!label && !!lb && lb.width > 0 && cs!.display !== 'none' && cs!.visibility !== 'hidden'
          const b = btn.getBoundingClientRect()
          return { vw: innerWidth, shown, text: label?.textContent?.trim() ?? '', sw: label?.scrollWidth ?? 0, cw: label?.clientWidth ?? 0, aria: btn.getAttribute('aria-label') ?? '', x: b.x, r: b.right, w: b.width, h: b.height }
        })
        const where = `${locale} ${mode} @${width}`
        if (r.shown) {
          if (r.sw > r.cw) problems.push(`${where}: name clipped (scrollWidth ${r.sw} > clientWidth ${r.cw})`)
          if (r.text !== name) problems.push(`${where}: shows "${r.text}", not "${name}"`)
        } else if (!r.aria.includes(name)) problems.push(`${where}: name hidden and aria-label "${r.aria}" lacks "${name}"`)
        if (Math.min(r.w, r.h) < TAP) problems.push(`${where}: pill ${r.w}x${r.h} under 44`)
        if (r.x < -0.5 || r.r > r.vw + 0.5) problems.push(`${where}: pill outside the viewport (${r.x}..${r.r} of ${r.vw})`)
        if (mode === modes[modes.length - 1] || mode === 'mania') await shot(page, `pill-${locale}-${mode}-${width}`)
      }
    }
    await context.close()
  }
  expect(problems).toEqual([])
})

test('#192 U1: desktop gameplay has no touch pause button', async ({ page }) => {
  test.setTimeout(90_000)
  await page.setViewportSize(DESKTOP)
  const { osz, name } = osuMap(-19212)
  await startMap(page, osz, name)
  await expect(page.getByTestId('touch-pause')).toHaveCount(0)
})
