// #160 Scanline (扫描节拍): end to end on a landscape phone (an autoplay run to the results), a real touch drag along a
// chain (CDP `Input.dispatchTouchEvent`), the landscape frame in portrait with the rotate banner, and (only with
// OW_160E_SHOTS set) the screenshot tour of the visual loop.
//
// Fixture: a synthetic osu! beatmap with a synthesised WAV (`tests/helpers/arcadeScanline160e.ts`); no community beatmaps.
// Reads: the Scanline renderer hook `__owArcadeScanline()` (box, line, chart with canvas positions and judge states,
// presses received), one `page.evaluate` per read: under CI software rendering every locator round trip costs 1.5-3 s.

import { expect, type CDPSession, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import {
  lastRecordedScanline,
  readScanline,
  readScanlineWhenDrawn,
  recordScanlineSnapshots,
  RESULT,
  scanlineOsz,
  selectScanline,
  type ScanlineObjectSnapshot,
} from './helpers/arcadeScanline160e'

const TOUCH = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const
const LANDSCAPE = { viewport: { width: 844, height: 390 }, ...TOUCH } as const
const PORTRAIT = { viewport: { width: 390, height: 844 }, ...TOUCH } as const

/** `noFail`: live runs keep playing to the end instead of failing. `quiet`: wait for the import toast to leave. */
async function startScanline(page: Page, start: 'live' | 'auto', options: { noFail?: boolean; quiet?: boolean } = {}): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(scanlineOsz())
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
  await selectScanline(page)
  if (options.quiet === true) await expect(page.getByTestId('notification-item')).toHaveCount(0, { timeout: 20_000 })
  if (options.noFail === true) {
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-nf').click()
    await closeSongSelectMods(page)
  }
  if (start === 'auto') await page.keyboard.press('Control+Enter')
  else await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await waitForGameplayPlaying(page)
}

async function finishToResults(page: Page): Promise<void> {
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
  await waitForResultsSettled(page)
}

test.describe('landscape phone', () => {
  test.use(LANDSCAPE)

  test('@core #160 Scanline: a landscape phone plays an autoplay run of clicks, a hold and two drags to the results, every judgement maximal', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await startScanline(page, 'auto')
    const first = await readScanlineWhenDrawn(page)
    // Landscape phone: the 2:1 box fills the height.
    expect(first.box.height).toBe(first.canvas.height)
    expect(Math.abs(first.box.width - first.canvas.height * 2)).toBeLessThan(0.5)
    const kinds = first.objects.map((o) => o.kind)
    expect(kinds.filter((k) => k === 'drag').length, 'drags').toBe(2)
    expect(kinds.filter((k) => k === 'hold').length, 'holds').toBe(1)
    expect(kinds.filter((k) => k === 'click').length, 'clicks').toBeGreaterThanOrEqual(15)
    // Every head and node sits inside the box.
    for (const o of first.objects) {
      for (const [x, y] of [[o.x, o.y] as const, ...o.nodes.map(([, nx, ny]) => [nx, ny] as const)]) {
        expect(x).toBeGreaterThan(first.box.x)
        expect(x).toBeLessThan(first.box.x + first.box.width)
        expect(y).toBeGreaterThan(first.box.y)
        expect(y).toBeLessThan(first.box.y + first.box.height)
      }
    }
    await recordScanlineSnapshots(page)
    await finishToResults(page)
    const last = await lastRecordedScanline(page)
    test.info().annotations.push({ type: 'results', description: JSON.stringify(last.objects.map((o) => [o.kind, o.time, o.head, o.tail, o.nodes.map((n) => n[3])])) })
    for (const o of last.objects) {
      expect(o.head, `${o.kind} at ${o.time}`).toBe(RESULT.Great)
      if (o.kind === 'hold') expect(o.tail, `hold tail at ${o.endTime}`).toBe(RESULT.LargeTickHit)
      for (const n of o.nodes) expect(n[3], `node at ${n[0]}`).toBe(RESULT.LargeTickHit)
    }
    await expect(page.locator('[data-testid="results"] [data-testid="ruleset-icon"][data-mode="scanline"]')).toHaveCount(1)
    expect(errors).toEqual([])
  })

  // Timing-sensitive: a real drag must stay within the node tolerance (+-80 ms, 0.16 box heights) while the line moves;
  // under software rendering CDP touches queue 150-400 ms behind (159d). On the GPU the queue is about 50 ms.
  test('#160 Scanline: a real touch drag along a chain catches its nodes', { tag: '@gpu' }, async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await startScanline(page, 'live', { noFail: true })
    const cdp = await page.context().newCDPSession(page)
    const first = await readScanlineWhenDrawn(page)
    await recordScanlineSnapshots(page)
    const stage = await page.getByTestId('playfield-stage').boundingBox()
    expect(stage).not.toBeNull()
    const drags = first.objects.filter((o) => o.kind === 'drag')
    expect(drags.length).toBe(2)
    for (const drag of drags) await dragAlong(page, cdp, drag, stage!)
    await finishToResults(page)
    const last = await lastRecordedScanline(page)
    const judged = last.objects.filter((o) => o.kind === 'drag')
    test.info().annotations.push({ type: 'drags', description: JSON.stringify(judged.map((o) => [o.time, o.head, o.nodes.map((n) => [n[0], n[3]])])) })
    const nodes = judged.flatMap((o) => o.nodes)
    const caught = nodes.filter((n) => n[3] === RESULT.LargeTickHit).length
    expect(caught / nodes.length, `nodes caught ${caught}/${nodes.length}`).toBeGreaterThanOrEqual(0.8)
    expect(last.presses.length, 'one press per drag').toBe(2)
    expect(errors).toEqual([])
  })
})

