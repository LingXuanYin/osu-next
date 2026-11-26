// 选歌页的操作走官方的轮播右键菜单。
//
// 官方依据：
//   · 难度面板上没有任何按钮（`PanelBeatmap.cs`、`PanelBeatmapStandalone.cs`）；开始 / 标记 / 清空 / 隐藏都在右键菜单 `SoloSongSelect.cs:63-95`（`GetForwardActions`），
//     激活已选中的难度面板 = 开局（`BeatmapCarousel.cs:380-385`）。收藏集子菜单的位置（`:80`）放本站的收藏开关。
//   · 筛选栏三条纵向堆叠：搜索、星级滑块、排序 / 分组（`FilterControl.cs:124-207`），本站 `data-filter-row` = 1、1b、2。
//   · `Filter/GroupMode.cs` 的分组项只有官方那几个；`GroupMode.Favourites` 只有一个「Favourites」组、不是收藏的不列出（`BeatmapCarouselFilterGrouping.cs:232-235`、`:477-482`）。
//
// `start-difficulty` 测试钩子只挂在**选中的**难度面板的文字区（`.ss-row-text`）上：点它 = 点选中的行 = 开局；没选中的行没有钩子。
//
// 夹具：`tests/helpers/songSelect43v.ts` 的 Ash（3 个难度）/ Birch（2）/ Cedar（1）；导入后 Ash 的推荐难度 Ash-E 被选中并展开。
import { expect, test, type Locator, type Page } from '@playwright/test'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { dropdownOptions, selectOption } from './helpers/dropdown'
import { reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { closeMenu, contextMenuOf, menuItemIds, openRowMenu, pick, toggleFavouriteViaMenu } from './helpers/panelMenu293'
import { difficultyRow, setPanel, useFlatCarousel } from './helpers/songSelect43o'
import { ASH, openPanelLibrary, quiet } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(120_000)

const ACTIVE = /\bactive\b/
/**
 * 难度行里允许出现的 testid：面板自己的内容（`row-*`）、色块条（`standalone-spread*`）、ruleset 图标、星级显示 / 计数器、选中行的 `start-difficulty`、
 * 面板的悬停 / 选中 / 脉动 / 激活闪光层（`PanelLayers.svelte` 的 `panel-*`）。
 * 用白名单而不是逐个列出不该有的 testid / class：白名单能拦住以后新塞进行里的任何控件。
 */
const ROW_TESTID = /^(row-|standalone-spread|ruleset-icon$|star-|start-difficulty$|panel-(hover-layer|selection-layer|pulse-box|activation-flash)$)/

/** 每个难度行里：除了单独成行面板的色块条（`standalone-spread`，可点时是 `<button>`）之外，没有任何按钮、没有可 Tab 到的元素，testid 都在白名单里。 */
async function rowsWithoutButtons(page: Page): Promise<void> {
  const report = await page.getByTestId('beatmap-row').evaluateAll(
    (rows, allowed) =>
      rows.map((row) => ({
        version: row.querySelector('[data-testid="row-version"]')?.textContent ?? '?',
        buttons: [...row.querySelectorAll('button, [role="button"], a[href], input, [tabindex]:not([tabindex="-1"])')]
          .filter((b) => b.getAttribute('data-testid') !== 'standalone-spread')
          .map((b) => b.outerHTML.slice(0, 80)),
        foreignTestids: [...row.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')!).filter((id) => !new RegExp(allowed).test(id)),
      })),
    ROW_TESTID.source,
  )
  expect(report.length, '至少有一个难度行').toBeGreaterThan(0)
  for (const row of report) {
    expect(row.buttons, `${row.version} 行里不该有按钮或可聚焦的控件`).toEqual([])
    expect(row.foreignTestids, `${row.version} 行里只有面板内容（testid 白名单）`).toEqual([])
  }
}

/** `start-difficulty` 全页恰好一个，在选中的那一行的文字区上；没选中的行没有。 */
async function hookOnlyOnSelected(page: Page, version: string): Promise<void> {
  await expect(page.getByTestId('start-difficulty')).toHaveCount(1)
  await expect(difficultyRow(page, version).first()).toHaveClass(ACTIVE)
  await expect(page.locator('.ss-row.active > .ss-row-text[data-testid="start-difficulty"]')).toHaveCount(1)
  await expect(difficultyRow(page, version).first().getByTestId('start-difficulty')).toHaveCount(1)
  await expect(page.locator('.ss-row:not(.active) [data-testid="start-difficulty"]')).toHaveCount(0)
}

/** `.ss-row-text` 中心点的命中检查：Playwright 的试点（不真点）做全部可操作性检查，包括「命中元素 = 目标或其后代」。被别的元素挡住时它会报 intercepts pointer events 并超时。 */
async function textHitTestPasses(row: Locator, what: string): Promise<void> {
  await expect(row.locator('.ss-row-text').first(), `${what} 的文字区在视口里`).toBeInViewport()
  await row.locator('.ss-row-text').first().click({ trial: true, timeout: 5_000 })
}

test('难度行上没有按钮（集内与单独成行）；start-difficulty 只在选中行的文字区上，点它开局', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await expect(difficultyRow(page, 'Ash-E').first()).toHaveClass(ACTIVE)
  await expect(page.locator('.ss-row.ss-row-in-set')).toHaveCount(3)
  await rowsWithoutButtons(page)
  await hookOnlyOnSelected(page, 'Ash-E')

  await useFlatCarousel(page)
  await expect(page.locator('.ss-row:not(.ss-row-in-set)')).toHaveCount(6)
  await rowsWithoutButtons(page)
  await hookOnlyOnSelected(page, 'Ash-E')

  // 点钩子 = 点选中的行 = 开局（官方 `BeatmapCarousel.cs:380-385`）。
  await quiet(page)
  await page.getByTestId('start-difficulty').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  expect(errors).toEqual([])
})

for (const [width, height] of [
  [1024, 768],
  [1280, 720],
  [1920, 1080],
] as const) {
  test(`${width}×${height}：集内与单独成行的难度行，文字区中心点命中检查通过（选中与未选中各一）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width, height })
    await openPanelLibrary(page)
    await quiet(page)
    await textHitTestPasses(difficultyRow(page, 'Ash-E').first(), '集内·选中 Ash-E')
    await textHitTestPasses(difficultyRow(page, 'Ash-N').first(), '集内·未选中 Ash-N')

    await useFlatCarousel(page)
    await quiet(page)
    await textHitTestPasses(difficultyRow(page, 'Ash-E').first(), '单独成行·选中 Ash-E')
    await textHitTestPasses(difficultyRow(page, 'Birch-E').first(), '单独成行·未选中 Birch-E')
    expect(errors).toEqual([])
  })
}

test('难度菜单：开始游玩 / 分隔线 / 收藏 / 标记为已游玩 / 清空本地成绩 / 隐藏；收藏后重开变「取消收藏」；清空本地成绩没有成绩也列出', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)

  await openRowMenu(page, 'Ash-N')
  expect(await menuItemIds(page)).toEqual(['play', 'favourite', 'mark-played', 'clear-scores', 'hide'])
  await expect(contextMenuOf(page).locator('[role="separator"]')).toHaveCount(1)
  const favourite = page.getByTestId('context-menu-item-favourite')
  await expect(favourite).toHaveText('收藏')
  await expect(favourite).toHaveAttribute('data-tone', 'standard')
  await expect(page.getByTestId('context-menu-item-clear-scores'), '条目 9：没有成绩也列出（官方 `SoloSongSelect.cs:88-91`）').toHaveText('清空本地成绩')
  await pick(page, 'favourite')
  await expect(difficultyRow(page, 'Ash-N').first(), '右键与菜单项都不改选中').not.toHaveClass(ACTIVE)

  await openRowMenu(page, 'Ash-N')
  expect(await menuItemIds(page)).toEqual(['play', 'unfavourite', 'mark-played', 'clear-scores', 'hide'])
  await expect(page.getByTestId('context-menu-item-unfavourite')).toHaveText('取消收藏')
  await expect(page.getByTestId('context-menu-item-unfavourite')).toHaveAttribute('data-tone', 'standard')
  await closeMenu(page)

  // 别的难度不受影响。
  await openRowMenu(page, 'Ash-H')
  expect(await menuItemIds(page)).toEqual(['play', 'favourite', 'mark-played', 'clear-scores', 'hide'])
  await closeMenu(page)
  expect(errors).toEqual([])
})

test('分组「收藏」：只出一个「收藏」组、只含收藏的那一行；取消收藏后列表为空、没有分组标题', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  expect(await toggleFavouriteViaMenu(page, 'Ash-N')).toBe('favourite')

  await selectOption(page.getByTestId('group-select'), 'favourites')
  await expect(page.getByTestId('group-header')).toHaveCount(1)
  await expect(page.getByTestId('group-header')).toContainText('收藏')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expect(setPanel(page, ASH.title)).toHaveCount(1)
  if ((await difficultyRow(page, 'Ash-N').count()) === 0) await setPanel(page, ASH.title).first().click()
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
  await expect(difficultyRow(page, 'Ash-N')).toHaveCount(1)

  expect(await toggleFavouriteViaMenu(page, 'Ash-N')).toBe('unfavourite')
  await expect(page.getByTestId('group-header')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('筛选栏 1 / 1b / 2 三行；分组下拉照官方', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  const rows = await page.locator('[data-filter-row]').evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-row')))
  expect(rows).toEqual(['1', '1b', '2'])
  const values = (await dropdownOptions(page.getByTestId('group-select'))).map((o) => o.value)
  expect(values).toContain('favourites')
  expect(errors).toEqual([])
})

test('存下的未知分组值：进选歌页时回落到默认 none', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await page.evaluate(
    ([key, value]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('settings')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('kv', 'readwrite')
          tx.objectStore('kv').put(value, key)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    [SETTINGS_SCHEMA.songSelectGroupMode.key, 'unknown-group'] as const,
  )
  await reloadToSongSelect(page)
  await expect(page.getByTestId('group-select')).toHaveAttribute('data-value', 'none')
  await expect(page.getByTestId('group-header')).toHaveCount(0)
  expect(errors).toEqual([])
})

// 键盘入口：焦点在难度行上按 Shift+F10 / 菜单键时，Chromium 会不会原生派发 `contextmenu` 到这一行（本站不为它自写按键处理：官方选歌页没有键盘焦点）。
// 这里只记读数（annotations），结论写进报告。
// 先红那一轮（远端 c-ss293-red-1）读到 {"Shift+F10":true,"ContextMenu":true}：Chromium 对聚焦的元素原生派发 contextmenu，难度行（role=button、tabindex=0）收得到，
// 本仓没有为它写按键处理（官方没有键盘焦点）。读数成立，照票面写成断言。
test('键盘入口：焦点在难度行上按 Shift+F10、ContextMenu 键，Chromium 原生派发 contextmenu，打开的是这一行的难度菜单', async ({ page }) => {
  await openPanelLibrary(page)
  const row = difficultyRow(page, 'Ash-N').first()
  const readings: Record<string, boolean> = {}
  for (const key of ['Shift+F10', 'ContextMenu']) {
    await quiet(page)
    await row.focus()
    await expect(row).toBeFocused()
    await page.keyboard.press(key)
    await page.waitForTimeout(300)
    readings[key] = (await contextMenuOf(page).count()) > 0
    if (readings[key]) {
      expect(await menuItemIds(page), `${key} 打开的是难度菜单`).toEqual(['play', 'favourite', 'mark-played', 'clear-scores', 'hide'])
      await closeMenu(page)
    }
  }
  test.info().annotations.push({ type: 'keyboard-contextmenu', description: JSON.stringify(readings) })
  console.log(`[293 keyboard] ${JSON.stringify(readings)}`)
  expect(readings).toEqual({ 'Shift+F10': true, ContextMenu: true })
})
