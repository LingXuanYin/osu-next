// 49n：分组标题面板的右键菜单（官方 `PanelGroup.cs:164-175`）与色块条悬停的眼睛图标（官方 `PanelBeatmapSet.SpreadDisplay.cs:69-92,225-237,259-266`）。
//
// 官方：
//   - 分组标题面板有且只有一项菜单：分组展开时「Collapse」、收起时「Expand」，Highlighted，动作 `TriggerClick()`（= 点这个标题，切换展开）；
//   - 色块条后面有一个 12 单位的眼睛（`FontAwesome.Solid.Eye`），与最后一个色块之间 5 单位，初始透明；色块条可点（集合已展开、且没处于「仅看这一集」）且被悬停时 200 ms OutQuint 淡入到 1，
//     否则淡出到 0；点击时（`OnClick` → `updateAppearance(false)`）先淡出。
//
// 走真实指针：右键、悬停、点击；读 DOM 与计算样式（不透明度、盒几何）。夹具借 43m 的 16 个集合（艺术家 Aa / Bb / Cc，按艺术家分组 = 三个分组标题 A / B / C）。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { frames, listScroll, official, openLibrary, pointerPoints, recordContextMenus, settle, takeContextMenus } from './helpers/songSelect43m'
import { setPanel } from './helpers/songSelect43o'
import { ASH, BIRCH, clickAtRest, dismissNotifications, quiet } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(90_000)

const menuOf = (page: Page): Locator => page.getByTestId('context-menu')
const groupHeader = (page: Page, key: string): Locator => page.locator(`[data-testid="group-header"][data-group-key="${key}"]`)

async function menuItemIds(page: Page): Promise<string[]> {
  return menuOf(page)
    .locator('[role="menuitem"]')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-testid')!.replace('context-menu-item-', '')))
}

/**
 * 右键某个分组标题。A 组展开后，B 组标题在列表可视区之外（1280×720 下 y≈925，列表只到 y≈671）：直接交给 `clickAtRest` 会落到 Playwright 自己的 `click`，
 * 它先「滚动到可见」、马上按下右键，而滚动事件在下一帧才派发——正好落在 `pointerup` 之后，把刚弹出的菜单当成「列表在滚」关掉（`ContextMenu.svelte` 对窗口 `scroll` 的关闭条件，
 * 官方右键菜单同样随滚动收起，43r）。远端 8 次里 6 次这样红（诊断记录里 `fits=false`，`pointerup` 后紧跟两个 `scroll`），所以先自己滚到可见，再由 `clickAtRest` 等列表静止、
 * 用真实鼠标点已知坐标，与真实用户「先滚过去再右键」一致。
 */
async function rightClickGroupHeader(page: Page, key: string): Promise<void> {
  await groupHeader(page, key).scrollIntoViewIfNeeded()
  await clickAtRest(page, groupHeader(page, key), 'right')
}

async function groupByArtist(page: Page): Promise<void> {
  await selectOption(page.getByTestId('group-select'), 'artist')
  await expect(page.getByTestId('group-header').first()).toBeVisible()
  await settle(page)
}

// ---- 分组标题的右键菜单 ----------------------------------------------------------------------------------------------------------------------

