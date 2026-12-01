// 301：全局模式（ruleset）与工具栏的模式选择器。官方 `Toolbar.cs:116-141`（选择器在左侧设置、主菜单之后）、`ToolbarRulesetSelector.cs:156-168`（Ctrl+1–9）、
// `OsuGame.cs:420-436`（模式持久化）、`OsuGame.cs:751-757`（呈现别的模式的谱面时切模式）、`BeatmapCarouselFilterMatching.cs:56`（选歌页只列当前模式）。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, revealToolbar, waitRulesetPersisted } from './helpers/navigation'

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

test('点击模式按钮即切换，线滑到新按钮下面，刷新之后仍是这个模式', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect.poll(() => lineOffsetFromActive(page), { timeout: 2000 }).toBeLessThan(2)

  // 345：刷新前等模式真的落盘（设置写回防抖 100 ms），否则刷新后读回的仍是 osu!
  await waitRulesetPersisted(page, 'taiko')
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
