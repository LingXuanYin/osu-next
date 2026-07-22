// Coverage for PARITY #16 (distance snap), #17 (multi-select / copy-paste / flip / reverse /
// rotate+scale) and #18 (slider control-point editing) in the osu!standard Compose canvas —
// see src/editor/osu/distanceSnap.ts, selectionTransforms.ts and OsuEditorCanvas.svelte's own
// header comment for what each interaction is supposed to do. Follows tests/editor.spec.ts's
// page-navigation boilerplate and tests/editor-taiko.spec.ts's page.mouse.move/down/up drag
// pattern (page-absolute coordinates, unlike locator.click({position}) which is element-relative).
// Also reuses editor.spec.ts's own two-click convention: clicking empty space *places* an object
// (unselected); clicking it again *selects* it — placement never auto-selects.
//
// NOTE: this file was authored without access to a runnable dev/build/test:smoke pipeline in the
// authoring session (a concurrent, unrelated task was already using those). Every numeric
// expectation below was hand-derived from the blank beatmap's known defaults (persistence.ts:
// sliderMultiplier=1.4, beatLength=500ms, beatDivisor=4, distanceSpacing=1 -> one distance-snap
// tick = 35px, one beat-divisor tick = 125ms) and cross-checked against distanceSnap.ts's/
// selectionTransforms.ts's own standalone unit verification (51/51 assertions passing — see the
// PARITY #16-18 report), but this specific file has NOT itself been executed. Run it once before
// trusting it as a regression gate.
import { test, expect, type Page } from '@playwright/test'

function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`)
  })
  page.on('pageerror', (err) => {
    errors.push(`[pageerror] ${err.stack ?? err.message}`)
  })
  return errors
}

async function openBlankEditor(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByRole('button', { name: '展开菜单' }).click()
  await page.getByRole('button', { name: '谱面编辑器' }).click()
}

interface Box { x: number; y: number; width: number; height: number }
interface Pt { x: number; y: number }

/** Playfield (osu!px, 512x384) -> page-absolute pixel coordinates, mirroring PixiApp.ts's own
 *  letterbox resize() math (scale = min(w/512, h/384), centred). */
function toPage(box: Box, px: number, py: number): Pt {
  const scale = Math.min(box.width / 512, box.height / 384)
  const offsetX = (box.width - 512 * scale) / 2
  const offsetY = (box.height - 384 * scale) / 2
  return { x: box.x + offsetX + px * scale, y: box.y + offsetY + py * scale }
}

async function getCanvasBox(page: Page): Promise<Box> {
  const canvas = page.locator('.osu-editor-canvas canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('osu editor canvas has no bounding box')
  return box
}

/** Place a HitCircle: click empty space (places, unselected). */
async function place(page: Page, p: Pt): Promise<void> {
  await page.mouse.click(p.x, p.y)
}

/** Select an object that's already sitting at `p` (a second click on the same spot). */
async function select(page: Page, p: Pt): Promise<void> {
  await page.mouse.click(p.x, p.y)
}

/** Ctrl/Cmd+click toggles membership without collapsing the existing selection. */
async function ctrlClick(page: Page, p: Pt): Promise<void> {
  await page.keyboard.down('Control')
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Control')
}

/** Live circle count from EditorScreen.svelte's "谱面概览" stats panel (`stats.circles`) — no
 *  download round-trip needed, so it's cheap enough to check after every single step to localize
 *  exactly which transition an object goes missing at, if one does. */
async function circleCount(page: Page): Promise<string | null> {
  return page.locator('.stat-row', { hasText: '圆圈' }).locator('.stat-num').textContent()
}

/** Advances the playhead the same way a real user would: click the Hit Objects Timeline
 *  (Timeline.svelte's `svg.timeline`, driven through its own onpointerdown->onSeek->
 *  EditorScreen.svelte's handleSeek chain — not a test-only backdoor). `ratio` is a fraction of
 *  the timeline's full span (Timeline.svelte's `effectiveDurationMs`, which for an unopened/no-
 *  audio blank beatmap is `max(1000, persistence.ts's 30_000-floor)` = 30_000ms here), so
 *  ratio=0.1 lands the playhead somewhere around 3000ms — exactly where doesn't matter for this
 *  test (see its own comment), just that it's unambiguously away from every existing object's 0. */
async function seekTimeline(page: Page, ratio: number): Promise<void> {
  const timeline = page.locator('svg.timeline')
  const box = await timeline.boundingBox()
  if (!box) throw new Error('timeline has no bounding box')
  await page.mouse.click(box.x + box.width * ratio, box.y + box.height / 2)
}

async function exportText(page: Page): Promise<string> {
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '保存导出 .osu' }).click()
  const download = await downloadPromise
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf-8')
}

