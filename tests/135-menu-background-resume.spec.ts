// 135：从选歌页回到主菜单时，默认背景照官方从 x = −50 回到 0。
//
// 官方（pinned-b11b274d，`osu.Game/Screens/BackgroundScreen.cs`）：
//   - `x_movement_amount = 50`、`TRANSITION_LENGTH = 500`（`:16-18`）；
//   - 去选歌页时默认背景被挂起：`OnSuspending` → `MoveToX(-50, 500, InOutQuart)`（`:66-70`）；
//   - 返回时 `OnResuming` → `MoveToX(0, 500, OutExpo)`（`:83-87`）；
//   - 平时 `Scale = 1 + 50 / DrawSize.X × 2`（`:49-52`）：放大到左右各多出 50 个单位，位移时不露边。
// 单位是屏幕单位（背景屏幕栈在屏幕层里）：工具栏全显时 u = min(W/1024, (H − 40·s1)/768)。期望值从上面独立算。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { gotoSongSelect } from './helpers/navigation'
import { fitCurve, frameStats, saveReading, startSampler, stopSampler, values } from './helpers/motion118'

test.setTimeout(120_000)
test.use({ storageState: parallaxOffAtBoot, viewport: { width: 1280, height: 720 } })

const outExpo = (p: number): number => 1 - 2 ** (-10 * p) + 2 ** -10 * p

test('135：返回主菜单时默认背景从 −50 单位 500 ms OutExpo 回到 0；静止时放大 1 + 100u/W，位移中不露边', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.waitForTimeout(1500)
  const W = 1280
  const H = 720
  const s1 = Math.min(W / 1024, H / 768)
  const u = Math.min(W / 1024, (H - 40 * s1) / 768)

  await startSampler(page, { bg: '[data-testid="menu-background-screen"]' }, { afterFrame: true })
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await page.waitForTimeout(1000)
  const r = await stopSampler(page)
  const series = r.series.bg!.filter((s) => s.present)
  expect(series.length, '采到了背景层').toBeGreaterThan(5)
  const mountAt = series[0]!.t
  // `translate` 的 x（px）÷ u = 屏幕单位
  const xs = values(r.series.bg!, (s) => s.tx / u)
  const fit = fitCurve(xs, { startAt: mountAt, durationMs: 500, from: -50, to: 0, easing: outExpo, startSlackMs: 80 })
  const first = xs[0]!.v
  const scale = series.at(-1)!.scale
  // 每一帧左右边都盖住视口：左缘 ≤ 0、右缘 ≥ W
  let worstLeft = -Infinity
  let worstRight = Infinity
  for (const s of series) {
    worstLeft = Math.max(worstLeft, s.rectLeft)
    worstRight = Math.min(worstRight, s.rectLeft + s.rectWidth)
  }
  await saveReading(testInfo, '135-bg-resume', { fit, first, scale, worstLeft, worstRight, stats: frameStats(r.frames) })
  expect(first, `第一帧背景 x = ${first} 单位，应接近 −50`).toBeLessThan(-30)
  expect(fit.maxError, `曲线误差 ${fit.maxError}`).toBeLessThanOrEqual(0.05)
  expect(Math.abs(series.at(-1)!.tx), '停在 0').toBeLessThanOrEqual(0.05)
  expect(Math.abs(scale - (1 + (100 * u) / W)), `静止缩放 ${scale}，应为 1 + 100u/W = ${1 + (100 * u) / W}`).toBeLessThanOrEqual(1e-3)
  expect(worstLeft, '左缘始终不露边').toBeLessThanOrEqual(0.5)
  expect(worstRight, '右缘始终不露边').toBeGreaterThanOrEqual(W - 0.5)
  expect(errors).toEqual([])
})
