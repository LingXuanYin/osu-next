// #160 S3: entering an arcade mode from the roam stage. With Trace selected on the toolbar, Start on the roam stage plays the
// card in Trace (the beatmap comes from the fake mirror, so it is not in the library: the roam cache path). The score lands in the
// arcade store only; the roam history keeps no played outcome for it (the roam profile reads official runs only), and the stream
// still moves on. Radio auto is official-only: on the roam stage its entry ("start from where the radio is") is disabled with a
// reason in an arcade mode, and AT is a plain autoplay run (no radio auto hint).
//
// All network goes to `tests/helpers/fakeMirror31.ts` (synthetic `.osz`, no real network). Screenshots for the visual loop: set
// OW_160D_SHOTS to a directory; unset = the shots test is skipped.

import { expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { enterRoamFromMainMenu, gotoMainMenuInitial } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { ROAM_FAKE_SETS, installFakeMirror, type FakeMirror } from './helpers/fakeMirror31'

async function enterRoamStage(page: Page, baseURL: string | undefined): Promise<FakeMirror> {
  const fake = await installFakeMirror(page, ROAM_FAKE_SETS, new URL(baseURL!).origin)
  await gotoMainMenuInitial(page)
  await enterRoamFromMainMenu(page)
  await expect(page.getByTestId('roam-stage')).toBeVisible()
  await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 20_000 })
  return fake
}

async function selectTrace(page: Page): Promise<void> {
  await page.getByTestId('toolbar-ruleset-trace').click()
  await expect(page.getByTestId('toolbar-ruleset-trace')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('roam-channel')).toHaveAttribute('data-play-mode', 'trace')
}

