// 49p：集合面板（`role="button"`）里不再嵌套可交互的色块条按钮；「仅看这一集」仍可鼠标点击、可键盘到达。
//
// 官方没有对应（osu!framework 没有无障碍树），这是浏览器承载上的质量要求：按钮角色的子孙在无障碍树里是 presentational，读屏把面板里的按钮压平；
// HTML 内容模型也不允许交互元素嵌在交互元素里（axe `nested-interactive`）。本仓不引入 axe，用 DOM 断言直接查「面板子树里有没有交互元素套交互元素」。
//
// 范围：集合面板。难度面板（含单独成行的难度面板上的色块条）与分组标题不在本票（票面 Out of scope）。
// 夹具借 43m 的 16 个集合（Ash 两个难度、展开；Birch 收起）。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { openLibrary, selectedVersion } from './helpers/songSelect43m'
import { difficultyRow, setPanel } from './helpers/songSelect43o'
import { ASH, BIRCH, clickAtRest, dismissNotifications, quiet, selectAtRest } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(90_000)

const SPREAD_NAME = '仅看这一集'
const bannerOf = (page: Page): Locator => page.getByTestId('scope-banner')
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 集合面板里「可交互元素套可交互元素」的清单。
 * 交互元素 = button、a[href]、input / select / textarea / summary、交互 ARIA 角色、tabindex ≥ 0 的元素。
 * 只看落在集合面板（`beatmap-set`）里的：元素自己在某个集合面板里，并且它的某个祖先（直到列表根）也是交互元素。
 */
async function nestedInteractiveInSetPanels(page: Page): Promise<string[]> {
  return page.getByTestId('beatmap-sets').evaluate((list) => {
    const INTERACTIVE =
      'button, a[href], input, select, textarea, summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"]), ' +
      '[role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"], [role="slider"], [role="option"], [role="radio"]'
    const describe = (el: Element): string => `${el.tagName.toLowerCase()}[${el.getAttribute('data-testid') ?? el.className}]`
    const found: string[] = []
    for (const el of list.querySelectorAll(INTERACTIVE)) {
      if (!el.closest('[data-testid="beatmap-set"]')) continue
      const outer = el.parentElement?.closest(INTERACTIVE)
      if (outer && list.contains(outer)) found.push(`${describe(outer)} > ${describe(el)}`)
    }
    return found
  })
}

test('DOM：集合面板子树里没有「交互元素套交互元素」——展开、收起、限定到该集合三种状态都一样', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await dismissNotifications(page)
  const ash = setPanel(page, ASH.title).first()
  const birch = setPanel(page, BIRCH.title).first()

  // 展开（Ash）与收起（Birch）同屏。
  await expect(ash).toHaveAttribute('aria-expanded', 'true')
  await expect(birch).toHaveAttribute('aria-expanded', 'false')
  await expect(ash.getByTestId('set-spread')).toHaveClass(/is-actionable/)
  expect(await nestedInteractiveInSetPanels(page), '展开 / 收起：没有嵌套').toEqual([])

  // 展开态的「仅看这一集」仍在无障碍树里：按名称取得到一个按钮，且它不在任何 role=button 里面。
  const key = page.getByRole('button', { name: SPREAD_NAME })
  await expect(key).toHaveCount(1)
  expect(await key.evaluate((el) => el.parentElement?.closest('[role="button"], button') ?? null), '键盘入口不在面板里面').toBeNull()

  // 面板自己的可读名称 = 标题 + 艺术家（色块条的名称不再并进去）。
  await expect(ash).toHaveAccessibleName(new RegExp(`^${escapeRe(ASH.title)}\\s+${escapeRe(ASH.artist)}$`))
  await expect(page.getByRole('button', { name: new RegExp(`^${escapeRe(ASH.title)}\\s+${escapeRe(ASH.artist)}$`), expanded: true })).toHaveCount(1)

  // 限定到该集合：色块条不可点，没有按钮名「仅看这一集」，仍没有嵌套。
  await clickAtRest(page, ash.getByTestId('set-spread'))
  await expect(bannerOf(page)).toBeVisible()
  await quiet(page)
  await expect(page.getByRole('button', { name: SPREAD_NAME })).toHaveCount(0)
  await expect(setPanel(page, ASH.title).first().getByTestId('set-spread')).not.toHaveClass(/is-actionable/)
  expect(await nestedInteractiveInSetPanels(page), '限定态：没有嵌套').toEqual([])
  expect(errors).toEqual([])
  // 拔线：把键盘入口放回面板里面（或把色块条改回 `<button>`）⇒ 展开态的清单里有 `div[beatmap-set] > button[set-spread]`，红。
})

