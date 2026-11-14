// 61：回放横幅的滚动速度与出生偏移随游玩 UI 缩放。
//
// 票面 `.scratch/rebuild/issues/61-watch-banner-scroll-unscaled.md`：官方 `ScrollingMessage`（`ScrollingMessage.cs:29-41`，pinned-b11b274d）的 X、DrawWidth、
// 每帧 0.05 与复位偏移 10 全是屏幕层单位；屏幕层按 1024 × 768 参考画布取短边缩放（`ScalingContainer.cs` 的 `ScalingDrawSizePreservingFillContainer`，`OsuGame.cs:940`），
// 一个单位 = u 个屏幕像素，u = min(宽 / 1024, 高 / 768)，与 CSS 的 `--hud-u` 同一个量。所以屏幕上的速度 = 0.05 × u px/ms。
//
// 读数是 DOM 的真实位移：rAF 里读 `.message` 的计算样式 transform（translateX），连同 rAF 的帧时间戳一起记；速度取「最后一次回绕之后」那一段的最小二乘斜率
// （比首尾两点相减稳：本机 `--gpu` 下 rAF 约 32 fps，首尾相减最多差一帧即约 3%）。u 手写：用浮层的 clientWidth / clientHeight 算（不 import 产品里的 `hudUnit`）。
// 夹具是存档回放（不是 Autoplay），Cinema 不会收起浮层；横幅不看回放的暂停与否（走墙钟）。
//
// 运行：node tools/local/e2e.mjs c-replay 42771 --gpu tests/61-watch-banner-scroll.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { evenTimes, openWatch, pressFrames } from './helpers/watch27'

test.setTimeout(240_000)

const TIMES = evenTimes(1000, 200, 60)
/** 官方 `ScrollingMessage.cs:34`：每毫秒 0.05 个屏幕层单位。 */
const OFFICIAL_SPEED = 0.05

interface Sample {
  /** rAF 的帧时间戳（ms）。 */
  readonly t: number
  /** `.message` 的 translateX（屏幕 px）。 */
  readonly x: number
  /** 浮层的布局宽高（屏幕 px）。 */
  readonly w: number
  readonly h: number
}

const unitOf = (s: { w: number; h: number }): number => Math.min(s.w / 1024, s.h / 768)

