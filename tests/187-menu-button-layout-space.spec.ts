// 187：主菜单按钮的宽度口径——屏上宽与布局宽不混用。
//
// 官方 `MainMenuButton` 里 `background.Width` 与 `initialSize` 在同一个布局空间（`MainMenuButton.cs:229`、`:241-242`、`:301-305`）。本仓的舞台
// （`.screen-fit`）在 Initial 态与工具栏滑动中带缩放（比布局大约 5%），按钮 `getBoundingClientRect().width` 读到的是屏上宽。
// 把屏上宽当布局 px 写回内联样式（`resizeTo` 的起点）会让宽度在悬停开始 / 结束那一刻小跳一下（屏上宽再乘一遍缩放）。
//
// 判据：Ctrl+T 收起工具栏、舞台停在缩放 ≠ 1 的静止态；悬停开始与悬停结束时，`resizeTo` 把当前宽钉进内联样式的那一刻（`style` 属性变化的微任务里量），
// 屏上宽与钉之前的上一帧宽相同（相对差 < 0.5%）。改前相对差等于舞台缩放（约 5.5%）。
// 标签透明度随布局宽的那条（同一空间的比值）在 `05f-main-menu-fill-shadow.spec.ts` 的 U7。
//
// 拔线：`MainMenuButton.svelte` 的 `resizeTo()` 里去掉对舞台缩放的除法 → 应红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

test.use({ storageState: parallaxOffAtBoot })

interface PinReading {
  /** 钉之前最近一帧（上一帧 rAF 末）的屏上宽。 */
  readonly before: number
  /** 钉之后当场量到的屏上宽。 */
  readonly after: number
  readonly inline: string
  readonly scale: number
}

async function installPinProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="menu-button-play"]') as HTMLElement
    const stage = document.querySelector('[data-testid="screen-fit"]') as HTMLElement
    const w = window as unknown as { __pin: { armed: boolean; last: number; reading: unknown } }
    w.__pin = { armed: false, last: el.getBoundingClientRect().width, reading: null }
    const tick = (): void => {
      if (!w.__pin.armed) w.__pin.last = el.getBoundingClientRect().width
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    new MutationObserver(() => {
      if (!w.__pin.armed || w.__pin.reading !== null) return
      // 悬停开始 / 结束钉住当前宽时加 `is-resizing`；只看这一次变化。
      if (!el.classList.contains('is-resizing')) return
      w.__pin.reading = {
        before: w.__pin.last,
        after: el.getBoundingClientRect().width,
        inline: el.style.width,
        scale: Number.parseFloat(getComputedStyle(stage).scale) || 1,
      }
    }).observe(el, { attributes: true, attributeFilter: ['style', 'class'] })
  })
}

async function arm(page: Page): Promise<void> {
  await page.evaluate(() => {
    const p = (window as unknown as { __pin: { armed: boolean; reading: unknown } }).__pin
    p.reading = null
    p.armed = true
  })
}

async function readPin(page: Page): Promise<PinReading> {
  await page.waitForFunction(() => (window as unknown as { __pin: { reading: unknown } }).__pin.reading !== null, undefined, { timeout: 5000 })
  const reading = await page.evaluate(() => {
    const p = (window as unknown as { __pin: { armed: boolean; reading: unknown } }).__pin
    p.armed = false
    return p.reading as PinReading
  })
  return reading
}

test('悬停开始与结束：舞台缩放 ≠ 1 时 resizeTo 钉住当前宽不跳（屏上宽与钉之前相同）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  await page.getByTestId('menu-logo').click()
  await expect(menu).toHaveAttribute('data-stage', 'topLevel')
  const play = page.getByTestId('menu-button-play')
  await expect.poll(async () => (await play.boundingBox())?.width ?? 0).toBeGreaterThan(100)
  await page.mouse.move(2, 2)
  await page.waitForTimeout(900)

  // 收起工具栏：舞台停在缩放 ≠ 1 的静止态。
  await page.keyboard.press('Control+t')
  await expect
    .poll(() => page.evaluate(() => Number.parseFloat(getComputedStyle(document.querySelector('[data-testid="screen-fit"]')!).scale) || 1))
    .toBeGreaterThan(1.03)
  await page.waitForTimeout(900) // 滑动与展开都落定

  await installPinProbe(page)
  const box = (await play.boundingBox())!
  await arm(page)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const start = await readPin(page)
  expect(start.scale, '舞台缩放应 ≠ 1，否则测不到口径差').toBeGreaterThan(1.03)
  expect(Math.abs(start.after / start.before - 1), `悬停开始：钉之前 ${start.before.toFixed(2)} px，钉之后 ${start.after.toFixed(2)} px（内联 ${start.inline}，舞台缩放 ${start.scale.toFixed(3)}）`).toBeLessThan(0.005)

  await page.waitForTimeout(900) // 弹性放大落定
  await arm(page)
  await page.mouse.move(2, 2)
  const end = await readPin(page)
  expect(Math.abs(end.after / end.before - 1), `悬停结束：钉之前 ${end.before.toFixed(2)} px，钉之后 ${end.after.toFixed(2)} px（内联 ${end.inline}，舞台缩放 ${end.scale.toFixed(3)}）`).toBeLessThan(0.005)
  expect(errors).toEqual([])
})