/** The roam mods drawer in Trace: only the arcade whitelist; turns the given mod on. */
async function pickRoamMod(page: Page, acronym: string): Promise<void> {
  await page.getByTestId('roam-footer-mods').click()
  await expect(page.getByTestId('roam-stage')).toHaveAttribute('data-drawer', 'mods')
  const offered = await page.locator('[data-testid^="roam-mod-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!).filter((id) => id !== 'roam-mod-clear' && id !== 'roam-mods-clear'))
  expect(offered.sort()).toEqual(['roam-mod-at', 'roam-mod-dt', 'roam-mod-ez', 'roam-mod-ht', 'roam-mod-nf'])
  await page.getByTestId(`roam-mod-${acronym.toLowerCase()}`).click()
  await expect(page.getByTestId('roam-footer-mods-summary')).toHaveText(acronym)
  await page.getByTestId('roam-footer-mods').click()
  await expect(page.getByTestId('roam-stage')).toHaveAttribute('data-drawer', 'none')
}

/** Official scores, arcade scores and the roam history in one round trip (a missing database reads as empty). */
async function stores(page: Page): Promise<{ official: { title: string }[]; arcade: { arcade?: string; mode?: string; title: string }[]; history: { beatmapId: number; outcome: string }[] }> {
  return page.evaluate(async () => {
    const read = (name: string, store: string): Promise<unknown[]> =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open(name)
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => resolve([])
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains(store)) {
            db.close()
            resolve([])
            return
          }
          const req = db.transaction(store, 'readonly').objectStore(store).getAll()
          req.onsuccess = () => {
            db.close()
            resolve(req.result)
          }
          req.onerror = () => reject(req.error)
        }
      })
    return {
      official: (await read('osu-web-scores', 'records')) as { title: string }[],
      arcade: (await read('osu-web-arcade-scores', 'records')) as { arcade?: string; mode?: string; title: string }[],
      history: (await read('osu-web-roam-history', 'history')) as { beatmapId: number; outcome: string }[],
    }
  })
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_160D_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`) })
}

test('@core #160 S3: Trace from the roam stage (mirror beatmap), arcade score only, roam history and official board untouched, stream moves on', async ({ page, baseURL }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  const fake = await enterRoamStage(page, baseURL)
  await selectTrace(page)
  // Live run with NF and no input: the object misses, the run cannot fail, so it is stored (autoplay runs are never stored).
  await pickRoamMod(page, 'NF')

  const playedSet = Number(await page.getByTestId('roam-card').getAttribute('data-set-id'))
  const playedTitle = ROAM_FAKE_SETS.find((s) => s.id === playedSet)!.title
  await page.getByTestId('roam-start').click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
  await waitForResultsSettled(page)
  await expect(page.locator('[data-testid="results"] [data-testid="ruleset-icon"][data-mode="trace"]')).toHaveCount(1)

  await expect.poll(async () => (await stores(page)).arcade.length, { timeout: 10_000 }).toBe(1)
  const saved = await stores(page)
  expect(saved.arcade.map((r) => [r.arcade, r.mode, r.title])).toEqual([['trace', 'osu', playedTitle]])
  expect(saved.official).toEqual([])
  // The roam history only has what the engine recommended (Start, prefetch); no played / assisted / auto outcome.
  expect(saved.history.filter((e) => e.outcome !== 'recommended')).toEqual([])

  // Back on the roam stage: the played card left the stream (the next one is on air), the trip log counts no arcade run.
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('roam-stage')).toBeVisible({ timeout: 10_000 })
  const after = await page.evaluate(() => ({
    onAir: Number(document.querySelector('[data-testid="roam-card"]')?.getAttribute('data-set-id')),
    position: document.querySelector('[data-testid="roam-position"]')?.getAttribute('data-position') ?? null,
    trip: document.querySelector('[data-testid="roam-trip"]')?.textContent ?? null,
  }))
  expect(after.onAir).not.toBe(playedSet)
  expect(after.position).toBe('2')
  expect(after.trip).toBeNull()
  expect(fake.strayRequests).toEqual([])
  expect(errors).toEqual([])
})

test('#160 S3: radio auto is not offered in an arcade mode on the roam stage (disabled with a reason); AT is a plain autoplay run', async ({ page, baseURL }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await enterRoamStage(page, baseURL)
  const toggle = page.getByTestId('roam-resume-from-radio')

  // Official: the switch works (on by default), no reason line.
  await page.getByTestId('roam-footer-tuning').click()
  await expect(toggle).toBeEnabled()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('roam-radio-auto-off')).toHaveCount(0)

  // Trace: disabled, shown off, the reason under it; the stored setting is untouched (back to osu! it is on again).
  await selectTrace(page)
  await expect(toggle).toBeDisabled()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('roam-radio-auto-off')).toBeVisible()
  await shot(page, 'desktop-roam-trace-tuning')
  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect(toggle).toBeEnabled()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await selectTrace(page)
  await page.getByTestId('roam-footer-tuning').click()

  // AT in Trace: an autoplay run of the arcade mode, radio auto never takes the run (no hint during play), nothing stored.
  await pickRoamMod(page, 'AT')
  await page.getByTestId('roam-start').click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1500)
  await expect(page.getByTestId('radio-auto-hint')).toHaveCount(0)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-testid="results"] [data-testid="ruleset-icon"][data-mode="trace"]')).toHaveCount(1)
  const saved = await stores(page)
  expect([saved.official.length, saved.arcade.length]).toEqual([0, 0])
  expect(saved.history.filter((e) => e.outcome !== 'recommended')).toEqual([])
  expect(errors).toEqual([])
})

const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const

type Box = { x: number; y: number; w: number; h: number }
/** Banner, roam strip, card title and the whole info block in one round trip (`null` when absent). */
function stageBoxes(page: Page): Promise<Record<'banner' | 'strip' | 'title' | 'info' | 'start', Box | null>> {
  return page.evaluate(() => {
    const box = (sel: string) => {
      const r = document.querySelector(sel)?.getBoundingClientRect()
      return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null
    }
    return {
      banner: box('[data-testid="mode-fit-banner"]'),
      strip: box('[data-testid="roam-strip"]'),
      title: box('[data-testid="roam-title"]'),
      info: box('[data-testid="roam-card"]'),
      start: box('[data-testid="roam-start"]'),
    }
  })
}
/** Same read until two consecutive reads agree (the card slides in on entry; read the settled layout, not a frame mid-transition). */
async function settledBoxes(page: Page): Promise<Awaited<ReturnType<typeof stageBoxes>>> {
  let prev = await stageBoxes(page)
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150)
    const next = await stageBoxes(page)
    if (JSON.stringify(next) === JSON.stringify(prev)) return next
    prev = next
  }
  throw new Error(`stage layout never settled: ${JSON.stringify(prev)}`)
}
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

test.describe('phone landscape banner', () => {
  test.use({ viewport: { width: 844, height: 390 }, ...PHONE })
  test('#160 S3: phone landscape in Trace, the portrait-only banner does not cover the roam strip or the card; dismissed, the layout is back', async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await enterRoamStage(page, baseURL)
    await expect(page.getByTestId('mode-fit-banner')).toHaveCount(0)
    const before = await settledBoxes(page)
    await selectTrace(page)
    await expect(page.getByTestId('mode-fit-banner')).toHaveAttribute('data-advice', 'trace:rotate-portrait-only')
    const withBanner = await settledBoxes(page)
    test.info().annotations.push({ type: 'boxes', description: JSON.stringify({ before, withBanner }) })
    const { banner, strip, title, info, start } = withBanner
    expect(banner && strip && title && info && start, JSON.stringify(withBanner)).toBeTruthy()
    expect(overlaps(banner!, strip!), `banner x strip ${JSON.stringify(withBanner)}`).toBe(false)
    expect(overlaps(banner!, title!), `banner x title ${JSON.stringify(withBanner)}`).toBe(false)
    expect(overlaps(strip!, info!), `strip x info ${JSON.stringify(withBanner)}`).toBe(false)
    expect(start!.y + start!.h, 'start button stays in the viewport').toBeLessThanOrEqual(390)
    await shot(page, 'landscape-banner')

    await page.getByTestId('mode-fit-banner-dismiss').click()
    await expect(page.getByTestId('mode-fit-banner')).toHaveCount(0)
    const after = await settledBoxes(page)
    expect({ strip: after.strip, title: after.title, info: after.info }).toEqual({ strip: before.strip, title: before.title, info: before.info })
    expect(errors).toEqual([])
  })
})

/** Roam stage in Trace with the mods drawer, then the tuning drawer (scrolled to the radio auto switch). */
async function roamShots(page: Page, baseURL: string | undefined, name: string): Promise<void> {
  await enterRoamStage(page, baseURL)
  if (await page.getByTestId('toolbar-mode-menu').isVisible()) {
    await page.getByTestId('toolbar-mode-menu').click()
    await page.getByTestId('toolbar-mode-option-trace').click()
    await expect(page.getByTestId('roam-channel')).toHaveAttribute('data-play-mode', 'trace')
  } else {
    await selectTrace(page)
  }
  await page.waitForTimeout(800)
  await shot(page, `${name}-stage`)
  await page.getByTestId('roam-footer-mods').click()
  await page.waitForTimeout(600)
  await shot(page, `${name}-mods`)
  await page.getByTestId('roam-footer-tuning').click()
  await page.getByTestId('roam-resume-from-radio').scrollIntoViewIfNeeded()
  await page.waitForTimeout(600)
  await shot(page, `${name}-tuning`)
}

test.describe('shots', () => {
  test.skip(!process.env.OW_160D_SHOTS, 'visual loop only (OW_160D_SHOTS)')
  test.describe('phone portrait', () => {
    test.use({ viewport: { width: 390, height: 844 }, ...PHONE })
    test('#160 S3 shots: roam stage in Trace, phone portrait', async ({ page, baseURL }) => {
      test.setTimeout(90_000)
      await roamShots(page, baseURL, 'portrait')
    })
  })
  test.describe('phone landscape', () => {
    test.use({ viewport: { width: 844, height: 390 }, ...PHONE })
    test('#160 S3 shots: roam stage in Trace, phone landscape', async ({ page, baseURL }) => {
      test.setTimeout(90_000)
      await roamShots(page, baseURL, 'landscape')
    })
  })
  test('#160 S3 shots: roam stage in Trace, desktop', async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 1280, height: 720 })
    await roamShots(page, baseURL, 'desktop')
  })
})
