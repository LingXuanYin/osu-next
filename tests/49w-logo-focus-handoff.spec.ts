// 49w：select→menu 交接途中，共享 logo 透明的那一帧不再把键盘焦点丢到 body。
//
// 运行：node tools/local/e2e.mjs c-menu 42700 --gpu tests/49w-logo-focus-handoff.spec.ts
//
// 现象：`select>menu:resume` 计划在 120 ms 处让 alpha 到 0（`logoHandoff.ts`，官方 `SongSelect.cs:805-816` 的 120 ms 淡出缩小），这一帧共享 logo 是 `visibility: hidden`
// （`SharedLogo.svelte` 的 `.is-hidden`），持有焦点的 logo 按钮因此失焦，焦点落到 `<body>`，交接走完也不回来；键盘用户回到主菜单后，Tab 要从页首重新开始。
//
// 为什么要冻结交接时钟：真实时间里 alpha 低于隐藏阈值（0.0005）的窗口只有 t≈118 ms 到 t=120 ms 之后的一两帧（120 ms 处新的淡入立刻把 alpha 抬过阈值），
// 60 Hz 下一次交接约六分之一的概率落进去，所以不冻结的版本一半以上的时候是绿的（本文件第一版就是这样，e3611f3b 上三条都绿）。
// 用 `installHandoffClock` 的可注入时钟把交接定格在 t=120，让「透明的那一帧」必然被渲染出来，再走完交接。
//
// 期望：交接开始时焦点在共享 logo 按钮上的，交接走完、新持有者的 logo 可交互之后，焦点仍在 logo 按钮上；焦点原本不在 logo 上的，不去抢。交接的时序、透明度、缩放、位置都不变。
//
// 拔线（先红后绿由本文件满足）：`SharedLogo.svelte` 的 `.is-hidden:not(:focus-within)` 改回 `.is-hidden` ⇒ W1 红；W2 / W3 守「不抢焦点」，任何把焦点推到 logo 上的做法都会让它们红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { openLibrary, SETS, oszOf } from './helpers/songSelect43m'
import { advanceHandoff, freezeHandoff, installHandoffClock, readLogoFrame, settleFrames, thawHandoff, waitForLogoSettled } from './helpers/sharedLogo05e'

const logoButton = (page: Page) => page.getByTestId('menu-logo')

/** 带谱面的选歌页（logo 按钮可用：没有选中难度时它是 disabled，焦点放不上去）。时钟装在导航之前。 */
async function selectPageWithLibrary(page: Page): Promise<void> {
  await installHandoffClock(page)
  await openLibrary(page, [oszOf(SETS[0]!)], SETS[0]!.diffs.length)
  await expect(logoButton(page)).toBeEnabled()
}

/**
 * Esc 回主菜单，把交接定格在 t=120（共享 logo 透明的那一帧，必须真的渲染出来），再走完交接、等持有者换成主菜单、logo 停稳。
 * 时钟在按 Esc 之前冻结：交接的 t=0 就是冻结的那一刻，`advanceHandoff(120)` 正好落在 alpha 到 0 的那一帧。
 */
async function escapeThroughTransparentFrame(page: Page): Promise<void> {
  await settleFrames(page, 3)
  await freezeHandoff(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('shared-logo')).toHaveAttribute('data-logo-owner', 'menu')
  await settleFrames(page, 3)
  await advanceHandoff(page, 120)
  const frame = await readLogoFrame(page)
  expect(frame.alpha, '前提：这一帧共享 logo 是透明的（交接 t=120，`logoHandoff.ts` 的 SELECT_EXIT_MS）').toBeLessThan(0.0005)
  await advanceHandoff(page, 400)
  await thawHandoff(page)
  await waitForLogoSettled(page)
}

test('W1 焦点在选歌页的 logo 按钮上，Esc 回主菜单，交接走完之后焦点仍在 logo 按钮上', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await selectPageWithLibrary(page)
  await logoButton(page).focus()
  await expect(logoButton(page), '前提：焦点在选歌页的 logo 按钮上').toBeFocused()

  await escapeThroughTransparentFrame(page)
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

  await escapeThroughTransparentFrame(page)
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

  await escapeThroughTransparentFrame(page)
  await expect(logoButton(page), '没有抢焦点').not.toBeFocused()
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
