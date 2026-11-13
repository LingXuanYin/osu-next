// 49c：应用预设不自动展开 mod 定制区（官方预设走 `ModPresetPanel.Select`，直接改 `SelectedMods`，不置 `PendingConfiguration`：`ModPresetPanel.cs:91-101`；
// 只有用户在 mod 卡上点选才置：`ModPanel.cs:79-83`，`ModSelectOverlay.updateCustomisation` `:380-405`）。
// 浮层进出场时预设列占第 0 列的错峰序号的断言在 `tests/43u-songselect-footer-overlay-linkage.spec.ts` 的 COLUMNS-* 里（那里有逐帧记录器）。
//
// 拔线（按代码推出，没有另建变异副本；先红后绿由 `src/screens/modOverlayMotion.test.mts` 与本文件在改动前的红跑承担）：
//   · `ModCustomisationPanel.svelte` 把「选中集合新增了 DA」当作展开条件（不看是不是用户点卡）⇒ 预设带入的 DA 把定制区展开，第一条红；
//   · 用户点卡不登记「待配置」⇒ 点 DA 卡不再展开，第二条红。

import { test, expect, type Page, type Locator } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods } from './helpers/songSelect43d'
import { buildRateFixtureOsz, type CircleFixture } from './helpers/failFixtures'

const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 1000 },
  { x: 400, y: 100, timeMs: 1600 },
]

const card = (page: Page, name: string): Locator => page.locator(`[data-testid="mod-preset-card"][data-preset-name="${name}"]`)
const chip = (page: Page, acronym: string): Locator => page.getByTestId(`mod-chip-${acronym}`)
const customisation = (page: Page): Locator => page.getByTestId('mod-customisation')

async function importFixture(page: Page, name: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: buildRateFixtureOsz(CIRCLES, name) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

async function savePreset(page: Page, name: string): Promise<void> {
  await page.getByTestId('mod-preset-add').click()
  await expect(page.getByTestId('mod-preset-popover')).toBeVisible()
  await page.getByTestId('mod-preset-name').fill(name)
  await page.getByTestId('mod-preset-submit').click()
  await expect(page.getByTestId('mod-preset-popover')).toHaveCount(0)
  await expect(card(page, name)).toBeVisible()
}

async function clearSelection(page: Page): Promise<void> {
  await page.getByTestId('mod-deselect-all').click()
  await expect(page.locator('.ss-mod-chip.active')).toHaveCount(0)
}

/** 动画（400 ms）走完还不展开才算「不展开」：先等够，再断言。 */
async function expectStaysCollapsed(page: Page, why: string): Promise<void> {
  await page.waitForTimeout(700)
  await expect(customisation(page), why).toHaveAttribute('data-expanded', 'false')
  await expect(page.getByTestId('mod-customisation-content'), why).toHaveCount(0)
}

test.describe('49c 预设与定制区', () => {
  test.setTimeout(180_000)

  test('点带 DA 的预设卡、按预设数字键：定制区都不展开；之后点 DA 卡（取消再选）才展开，再选别的 mod 仍先收起', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page, 'preset-49c')
    await openSongSelectMods(page)

    // 用户在卡上点 DA：自动展开（照旧，`ModPanel.cs:79-83`）。设一个非默认的值，让预设里有 DA 的设置。
    await chip(page, 'hd').click()
    await chip(page, 'da').click()
    await expect(chip(page, 'da')).toHaveClass(/active/)
    await expect(customisation(page)).toHaveAttribute('data-expanded', 'true')
    await page.getByTestId('mod-setting-da-circle_size').fill('7')
    await page.keyboard.press('Escape')
    await expect(customisation(page)).toHaveAttribute('data-expanded', 'false')
    await savePreset(page, '带 DA')

    // 点预设卡应用：HD、DA 选回来，定制区不展开。
    await clearSelection(page)
    await card(page, '带 DA').click()
    await expect(chip(page, 'da')).toHaveClass(/active/)
    await expect(chip(page, 'hd')).toHaveClass(/active/)
    await expectStaysCollapsed(page, '点预设卡：预设带入 DA 不展开定制区（官方预设走 Select，不置待配置）')

    // 数字键 1 应用同一个预设（`ModPresetColumn.OnKeyDown`）：先清空、让焦点离开搜索框。
    await clearSelection(page)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('1')
    await expect(chip(page, 'da')).toHaveClass(/active/)
    await expectStaysCollapsed(page, '预设数字键：同样不展开')

    // 取消再选 DA 卡：用户点选，展开成「由 mod 展开」。
    await chip(page, 'da').click()
    await expect(chip(page, 'da')).not.toHaveClass(/active/)
    await chip(page, 'da').click()
    await expect(chip(page, 'da')).toHaveClass(/active/)
    await expect(customisation(page)).toHaveAttribute('data-expanded', 'true')
    await expect(page.getByTestId('mod-customisation-content')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(customisation(page)).toHaveAttribute('data-expanded', 'false')

    // 上面那次点选的待配置在展开时用掉了，不会残留到下一次应用预设。
    await page.getByTestId('mod-deselect-all').click()
    await expect(page.locator('.ss-mod-chip.active')).toHaveCount(0)
    await card(page, '带 DA').click()
    await expect(chip(page, 'da')).toHaveClass(/active/)
    await expectStaysCollapsed(page, '用掉的待配置不会残留到下一次应用预设')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('点掉 DA（取消）：这一下点选不留待配置，之后应用预设带回 DA 也不展开（官方 `Deselect` 清 `PendingConfiguration`，`ModPanel.cs:86-90`）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page, 'preset-49c-b')
    await openSongSelectMods(page)

    await chip(page, 'da').click()
    await expect(customisation(page)).toHaveAttribute('data-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(customisation(page)).toHaveAttribute('data-expanded', 'false')
    await savePreset(page, 'only DA')
    await clearSelection(page)

    // 先点 DA 再点掉：定制区本来就因选中集合变化收起；之后点预设带回 DA 不展开。
    await chip(page, 'da').click()
    await expect(customisation(page)).toHaveAttribute('data-expanded', 'true')
    await page.keyboard.press('Escape')
    await chip(page, 'da').click()
    await expect(chip(page, 'da')).not.toHaveClass(/active/)
    await card(page, 'only DA').click()
    await expect(chip(page, 'da')).toHaveClass(/active/)
    await expectStaysCollapsed(page, '取消过的点选不残留待配置')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
