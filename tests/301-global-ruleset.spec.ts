// 301：全局模式（ruleset）与工具栏的模式选择器。官方 `Toolbar.cs:116-141`（选择器在左侧设置、主菜单之后）、`ToolbarRulesetSelector.cs:156-168`（Ctrl+1–9）、
// `OsuGame.cs:420-436`（模式持久化）。这一份只测工具栏这一段的外部行为：按钮、当前模式、线的落位、持久化、Ctrl+数字。

import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, revealToolbar } from './helpers/navigation'

const activeMode = (page: Page) => page.locator('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')

/** 线的中心与当前模式按钮的中心相差多少像素（线在动画之后落在按钮下面）。 */
async function lineOffsetFromActive(page: Page): Promise<number> {
  return page.evaluate(() => {
    const line = document.querySelector<HTMLElement>('.ruleset-line')
    const active = document.querySelector<HTMLElement>('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')
    if (!line || !active) return Number.POSITIVE_INFINITY
    const l = line.getBoundingClientRect()
    const a = active.getBoundingClientRect()
    return Math.abs(l.left + l.width / 2 - (a.left + a.width / 2))
  })
}

test('工具栏左侧有四个模式按钮，缺省 osu! 为当前模式，线落在它下面', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  const group = page.getByTestId('toolbar-rulesets')
  await expect(group).toBeVisible()
  await expect(group.locator('[data-testid^="toolbar-ruleset-"]')).toHaveCount(4)
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')
  await expect.poll(() => lineOffsetFromActive(page)).toBeLessThan(2)

  expect(errors).toEqual([])
})

test('点击模式按钮即切换，线滑到新按钮下面，刷新之后仍是这个模式', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect.poll(() => lineOffsetFromActive(page), { timeout: 2000 }).toBeLessThan(2)

  await page.reload()
  await gotoMainMenuInitial(page)
  await revealToolbar(page)
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')

  expect(errors).toEqual([])
})

test('Ctrl+1..4 切到对应模式；Ctrl+5 没有对应模式，当前模式不动', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  await page.keyboard.press('Control+3')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'catch')
  await page.keyboard.press('Control+5')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'catch')
  await page.keyboard.press('Control+4')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'mania')
  await page.keyboard.press('Control+1')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')

  expect(errors).toEqual([])
})
