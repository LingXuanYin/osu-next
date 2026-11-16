// 125：片头 lazer logo 的层次与 logo_2 的全屏闪光，照官方 `osu.Game/Screens/Menu/IntroTriangles.cs`（pinned-b11b274d）。
//
//   1. lazer logo（`LazerLogo`，:282-320）：两层 `LogoAnimation`，先加的 `highlight`（`Colour = Color4.White`）在下，
//      后加的 `background`（`Colour = OsuColour.Gray(0.6f)`）在上，同一个 `Progress`。贴图属于资源包，本仓自绘环形，只照层次与颜色：
//      假时钟停在 2400 ms，元件级截图（DPR 2）沿环的水平半径读像素——下层白色从上层灰环两侧露出一圈亮边，环体是 0.6 灰，全程无彩色。
//   2. `GameWideFlash`（:256、:264-280）：logo_2 那一刻加到最外层的白色加色整屏方块，`FadeOutFromOne(1000, Easing.Out)`。
//      真实时钟：片头卸载的那一帧闪光就在、满亮度；不透明度曲线在同一个任务里暂停动画、按 currentTime 逐点读出，
//      对上 (1 − x)²（Easing.Out = OutQuad，取补）——片头交接给主菜单时主线程会卡一下，按 rAF 逐帧采不到几帧；1000 ms 后卸载。
// 截图与采样 JSON 写进 OW_ARTIFACT_DIR（缺省 `.tmp/c-intro2-art`）。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { decodePng } from './helpers/pngTools'

const OUT_DIR = process.env.OW_ARTIFACT_DIR ?? '.tmp/c-intro2-art'
fs.mkdirSync(OUT_DIR, { recursive: true })

test.describe('lazer logo 层次', () => {
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 })

  test('白色高光层在下、0.6 灰的底层在上，同一进度；环体灰、两侧露出白边、无彩色', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const start = Date.UTC(2026, 10, 10)
    await page.clock.install({ time: start })
    await page.clock.pauseAt(start + 1000)
    await page.goto('/')
    await expect(page.getByTestId('intro-screen')).toBeVisible()
    const elapsed = async (): Promise<number> => Number(await page.getByTestId('intro-screen').getAttribute('data-elapsed'))
    for (let i = 0; i < 400 && (await elapsed()) < 2400; i++) await page.clock.runFor(16)
    expect(await elapsed()).toBeGreaterThanOrEqual(2400)

    const logo = page.getByTestId('intro-lazer-logo')
    const layers = await logo.evaluate((svg) =>
      Array.from(svg.querySelectorAll('[data-layer]')).map((el) => {
        const cs = getComputedStyle(el)
        return { layer: el.getAttribute('data-layer'), stroke: cs.stroke, offset: cs.strokeDashoffset }
      }),
    )
    // SVG 后画的在上：顺序就是官方 InternalChildren 的顺序。
    expect(layers.map((l) => l.layer), '先 highlight 后 background（官方 InternalChildren 顺序）').toEqual(['highlight', 'background'])
    expect(layers[0]!.stroke, 'highlight：Color4.White').toBe('rgb(255, 255, 255)')
    expect(layers[1]!.stroke, 'background：OsuColour.Gray(0.6f)').toBe('rgb(153, 153, 153)')
    expect(layers[0]!.offset, '两层同一个 Progress').toBe(layers[1]!.offset)

    // 沿环的 3 点钟方向（进度 0.35 时已画过）读一条水平线：从里到外应是 黑 → 白边 → 灰 → 白边 → 黑。
    const box = await logo.boundingBox()
    expect(box).not.toBeNull()
    const k = box!.width / 960 // 每个 SVG 单位多少 CSS px
    const cx = box!.x + box!.width / 2
    const cy = box!.y + box!.height / 2
    const clip = { x: cx + 215 * k, y: cy - 1, width: 50 * k, height: 2 }
    const buf = await page.screenshot({ clip })
    fs.writeFileSync(path.join(OUT_DIR, '125-logo-radius-strip.png'), buf)
    await logo.screenshot({ path: path.join(OUT_DIR, '125-logo-t2400.png') })
    const png = decodePng(buf)
    const row = Math.floor(png.height / 2)
    const px = Array.from({ length: png.width }, (_, x) => png.getPixel(x, row))
    const lum = px.map(([r, g, b]) => Math.max(r, g, b))
    const chroma = px.map(([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b))
    fs.writeFileSync(path.join(OUT_DIR, '125-logo-radius-strip.json'), JSON.stringify({ k, clip, lum, chroma }))
    expect(Math.max(...chroma), '环上每个像素都无彩色').toBeLessThanOrEqual(6)
    const lit = lum.map((v, i) => [v, i] as const).filter(([v]) => v > 40)
    expect(lit.length, '这条线穿过了环').toBeGreaterThan(10)
    const first = lit[0]![1]
    const last = lit[lit.length - 1]![1]
    const mid = lum[Math.round((first + last) / 2)]!
    expect(Math.abs(mid - 153), `环体中段是 0.6 灰（实际 ${mid}）`).toBeLessThanOrEqual(12)
    const inner = Math.max(...lum.slice(first, Math.round(first + (last - first) / 4) + 1))
    const outer = Math.max(...lum.slice(Math.round(last - (last - first) / 4), last + 1))
    expect(inner, '内侧露出的白边').toBeGreaterThanOrEqual(235)
    expect(outer, '外侧露出的白边').toBeGreaterThanOrEqual(235)
    expect(errors).toEqual([])
  })
})

