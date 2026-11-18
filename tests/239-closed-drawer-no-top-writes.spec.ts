// 239：收起的设置抽屉不跟着工具栏逐帧写 `top`。
//
// 170 / 182 回到「每帧两遍布局」的原因（报告 c-2layout.md）：230 把抽屉子树提前布好、留在树上之后，`App.applyToolbarOffset` 在工具栏滑动的每一帧里
// 照旧给收起的抽屉写 `top`，浏览器就在这一帧里多算一遍整份文档的布局（第二次 `Layout`，脏对象 2 个、总对象 1903 个，在主菜单 `ResizeObserver` 回调之后）。
// 收起的抽屉在视口左缘之外、透明、`content-visibility: hidden`，顶边没人看；展开时补写一次。
//
// 这条直接判原因：
//   1. 抽屉收起，Ctrl+T 收起工具栏、再 Ctrl+T 呼出（各 700 ms）：抽屉的 `style` 属性一次都没被写；
//   2. 工具栏收起着，Ctrl+O 打开抽屉：顶边落在 0（补写的那一次，不然会停在样式表的 `var(--toolbar-height)`）；
//   3. 抽屉开着，Ctrl+T：顶边仍逐帧写（跟随由 131 的曲线拟合判，这里只判「有写」）。
// 拔线：`applyToolbarOffset` 里抽屉分支的条件去掉 ⇒ 用例 1 红；`settingsShown` effect 里的补写去掉 ⇒ 用例 2 红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

test.use({ storageState: parallaxOffAtBoot })

async function toExpanded(page: Page): Promise<void> {
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await page.waitForTimeout(2500) // 展开动画走完、抽屉挂好并预热过
}

/** 开始数抽屉根节点 `style` 属性被写的次数（含 `style.setProperty` / `removeProperty`）。 */
async function watchDrawerStyle(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = document.querySelector('.settings-overlay')
    if (!el) throw new Error('抽屉不在 DOM 里')
    const w = window as unknown as { __w239: { writes: number; mo: MutationObserver } }
    const mo = new MutationObserver((records) => {
      w.__w239.writes += records.length
    })
    mo.observe(el, { attributes: true, attributeFilter: ['style'] })
    w.__w239 = { writes: 0, mo }
  })
}

async function drawerWrites(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = (window as unknown as { __w239: { writes: number; mo: MutationObserver } }).__w239
    w.writes += w.mo.takeRecords().length
    return w.writes
  })
}

test.describe('239 收起的抽屉不逐帧写 top', () => {
  test('抽屉收起：工具栏收起、再出现，抽屉的 style 一次都没被写', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toExpanded(page)
    const drawer = page.locator('.settings-overlay')
    await expect(drawer).not.toHaveAttribute('data-shown', 'true')
    await expect(drawer).not.toHaveAttribute('data-leaving', 'true')
    await watchDrawerStyle(page)
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'false')
    await page.waitForTimeout(700)
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    await page.waitForTimeout(700)
    expect(await drawerWrites(page), '收起的抽屉在工具栏滑动期间被写了 style（逐帧写 top 会让浏览器每帧多算一遍布局）').toBe(0)
    expect(errors).toEqual([])
  })

  test('工具栏收起着打开抽屉：顶边落在 0', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toExpanded(page)
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'false')
    await page.waitForTimeout(900)
    await page.keyboard.press('Control+o')
    const drawer = page.locator('.settings-overlay')
    await expect(drawer).toHaveAttribute('data-shown', 'true')
    await page.waitForTimeout(900)
    const top = await drawer.evaluate((el) => el.getBoundingClientRect().top)
    expect(Math.abs(top), `抽屉顶边 ${top}，工具栏收起时应在 0`).toBeLessThanOrEqual(0.5)
    expect(errors).toEqual([])
  })

  test('抽屉开着：Ctrl+T 收起工具栏，顶边仍逐帧写', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toExpanded(page)
    await page.keyboard.press('Control+o')
    const drawer = page.locator('.settings-overlay')
    await expect(drawer).toHaveAttribute('data-shown', 'true')
    await page.waitForTimeout(900)
    await watchDrawerStyle(page)
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'false')
    await page.waitForTimeout(700)
    expect(await drawerWrites(page), '抽屉开着时顶边应逐帧跟着工具栏写').toBeGreaterThan(10)
    const top = await drawer.evaluate((el) => el.getBoundingClientRect().top)
    expect(Math.abs(top), `收好后抽屉顶边 ${top}`).toBeLessThanOrEqual(0.5)
    expect(errors).toEqual([])
  })
})
