// 182：工具栏收起时，时钟不再更新（官方 `Toolbar` 收起后 Alpha 落到 0、`IsPresent` 为假，`CompositeDrawable.UpdateSubTree` 不更新子树，`ClockDisplay.Update()` 跟着停；
// 再出现的第一次 `Update` 补上落下的秒）。本仓工具栏常驻挂载（169），收起时子树仍在，所以靠 `ToolbarClock` 的 `active` 收住定时器。
//
// 量法：收起后等过 500 ms 淡出，读数字时间的文字（隐藏的元素文字照样可读）；再等 2.3 s 读一次，必须不变；再出现之后 1 s 内文字追上当前时刻。
// 改前：定时器一直在跑，收起期间文字照常走秒，第二次读数与第一次不同。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

test.use({ storageState: parallaxOffAtBoot })

const TIME = '[data-testid="toolbar-clock-time"]'

async function timeText(page: Page): Promise<string> {
  return (await page.locator(TIME).textContent()) ?? ''
}

test('182 工具栏收起后时钟停更，再出现时补上', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await page.waitForTimeout(1500)

  // 在场时在走：1.3 s 里文字必变（对照，免得「停了」是因为本来就不走）。
  const running0 = await timeText(page)
  await expect.poll(() => timeText(page), { timeout: 2500, message: '工具栏在场时数字时间应当走秒' }).not.toBe(running0)

  await page.keyboard.press('Control+t')
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'false')
  await page.waitForTimeout(800) // 过了 500 ms 淡出
  const frozen = await timeText(page)
  await page.waitForTimeout(2300)
  expect(await timeText(page), '收起之后数字时间不应再走秒').toBe(frozen)

  await page.keyboard.press('Control+t')
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await expect.poll(() => timeText(page), { timeout: 1000, message: '再出现后应当补上落下的秒' }).not.toBe(frozen)
  expect(errors).toEqual([])
})
