// #160 S2: the arcade shell seam. Toolbar arcade group -> song select in an arcade mode -> an arcade run (provisional mode
// until the Trace lane lands) -> results -> back. Arcade scores land in their own store and board; the official board of the
// same difficulty never lists them. Plus the mode banner on touch devices (portrait / landscape) and the collapsed
// phone-portrait mode menu.
//
// Fixture: a synthetic osu! beatmap (circles only) with a synthesised WAV; no community beatmaps.
// Screenshots for the visual loop: set OW_160A_SHOTS to a directory; unset = none.

import { expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

const TITLE = '160a arcade seam'
const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const
const TAP_MIN = 44

function buildOsz(): Buffer {
  const circles = Array.from({ length: 8 }, (_, i) => ({ x: 96 + (i % 4) * 96, y: 120 + Math.floor(i / 4) * 120, t: 1200 + i * 450 }))
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.t},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${TITLE}
TitleUnicode:${TITLE}
Artist:160a
ArtistUnicode:160a
Creator:160a
Version:Seam
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:8
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
1200,500,4,2,0,60,1,0

[HitObjects]
${objects}
`
  const wav = synthSoundDataUri({ durationMs: 6500, layers: [{ waveform: 'sine', freqHz: 330, weight: 1 }], volume: 0.04 })
  const wavBytes = Uint8Array.from(Buffer.from(wav.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '160a.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_160A_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`) })
}

/** Both score databases in one round trip: `[official, arcade]` records (missing database = empty). */
async function storedScores(page: Page): Promise<{ official: unknown[]; arcade: { arcade?: string; mode?: string }[] }> {
  return page.evaluate(async () => {
    const read = (name: string): Promise<unknown[]> =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open(name)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('records')) {
            db.close()
            resolve([])
            return
          }
          const req = db.transaction('records', 'readonly').objectStore('records').getAll()
          req.onsuccess = () => {
            db.close()
            resolve(req.result)
          }
          req.onerror = () => reject(req.error)
        }
      })
    return { official: await read('osu-web-scores'), arcade: (await read('osu-web-arcade-scores')) as { arcade?: string; mode?: string }[] }
  })
}

async function finishRunToResults(page: Page): Promise<void> {
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
  await waitForResultsSettled(page)
}

test('@core #160 S2: toolbar to an arcade mode, an autoplay and a live arcade run, arcade board isolated from the official one', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '160a.osz', mimeType: 'application/octet-stream', buffer: buildOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible()

  // Toolbar: the arcade group after the official modes; picking Trace presses it and releases osu!.
  await expect(page.getByTestId('toolbar-arcade')).toBeVisible()
  await page.getByTestId('toolbar-ruleset-trace').click()
  await expect(page.getByTestId('toolbar-ruleset-trace')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('toolbar-ruleset-osu')).toHaveAttribute('aria-pressed', 'false')
  // Desktop: one gentle hint for a mode made for portrait touch screens (does not block anything).
  await expect(page.getByTestId('mode-fit-banner')).toHaveAttribute('data-advice', 'trace:desktop-framed-portrait')
  await shot(page, 'desktop-songselect-trace')

  // Autoplay run (Ctrl+Enter): the arcade renderer plays it, the results header shows the arcade icon. Autoplay is not stored.
  await page.keyboard.press('Control+Enter')
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(2500)
  await shot(page, 'desktop-trace-autoplay')
  await finishRunToResults(page)
  await expect(page.locator('[data-testid="results"] [data-testid="ruleset-icon"][data-mode="trace"]')).toHaveCount(1)
  await shot(page, 'desktop-trace-results')
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()

  // Live run with NF and no input: every object misses, the run cannot fail, so it is stored (in the arcade store only).
  await openSongSelectMods(page)
  await expect(page.getByTestId('mod-chip-hd')).toHaveCount(0) // only the arcade whitelist is offered
  await page.getByTestId('mod-chip-nf').click()
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await finishRunToResults(page)
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()

  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  const stored = await storedScores(page)
  expect(stored.official).toEqual([])
  expect(stored.arcade.map((r) => [r.arcade, r.mode])).toEqual([['trace', 'osu']])

  // Back to osu!: the official board of the same difficulty does not list the arcade score.
  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect(page.getByTestId('toolbar-ruleset-osu')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('score-row')).toHaveCount(0)
  await expect(page.getByTestId('mode-fit-banner')).toHaveCount(0)

  expect(errors).toEqual([])
})

test.describe('touch devices', () => {
  test.use({ viewport: { width: 390, height: 844 }, ...PHONE })

  test('#160 S2: phone portrait collapses the modes into a menu (44 px targets); Trace fits portrait, landscape shows the portrait-only banner', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '160a.osz', mimeType: 'application/octet-stream', buffer: buildOsz() })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible()

    // Collapsed: the mode buttons are not in the bar, one menu button is; every toolbar button keeps a 44 px target.
    await expect(page.getByTestId('toolbar-ruleset-osu')).toBeHidden()
    const menuButton = page.getByTestId('toolbar-mode-menu')
    await expect(menuButton).toBeVisible()
    const widths = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="toolbar"] .toolbar-btn')].map((b) => b.getBoundingClientRect().width).filter((w) => w > 0),
    )
    expect(Math.min(...widths), `toolbar button widths ${JSON.stringify(widths)}`).toBeGreaterThanOrEqual(TAP_MIN - 0.5)
    await shot(page, 'portrait-toolbar-collapsed')

    await menuButton.click()
    const options = page.locator('[data-testid^="toolbar-mode-option-"]')
    await expect(options).toHaveCount(6)
    const heights = await options.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
    expect(Math.min(...heights), `menu option heights ${JSON.stringify(heights)}`).toBeGreaterThanOrEqual(TAP_MIN - 0.5)
    await shot(page, 'portrait-mode-menu')
    await page.getByTestId('toolbar-mode-option-trace').click()
    await expect(page.getByTestId('toolbar-mode-menu-list')).toHaveCount(0)
    await expect(menuButton).toHaveAttribute('data-mode', 'trace')
    // Trace is portrait-only and the phone is portrait: nothing to say.
    await expect(page.getByTestId('mode-fit-banner')).toHaveCount(0)
    await shot(page, 'portrait-songselect-trace')

    // Landscape: the full groups come back (Trace pressed) and the banner asks for portrait.
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(page.getByTestId('toolbar-ruleset-trace')).toHaveAttribute('aria-pressed', 'true')
    await expect(menuButton).toBeHidden()
    await expect(page.getByTestId('mode-fit-banner')).toHaveAttribute('data-advice', 'trace:rotate-portrait-only')
    await shot(page, 'landscape-songselect-trace-banner')

    expect(errors).toEqual([])
  })
})