/** Track-time estimate from one hook read: the clock runs at rate 1 between reads. */
async function syncClock(page: Page): Promise<{ trackMs: number; wallMs: number }> {
  const s = await readScanline(page)
  return { trackMs: s.trackTimeMs, wallMs: Date.now() }
}

/** Where the chain is at track time `t` (canvas pixels): linear between the head and its nodes. */
function chainPointAt(drag: ScanlineObjectSnapshot, t: number): { x: number; y: number } {
  const keys: Array<[number, number, number]> = [[drag.time, drag.x, drag.y], ...drag.nodes.map(([nt, nx, ny]) => [nt, nx, ny] as [number, number, number])]
  if (t <= keys[0]![0]) return { x: keys[0]![1], y: keys[0]![2] }
  for (let i = 1; i < keys.length; i++) {
    const [t1, x1, y1] = keys[i]!
    if (t <= t1) {
      const [t0, x0, y0] = keys[i - 1]!
      const f = (t - t0) / (t1 - t0)
      return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f }
    }
  }
  const lastKey = keys[keys.length - 1]!
  return { x: lastKey[1], y: lastKey[2] }
}

/** Touches the drag head on time and follows the chain with touch moves until its end, then lifts. */
async function dragAlong(page: Page, cdp: CDPSession, drag: ScanlineObjectSnapshot, stage: { x: number; y: number }): Promise<void> {
  const LEAD_MS = 25
  await waitUntilTrackTime(page, drag.time - 400)
  let clock = await syncClock(page)
  const now = (): number => clock.trackMs + (Date.now() - clock.wallMs)
  while (now() < drag.time - LEAD_MS) await new Promise((r) => setTimeout(r, 2))
  const start = chainPointAt(drag, drag.time)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: stage.x + start.x, y: stage.y + start.y, id: 1, radiusX: 6, radiusY: 6, force: 1 }] })
  clock = await syncClock(page)
  while (now() < drag.endTime + 60) {
    const p = chainPointAt(drag, now() + LEAD_MS)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: stage.x + p.x, y: stage.y + p.y, id: 1, radiusX: 6, radiusY: 6, force: 1 }] })
    await new Promise((r) => setTimeout(r, 8))
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test.describe('portrait phone', () => {
  test.use(PORTRAIT)

  test('#160 Scanline: in portrait the playfield is a landscape frame in the middle and the banner asks to rotate', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(scanlineOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
    await selectScanline(page)
    await expect(page.getByTestId('mode-fit-banner')).toHaveAttribute('data-advice', 'scanline:rotate-landscape-only')
    await page.keyboard.press('Control+Enter')
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await waitForGameplayPlaying(page)
    const s = await readScanlineWhenDrawn(page)
    expect(s.box.width).toBe(s.canvas.width)
    expect(Math.abs(s.box.height - s.canvas.width / 2)).toBeLessThan(0.5)
    expect(Math.abs(s.box.y - (s.canvas.height - s.box.height) / 2)).toBeLessThan(0.5)
    await shot(page, 'portrait-frame-check')
    expect(errors).toEqual([])
  })
})