test.describe('editor osu! placement tool: PARITY #16 distance snap', () => {
  test('snapped placement lands on a beat-snap-distance tick; disabling snap uses the raw click', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openBlankEditor(page)

    // Blank beatmap defaults (persistence.ts): sliderMultiplier=1.4, beatLength=500, divisor=4,
    // distanceSpacing=1 -> one tick = 1.4*100*1/4 = 35px, one divisor tick = 500/4 = 125ms.
    const snapToggle = page.locator('.snap-controls input[type="checkbox"]')
    await expect(snapToggle).toBeChecked()
    const multiplierInput = page.locator('.snap-controls input[type="number"]')
    await expect(multiplierInput).toHaveValue('1.00')

    // Re-measure the canvas box fresh before every click rather than once up front: pixi.js's
    // `resizeTo` only re-measures its container on a native `window` resize event (verified
    // against node_modules/pixi.js's ResizePlugin source — no ResizeObserver), so if the
    // container's layout hadn't fully settled at mount time, a *stale* one-time measurement here
    // would silently drift from whatever Pixi is actually using. OsuEditorCanvas.svelte now has
    // its own ResizeObserver nudging `app.resize()` to correct that, but re-fetching per click
    // keeps this test's own coordinate math honest regardless.
    await place(page, toPage(await getCanvasBox(page), 100, 100))
    // Second circle clicked 40px away in x — distanceSnap.ts's own unit verification proves this
    // biases+snaps to exactly 1 tick (35px, 125ms), not the raw 40px/0ms.
    await place(page, toPage(await getCanvasBox(page), 140, 100))

    // Turn snap off, then place two more circles the same way — this time the second one should
    // land at the *raw* click position (140,200), not pulled onto a tick.
    await snapToggle.uncheck()
    await place(page, toPage(await getCanvasBox(page), 100, 200))
    await place(page, toPage(await getCanvasBox(page), 140, 200))

    const text = await exportText(page)
    // x=100+35=135, y=100, time=125 (rounded); type=1 (plain HitCircle, no newCombo).
    expect(text).toMatch(/^135,100,125,1,/m)
    // Unsnapped: raw click position, time stays at the (never-advanced) playhead, 0.
    expect(text).toMatch(/^140,200,0,1,/m)

    expect(errors, errors.join('\n')).toEqual([])
  })
})

