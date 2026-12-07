// #160 Dash: an autoplay run to the results screen; the presentation follows the screen (depth runway in portrait, side
// scroller in landscape) without touching the run; the keyboard moves the runner between lanes.
//
// Readings come from the test hook `window.__owDashTrack()` (`src/arcade/dash/trackHook.ts`), one `page.evaluate` per
// reading (CI renders in software: every locator round trip costs seconds).
// Fixture: a synthetic osu! beatmap (`tests/helpers/arcadeDash.ts`) with a synthesised WAV; no community beatmaps.
// Screenshots for the visual loop: set OW_160C_SHOTS to a directory; unset = none (the visual tour is skipped).

import { expect, type CDPSession, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { buildDashOsz, type DashTrack } from './helpers/arcadeDash'

const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const
const SHOTS = process.env.OW_160C_SHOTS

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function importFixture(page: Page, startMs?: number): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '160c.osz', mimeType: 'application/octet-stream', buffer: buildDashOsz(startMs) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible()
}

/** Picks Dash in the toolbar (the full group on wide screens, the collapsed menu on a phone in portrait). */
async function pickDash(page: Page): Promise<void> {
  const button = page.getByTestId('toolbar-ruleset-dash')
  if (await button.isVisible()) {
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    return
  }
  await page.getByTestId('toolbar-mode-menu').click()
  await page.getByTestId('toolbar-mode-option-dash').click()
  await expect(page.getByTestId('toolbar-mode-menu')).toHaveAttribute('data-mode', 'dash')
}

async function track(page: Page): Promise<DashTrack | null> {
  return page.evaluate(() => (window as unknown as { __owDashTrack?: () => unknown }).__owDashTrack?.() ?? null) as Promise<DashTrack | null>
}

/** Waits until the hook reports `presentation` with at least `minObjects` objects on screen; returns that reading. */
async function waitForTrack(page: Page, presentation: 'depth' | 'side', minObjects = 2): Promise<DashTrack> {
  let last: DashTrack | null = null
  await expect
    .poll(
      async () => {
        last = await track(page)
        return last !== null && last.presentation === presentation && last.objects.length >= minObjects
      },
      { timeout: 30_000, intervals: [250] },
    )
    .toBe(true)
  return last!
}

async function startAutoplay(page: Page): Promise<void> {
  await page.keyboard.press('Control+Enter')
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
}

test('@core #160 Dash: an autoplay run reaches the results screen with the Dash icon', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await importFixture(page)
  await pickDash(page)
  await startAutoplay(page)
  const reading = await waitForTrack(page, 'side')
  expect(reading.canvas.width).toBeGreaterThan(reading.canvas.height)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })
  await waitForResultsSettled(page)
  await expect(page.locator('[data-testid="results"] [data-testid="ruleset-icon"][data-mode="dash"]')).toHaveCount(1)
  expect(errors).toEqual([])
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, ...PHONE })

  test('@core #160 Dash: portrait shows the depth runway, landscape the side scroller, mid-run', async ({ page }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await importFixture(page)
    await pickDash(page)
    await startAutoplay(page)

    const depth = await waitForTrack(page, 'depth', 3)
    await shot(page, 'core-portrait')
    expect(depth.canvas.height).toBeGreaterThan(depth.canvas.width)
    // Perspective: a later object is farther, so higher on screen and smaller.
    const sorted = [...depth.objects].sort((a, b) => a.time - b.time)
    const first = sorted[0]!
    const last = sorted[sorted.length - 1]!
    expect(last.time).toBeGreaterThan(first.time)
    expect(last.y).toBeLessThan(first.y)
    expect(last.scale).toBeLessThan(first.scale)
    // Lanes: left / right of the centre line.
    for (const o of depth.objects) expect(o.lane === 0 ? o.x < depth.canvas.width / 2 : o.x > depth.canvas.width / 2).toBe(true)
    expect(depth.judge[0].x).toBeLessThan(depth.judge[1].x)

    await page.setViewportSize({ width: 844, height: 390 })
    const side = await waitForTrack(page, 'side', 2)
    await shot(page, 'core-landscape')
    expect(side.canvas.width).toBeGreaterThan(side.canvas.height)
    expect(side.trackTimeMs).toBeGreaterThan(depth.trackTimeMs)
    // Tracks: lane 0 upper, lane 1 lower; objects to the right of the judge line, later ones farther right.
    expect(side.judge[0].y).toBeLessThan(side.judge[1].y)
    for (const o of side.objects) expect(Math.abs(o.y - side.judge[o.lane].y)).toBeLessThan(side.canvas.height * 0.15)
    const ahead = side.objects.filter((o) => o.kind !== 'obstacle' && o.time > side.trackTimeMs + 100).sort((a, b) => a.time - b.time)
    // Objects at the same time (one per lane) share an x; only a later object has to be farther right.
    for (let i = 1; i < ahead.length; i++) {
      if (ahead[i]!.time > ahead[i - 1]!.time) expect(ahead[i]!.x).toBeGreaterThan(ahead[i - 1]!.x)
      else expect(ahead[i]!.x).toBeCloseTo(ahead[i - 1]!.x, 3)
    }
    expect(side.runner.x).toBeLessThan(side.judge[0].x)

    await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })
    expect(errors).toEqual([])
  })
})

