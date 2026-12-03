// 选歌页的收藏、标记已玩、隐藏、删除整集、开始这些动作都走官方的轮播右键菜单（`songSelectPanelMenu.ts`，43v）。
// 这里是各 spec 共用的入口；菜单本身的条目规则在 `src/screens/songSelectPanelMenu.test.mts`，端到端在 `tests/library-management.spec.ts`（`43v-panel-context-menu` 一组）与 `tests/293-songselect-menu-actions.spec.ts`。
//
// 右键一律走 `clickAtRest(page, target, 'right')`：等列表静止后用真实鼠标点元素中心（任何滚动都会让菜单收起，列表在动时点到的行也会换）。
// 难度行点的是 `.ss-row-title`（文字区，行盒中心可能被右移的面板推出列表的裁剪边）；集合面板点的是 `set-title`。
// 行与集合面板都可以传难度名 / 集合标题（经 `difficultyRow` / `setPanel` 取第一个匹配），也可以直接传定位器。
// `{ atRest: false }`：不等列表静止、直接用 Playwright 的右键点。给接管了 `requestAnimationFrame` 的用例（43m-c 的帧源）用：那里没有帧，`quiet` 永远等不到静止。
import { expect, type Locator, type Page } from '@playwright/test'
import { difficultyRow, setPanel } from './songSelect43o'
import { clickAtRest } from './songSelect43v'

export const contextMenuOf = (page: Page): Locator => page.getByTestId('context-menu')

function rowOf(page: Page, row: string | Locator): Locator {
  return (typeof row === 'string' ? difficultyRow(page, row) : row).first()
}

function setOf(page: Page, set: string | Locator): Locator {
  return (typeof set === 'string' ? setPanel(page, set) : set).first()
}

export interface MenuOpenOptions {
  /** 缺省 true：等列表静止再用真实鼠标点（`clickAtRest`）。 */
  readonly atRest?: boolean
}

async function rightClick(page: Page, target: Locator, opts: MenuOpenOptions): Promise<void> {
  if (opts.atRest === false) await target.click({ button: 'right' })
  else await clickAtRest(page, target, 'right')
}

/** 当前打开的菜单里各项的 id（`context-menu-item-<id>` 的后缀），按显示顺序；分隔线不计。 */
export async function menuItemIds(page: Page): Promise<string[]> {
  return contextMenuOf(page)
    .locator('[role="menuitem"]')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-testid')!.replace('context-menu-item-', '')))
}

/** 右键集合面板（标题处），等菜单出现。 */
export async function openSetMenu(page: Page, set: string | Locator, opts: MenuOpenOptions = {}): Promise<void> {
  await rightClick(page, setOf(page, set).getByTestId('set-title'), opts)
  await expect(contextMenuOf(page)).toBeVisible()
}

/** 右键难度行（标题处），等菜单出现。右键不改选中（43v）。 */
export async function openRowMenu(page: Page, row: string | Locator, opts: MenuOpenOptions = {}): Promise<void> {
  await rightClick(page, rowOf(page, row).locator('.ss-row-title').first(), opts)
  await expect(contextMenuOf(page)).toBeVisible()
}

/** 点菜单里的一项，菜单随之收起。 */
export async function pick(page: Page, id: string): Promise<void> {
  await page.getByTestId(`context-menu-item-${id}`).click()
  await expect(contextMenuOf(page)).toHaveCount(0)
}

/** Esc 收起菜单。 */
export async function closeMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(contextMenuOf(page)).toHaveCount(0)
}

/** 打开这一行的菜单、读出各项 id、再收起。 */
export async function rowMenuIds(page: Page, row: string | Locator): Promise<string[]> {
  await openRowMenu(page, row)
  const ids = await menuItemIds(page)
  await closeMenu(page)
  return ids
}

/** 打开这个集合面板的菜单、读出各项 id、再收起。 */
export async function setMenuIds(page: Page, set: string | Locator): Promise<string[]> {
  await openSetMenu(page, set)
  const ids = await menuItemIds(page)
  await closeMenu(page)
  return ids
}

/** 菜单「开始游玩」：开局的是被右键的这一行，不管当前选中的是哪一行（官方 `SelectAndRun`，`SoloSongSelect.cs:65`）。 */
export async function startRowViaMenu(page: Page, row: string | Locator, opts: MenuOpenOptions = {}): Promise<void> {
  await openRowMenu(page, row, opts)
  await pick(page, 'play')
}

/** 菜单里的收藏开关：没收藏 ⇒ 点「收藏」，已收藏 ⇒ 点「取消收藏」。返回点的是哪一项。 */
export async function toggleFavouriteViaMenu(page: Page, row: string | Locator, opts: MenuOpenOptions = {}): Promise<'favourite' | 'unfavourite'> {
  await openRowMenu(page, row, opts)
  const ids = await menuItemIds(page)
  const id = ids.includes('unfavourite') ? 'unfavourite' : 'favourite'
  expect(ids, '难度菜单里有收藏开关').toContain(id)
  await pick(page, id)
  return id
}

/** 菜单「隐藏」（只在隐藏后集合里还剩可见难度时才有，官方 `CanHide`）。 */
export async function hideRowViaMenu(page: Page, row: string | Locator, opts: MenuOpenOptions = {}): Promise<void> {
  await openRowMenu(page, row, opts)
  await pick(page, 'hide')
}

/** 菜单「标记为已游玩」（`played` 为 false 时点「标记为未游玩」）。菜单里只会有其中一项，要的那项不在就红。 */
export async function markPlayedViaMenu(page: Page, row: string | Locator, played = true, opts: MenuOpenOptions = {}): Promise<void> {
  await openRowMenu(page, row, opts)
  await pick(page, played ? 'mark-played' : 'mark-not-played')
}

/**
 * 集合面板菜单「删除」（官方 `PanelBeatmapSet.cs:281`）：推删除确认框，返回时框已出现，确认 / 取消由调用方做。
 * 要求集合面板在（默认结构）；每个难度单独成行的结构（按星级排序或分组）里没有集合面板，改走页脚 Options 的 `options-delete-set` 或 Delete 键，
 * 二者删的都是选中项所在的集合。
 */
export async function deleteSetViaMenu(page: Page, set: string | Locator, opts: MenuOpenOptions = {}): Promise<void> {
  await openSetMenu(page, set, opts)
  await pick(page, 'delete')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
}
