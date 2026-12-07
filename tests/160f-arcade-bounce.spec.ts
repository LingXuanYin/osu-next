// #160 Bounce (rhythm brick breaker) end to end. A phone in portrait: an autoplay run catches every note, breaks bricks and
// reaches the results; a live run where a real touch drag (CDP touch events) catches the notes the finger is under and
// misses the ones it is not. Readings come from the renderer hook (`__owBounce`) and the judge (`__owGameplayRuleset`),
// each in one `page.evaluate` (software rendering in CI makes every round trip slow).
//
// Fixture: a synthetic osu! beatmap (circles in a zigzag, 600 ms apart, HP 0 for the gentlest drain) with a
// synthesised WAV; no community beatmaps. Screenshots for the visual loop: set OW_160F_SHOTS to a directory; unset = the
// screenshot test is skipped.

import { expect, type CDPSession, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { BOUNCE_CIRCLES, buildBounceOsz, readBounce, selectBounce, type BounceReading } from './helpers/arcadeBounce'

const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const
const GREAT = 5
const MISS = 1
const SHOTS = process.env.OW_160F_SHOTS

async function importAndSelect(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '160f.osz', mimeType: 'application/octet-stream', buffer: buildBounceOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await selectBounce(page)
}

async function finishRunToResults(page: Page): Promise<void> {
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
  await waitForResultsSettled(page)
}

function must(reading: BounceReading | null): BounceReading {
  expect(reading, 'the Bounce hooks are installed').not.toBeNull()
  return reading!
}

test.describe('phone portrait', () => {
  test.use({ viewport: { width: 390, height: 844 }, ...PHONE })

  test('@core #160 Bounce: an autoplay run on a phone in portrait catches every note, breaks bricks and reaches the results', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await importAndSelect(page)
    // Bounce suggests portrait, the phone is portrait: no banner.
    await expect(page.getByTestId('mode-fit-banner')).toHaveCount(0)
    await page.keyboard.press('Control+Enter')
    await waitForGameplayPlaying(page, 30_000)

    // Mid-run, in one round trip: the first half of the notes are caught and their balls have broken bricks.
    const half = BOUNCE_CIRCLES[8]!
    const mid = must(await readBounce(page, half.t + 700, 60_000))
    expect(mid.totalBricks).toBe(BOUNCE_CIRCLES.length)
    expect(mid.fruits.map((f) => f.time)).toEqual(BOUNCE_CIRCLES.map((c) => c.t))
    const judged = mid.fruits.filter((f) => f.result !== null)
    expect(judged.length, `judged by ${mid.trackTimeMs} ms`).toBeGreaterThanOrEqual(9)
    expect(judged.every((f) => f.result === GREAT), JSON.stringify(judged.map((f) => f.result))).toBe(true)
    expect(mid.bricksBroken).toBeGreaterThanOrEqual(8)
    expect(mid.canvas.width).toBeCloseTo(390, 0)

    await finishRunToResults(page)
    await expect(page.locator('[data-testid="results"] [data-testid="ruleset-icon"][data-mode="bounce"]')).toHaveCount(1)
    expect(errors).toEqual([])
  })

  test('@gpu #160 Bounce: a real touch drag catches the notes under the finger and misses the ones it is not under', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await importAndSelect(page)
    await page.getByTestId('start-difficulty').first().click()
    await waitForGameplayPlaying(page, 30_000)
    const start = must(await readBounce(page))
    const canvasX = (x: number): number => start.canvas.left + start.inner.x + x * start.inner.width
    const y = start.canvas.top + start.canvas.height * 0.93
    const fruits = start.fruits
    const cdp: CDPSession = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number): Promise<unknown> =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 6, radiusY: 6, force: 1 }] })

    // Six notes followed by the finger (a short drag of four moves to each), then two with the finger on the far side.
    const followed = 6
    const plan = fruits.slice(0, followed + 2).map((f, i) => (i < followed ? f.x : f.x < 0.5 ? 1 : 0))
    let fingerX = plan[0]!
    await touch('touchStart', canvasX(fingerX))
    for (let i = 1; i < plan.length; i++) {
      must(await readBounce(page, fruits[i - 1]!.time + 80))
      const goal = plan[i]!
      for (let k = 1; k <= 4; k++) await touch('touchMove', canvasX(fingerX + ((goal - fingerX) * k) / 4))
      fingerX = goal
    }
    const after = must(await readBounce(page, fruits[plan.length - 1]!.time + 200))
    if (SHOTS !== undefined) {
      mkdirSync(join(SHOTS, 'portrait-touch-miss'), { recursive: true })
      await page.screenshot({ path: join(SHOTS, 'portrait-touch-miss', 'miss.png') })
    }
    await touch('touchEnd', 0)
    const results = after.fruits.slice(0, plan.length).map((f) => f.result)
    expect(results.slice(0, followed).filter((r) => r === GREAT).length, JSON.stringify(results)).toBeGreaterThanOrEqual(followed - 1)
    expect(results.slice(followed), JSON.stringify(results)).toEqual([MISS, MISS])
    expect(after.bricksBroken).toBeGreaterThan(0)
    // The rest of the notes are left to miss (the run may fail at the end); the catching is what this test is about.
    expect(errors).toEqual([])
  })
})