/** 在页面里用 rAF 连续采样横幅文字的 translateX，至少 `durationMs`。 */
async function sampleBanner(page: Page, durationMs: number): Promise<Sample[]> {
  return page.evaluate(
    (duration) =>
      new Promise<Sample[]>((resolve) => {
        const el = document.querySelector('[data-testid="watch-banner"] .message') as HTMLElement
        const overlay = document.querySelector('[data-testid="watch-overlay"]') as HTMLElement
        const out: Sample[] = []
        let t0 = -1
        const tick = (now: number): void => {
          if (t0 < 0) t0 = now
          out.push({ t: now, x: new DOMMatrix(getComputedStyle(el).transform).m41, w: overlay.clientWidth, h: overlay.clientHeight })
          if (now - t0 >= duration) resolve(out)
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    durationMs,
  )
}

/** 去掉最后一次回绕（x 突然变大）之前的样本，返回其后那一段。 */
function afterLastWrap(samples: readonly Sample[]): Sample[] {
  let start = 0
  for (let i = 1; i < samples.length; i++) if (samples[i]!.x > samples[i - 1]!.x + 1) start = i
  return samples.slice(start)
}

/** 屏幕速度（px/ms）：x 对 t 的最小二乘斜率的相反数。 */
function screenSpeed(samples: readonly Sample[]): number {
  const n = samples.length
  const mt = samples.reduce((a, s) => a + s.t, 0) / n
  const mx = samples.reduce((a, s) => a + s.x, 0) / n
  let num = 0
  let den = 0
  for (const s of samples) {
    num += (s.t - mt) * (s.x - mx)
    den += (s.t - mt) ** 2
  }
  return -num / den
}

/** 采 `durationMs`，返回「速度 ÷ u」（官方单位 / ms）与这一段的跨度。 */
async function measureUnitSpeed(page: Page, durationMs: number): Promise<{ unitSpeed: number; spanMs: number; u: number; frames: number }> {
  const run = afterLastWrap(await sampleBanner(page, durationMs))
  const u = unitOf(run[run.length - 1]!)
  for (const s of run) expect(unitOf(s), '采样期间视口不变').toBeCloseTo(u, 6)
  return { unitSpeed: screenSpeed(run) / u, spanMs: run[run.length - 1]!.t - run[0]!.t, u, frames: run.length }
}

async function setViewport(page: Page, vp: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(vp)
  await expect
    .poll(() => page.evaluate(() => (document.querySelector('[data-testid="watch-overlay"]') as HTMLElement).clientWidth), { timeout: 5000 })
    .toBe(vp.width)
}

test('横幅屏幕速度 ÷ u = 0.05 px/ms ±3%（1024×768 对照、1920×1080、2560×1440）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWatch(page, { mode: 'osu', setId: 610001, label: '61 speed', objectTimes: TIMES, audioMs: 16000 }, pressFrames('osu', TIMES))
  await expect(page.getByTestId('watch-banner')).toBeVisible()

  const readings: string[] = []
  for (const vp of [
    { width: 1024, height: 768 },
    { width: 1920, height: 1080 },
    { width: 2560, height: 1440 },
  ]) {
    await setViewport(page, vp)
    await page.waitForTimeout(200) // 让横幅的帧循环吃到新视口
    const r = await measureUnitSpeed(page, 1500)
    const tag = `${vp.width}x${vp.height}（u = ${r.u.toFixed(4)}）`
    expect(r.spanMs, `${tag} 采样跨度至少 1000 ms`).toBeGreaterThanOrEqual(1000)
    expect(r.unitSpeed, `${tag} 速度 ÷ u`).toBeGreaterThan(OFFICIAL_SPEED * 0.97)
    expect(r.unitSpeed, `${tag} 速度 ÷ u`).toBeLessThan(OFFICIAL_SPEED * 1.03)
    readings.push(`${tag}：速度 ÷ u = ${r.unitSpeed.toFixed(5)}（${r.frames} 帧 / ${r.spanMs.toFixed(0)} ms）`)
  }
  test.info().annotations.push({ type: 'reading', description: readings.join('；') })
  expect(errors).toEqual([])
})

test('同一局里 1024×768 换到 1920×1080：位置按官方单位连续、换完后速度 ÷ u 仍是 0.05', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWatch(page, { mode: 'osu', setId: 610002, label: '61 resize', objectTimes: TIMES, audioMs: 16000 }, pressFrames('osu', TIMES))
  await expect(page.getByTestId('watch-banner')).toBeVisible()
  await setViewport(page, { width: 1024, height: 768 })
  await page.waitForTimeout(200)

  const before = await sampleBanner(page, 600)
  const last = before[before.length - 1]!
  const lastUnits = last.x / unitOf(last)

  await setViewport(page, { width: 1920, height: 1080 })
  const after = await sampleBanner(page, 1500)
  // 换视口那一两帧里测试读到的可能还是旧 u 画的位置，所以位置连续性取第 4 帧之后的样本。
  const probe = after[4]!
  expect(unitOf(probe), '换完之后 u 是 1920×1080 的 = min(1920 / 1024, 1080 / 768) = 1.40625').toBeCloseTo(1.40625, 6)
  const probeUnits = probe.x / unitOf(probe)
  const expectedUnits = lastUnits - OFFICIAL_SPEED * (probe.t - last.t)
  // 容差 5 个单位：一帧约 1.6 单位，再留测量的时序余量；按屏幕像素存位置的旧写法在这里会差 ~ 0.4 × x ≈ 300 个单位。
  expect(Math.abs(probeUnits - expectedUnits), `换视口前后 X（官方单位）的跳变：前 ${lastUnits.toFixed(1)}、后 ${probeUnits.toFixed(1)}、预期 ${expectedUnits.toFixed(1)}`).toBeLessThan(5)

  const run = afterLastWrap(after.slice(4))
  const u = unitOf(run[run.length - 1]!)
  const unitSpeed = screenSpeed(run) / u
  const span = run[run.length - 1]!.t - run[0]!.t
  expect(span, '换完之后采样跨度至少 1000 ms').toBeGreaterThanOrEqual(1000)
  expect(unitSpeed, '换完之后速度 ÷ u').toBeGreaterThan(OFFICIAL_SPEED * 0.97)
  expect(unitSpeed, '换完之后速度 ÷ u').toBeLessThan(OFFICIAL_SPEED * 1.03)
  test.info().annotations.push({
    type: 'reading',
    description: `换视口前 X = ${lastUnits.toFixed(2)} 单位、换后 ${probeUnits.toFixed(2)}（预期 ${expectedUnits.toFixed(2)}）；换完速度 ÷ u = ${unitSpeed.toFixed(5)}（${run.length} 帧 / ${span.toFixed(0)} ms）`,
  })
  expect(errors).toEqual([])
})
