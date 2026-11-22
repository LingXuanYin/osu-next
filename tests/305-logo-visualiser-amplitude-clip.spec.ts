// 305：主菜单 logo 频谱环的画布要容纳振幅大于 1 的条尖。
//
// 官方 `LogoVisualisation.cs:99-120` 把各来源的振幅相加、不钳制；可视器不在任何 `Masking` 之下（`OsuLogo.cs`），
// 所以官方的条尖画到振幅 1.0 之外。改前本仓的画布边放在满振幅处（`LogoVisualiser.svelte` 的 `EXTENT = 0.5 + BAR_RATIO`），
// 振幅 1.3 的条尖落在画布外，被裁成平头。
//
// 判据是页面截图（`page.screenshot()` 解码），不读画布内部：祖先层的裁切也要能被它抓到。
//   · 探针把五根条都设成取值上限的长度；五根落在同一条屏幕径向线上（探针注释里那五条线中的一条），叠成一根；
//   · 沿这根条的径向，尖端往里 2 CSS px、垂直于径向 ±1.5 CSS px 的几个点上，「有条 − 无条」的亮度增量要够大；
//   · 同一条线上取振幅 0.9 作正对照：它的尖端在改前的画布里也在，证明采样位置与探针都对。
// 取值与条长系数逐字写死在本文件（与 05b 的 `EXPECTED_BAR_RATIO` 同一做法）：产品常量改了，这里不跟着改。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { holdLogoMotion } from './helpers/screenUnit117'
import { decodePng } from './helpers/menu05b'
import { installVisualiserBarReader, type VisualiserBarScreen, type VisualiserBarWindow } from './helpers/visualiserBars46b'

// 视口 1920×720。球径随视口高度变（720 高时约 405 px，1024 高时约 540 px），探针那根条（约 198°，左偏上）的尖端
// 离球心约 2.30 × 球径：高 720 时约 934 px，只有横向够宽才装得下（1280 宽时尖端在 x ≈ −248，在视口外）。
// 1920 宽时尖端在 (72, 71) 附近，改前画布的左边在 x ≈ 195，正好把它裁掉；改后画布左边在 x ≈ 26，尖端在里面。
test.use({ deviceScaleFactor: 2, viewport: { width: 1920, height: 720 } })

/** 取值上限（振幅倍率）。 */
const CAP_AMPLITUDE = 1.3
/** 满振幅条长 ÷ 球直径 = 600 / (0.94 × 460)（推导见 `LogoVisualiser.svelte` 的 `diameter` 头注释）。 */
const BAR_RATIO = 600 / (0.94 * 460)
/** 「有条 − 无条」的亮度（三通道均值）增量门槛。五根叠加的满曝光约 127，这里取远低于它的 20。 */
const VISIBLE_DELTA = 20

const SCOPE = '[data-testid="shared-logo"]'
const BALL = `${SCOPE} [data-testid="menu-logo"]`
/** 探针第 0 轮、第 160 号条：屏幕上那根径向线。 */
const PROBE_J = 0
const PROBE_I = 160

type Pt = { x: number; y: number }
type Ray = { root: Pt; tip: Pt }
type DecodedPng = ReturnType<typeof decodePng>

/** 灌入五根等长的条（振幅 = amplitude），再等一帧让截图看到它。 */
async function setAmplitude(page: Page, amplitude: number, diameter: number): Promise<void> {
  const len = amplitude * diameter * BAR_RATIO
  const lengths: number[] = [len, len, len, len, len]
  await page.evaluate((l: number[]) => {
    ;(window as unknown as { __owVisualiserProbeBars?: (v: readonly number[]) => void }).__owVisualiserProbeBars?.(l)
  }, lengths)
  await page.waitForTimeout(180)
}

/** 探针那根条在视口里的根、尖，以及画布中心与变换缩放（读的是产品此刻的几何）。 */
async function ringBar(page: Page): Promise<Ray & { center: Pt; scale: number }> {
  const args: [string, number, number] = [SCOPE, PROBE_J, PROBE_I]
  const got = (await page.evaluate(([scope, j, i]: [string, number, number]) => {
    const w = window as unknown as VisualiserBarWindow
    const bar = w.__owTestVisualiserBarScreen?.(scope, j, i) ?? null
    const r = document.querySelector(`${scope} canvas.logo-visualiser`)?.getBoundingClientRect()
    return bar && r ? { bar, center: { x: r.x + r.width / 2, y: r.y + r.height / 2 } } : null
  }, args)) as { bar: VisualiserBarScreen; center: Pt } | null
  expect(got, '频谱环探针条的屏幕几何取不到').not.toBeNull()
  return { root: got!.bar.root, tip: got!.bar.tip, center: got!.center, scale: got!.bar.ctmScale }
}

/** 尖端往里 2 CSS px 的采样点（条的中线上，离尖端有余量，不吃平头的抗锯齿边）。 */
function tipSample(ray: Ray): Pt {
  const len = Math.hypot(ray.tip.x - ray.root.x, ray.tip.y - ray.root.y)
  const ux = (ray.tip.x - ray.root.x) / len
  const uy = (ray.tip.y - ray.root.y) / len
  return { x: ray.tip.x - 2 * ux, y: ray.tip.y - 2 * uy }
}

