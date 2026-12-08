// #160 Trace (律动轨线): end to end on a phone in portrait with real touches (CDP `Input.dispatchTouchEvent`), the framed
// picture on desktop, and (only with OW_160B_SHOTS set) the screenshot tour of the visual loop.
//
// Fixture: a synthetic osu! beatmap with a synthesised WAV (`tests/helpers/arcadeTrace160b.ts`); no community beatmaps.
// Reads: the Trace renderer hook `__owArcadeTrace()` (frame, nodes on screen, presses received, judge state), one
// `page.evaluate` per read: under CI software rendering every locator round trip costs 1.5-3 s during play.

import { expect, type CDPSession, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { captureTraceFrames, lastRecordedTrace, recordTraceSnapshots, takeTraceFrames, RESULT, readTraceWhenDrawn, selectTrace, traceOsz, type TraceSnapshot } from './helpers/arcadeTrace160b'

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const
/** Touches are dispatched this long before the node: the CDP round trip. */
const TOUCH_LEAD_MS = 25

/** Tap points spread over the screen (no aiming): left, right, high, low, never on the top-right pause corner. */
const SPOTS = [
  [0.2, 0.55],
  [0.8, 0.4],
  [0.5, 0.3],
  [0.35, 0.75],
  [0.65, 0.62],
  [0.12, 0.35],
] as const

/** `noFail`: live runs that may miss everything (software rendering) keep playing to the end instead of failing. */
async function startTrace(page: Page, start: 'live' | 'auto', noFail = false, quiet = false, tailMs = 0): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(traceOsz(tailMs))
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
  await selectTrace(page)
  if (quiet) await noToasts(page)
  if (noFail) {
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-nf').click()
    await closeSongSelectMods(page)
  }
  if (start === 'auto') await page.keyboard.press('Control+Enter')
  else await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await waitForGameplayPlaying(page)
}

async function touch(cdp: CDPSession, x: number, y: number, id: number): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id, radiusX: 6, radiusY: 6, force: 1 }] })
}

async function lift(cdp: CDPSession): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

/** Each touch costs a few page round trips (about 0.75 s under software rendering): touch nodes at least this far apart. */
const TOUCH_SPACING_MS = 900
/** No touch after this: the run must still be on screen when the last one lands. */
const LAST_TOUCH_MS = 11_000

/**
 * Plays the chart from `fromMs` on with one finger: a tap on tap nodes, press and hold through holds, nodes at least
 * `TOUCH_SPACING_MS` apart (after a hold, from its end). Returns the node times touched.
 */
async function playWithTouches(page: Page, cdp: CDPSession, snapshot: TraceSnapshot, fromMs: number): Promise<{ touched: number[]; count: number }> {
  const stage = await page.getByTestId('playfield-stage').boundingBox()
  expect(stage).not.toBeNull()
  const touched: number[] = []
  let id = 1
  let freeAt = fromMs
  for (const [time, endTime] of snapshot.objects) {
    if (time < freeAt || time > LAST_TOUCH_MS) continue
    freeAt = endTime + TOUCH_SPACING_MS
    const [fx, fy] = SPOTS[touched.length % SPOTS.length]!
    await waitUntilTrackTime(page, time - TOUCH_LEAD_MS)
    await touch(cdp, stage!.x + stage!.width * fx, stage!.y + stage!.height * fy, id++)
    if (endTime > time) await waitUntilTrackTime(page, endTime + 30)
    await lift(cdp)
    touched.push(time)
  }
  return { touched, count: touched.length }
}

async function finishToResults(page: Page): Promise<void> {
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
  await waitForResultsSettled(page)
}

