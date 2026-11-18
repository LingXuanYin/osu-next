// 248 号票：`ArgonHud.measurePlayfield`（`Playfield.json` 外框）在祖先带缩放时量错。
// 量取要落在布局坐标上：HUD 根节点缩着、舞台不缩（`.hud` 的入场缩放 0.7 / 失败演出的缩放，两者是兄弟子树）时，旧版的 `getBoundingClientRect` 比值
// 把 1 / 0.7 写进了百分比，而 `ResizeObserver` 不会因变换重量，错值会一直留到下一次布局尺寸变化。
//
// 做法：开局、HUD 入场走完，读 `skin-layer-Playfield` 的布局盒（`offsetLeft` 等，不受变换影响）作基线；给 `.hud` 加 scale(0.7)，
// 视口改 1 px 再改回来让 ResizeObserver 重量；布局盒应当回到基线。再对更大的祖先（`gameplay` 根）做同一件事（旧版也对，当不退化的对照）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { seekToTrackTime, waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { buildOsk, layoutJson, osuMap, solidPng } from './helpers/skin39i'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { importSkinViaSettings as importSkinViaSettingsAndWait } from './helpers/skinImport'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

const LAYER = '[data-testid="skin-layer-Playfield"]'

async function layerBox(page: Page): Promise<Box> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement | null
    if (!el) throw new Error(`找不到 ${sel}`)
    return { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }
  }, LAYER)
}

async function waitHudSettled(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const hud = document.querySelector('[data-testid="hud"]') as HTMLElement | null
          if (!hud) return false
          const style = getComputedStyle(hud)
          return style.transform === 'none' && Number(style.opacity) === 1
        }),
      { timeout: 15_000 },
    )
    .toBe(true)
  await waitForNextRenderFrame(page)
}

async function startOsuWithPlayfieldLayer(page: Page): Promise<void> {
  const skin = buildOsk({
    'fixture-banner.png': solidPng(64, 32, [255, 0, 0]),
    'Playfield.json': layoutJson([{ type: 'SkinnableSprite', x: 0, y: 0, anchor: 18, origin: 18, settings: { sprite_name: 'fixture-banner.png' } }], 'osu'),
  })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettingsAndWait(page, skin)
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-248.osz', mimeType: 'application/octet-stream', buffer: osuMap(24801) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await seekToTrackTime(page, 1100)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
  await waitHudSettled(page)
  await expect(page.locator(LAYER)).toBeVisible()
}

/** 视口改 1 px 再改回来：根节点与舞台的布局尺寸变了两次，ResizeObserver 各重量一次（变换本身它不管）。 */
async function nudgeViewport(page: Page): Promise<void> {
  const v = page.viewportSize()!
  await page.setViewportSize({ width: v.width + 1, height: v.height })
  await waitForNextRenderFrame(page)
  await page.setViewportSize(v)
  for (let i = 0; i < 3; i++) await waitForNextRenderFrame(page)
}

function expectSameBox(label: string, actual: Box, expected: Box): void {
  for (const key of ['left', 'top', 'width', 'height'] as const) {
    expect(Math.abs(actual[key] - expected[key]), `${label}.${key}：期望 ${expected[key]}，实测 ${actual[key]}`).toBeLessThanOrEqual(1)
  }
}

test('Playfield 外框：HUD 根节点在 0.7 缩放下重量，布局盒与无缩放时一致', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await startOsuWithPlayfieldLayer(page)
  const baseline = await layerBox(page)
  expect(baseline.width, '基线：外框有宽度').toBeGreaterThan(100)

  await page.evaluate(() => {
    ;(document.querySelector('[data-testid="hud"]') as HTMLElement).style.transform = 'scale(0.7)'
  })
  const scaled = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="hud-root"]') as HTMLElement
    return root.getBoundingClientRect().width / root.offsetWidth
  })
  expect(scaled, '前提：根节点确实被缩到 0.7').toBeCloseTo(0.7, 2)
  await nudgeViewport(page)
  expectSameBox('0.7 缩放下重量', await layerBox(page), baseline)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('Playfield 外框：整个游玩根节点在 0.7 缩放下重量（根与舞台同缩），布局盒也与无缩放时一致', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await startOsuWithPlayfieldLayer(page)
  const baseline = await layerBox(page)

  await page.evaluate(() => {
    ;(document.querySelector('[data-testid="gameplay"]') as HTMLElement).style.transform = 'scale(0.7)'
  })
  await nudgeViewport(page)
  expectSameBox('同缩 0.7 下重量', await layerBox(page), baseline)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