function lum(img: DecodedPng, x: number, y: number): number {
  const [r, g, b] = img.getPixel(x, y)
  return (r + g + b) / 3
}

/** 尖端采样点附近、垂直于径向 ±1.5 CSS px（步长 0.5）的几个点上，「有条 − 无条」亮度增量的最大值。落在截图外的点不计。 */
function tipDelta(withBar: DecodedPng, withoutBar: DecodedPng, ray: Ray, dpr: number): number {
  const len = Math.hypot(ray.tip.x - ray.root.x, ray.tip.y - ray.root.y)
  const ux = (ray.tip.x - ray.root.x) / len
  const uy = (ray.tip.y - ray.root.y) / len
  const p = tipSample(ray)
  let best = Number.NEGATIVE_INFINITY
  for (const s of [-1.5, -1, -0.5, 0, 0.5, 1, 1.5]) {
    const x = Math.floor((p.x - s * uy) * dpr)
    const y = Math.floor((p.y + s * ux) * dpr)
    if (x < 0 || y < 0 || x >= withBar.width || y >= withBar.height) continue
    best = Math.max(best, lum(withBar, x, y) - lum(withoutBar, x, y))
  }
  return best
}

test('305：主菜单频谱环的画布容纳振幅 1.3 的条尖（尖端在截图里看得见，改前被画布边裁平）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installVisualiserBarReader(page)
  // 实时时钟导航（与 05b、134 同一做法）。假时钟（`gotoMenuFrozen`）里 rAF 与定时器都停着：本机跑出的现象是 toHaveCount
  // 挂满 30 s（结果是 undefined）；holdLogoMotion 的两次 rAF 在假时钟里也等不到。
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial', { timeout: 20_000 })
  await expect(page.locator(`${SCOPE} canvas.logo-visualiser`)).toHaveCount(1)
  // 动画停在起点、逐帧晃动的 logo 变换停在恒等：有条与无条两张图看的是同一个几何。
  await page.addStyleTag({ content: '*, *::before, *::after { animation-play-state: paused !important; transition: none !important; }' })
  await holdLogoMotion(page)

  const ball = await page.locator(BALL).boundingBox()
  expect(ball, '球的几何取不到').not.toBeNull()
  const diameter = ball!.width
  const viewport = page.viewportSize()!
  const dpr = await page.evaluate(() => window.devicePixelRatio)

  await setAmplitude(page, 0, diameter)
  const without = decodePng(await page.screenshot())

  // 取值上限：先核对几何（探针换到屏幕上的条长 = 振幅 × D × BAR_RATIO；条根在球边，半径 D/2），再量尖端。
  await setAmplitude(page, CAP_AMPLITUDE, diameter)
  const cap = await ringBar(page)
  const capLenPx = Math.hypot(cap.tip.x - cap.root.x, cap.tip.y - cap.root.y) / cap.scale
  expect(
    Math.abs(capLenPx - CAP_AMPLITUDE * diameter * BAR_RATIO),
    `探针换到屏幕的条长 ${capLenPx.toFixed(2)} 与 振幅 × D × BAR_RATIO 不符（D 或条长系数的假设错了）`,
  ).toBeLessThan(0.5)
  const rootRadiusPx = Math.hypot(cap.root.x - cap.center.x, cap.root.y - cap.center.y) / cap.scale
  expect(Math.abs(rootRadiusPx - diameter / 2), `条根半径 ${rootRadiusPx.toFixed(2)} 不在球边（应为 D/2）`).toBeLessThan(1)
  const capSample = tipSample(cap)
  expect(
    capSample.x >= 0 && capSample.y >= 0 && capSample.x < viewport.width && capSample.y < viewport.height,
    '取值上限的尖端落在视口之外，判据失效（先挪布局，不改判据）',
  ).toBe(true)
  const withCap = decodePng(await page.screenshot())
  const deltaCap = tipDelta(withCap, without, cap, dpr)

  // 正对照：同一条线上振幅 0.9 的尖端，改前改后都在画布里，必须看得见。
  await setAmplitude(page, 0.9, diameter)
  const control = await ringBar(page)
  const withControl = decodePng(await page.screenshot())
  const deltaControl = tipDelta(withControl, without, control, dpr)

  expect(
    deltaControl,
    `正对照（振幅 0.9）的尖端增量只有 ${deltaControl.toFixed(1)}，采样位置或探针不对`,
  ).toBeGreaterThanOrEqual(VISIBLE_DELTA)
  expect(
    deltaCap,
    `振幅 ${CAP_AMPLITUDE} 的尖端增量只有 ${deltaCap.toFixed(1)}（应 ≥ ${VISIBLE_DELTA}）：画布边把条尖裁掉了`,
  ).toBeGreaterThanOrEqual(VISIBLE_DELTA)
  expect(errors).toEqual([])
})