test('右键分组标题：收起的分组只有一项「展开」，原生菜单被吞，点它分组展开；展开的分组只有一项「收起」，点它收起（PanelGroup.cs:164-175）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await dismissNotifications(page)
  await groupByArtist(page)
  await recordContextMenus(page)

  // 前提：选中项（Ash-E）所在的 A 组展开，B、C 组收起。
  await expect(groupHeader(page, 'A')).toHaveAttribute('aria-expanded', 'true')
  await expect(groupHeader(page, 'B')).toHaveAttribute('aria-expanded', 'false')
  await expect(groupHeader(page, 'B')).toHaveAttribute('data-has-context-menu', '')

  await rightClickGroupHeader(page, 'B')
  await expect(menuOf(page)).toBeVisible()
  expect(await menuItemIds(page), '收起的分组：只有「展开」一项').toEqual(['expand'])
  await expect(menuOf(page).locator('[role="separator"]')).toHaveCount(0)
  await expect(page.getByTestId('context-menu-item-expand')).toHaveText('展开')
  await expect(page.getByTestId('context-menu-item-expand'), '突出样式（Highlighted）').toHaveAttribute('data-tone', 'highlighted')
  const menus = await takeContextMenus(page)
  expect(menus, '恰好一次 contextmenu，被分组标题接管（原生菜单不出现）').toHaveLength(1)
  expect(menus[0]!.defaultPrevented).toBe(true)
  expect(menus[0]!.onMenuHost).toBe(true)

  await page.getByTestId('context-menu-item-expand').click()
  await expect(menuOf(page)).toHaveCount(0)
  await expect(groupHeader(page, 'B'), '点「展开」= 点这个标题：B 组展开').toHaveAttribute('aria-expanded', 'true')
  await expect(groupHeader(page, 'A'), '同一时刻只有一个分组展开：A 组收起').toHaveAttribute('aria-expanded', 'false')

  // 已展开的 B 组：只有「收起」，点它收起（选中项不动）。
  await rightClickGroupHeader(page, 'B')
  await expect(menuOf(page)).toBeVisible()
  expect(await menuItemIds(page), '展开的分组：只有「收起」一项').toEqual(['collapse'])
  await expect(page.getByTestId('context-menu-item-collapse')).toHaveText('收起')
  await expect(page.getByTestId('context-menu-item-collapse')).toHaveAttribute('data-tone', 'highlighted')
  await page.getByTestId('context-menu-item-collapse').click()
  await expect(menuOf(page)).toHaveCount(0)
  await expect(groupHeader(page, 'B')).toHaveAttribute('aria-expanded', 'false')
  expect(errors).toEqual([])
  // 拔线：去掉分组标题上的 `oncontextmenu` ⇒ 等不到 `context-menu`（原生菜单出现，`defaultPrevented` 为假），红；去掉 `data-has-context-menu` ⇒ 属性断言红；
  //   `groupPanelMenuEntries` 不按展开状态换项 ⇒ 第二次右键读到「expand」，红。
})

test('从分组标题按下右键并拖动：列表不开始绝对滚动（现有排除保持）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await dismissNotifications(page)
  await groupByArtist(page)
  await quiet(page)
  const O = official(1280, 720)
  const pts = await pointerPoints(page, O.u)
  const header = await groupHeader(page, 'B').boundingBox()
  const list = await page.getByTestId('beatmap-sets-box').boundingBox() // 136：轮播盒（列表露在外面的那块）
  if (!header || !list) throw new Error('找不到分组标题或列表')
  const before = (await listScroll(page)).scrollTop
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(pts.middle.x, list.y + (3 * list.height) / 4, { steps: 5 })
  await frames(page, 3)
  expect((await listScroll(page)).scrollTop, '按住右键拖动之后列表没有滚').toBe(before)
  await page.mouse.up({ button: 'right' })
  expect(errors).toEqual([])
  // 拔线：把分组标题从绝对滚动的排除（`[data-panel-kind]`）里拿掉 ⇒ 按下就开始滚，scrollTop 跟到 3/4 处，红。
})

// ---- 色块条悬停的眼睛 -------------------------------------------------------------------------------------------------------------------------

const eyeOf = (set: Locator): Locator => set.getByTestId('set-spread-eye')

/** 读一个元素的不透明度（计算样式）。 */
async function opacityOf(el: Locator): Promise<number> {
  return Number(await el.evaluate((node) => getComputedStyle(node).opacity))
}

/** 色块条上最后一个「色块」元素的右缘（视口坐标）。 */
async function lastChipRight(spread: Locator): Promise<number> {
  return spread.locator('[data-testid="set-spread-chip"], [data-testid="set-spread-count"], [data-testid="set-spread-count-hidden"]').evaluateAll((nodes) => {
    return Math.max(...nodes.map((n) => n.getBoundingClientRect().right))
  })
}

