// 134：主菜单 logo 的基准直径与命中区照官方。
//
// 官方（pinned-b11b274d）：
//   - 球 = logo 贴图 × SCALE_ADJUST 0.94（`OsuLogo.cs:42`、`:177`），贴图边长取本仓代用值 460（`IntroSequence.cs:21` 的 logo_size，选歌页、过渡屏同一个数）
//     ⇒ Initial（scale 1，`ButtonSystem.cs:474`）球径 432.4 个屏幕单位，TopLevel（scale 0.5，`:493`、`:514`）216.2 个。
//   - 屏幕单位：Initial 工具栏收起 = s1 = min(W/1024, H/768)；TopLevel 工具栏全显 = u = min(W/1024, (H − 40·s1)/768)（131）。
//   - 命中区：`ReceivePositionalInputAt` 交给 logoContainer（`OsuLogo.cs:89`），在悬停（1.1，`:418`）、按下、振幅、节拍几层里面 ⇒ 随 logo 一起缩放。
// 期望值从上面独立算，不 import 产品代码。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { gotoMainMenuInitial } from './helpers/navigation'
import { holdLogoMotion } from './helpers/screenUnit117'
import { waitForLogoSettled } from './helpers/sharedLogo05e'

test.setTimeout(90_000)
test.use({ storageState: parallaxOffAtBoot, viewport: { width: 1280, height: 720 } })

const BALL_UNITS = 460 * 0.94

function units(w: number, h: number): { s1: number; u: number } {
  const s1 = Math.min(w / 1024, h / 768)
  return { s1, u: Math.min(w / 1024, (h - 40 * s1) / 768) }
}

/** 指针落在 (x, y) 时命中的元素是否在 logo 按钮里。 */
async function hitsLogo(page: Page, x: number, y: number): Promise<boolean> {
  return page.evaluate(([px, py]) => {
    const hit = document.elementFromPoint(px!, py!)
    const button = document.querySelector('[data-testid="menu-logo"]')
    return hit !== null && button !== null && button.contains(hit)
  }, [x, y])
}

async function hoverScale(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owLogoMotion: () => { hoverScale: number } }).__owLogoMotion().hoverScale)
}

test('134：Initial 球径 432.4·s1，TopLevel 216.2·u（OsuLogo.cs:42、IntroSequence.cs:21、ButtonSystem.cs:474 / :514）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await page.mouse.move(5, 5)
  const { s1, u } = units(1280, 720)
  const initial = await waitForLogoSettled(page)
  expect(Math.abs(initial.diameter - BALL_UNITS * s1), `Initial 球径 ${initial.diameter}，应为 ${BALL_UNITS * s1}`).toBeLessThanOrEqual(0.5)
  await page.getByTestId('menu-logo').click()
  await page.mouse.move(5, 5)
  await page.waitForTimeout(1200)
  const top = await waitForLogoSettled(page)
  expect(Math.abs(top.diameter - 0.5 * BALL_UNITS * u), `TopLevel 球径 ${top.diameter}，应为 ${0.5 * BALL_UNITS * u}`).toBeLessThanOrEqual(0.5)
  // 占位宽 = 球径 / 0.94 × 0.74（`LogoTrackingContainer.cs:94`、`ButtonSystem.cs:134`），在舞台里按排版单位 u。
  const facade = await page.getByTestId('menu-logo-facade').boundingBox()
  expect(Math.abs(facade!.width - 460 * 0.5 * 0.74 * u), `占位宽 ${facade!.width}`).toBeLessThanOrEqual(0.75)
  expect(errors).toEqual([])
})

test('134：悬停放大到 1.1 之后，球边外 0–10% 那一圈也是命中区；悬停之前不是（OsuLogo.cs:89、:418）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await page.mouse.move(5, 5)
  const f = await waitForLogoSettled(page)
  const r = f.diameter / 2
  const ringX = f.cx + r * 1.05 // 静止圆之外、放大 1.1 的圆之内
  expect(await hitsLogo(page, ringX, f.cy), '悬停之前，球边外 5% 不是命中区').toBe(false)

  await page.mouse.move(f.cx, f.cy)
  await expect.poll(() => hoverScale(page), { message: '悬停放大走到 1.1（500 ms OutElastic）', timeout: 5_000 }).toBeGreaterThan(1.095)
  await page.waitForTimeout(600)
  expect(await hoverScale(page)).toBeGreaterThan(1.09)
  expect(await hitsLogo(page, ringX, f.cy), '放大之后，球边外 5% 是命中区').toBe(true)
  // 指针挪到那一圈上：仍在 logo 上，不触发离开（悬停保持 1.1）
  await page.mouse.move(ringX, f.cy, { steps: 4 })
  await page.waitForTimeout(300)
  expect(await hoverScale(page), '指针停在放大出来的那一圈上，logo 仍是悬停态').toBeGreaterThan(1.09)
  // 放大的圆之外（1.15 r）不是
  expect(await hitsLogo(page, f.cx + r * 1.15, f.cy)).toBe(false)
  expect(errors).toEqual([])
})

test('134：命中区随振幅与节拍层一起变（冻结变换时是静止圆）', async ({ page }) => {
  await gotoMainMenuInitial(page)
  await page.mouse.move(5, 5)
  await holdLogoMotion(page)
  const f = await waitForLogoSettled(page)
  const r = f.diameter / 2
  expect(await hitsLogo(page, f.cx + r * 0.97, f.cy)).toBe(true)
  expect(await hitsLogo(page, f.cx + r * 1.03, f.cy)).toBe(false)
})