// ---- screenshots for the visual loop (only with OW_160F_SHOTS) --------------------------------------------------------

async function shootAutoplay(page: Page, name: string, cpuThrottle = 1): Promise<void> {
  const dir = join(SHOTS!, name)
  mkdirSync(dir, { recursive: true })
  await importAndSelect(page)
  await page.screenshot({ path: join(dir, '0-songselect.png') })
  if (cpuThrottle > 1) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottle })
  }
  await page.keyboard.press('Control+Enter')
  await waitForGameplayPlaying(page, 60_000)
  for (const [label, t] of [['1-early', 2300], ['2-catch', BOUNCE_CIRCLES[5]!.t + 120], ['3-shatter', BOUNCE_CIRCLES[9]!.t + 330], ['4-late', BOUNCE_CIRCLES[15]!.t + 200]] as const) {
    const reading = must(await readBounce(page, t, 60_000))
    await page.screenshot({ path: join(dir, `${label}.png`) })
    writeFileSync(join(dir, `${label}.json`), JSON.stringify({ ...reading, fruits: undefined }, null, 1))
  }
  await finishRunToResults(page)
  await page.screenshot({ path: join(dir, '5-results.png') })
}

test.describe('screenshots: phone portrait', () => {
  test.use({ viewport: { width: 390, height: 844 }, ...PHONE })
  test('#160 Bounce shots: portrait, and portrait at 4x CPU', async ({ page }) => {
    test.skip(SHOTS === undefined, 'set OW_160F_SHOTS to take the visual loop screenshots')
    test.setTimeout(240_000)
    await shootAutoplay(page, 'portrait-390x844')
    await page.goto('about:blank')
    await shootAutoplay(page, 'portrait-390x844-cpu4', 4)
  })
})

test.describe('screenshots: phone landscape', () => {
  test.use({ viewport: { width: 844, height: 390 }, ...PHONE })
  test('#160 Bounce shots: landscape', async ({ page }) => {
    test.skip(SHOTS === undefined, 'set OW_160F_SHOTS to take the visual loop screenshots')
    test.setTimeout(180_000)
    await shootAutoplay(page, 'landscape-844x390')
  })
})

test.describe('screenshots: desktop', () => {
  test.use({ viewport: { width: 1280, height: 720 } })
  test('#160 Bounce shots: desktop', async ({ page }) => {
    test.skip(SHOTS === undefined, 'set OW_160F_SHOTS to take the visual loop screenshots')
    test.setTimeout(180_000)
    await shootAutoplay(page, 'desktop-1280x720')
  })
})
