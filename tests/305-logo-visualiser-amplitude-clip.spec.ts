// 305：主菜单 logo 频谱环的画布要容纳振幅大于 1 的条尖。
//
// 官方 `LogoVisualisation.cs:99-120` 把各来源的振幅相加、不钳制；可视器不在任何 `Masking` 之下（`OsuLogo.cs`），
// 所以官方的条尖画到振幅 1.0 之外。改前本仓的画布边放在满振幅处（`LogoVisualiser.svelte` 的 `EXTENT = 0.5 + BAR_RATIO`），
// 振幅 1.3 的条尖落在画布外，被裁成平头。
//
// 判据是页面截图（`page.screenshot()` 解码），不读画布内部：祖先层的裁切也要能被它抓到。
//   · 探针把五根条都设成取值上限的长度；五根落在同一条屏幕径向线上（探针注释里那五条线中的一条），叠成一根；
//   · 沿这根条的径向，尖端往里 2 CSS px、垂直于径向 ±1.5 CSS px 的几个点上，「有条 − 无条」的亮度增量要够大；
//   · 同一条线上取振幅 0.9 作正对照：它的尖端在改前的画布里也在，证明采样位置与探针都对；
//   · 无条底先等稳：连续两张无条图在采样点上的亮度差不超过 `BASELINE_TOLERANCE` 才拿来用；
//   · 基线复核：无条截图在有条截图之后再拍一张，它与第一张在两个采样位置上的亮度差超过容差，报「基线不稳」，不报「被裁」。
// 量之前隐去侧翼闪光 `.mm-flash`（`MainMenu.svelte`：左右各约 200u 宽的边条，`--flash-alpha` 每帧随音频变）：它盖住条尖被裁的
// 那一段（左缘 x 约 72–195），在无条的两张图之间会让采样点亮度变化约 3 级（诊断中实测：隐去后 12 张无条图逐点完全相同）。
// 隐去只改 e2e 的样式，产品代码不动。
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
/** 无条底的容差（三通道均值的亮度差）：两张无条图在采样点上的差超过它，这张底就不稳，不能拿来量裁切。 */
const BASELINE_TOLERANCE = 6
/** 等底稳住最多拍几张截图。 */
const SETTLE_MAX_FRAMES = 8

const SCOPE = '[data-testid="shared-logo"]'
const BALL = `${SCOPE} [data-testid="menu-logo"]`
/** 侧翼闪光（左右两条，`MainMenu.svelte` 的 `.mm-flash`）：亮度随音频每帧变，量尖端时隐去。 */
const SIDE_FLASH = '.mm-flash'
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

/** 尖端采样点附近、垂直于径向 ±1.5 CSS px（步长 0.5）的截图像素坐标。落在截图外的点不计。 */
function tipPixels(ray: Ray, dpr: number, img: DecodedPng): Pt[] {
  const len = Math.hypot(ray.tip.x - ray.root.x, ray.tip.y - ray.root.y)
  const ux = (ray.tip.x - ray.root.x) / len
  const uy = (ray.tip.y - ray.root.y) / len
  const p = tipSample(ray)
  const out: Pt[] = []
  for (const s of [-1.5, -1, -0.5, 0, 0.5, 1, 1.5]) {
    const x = Math.floor((p.x - s * uy) * dpr)
    const y = Math.floor((p.y + s * ux) * dpr)
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue
    out.push({ x, y })
  }
  return out
}

/** 尖端采样点上「有条 − 无条」亮度增量的最大值（有符号：只有它大于 0 才说明有条的那一侧更亮）。 */
function tipDelta(withBar: DecodedPng, withoutBar: DecodedPng, ray: Ray, dpr: number): number {
  let best = Number.NEGATIVE_INFINITY
  for (const { x, y } of tipPixels(ray, dpr, withBar)) best = Math.max(best, lum(withBar, x, y) - lum(withoutBar, x, y))
  return best
}

/** 尖端采样点上两张图亮度差的绝对值的最大值（无符号：基线用，任一方向的漂移都算）。 */
function tipAbsDiff(a: DecodedPng, b: DecodedPng, ray: Ray, dpr: number): number {
  let best = 0
  for (const { x, y } of tipPixels(ray, dpr, a)) best = Math.max(best, Math.abs(lum(a, x, y) - lum(b, x, y)))
  return best
}