test('#160 Dash: the lane keys move the runner (D / F / left / up to lane 0, J / K / right / down to lane 1)', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  // Nothing to hit for the first 60 s: unhit notes and crashes would fail the run (and stop the input) before the last key.
  // 20 s was not enough on a slow CI runner: six key round trips took 19.85 s there (full run 47745254248).
  const leadMs = 60_000
  await importFixture(page, leadMs)
  await pickDash(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await waitForTrack(page, 'side', 0)
  for (const [key, lane] of [
    ['j', 1],
    ['d', 0],
    ['ArrowDown', 1],
    ['ArrowUp', 0],
    ['k', 1],
    ['f', 0],
  ] as const) {
    await page.keyboard.press(key)
    await expect.poll(async () => (await track(page))?.runner.lane, { timeout: 5_000 }).toBe(lane)
  }
  expect((await track(page))!.trackTimeMs).toBeLessThan(leadMs - 1300)
  expect(errors).toEqual([])
})

// ---- visual tour (only with OW_160C_SHOTS) --------------------------------------------------------------------------

async function burst(page: Page, prefix: string, count: number, gapMs: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    const t = (await track(page))?.trackTimeMs ?? -1
    await shot(page, `${prefix}-${i}-t${Math.round(t)}`)
    await page.waitForTimeout(gapMs)
  }
}

/** The import toast would cover the HUD in every shot: wait for it to expire (12 s) before starting. */
async function waitForToastsGone(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="notification-item"]')).toHaveCount(0, { timeout: 30_000 })
}

test.describe('visual tour', () => {
  test.skip(!SHOTS, 'set OW_160C_SHOTS to take the visual loop screenshots')

  test('desktop 1280 x 720 autoplay', async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width: 1280, height: 720 })
    await importFixture(page)
    await pickDash(page)
    await waitForToastsGone(page)
    await startAutoplay(page)
    await waitForTrack(page, 'side', 1)
    await burst(page, 'desktop', 8, 1400)
  })

  test.describe('phone tour', () => {
    test.use({ viewport: { width: 390, height: 844 }, ...PHONE })

    test('portrait, rotation, landscape; then 4x CPU slowdown', async ({ page }) => {
      test.setTimeout(240_000)
      await importFixture(page)
      await pickDash(page)
      await waitForToastsGone(page)
      await startAutoplay(page)
      await waitForTrack(page, 'depth', 1)
      await burst(page, 'portrait', 3, 1000)
      await shot(page, 'rotate-before')
      await page.setViewportSize({ width: 844, height: 390 })
      await waitForTrack(page, 'side', 0)
      await shot(page, 'rotate-after')
      await burst(page, 'landscape', 4, 1000)
      await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })
      await page.getByTestId('results-back').click()
      await page.setViewportSize({ width: 390, height: 844 })
      const cdp: CDPSession = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await startAutoplay(page)
      await waitForTrack(page, 'depth', 1)
      await burst(page, 'cpu4x-portrait', 4, 1500)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    })

    test('portrait: misses and a crash (the runner parked in lane 1)', async ({ page }) => {
      test.setTimeout(120_000)
      await importFixture(page)
      await pickDash(page)
      await waitForToastsGone(page)
      await page.getByTestId('start-difficulty').first().click()
      await waitForTrack(page, 'depth', 1)
      await page.keyboard.press('j')
      await shot(page, 'miss-portrait-0')
      // The first obstacle (lane 1, 3750 ms) hits the parked runner: shoot inside the crash effect.
      await expect.poll(async () => (await track(page))?.trackTimeMs ?? 0, { timeout: 20_000, intervals: [30] }).toBeGreaterThan(3790)
      await shot(page, 'miss-portrait-crash')
    })
  })
})