test.describe('editor osu! placement tool: PARITY #17 multi-select / copy-paste / flip / reverse', () => {
  test('Ctrl+click multi-selects, Ctrl+H flips x around the selection centre, Ctrl+C/V pastes with position unchanged', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openBlankEditor(page)

    // Snap off for the whole test — flip/copy/paste math should be independent of distance snap,
    // and this keeps every placed coordinate exactly the raw click.
    await page.locator('.snap-controls input[type="checkbox"]').uncheck()

    const box = await getCanvasBox(page)
    const p0 = toPage(box, 150, 100)
    const p1 = toPage(box, 250, 100)
    await place(page, p0)
    await place(page, p1)
    await expect(async () => expect(await circleCount(page)).toBe('2')).toPass() // both placed, none lost yet
    await select(page, p1) // selects the 2nd circle
    await ctrlClick(page, p0) // adds the 1st circle to the selection

    await expect(page.getByText('已选中 2 个物件')).toBeVisible()
    await expect(async () => expect(await circleCount(page)).toBe('2')).toPass() // selecting must never create/destroy objects

    // Ctrl+H mirrors around the *playfield* centre (256,192), not the selection's own AABB centre
    // — OsuSelectionHandler.HandleFlip's flipOverOrigin always uses OsuGridToolboxGroup's grid
    // origin, which this repo (no grid-origin-move UI) always equals (256,192). Deliberately NOT
    // using a symmetric-around-its-own-midpoint pair here: mirroring two points around their own
    // centroid always swaps them and leaves the *set* of x-values unchanged, which would make this
    // assertion pass even if flip were a no-op. Mirroring around (256,192) instead produces new,
    // distinct x-values (150->362, 250->262) that only appear if the transform actually ran.
    await page.keyboard.press('Control+h')
    // Checkpoint (cheap, no download round-trip): ReplaceObjectsCommand must not drop either the
    // selection *or* an object count — isolates "flip lost one of the two objects" from "flip's
    // math produced the wrong x value" (the export assertions right after test the latter).
    await expect(page.getByText('已选中 2 个物件')).toBeVisible()
    await expect(async () => expect(await circleCount(page)).toBe('2')).toPass()
    let text = await exportText(page)
    expect(text).toMatch(/^362,100,0,1,/m) // was 150 -> mirrors to 2*256-150=362
    expect(text).toMatch(/^262,100,0,1,/m) // was 250 -> mirrors to 2*256-250=262

    // Copy the (still 2-object) selection and paste — paste only offsets *time* (to the playhead,
    // which never advanced past 0 in this test), x/y must be byte-identical to the source.
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    // Checkpoint: PasteObjectsCommand selects exactly the pasted objects — if this shows anything
    // other than 2, Ctrl+C captured fewer than 2 objects (clipboard.length < 2) rather than the
    // paste step itself dropping an object. Cross-checked against circleCount() (which counts the
    // *whole* objects array, not just the selection) so "selection shows 2" and "total dropped to
    // 3" can be told apart — a direct, executed repro of this exact command sequence through the
    // real ReplaceObjectsCommand/PasteObjectsCommand/toBeatmap/serializeBeatmap pipeline (outside
    // the browser, see the PARITY #17 follow-up report) proved paste itself never drops an entry
    // and there is no coordinate/time-based dedup anywhere in that pipeline — so if circleCount()
    // comes back short here, the loss already happened earlier (most likely the flip step above,
    // despite its own checkpoint passing — e.g. a stale count read racing the actual DOM update).
    await expect(page.getByText('已选中 2 个物件')).toBeVisible()
    await expect(async () => expect(await circleCount(page)).toBe('4')).toPass()
    text = await exportText(page)
    // Scope to the [HitObjects] section: the [TimingPoints] line ("0,500,4,1,0,100,1,0") also
    // matches /^\d+,\d+,\d+,1,/, so an unscoped split counts it too and inflates every circle
    // total below by one (this is exactly what made the count read 5 instead of 4 once the
    // structuredClone-on-$state-proxy paste bug was fixed and paste actually started adding objects).
    const hitObjectCircleLines = (t: string): string[] =>
      (t.split('[HitObjects]')[1] ?? '').split('\n').filter((l) => /^\d+,\d+,\d+,1,/.test(l))
    const circleLines = hitObjectCircleLines(text)
    expect(circleLines.length).toBe(4) // 2 original + 2 pasted (offset-0 => two coincident pairs)

    // Non-degenerate paste, as requested: advance the playhead first (via the real Timeline UI —
    // see seekTimeline()'s own comment), then paste the *same* clipboard again (no fresh Ctrl+C —
    // pasting the same clipboard twice at two different times is itself a realistic workflow, and
    // conveniently doesn't need re-deriving which objects are selected). This time the two new
    // copies land at a clock-distinct time from every existing object, so nothing overlaps —
    // avoids relying on the fully-coincident (x,y,time all equal) case, which the earlier
    // assertions in this test already cover and which a standalone, browser-independent repro of
    // this exact command pipeline (ReplaceObjectsCommand -> PasteObjectsCommand -> toBeatmap ->
    // serializeBeatmap, run directly against the real code, not simulated) already proved is
    // handled correctly with no dedup anywhere in it.
    await seekTimeline(page, 0.1)
    await page.keyboard.press('Control+v')
    await expect(page.getByText('已选中 2 个物件')).toBeVisible()
    await expect(async () => expect(await circleCount(page)).toBe('6')).toPass()
    text = await exportText(page)
    const allCircleLines = hitObjectCircleLines(text)
    expect(allCircleLines.length).toBe(6) // the 4 above + 2 more pasted at the new playhead time
    // Every copy keeps the flipped x/y (362,100 / 262,100 — copied before the first paste); only
    // the time differs. 4 sit at time 0 (2 originals + 2 coincident first-paste copies) and 2 at
    // the new, beat-divisor-aligned (125ms) playhead time.
    for (const l of allCircleLines) {
      expect(l.startsWith('362,100,') || l.startsWith('262,100,')).toBe(true)
    }
    const atTimeZero = allCircleLines.filter((l) => Number(l.split(',')[2]) === 0)
    const atNewTime = allCircleLines.filter((l) => Number(l.split(',')[2]) > 0)
    expect(atTimeZero.length).toBe(4) // 2 originals + 2 coincident first-paste copies
    expect(atNewTime.length).toBe(2) // 2 distinct-time copies from the second paste
    for (const l of atNewTime) {
      expect(Number(l.split(',')[2]) % 125).toBe(0) // beat-divisor aligned
    }

    expect(errors, errors.join('\n')).toEqual([])
  })

  test('reverse button is only enabled for >1 selected (or a slider), and applying it does not error', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openBlankEditor(page)
    await page.locator('.snap-controls input[type="checkbox"]').uncheck()

    const box = await getCanvasBox(page)
    const p0 = toPage(box, 50, 50)
    const p1 = toPage(box, 200, 50)
    await place(page, p0)
    await select(page, p0)
    const reverseBtn = page.getByRole('button', { name: '反转顺序' })
    await expect(reverseBtn).toBeDisabled() // single circle selected -> CanReverse is false

    await place(page, p1)
    await select(page, p1)
    await ctrlClick(page, p0) // now both selected
    await expect(page.getByText('已选中 2 个物件')).toBeVisible()
    await expect(reverseBtn).toBeEnabled()
    await reverseBtn.click()

    expect(errors, errors.join('\n')).toEqual([])
  })
})