test.describe('phone portrait, real touches', () => {
  test.use(PHONE)

  test('@core #160 Trace: a phone in portrait plays a short chart with real touches anywhere on the screen, every touch reaches the judge, results follow', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    // NF: under CI software rendering the touches land after their nodes have been missed; the run must reach the end.
    // A 30 s tail: on CI each CDP touch waits about a second for a frame, and the 12.5 s chart ended after two of them.
    await startTrace(page, 'live', true, false, 30_000)
    const cdp = await page.context().newCDPSession(page)

    const first = await readTraceWhenDrawn(page)
    // Portrait: the frame is the whole canvas width, the bar at 80 % of its height.
    expect(first.frame.x).toBe(0)
    expect(first.frame.width).toBe(first.canvas.width)
    expect(Math.abs(first.frame.barY - first.canvas.height * 0.8)).toBeLessThan(0.5)
    const taps = first.objects.filter(([t, e]) => t === e).length
    const holds = first.objects.length - taps
    expect(taps, 'taps in the chart').toBeGreaterThan(10)
    expect(holds, 'a slider hold and a spin hold').toBe(2)

    await recordTraceSnapshots(page)
    // A burst of taps paced by the wall clock, not by track time: on a slow runner every page round trip costs seconds, and
    // waiting for each node's time ran the chart out after two touches. Landing on time is the @gpu test's job.
    const stage = await page.getByTestId('playfield-stage').boundingBox()
    expect(stage).not.toBeNull()
    const count = 5
    for (let i = 0; i < count; i++) {
      const [fx, fy] = SPOTS[i]!
      await touch(cdp, stage!.x + stage!.width * fx, stage!.y + stage!.height * fy, i + 1)
      await lift(cdp)
      await page.waitForTimeout(60)
    }
    test.info().annotations.push({ type: 'first frame', description: `${Math.round(first.trackTimeMs)} ms` })
    await expect
      .poll(async () => (await lastRecordedTrace(page))?.presses.length ?? 0, { message: 'presses seen by the renderer', timeout: 20_000 })
      .toBe(count)

    await finishToResults(page)
    // The last frame the renderer drew before the results screen.
    const last = await lastRecordedTrace(page)
    // Every touch became a press of the single action (wherever it landed), in order.
    expect(last.presses.length, `presses ${JSON.stringify(last.presses)}`).toBe(count)
    for (let i = 1; i < last.presses.length; i++) expect(last.presses[i]!).toBeGreaterThan(last.presses[i - 1]!)
    const judged = last.objects.filter(([, , head]) => head !== null).length
    test.info().annotations.push({ type: 'results', description: JSON.stringify(last.objects.map(([t, , h, tail]) => [t, h, tail])) })
    test.info().annotations.push({ type: 'presses', description: JSON.stringify(last.presses.map(Math.round)) })
    expect(judged, 'every node was judged').toBe(last.objects.length)
    expect(judged).toBeGreaterThan(0)
    await expect(page.locator('[data-testid="results"] [data-testid="ruleset-icon"][data-mode="trace"]')).toHaveCount(1)
    expect(errors).toEqual([])
  })

  // Timing-sensitive: under software rendering a CDP touch queues 150-400 ms before its handler runs, long after the
  // automatic miss of its node (159d). On the GPU the queue is about 50 ms.
  test('#160 Trace: touches on time are judged as hits, a hold held through its end completes', { tag: '@gpu' }, async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    // No Fail: a run that fails stops the track, and the rest of the touches would wait for it forever.
    await startTrace(page, 'live', true)
    const cdp = await page.context().newCDPSession(page)
    const first = await readTraceWhenDrawn(page)
    await recordTraceSnapshots(page)
    const { touched } = await playWithTouches(page, cdp, first, Math.max(2000, first.trackTimeMs + 600))
    await finishToResults(page)
    const last = await lastRecordedTrace(page)
    // Only the touched nodes count: the rest are left alone (touch spacing) and miss by design.
    const played = last.objects.filter(([t]) => touched.includes(t))
    expect(played.length).toBe(touched.length)
    const hits = played.filter(([, , head]) => head === RESULT.Great || head === RESULT.Ok).length
    test.info().annotations.push({ type: 'results', description: JSON.stringify(played.map(([t, , h, tail]) => [t, h, tail])) })
    expect(hits / played.length, `hit share ${hits}/${played.length}`).toBeGreaterThanOrEqual(0.8)
    const holdTails = played.filter(([t, e]) => e > t).map(([, , , tail]) => tail)
    expect(holdTails.filter((r) => r === RESULT.LargeTickHit).length, `hold tails ${JSON.stringify(holdTails)}`).toBeGreaterThanOrEqual(1)
    expect(errors).toEqual([])
  })
})

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('#160 Trace: on desktop the picture sits in a centred 9:16 frame; nodes stay inside it', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    // The 30 s tail and the in-page wait: on a slow runner the read came late, with one node left on a short chart
    // (full run 47740216631). The frame whose nodes are checked is the first one with at least two on screen.
    await startTrace(page, 'auto', false, false, 30_000)
    await readTraceWhenDrawn(page)
    await waitUntilTrackTime(page, 3600)
    const s = await page.evaluate(
      () =>
        new Promise<TraceSnapshot | null>((resolve) => {
          const read = (window as unknown as { __owArcadeTrace: () => TraceSnapshot }).__owArcadeTrace
          const until = performance.now() + 20_000
          const step = (): void => {
            const snap = read()
            if (snap.nodes.length > 1) resolve(snap)
            else if (performance.now() > until) resolve(null)
            else requestAnimationFrame(step)
          }
          step()
        }),
    )
    expect(s, 'a frame with at least two nodes on screen').not.toBeNull()
    if (!s) return
    const width = s.canvas.height * (9 / 16)
    expect(Math.abs(s.frame.width - width)).toBeLessThan(0.5)
    expect(Math.abs(s.frame.x - (s.canvas.width - width) / 2)).toBeLessThan(0.5)
    expect(s.nodes.length, 'nodes on screen').toBeGreaterThan(1)
    for (const n of s.nodes) {
      expect(n.x, `node ${n.index}`).toBeGreaterThan(s.frame.x)
      expect(n.x, `node ${n.index}`).toBeLessThan(s.frame.x + s.frame.width)
    }
    const png = await page.screenshot()
    await testInfo.attach('desktop-frame', { body: png, contentType: 'image/png' })
    await shot(page, 'desktop-frame-check')
    await finishToResults(page)
    expect(errors).toEqual([])
  })
})

