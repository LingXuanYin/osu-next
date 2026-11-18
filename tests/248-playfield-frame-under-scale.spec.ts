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

// 阴影位图的画布：同一张 300×262 的图（rgb 51、alpha 0..255 循环），默认（GPU）画布与 willReadFrequently 画布各自「写像素 + toDataURL」，
// 把 data URI 解回像素逐通道比，差异与耗时写进 annotations。
test('阴影位图画布：默认画布与 willReadFrequently 画布出的位图逐像素对比，耗时与差异记入 annotations', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    function render(options: CanvasRenderingContext2DSettings | undefined): { ms: number; url: string } {
      const t0 = performance.now()
      const canvas = document.createElement('canvas')
      canvas.width = 300
      canvas.height = 262
      const ctx = canvas.getContext('2d', options)!
      const image = ctx.createImageData(300, 262)
      for (let i = 0; i < image.data.length; i += 4) {
        image.data[i] = 51
        image.data[i + 1] = 51
        image.data[i + 2] = 51
        image.data[i + 3] = (i / 4) % 256
      }
      ctx.putImageData(image, 0, 0)
      const url = canvas.toDataURL('image/png')
      return { ms: performance.now() - t0, url }
    }
    async function decode(url: string): Promise<Uint8ClampedArray> {
      const img = new Image()
      img.src = url
      await img.decode()
      const c = new OffscreenCanvas(300, 262)
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, 300, 262).data
    }
    const gpu = render(undefined)
    const cpu = render({ willReadFrequently: true })
    const a = await decode(gpu.url)
    const b = await decode(cpu.url)
    let differing = 0
    let maxRgb = 0
    let maxAlpha = 0
    for (let i = 0; i < a.length; i += 4) {
      const dRgb = Math.max(Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!), Math.abs(a[i + 2]! - b[i + 2]!))
      const dA = Math.abs(a[i + 3]! - b[i + 3]!)
      if (dRgb > 0 || dA > 0) differing++
      maxRgb = Math.max(maxRgb, dRgb)
      maxAlpha = Math.max(maxAlpha, dA)
    }
    return { gpuMs: gpu.ms, cpuMs: cpu.ms, sameUri: gpu.url === cpu.url, uriLengths: [gpu.url.length, cpu.url.length], differing, maxRgb, maxAlpha }
  })
  test.info().annotations.push(
    { type: '默认画布 ms（冷，首次）', description: result.gpuMs.toFixed(1) },
    { type: 'willReadFrequently 画布 ms', description: result.cpuMs.toFixed(1) },
    { type: '像素对比', description: JSON.stringify(result) },
  )
  // PNG 字节不同（编码器路径不同，远端读数 19538 / 19446），解码后的像素必须逐通道相同（远端 ×3 读数 differing = 0）。
  expect(result.differing, '解码后的像素逐通道相同').toBe(0)
})
