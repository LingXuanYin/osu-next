// taiko editor placement-tool smoke test (SPEC.md phase 8). Drives the real MainMenu ->
// EditorScreen -> "new blank taiko beatmap" -> place don/kat/drumroll -> save/export flow through
// the actual UI (mode <select>, TaikoEditorTimeline's pointer gestures), not a test-only shortcut.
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

test('new blank taiko beatmap: place don/kat/drumroll, export a valid .osu file', async ({ page }) => {
  const errors = collectPageErrors(page)

  await page.goto('/')
  // MainMenu opens showing only the idle logo; Play/Edit/History appear only after clicking it
  // (Initial -> TopLevel, matching real osu!lazer main-menu behaviour).
  await page.getByRole('button', { name: '展开菜单' }).click()
  await page.getByRole('button', { name: '谱面编辑器' }).click()

  await page.locator('select.mode-select').selectOption('taiko')
  await page.getByRole('button', { name: '新建空谱面' }).click()

  // taiko replaces the generic seek-only Timeline with its own placement timeline entirely.
  const timeline = page.locator('.taiko-timeline')
  await expect(timeline).toBeVisible()
  await expect(page.locator('svg.timeline')).toHaveCount(0)
  await expect(page.locator('.object-dot')).toHaveCount(0)

  // Plain click -> don.
  await timeline.click({ position: { x: 150, y: 40 } })
  await expect(page.locator('.object-dot')).toHaveCount(1)

  // Shift+click -> kat.
  await timeline.click({ position: { x: 300, y: 40 }, modifiers: ['Shift'] })
  await expect(page.locator('.object-dot')).toHaveCount(2)

  // Drag across empty space -> drumroll (needs to clear DRAG_THRESHOLD_VIEW_UNITS, so a
  // several-hundred-pixel drag comfortably qualifies regardless of the SVG's rendered width).
  const box = await timeline.boundingBox()
  if (!box) throw new Error('timeline has no bounding box')
  const dragStartX = box.x + box.width * 0.5
  const dragEndX = box.x + box.width * 0.7
  const dragY = box.y + box.height / 2
  await page.mouse.move(dragStartX, dragY)
  await page.mouse.down()
  await page.mouse.move((dragStartX + dragEndX) / 2, dragY)
  await page.mouse.move(dragEndX, dragY)
  await page.mouse.up()
  await expect(page.locator('.object-dot')).toHaveCount(3)
  await expect(page.locator('.duration-bar')).toHaveCount(1)

  // Undo/redo actually work against the placed objects (EditorHistory wired through dispatch).
  await expect(page.getByRole('button', { name: '↶ 撤销' })).toBeEnabled()
  await page.getByRole('button', { name: '↶ 撤销' }).click()
  await expect(page.locator('.object-dot')).toHaveCount(2)
  await page.getByRole('button', { name: '↷ 重做' }).click()
  await expect(page.locator('.object-dot')).toHaveCount(3)

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '保存导出 .osu' }).click()
  const download = await downloadPromise

  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk as Buffer)
  const text = Buffer.concat(chunks).toString('utf-8')

  expect(text).toContain('osu file format v14')
  expect(text).toMatch(/Mode:\s*1/) // taiko mode id, serializer.ts MODE_TO_ID
  expect(text).toContain('[HitObjects]')
  // don: HitCircle, hitSound=1 (Normal only).
  expect(text).toMatch(/256,192,\d+,1,1,0:0:0:0:/)
  // kat: HitCircle, hitSound=3 (Normal+Whistle).
  expect(text).toMatch(/256,192,\d+,1,3,0:0:0:0:/)
  // drumroll: Slider (type bit 2), linear curve — the serializer collapses the two coincident
  // control points (head + one identical trailing point) down to a single path point.
  expect(text).toMatch(/256,192,\d+,2,1,L\|256:192,1,/)

  const hitObjectLines = text
    .slice(text.indexOf('[HitObjects]') + '[HitObjects]'.length)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  expect(hitObjectLines).toHaveLength(3)

  await page.getByRole('button', { name: '← 返回主菜单' }).click()
  // MainMenu remounts fresh on returning to it, so the expansion gate is idle again.
  await page.getByRole('button', { name: '展开菜单' }).click()
  await expect(page.getByRole('button', { name: '开始游玩' })).toBeVisible()

  expect(errors, errors.join('\n')).toEqual([])
})