/** 无条底等稳：连续两张无条图在每个采样位置上都差不超过容差，才算稳。返回用来量的那一张、截图张数与是否稳住。 */
async function settleBaseline(page: Page, rays: Ray[], dpr: number): Promise<{ img: DecodedPng; frames: number; stable: boolean }> {
  let prev = decodePng(await page.screenshot())
  for (let frames = 2; frames <= SETTLE_MAX_FRAMES; frames++) {
    const next = decodePng(await page.screenshot())
    const drift = Math.max(...rays.map((r) => tipAbsDiff(prev, next, r, dpr)))
    if (drift <= BASELINE_TOLERANCE) return { img: next, frames, stable: true }
    prev = next
  }
  return { img: prev, frames: SETTLE_MAX_FRAMES, stable: false }
}

test('305：主菜单频谱环的画布容纳振幅 1.3 的条尖（尖端在截图里看得见，改前被画布边裁平）', async ({ page }) => {
  // 每张截图在远端约 1.5 s，无条底等稳最多 8 张，加上有条与复核的几张，默认 30 s 不留余量。
  test.setTimeout(60_000)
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
  // 侧翼闪光随音频每帧变亮暗、又盖住条尖被裁的那一段（见文件头）：隐去它，无条的两张图才是同一个底。
  await page.addStyleTag({ content: `${SIDE_FLASH} { visibility: hidden !important; }` })

  const ball = await page.locator(BALL).boundingBox()
  expect(ball, '球的几何取不到').not.toBeNull()
  const diameter = ball!.width
  const viewport = page.viewportSize()!
  const dpr = await page.evaluate(() => window.devicePixelRatio)

  // 取值上限：先核对几何（探针换到屏幕上的条长 = 振幅 × D × BAR_RATIO；条根在球边，半径 D/2），再量尖端。
  // 几何只看探针，与截图无关，所以先取齐两条线的尖端，好用它们选采样点。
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
  // 正对照：同一条线上振幅 0.9 的尖端，改前改后都在画布里，必须看得见。
  await setAmplitude(page, 0.9, diameter)
  const control = await ringBar(page)

  // 无条底：先等稳（两张相邻无条图在两个采样位置上都不超过容差），再拿来当底。
  await setAmplitude(page, 0, diameter)
  const settled = await settleBaseline(page, [cap, control], dpr)
  const without = settled.img

  await setAmplitude(page, CAP_AMPLITUDE, diameter)
  const withCap = decodePng(await page.screenshot())
  await setAmplitude(page, 0.9, diameter)
  const withControl = decodePng(await page.screenshot())

  // 基线复核：有条截图之后再拍一张无条图，与底比较。两张无条图在两个采样位置上都要稳定，才说明量到的增量来自条本身。
  await setAmplitude(page, 0, diameter)
  const without2 = decodePng(await page.screenshot())

  const deltaCap = tipDelta(withCap, without, cap, dpr)
  const deltaControl = tipDelta(withControl, without, control, dpr)
  const baselineCap = tipAbsDiff(without, without2, cap, dpr)
  const baselineControl = tipAbsDiff(without, without2, control, dpr)
  const baselineDiff = Math.max(baselineCap, baselineControl)
  // 读数先于任何可能抛出的断言写进 annotations（JSON 报告里看得到），同一行也打到控制台（.log 里看得到）。
  const reading =
    `305 读数：deltaCap=${deltaCap.toFixed(1)} deltaControl=${deltaControl.toFixed(1)} baselineDiff=${baselineDiff.toFixed(1)}` +
    `（cap ${baselineCap.toFixed(1)} / control ${baselineControl.toFixed(1)}）settleFrames=${settled.frames} settled=${settled.stable}`
  console.log(reading)
  test.info().annotations.push(
    { type: 'deltaCap', description: deltaCap.toFixed(1) },
    { type: 'deltaControl', description: deltaControl.toFixed(1) },
    { type: 'baselineDiff', description: baselineDiff.toFixed(1) },
    { type: 'settleFrames', description: String(settled.frames) },
  )

  expect(
    settled.stable,
    `基线不稳：${SETTLE_MAX_FRAMES} 张无条截图没有两张相邻的稳定在容差 ${BASELINE_TOLERANCE} 之内：不是画布裁切，先查底上的漂移来源`,
  ).toBe(true)
  expect(
    baselineDiff,
    `基线不稳：两张无条截图（中间隔一张有条图）在尖端采样点上的亮度差 ${baselineDiff.toFixed(1)}（应 ≤ ${BASELINE_TOLERANCE}）：不是画布裁切，先查底上的漂移来源`,
  ).toBeLessThanOrEqual(BASELINE_TOLERANCE)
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