// ---- screenshot tour (visual loop only: runs when OW_160B_SHOTS names a directory) ------------------------------------

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_160B_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`) })
}

/** Autoplay moments: intro, approach with the lock ring, a burst right after a hit, riding a hold, a spin, the chord. */
const TOUR: readonly (readonly [string, number])[] = [
  ['1-intro', 1300],
  ['2-approach', 3380],
  ['3-hit', 4040],
  ['4-hold', 6450],
  ['5-halfbeats', 7810],
  ['6-spin', 9150],
  ['7-chord', 11040],
]

/** Waits for the import notification to leave, so it does not cover the top of the frame in the tour. */
async function noToasts(page: Page): Promise<void> {
  await expect(page.getByTestId('notification-item')).toHaveCount(0, { timeout: 20_000 })
}

/**
 * Grabs the game canvas at each target (exact frames, see `captureTraceFrames`) and writes them as `<prefix>-<name>.png`;
 * the drawn time of each frame goes into the annotations. One full-page screenshot (HUD included, taken whenever it
 * lands) is written as `<prefix>-<pageName>.png`.
 */
async function captureTour(page: Page, prefix: string, targets: readonly (readonly [string, number])[], pageShotAt: number, pageName = '0-page'): Promise<void> {
  // Keep the game cursor off the frame: its tip at the right edge leaves the arrow outside the viewport.
  const size = page.viewportSize()!
  await page.mouse.move(size.width - 1, Math.round(size.height * 0.3))
  await captureTraceFrames(page, targets)
  await waitUntilTrackTime(page, pageShotAt)
  await shot(page, `${prefix}-${pageName}`)
  const last = targets[targets.length - 1]![1]
  await expect.poll(async () => (await takeTraceFrames(page)).length, { timeout: last + 30_000 }).toBe(targets.length)
  const dir = process.env.OW_160B_SHOTS!
  for (const f of await takeTraceFrames(page)) {
    writeFileSync(join(dir, `${prefix}-${f.name}.png`), f.png)
    test.info().annotations.push({ type: 'frame', description: `${prefix}-${f.name} asked ${f.at} drawn ${Math.round(f.drawnMs)}` })
  }
}

async function tour(page: Page, prefix: string): Promise<void> {
  await startTrace(page, 'auto', false, true)
  await readTraceWhenDrawn(page)
  await captureTour(page, prefix, TOUR, 3400)
}

async function missShot(page: Page, prefix: string): Promise<void> {
  await startTrace(page, 'live', false, true)
  await readTraceWhenDrawn(page)
  await captureTour(page, prefix, [['8-miss', 2200]], 2000, '8-miss-page')
}

const LAYOUTS = [
  ['portrait', PHONE],
  ['landscape', { ...PHONE, viewport: { width: 844, height: 390 } }],
  ['desktop', { viewport: { width: 1280, height: 720 } }],
] as const

for (const [layout, use] of LAYOUTS) {
  test.describe(`tour ${layout}`, () => {
    test.use(use)
    test.skip(!process.env.OW_160B_SHOTS, 'screenshot tour: set OW_160B_SHOTS')

    test(`#160 Trace tour ${layout}`, async ({ page }) => {
      test.setTimeout(150_000)
      await tour(page, layout)
    })

    test(`#160 Trace miss ${layout}`, async ({ page }) => {
      test.setTimeout(120_000)
      await missShot(page, layout)
    })
  })
}