test('键盘：Tab 依次到达展开的面板和它的色块条入口；Enter 进入「仅看这一集」且不激活面板；退出后 Space 同样进入', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await dismissNotifications(page)
  // 先把选中项换到不是推荐难度的 Ash-H：面板若被激活，选中会回到推荐难度（`activateItem` 的 R22），读得出来。
  await selectAtRest(page, 'Ash-H')
  await expect(selectedVersion(page)).toHaveText('Ash-H')
  const ash = setPanel(page, ASH.title).first()
  const key = page.getByRole('button', { name: SPREAD_NAME })

  await ash.focus()
  await expect(ash).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(key, 'Tab：面板之后紧接着是色块条入口').toBeFocused()
  // 焦点环画在色块条上（`outline` 非 none），入口本身不可见。
  await expect(ash.getByTestId('set-spread')).toHaveCSS('outline-style', 'solid')
  expect(await key.evaluate((el) => el.getBoundingClientRect().height), '入口不占版面').toBeLessThanOrEqual(1)
  await page.keyboard.press('Shift+Tab')
  await expect(ash, 'Shift+Tab 回到面板').toBeFocused()
  await page.keyboard.press('Tab')
  await expect(key).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(bannerOf(page), 'Enter：进入「仅看这一集」').toBeVisible()
  await expect(page.getByTestId('scope-banner-title')).toContainText(ASH.title)
  await selectionStillAshH(page)

  // 退出，再用 Space。
  await clickAtRest(page, bannerOf(page))
  await expect(bannerOf(page)).toHaveCount(0)
  await expect(selectedVersion(page)).toHaveText('Ash-H')
  await ash.focus()
  await page.keyboard.press('Tab')
  await expect(key).toBeFocused()
  await page.keyboard.press('Space')
  await expect(bannerOf(page), 'Space：进入「仅看这一集」').toBeVisible()
  await selectionStillAshH(page)
  expect(errors).toEqual([])
  // 拔线：入口按钮去掉 `onclick` ⇒ Enter / Space 之后提示条不出现，红；入口放到面板里面 ⇒ 第一条用例红。
})

/** 进入「仅看这一集」之后选中项还是 Ash-H（没有被面板的激活动作改回推荐难度），且 Ash-H 仍是高亮行。 */
async function selectionStillAshH(page: Page): Promise<void> {
  await expect(selectedVersion(page)).toHaveText('Ash-H')
  await expect(difficultyRow(page, 'Ash-H')).toHaveClass(/\bactive\b/)
}

test('鼠标：点色块条进入「仅看这一集」且面板不被激活（选中项不回到推荐难度）；点面板其余部分仍激活面板', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await dismissNotifications(page)
  await selectAtRest(page, 'Ash-H')
  await expect(selectedVersion(page)).toHaveText('Ash-H')
  const ash = setPanel(page, ASH.title).first()

  await clickAtRest(page, ash.getByTestId('set-spread'))
  await expect(bannerOf(page)).toBeVisible()
  await selectionStillAshH(page)
  await clickAtRest(page, bannerOf(page))
  await expect(bannerOf(page)).toHaveCount(0)

  // 点面板的标题：照旧激活面板——选中回到 Ash 的推荐难度（Ash-E）。
  await clickAtRest(page, ash.getByTestId('set-title'))
  await expect(selectedVersion(page)).toHaveText('Ash-E')
  expect(errors).toEqual([])
})
