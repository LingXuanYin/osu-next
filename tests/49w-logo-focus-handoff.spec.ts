// 49w：select→menu 交接途中，共享 logo 透明的那一帧不再把键盘焦点丢到 body。
//
// 运行：node tools/local/e2e.mjs c-menu 42700 --gpu tests/49w-logo-focus-handoff.spec.ts
//
// 现象：`select>menu:resume` 计划在 120 ms 处让 alpha 到 0（`logoHandoff.ts`，官方 `SongSelect.cs:805-816` 的 120 ms 淡出缩小），这一帧共享 logo 是 `visibility: hidden`
// （`SharedLogo.svelte` 的 `.is-hidden`），持有焦点的 logo 按钮因此失焦，焦点落到 `<body>`，交接走完也不回来；键盘用户回到主菜单后，Tab 要从页首重新开始。
//
// 期望：交接开始时焦点在共享 logo 按钮上的，交接走完、新持有者的 logo 可交互之后，焦点仍在 logo 按钮上；焦点原本不在 logo 上的，不去抢。交接的时序、透明度、缩放、位置都不变。
//
// 拔线（先红后绿由本文件满足）：`SharedLogo.svelte` 里「交接结束后把焦点还给 logo」的那段删掉 ⇒ W1 红；W2 守「不抢焦点」，把还焦点改成无条件 ⇒ W2 红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { openLibrary, SETS, oszOf } from './helpers/songSelect43m'
import { waitForLogoSettled } from './helpers/sharedLogo05e'

const logoButton = (page: Page) => page.getByTestId('menu-logo')

/** 带谱面的选歌页（logo 按钮可用：没有选中难度时它是 disabled，焦点放不上去）。 */
async function selectPageWithLibrary(page: Page): Promise<void> {
  await openLibrary(page, [oszOf(SETS[0]!)], SETS[0]!.diffs.length)
  await expect(logoButton(page)).toBeEnabled()
}

/** Esc 回主菜单，等持有者换成主菜单、交接走完。 */
async function escapeToMenuAndSettle(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('shared-logo')).toHaveAttribute('data-logo-owner', 'menu')
  await waitForLogoSettled(page)
}

test('W1 焦点在选歌页的 logo 按钮上，Esc 回主菜单，交接走完之后焦点仍在 logo 按钮上', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await selectPageWithLibrary(page)
  await logoButton(page).focus()
  await expect(logoButton(page), '前提：焦点在选歌页的 logo 按钮上').toBeFocused()

  await escapeToMenuAndSettle(page)
  await expect(logoButton(page), '交接走完之后焦点仍在 logo 按钮上（不是 body）').toBeFocused()
  expect(await page.evaluate(() => document.activeElement?.tagName), '不是 BODY').not.toBe('BODY')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('W2 焦点在别的控件（工具栏的点唱机钮）上时走同一次交接，焦点不会被挪到 logo', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await selectPageWithLibrary(page)
  const other = page.getByTestId('toolbar-jukebox-toggle')
  await other.focus()
  await expect(other, '前提：焦点在工具栏的点唱机钮上').toBeFocused()

  await escapeToMenuAndSettle(page)
  await expect(other, '焦点还在原来的控件上').toBeFocused()
  await expect(logoButton(page), '没有被挪到 logo').not.toBeFocused()
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('W3 焦点原本在 body 上（没有任何控件持有焦点）时走同一次交接，logo 不会抢走焦点', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await selectPageWithLibrary(page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  expect(await page.evaluate(() => document.activeElement?.tagName), '前提：焦点在 body 上').toBe('BODY')

  await escapeToMenuAndSettle(page)
  await expect(logoButton(page), '没有抢焦点').not.toBeFocused()
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