/** rAF intervals over `ms` of wall time: frame count, p50, p95, max (ms). */
function frameIntervals(page: Page, ms: number): Promise<{ frames: number; p50: number; p95: number; max: number }> {
  return page.evaluate(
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
}

test.describe('tour 4x CPU', () => {
  test.use(PHONE)
  test.skip(!process.env.OW_160B_SHOTS, 'screenshot tour: set OW_160B_SHOTS')

  test('#160 Trace tour portrait at 4x CPU slowdown, frame intervals recorded', async ({ page }) => {
    test.setTimeout(150_000)
    const cdp = await page.context().newCDPSession(page)
    await startTrace(page, 'auto', false, true)
    await readTraceWhenDrawn(page)
    await waitUntilTrackTime(page, 2000)
    const normal = await frameIntervals(page, 1500)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const slowed = await frameIntervals(page, 3000)
    test.info().annotations.push({ type: 'frame-intervals', description: JSON.stringify({ normal, slowed }) })
    console.log(`[160b] frame intervals 1x ${JSON.stringify(normal)} 4x ${JSON.stringify(slowed)}`)
    await captureTour(page, 'cpu4x', [['1-play', 7900], ['2-spin', 9300]], 7000)
  })

  test('#160 Trace tour baseline: frame intervals of song select and an osu! autoplay run on the same machine', async ({ page }) => {
    test.setTimeout(120_000)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(traceOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
    await noToasts(page)
    const songSelect = await frameIntervals(page, 1500)
    await page.keyboard.press('Control+Enter')
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await waitForGameplayPlaying(page)
    await waitUntilTrackTime(page, 2000)
    const osu = await frameIntervals(page, 1500)
    test.info().annotations.push({ type: 'baseline-frame-intervals', description: JSON.stringify({ songSelect, osu }) })
    console.log(`[160b] baseline frame intervals song select ${JSON.stringify(songSelect)} osu autoplay ${JSON.stringify(osu)}`)
  })
})