interface FlashProbe {
  /** 闪光出现的前一帧：片头在不在、闪光在不在。 */
  before: { intro: boolean; flash: boolean }
  /** 闪光出现的那一帧。 */
  first: { intro: boolean; opacity: number; t: number }
  /** 动画自己的时长、填充与（暂停后按 currentTime 逐点读出的）不透明度曲线。 */
  duration: number
  fill: string
  curve: Array<[number, number]>
  style: { bg: string; blend: string; z: number; w: number; h: number; vw: number; vh: number }
  /** 闪光节点被移除的时刻（MutationObserver，不依赖 rAF）。 */
  removedAt: number
}

test('GameWideFlash：片头卸载那一帧满亮度出现，不透明度曲线是 Easing.Out 的补 (1 − x)²，1000 ms 后卸载', async ({ page }) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('intro-screen')).toBeVisible()
  const probe = await page.evaluate(
    () =>
      new Promise<FlashProbe>((resolve) => {
        let prev = { intro: true, flash: false }
        const step = (): void => {
          const intro = !!document.querySelector('[data-testid="intro-screen"]')
          const el = document.querySelector('[data-testid="game-wide-flash"]') as HTMLElement | null
          if (!el) {
            prev = { intro, flash: false }
            requestAnimationFrame(step)
            return
          }
          const t = performance.now()
          const cs = getComputedStyle(el)
          const first = { intro, opacity: Number(cs.opacity), t }
          const r = el.getBoundingClientRect()
          const style = { bg: cs.backgroundColor, blend: cs.mixBlendMode, z: Number(cs.zIndex), w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }
          // 曲线：同一个任务里暂停动画、按 currentTime 逐点读计算样式，再放回原处继续播（不受主线程掉帧影响）。
          const a = el.getAnimations()[0]!
          const timing = a.effect!.getComputedTiming()
          const saved = a.currentTime
          a.pause()
          const curve: Array<[number, number]> = []
          for (let ct = 0; ct <= 1000; ct += 50) {
            a.currentTime = ct
            curve.push([ct, Number(getComputedStyle(el).opacity)])
          }
          a.currentTime = saved
          a.play()
          const parent = el.parentNode!
          const mo = new MutationObserver(() => {
            if (el.isConnected) return
            mo.disconnect()
            resolve({ before: prev, first, duration: Number(timing.duration), fill: String(timing.fill), curve, style, removedAt: performance.now() })
          })
          mo.observe(parent, { childList: true })
        }
        requestAnimationFrame(step)
      }),
  )
  fs.writeFileSync(path.join(OUT_DIR, '125-flash-probe.json'), JSON.stringify(probe, null, 1))
  expect(probe.before.intro, '闪光出现的前一帧片头还在').toBe(true)
  expect(probe.before.flash).toBe(false)
  expect(probe.first.intro, '片头卸载的同一帧闪光出现').toBe(false)
  expect(probe.first.opacity, '第一帧满亮度').toBeGreaterThan(0.95)
  expect(probe.duration, 'flash_length = 1000').toBe(1000)
  let maxErr = 0
  for (const [ct, op] of probe.curve) maxErr = Math.max(maxErr, Math.abs(op - (1 - ct / 1000) ** 2))
  test.info().annotations.push({ type: 'flash-curve-max-error', description: String(maxErr) })
  expect(maxErr, 'FadeOutFromOne(1000, Easing.Out)：opacity = (1 − x)²').toBeLessThan(0.02)
  const lifetime = probe.removedAt - probe.first.t
  test.info().annotations.push({ type: 'flash-lifetime-ms', description: String(lifetime) })
  // 卸载由 App 的 1000 ms 计时器管，计时器在片头最后一帧的回调里起；这里的起点是探针第一次看到闪光的那一帧，
  // 中间隔着主菜单挂载的那一帧（远端 40–60 ms），所以量出来比 1000 短一帧。判据取「卸载时已淡到看不见」：x = 0.9 时 (1 − x)² = 0.01。
  expect(lifetime, '卸载之前已经淡到 1% 以下（不提前截断）').toBeGreaterThan(900)
  expect(lifetime).toBeLessThan(2500)

  // 整屏、白色、加色、盖在最上层（官方加在 game 最外层）。
  expect(probe.style.bg).toBe('rgb(255, 255, 255)')
  expect(probe.style.blend).toBe('plus-lighter')
  expect(probe.style.z).toBeGreaterThanOrEqual(300)
  expect([probe.style.w, probe.style.h]).toEqual([probe.style.vw, probe.style.vh])
  expect(errors).toEqual([])
})