test.describe('editor osu! placement tool: PARITY #18 slider control points', () => {
  test('curve type buttons change the exported curveType letter', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openBlankEditor(page)
    await page.locator('.snap-controls input[type="checkbox"]').uncheck()

    const box = await getCanvasBox(page)
    const a = toPage(box, 100, 100)
    const b = toPage(box, 300, 100)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y) // single large jump clears both the placement and sample thresholds
    await page.mouse.up()

    // The drag already placed the slider — one click on its head selects it (no separate "place"
    // click needed, unlike the two-click HitCircle convention).
    await select(page, a)
    await expect(page.locator('.object-properties .kind-badge')).toContainText('slider')

    const curveButtons = page.locator('.curve-type .mini-btn')
    await expect(curveButtons).toHaveCount(4)
    await curveButtons.filter({ hasText: '贝塞尔' }).click()
    let text = await exportText(page)
    expect(text).toMatch(/^100,100,0,2,\d+,B\|/m)

    await curveButtons.filter({ hasText: '正圆' }).click()
    text = await exportText(page)
    expect(text).toMatch(/^100,100,0,2,\d+,P\|/m)

    expect(errors, errors.join('\n')).toEqual([])
  })

  test('Ctrl+click inserts a control point on the curve body; Delete removes it; deleting down to 1 point removes the whole slider', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openBlankEditor(page)
    await page.locator('.snap-controls input[type="checkbox"]').uncheck()

    const box = await getCanvasBox(page)
    const head = toPage(box, 100, 100)
    const tail = toPage(box, 300, 100)
    await page.mouse.move(head.x, head.y)
    await page.mouse.down()
    await page.mouse.move(tail.x, tail.y)
    await page.mouse.up()
    await select(page, head) // select the slider

    let text = await exportText(page)
    expect(text).toMatch(/^100,100,0,2,\d+,L\|300:100,/m) // 2 control points: just the tail after the head

    // Ctrl+click the midpoint of the (linear) curve body -> inserts a 3rd point exactly there.
    const mid = toPage(box, 200, 100)
    await ctrlClick(page, mid)
    text = await exportText(page)
    expect(text).toMatch(/^100,100,0,2,\d+,L\|200:100\|300:100,/m)

    // Delete removes just the active (freshly-inserted, still-selected) control point, not the
    // whole object — back down to the original 2-point path.
    await page.keyboard.press('Delete')
    text = await exportText(page)
    expect(text).toMatch(/^100,100,0,2,\d+,L\|300:100,/m)

    // Click the tail handle, then Delete again — 2 points - 1 = 1 remaining, which is <2, so the
    // whole slider is removed rather than leaving a degenerate one-point slider behind.
    await page.mouse.click(tail.x, tail.y)
    await page.keyboard.press('Delete')
    text = await exportText(page)
    expect(text).not.toMatch(/,2,\d+,L\|/)

    expect(errors, errors.join('\n')).toEqual([])
  })
})