test('眼睛：展开集合的色块条悬停 200 ms 内淡入到 1，边长 12 单位、在最后一个色块右侧 5 单位处；移开淡出；未展开 / 已限定时悬停不出现；点击后淡出', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await dismissNotifications(page)
  const O = official(1280, 720)
  const ash = setPanel(page, ASH.title).first()
  const birch = setPanel(page, BIRCH.title).first()
  await expect(ash).toHaveAttribute('aria-expanded', 'true')
  await expect(birch).toHaveAttribute('aria-expanded', 'false')

  // 展开的 Ash：色块条是可点的，里面有眼睛，初始透明。
  const spread = ash.getByTestId('set-spread')
  await expect(spread).toHaveClass(/is-actionable/)
  const eye = eyeOf(ash)
  await expect(eye).toHaveCount(1)
  await quiet(page)
  expect(await opacityOf(eye), '初始透明').toBe(0)
  await expect(eye.locator('svg[data-icon="eye"]'), '字形是 FontAwesome 的 eye').toHaveCount(1)

  // 悬停：200 ms 内到 1。
  const box = await spread.boundingBox()
  if (!box) throw new Error('色块条没有盒')
  await page.mouse.move(box.x + 12, box.y + box.height / 2)
  await expect.poll(() => opacityOf(eye), { message: '悬停后眼睛淡入到 1', timeout: 1_500 }).toBe(1)

  // 几何：边长 12 单位；左缘 = 最后一个色块右缘 + 5 单位。
  const eyeBox = await eye.boundingBox()
  if (!eyeBox) throw new Error('眼睛没有盒')
  expect(Math.abs(eyeBox.width - 12 * O.u), `宽 ${eyeBox.width}，期望 ${12 * O.u}`).toBeLessThan(1)
  expect(Math.abs(eyeBox.height - 12 * O.u), `高 ${eyeBox.height}，期望 ${12 * O.u}`).toBeLessThan(1)
  const chipsRight = await lastChipRight(spread)
  expect(Math.abs(eyeBox.x - (chipsRight + 5 * O.u)), `眼睛左缘 ${eyeBox.x}，最后一个色块右缘 ${chipsRight}，期望相隔 ${5 * O.u}`).toBeLessThan(1)

  // 移开：淡出回 0。
  await page.mouse.move(box.x + box.width + 400, box.y - 60)
  await expect.poll(() => opacityOf(eye), { message: '移开后眼睛淡出回 0', timeout: 1_500 }).toBe(0)

  // 未展开的集合：色块条不可点，没有眼睛（悬停也不出现）。
  const birchSpread = birch.getByTestId('set-spread')
  await expect(birchSpread).not.toHaveClass(/is-actionable/)
  await expect(eyeOf(birch)).toHaveCount(0)

  // 点击：进入「仅看这一集」；点击时先淡出，进入之后色块条不可点，悬停不再出现。
  await page.mouse.move(box.x + 12, box.y + box.height / 2)
  await expect.poll(() => opacityOf(eye), { timeout: 1_500 }).toBe(1)
  await page.mouse.click(box.x + 12, box.y + box.height / 2)
  await expect(page.getByTestId('scope-banner')).toBeVisible()
  const scopedSpread = setPanel(page, ASH.title).first().getByTestId('set-spread')
  await expect(scopedSpread).not.toHaveClass(/is-actionable/)
  await expect(eyeOf(setPanel(page, ASH.title).first()), '已限定到该集合：没有眼睛').toHaveCount(0)
  expect(errors).toEqual([])
  // 拔线：眼睛不在 `spreadOn` 分支里渲染（始终渲染）⇒ 未展开的 Birch 里也有眼睛，`toHaveCount(0)` 红；悬停规则里去掉 `:hover` ⇒ 悬停后不透明度仍为 0，红；
  //   把 `margin-left` 的 5 单位改掉 ⇒ 几何断言红。
})