// ---- screenshot tour (visual loop only: runs when OW_160E_SHOTS names a directory) ------------------------------------

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_160E_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`) })
}

/** Autoplay moments: approach with pre-display, a burst right after a hit, riding a drag, holding a hold, the second drag. */
const TOUR: readonly (readonly [string, number])[] = [
  ['1-approach', 1850],
  ['2-hit', 3060],
  ['3-drag', 6420],
  ['4-hold', 8550],
  ['5-curve', 10900],
  ['6-dense', 12300],
]

/** Shoots at `at` (track time), asking earlier by the lag measured on the previous shot. */
async function shotAt(page: Page, name: string, at: number, lag: { ms: number }): Promise<void> {
  await waitUntilTrackTime(page, at - lag.ms)
  await shot(page, name)
  const after = (await readScanline(page)).trackTimeMs
  lag.ms = Math.max(0, Math.min(1200, (after - (at - lag.ms)) * 0.7))
  test.info().annotations.push({ type: 'shot', description: `${name} asked ${at} drawn-after ${Math.round(after)}` })
}

for (const [prefix, use] of [
  ['landscape', LANDSCAPE],
  ['portrait', PORTRAIT],
  ['desktop', { viewport: { width: 1280, height: 720 } }],
] as const) {
  test.describe(`tour ${prefix}`, () => {
    test.use(use)
    test.skip(!process.env.OW_160E_SHOTS, 'screenshot tour: set OW_160E_SHOTS')

    test(`#160 Scanline tour ${prefix}`, async ({ page }) => {
      test.setTimeout(120_000)
      await startScanline(page, 'auto', { quiet: true })
      await readScanlineWhenDrawn(page)
      const lag = { ms: 300 }
      for (const [name, at] of TOUR) await shotAt(page, `${prefix}-${name}`, at, lag)
    })

    test(`#160 Scanline miss ${prefix}`, async ({ page }) => {
      test.setTimeout(90_000)
      await startScanline(page, 'live', { quiet: true })
      await readScanlineWhenDrawn(page)
      await shotAt(page, `${prefix}-7-miss`, 2450, { ms: 300 })
    })
  })
}

test.describe('tour 4x CPU', () => {
  test.use(LANDSCAPE)
  test.skip(!process.env.OW_160E_SHOTS, 'screenshot tour: set OW_160E_SHOTS')

  test('#160 Scanline tour landscape at 4x CPU slowdown, frame intervals recorded', async ({ page }) => {
    test.setTimeout(150_000)
    const cdp = await page.context().newCDPSession(page)
    await startScanline(page, 'auto', { quiet: true })
    await readScanlineWhenDrawn(page)
    const frameIntervals = (ms: number): Promise<{ frames: number; p50: number; p95: number; max: number }> =>
      page.evaluate(
        (span) =>
          new Promise((resolve) => {
            const out: number[] = []
            let prev = -1
            let end = Number.POSITIVE_INFINITY
            const step = (t: number): void => {
              if (prev >= 0) out.push(t - prev)
              else end = t + span
              prev = t
              if (t < end) requestAnimationFrame(step)
              else {
                const sorted = out.sort((a, b) => a - b)
                const q = (p: number): number => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]! * 10) / 10
                resolve({ frames: sorted.length, p50: q(0.5), p95: q(0.95), max: q(1) })
              }
            }
            requestAnimationFrame(step)
          }),
        ms,
      )
    await waitUntilTrackTime(page, 2000)
    const normal = await frameIntervals(1500)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const slowed = await frameIntervals(3000)
    test.info().annotations.push({ type: 'frame-intervals', description: JSON.stringify({ normal, slowed }) })
    console.log(`[160e] frame intervals 1x ${JSON.stringify(normal)} 4x ${JSON.stringify(slowed)}`)
    const lag = { ms: 600 }
    await shotAt(page, 'cpu4x-1-drag', 10900, lag)
    await shotAt(page, 'cpu4x-2-dense', 12300, lag)
  })
})
