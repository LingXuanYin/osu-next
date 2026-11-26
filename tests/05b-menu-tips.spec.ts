// 05b 号追加票：主菜单提示（`OsuSetting.MenuTips` 门控，默认 true）。
//
// 覆盖票面验收 6："MenuTips 关闭后提示不显示；刷新后仍关闭"。
//
// 修复轮 1（leader 裁定 2026-09-23 item 2）：撤回此前"用 `window.__owSetMenuTips()` 测试钩子代替
// 界面"的做法——`SettingsScreen.svelte` 现在有真实的「主菜单提示」勾选框
// （`data-testid="settings-menu-tips-toggle"`，对应官方 `MainMenuSettings.cs` 的 `ShowMenuTips`）。
// 本文件改为从设置页真实勾选/取消勾选，走完整的 UI → `setSetting()` → IndexedDB 持久化链路，
// 而不是绕过界面直接调用底层函数。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'

test('设置页「主菜单提示」勾选框真实控制主菜单提示的显示；刷新后仍生效', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })

  // 默认 true——提示条应该可见。
  await expect(page.getByTestId('menu-tip')).toBeVisible()

  // 真实 UI 路径：展开主菜单 → 点「设置」→ 设置页 → 取消勾选。
  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  const toggle = page.getByTestId('settings-menu-tips-toggle')
  await expect(toggle).toBeChecked()
  await toggle.uncheck()
  await expect(toggle).not.toBeChecked()

  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('menu-tip')).toHaveCount(0)

  // `bindPersistence()` 防抖窗口是 100ms（`src/settings/store.ts` `debounceMs` 默认值）——
  // 刷新前必须等它真正写完，否则是在跟一个已知的异步写入窗口赛跑（`tests/shell-toolbar-
  // jukebox.spec.ts` 同一处已有先例）。
  await page.waitForTimeout(500)
  await page.reload()
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('menu-tip')).toHaveCount(0)

  // 复原为默认值，不留副作用给同一浏览器上下文里的其它用例（IndexedDB 持久化跨用例存活）。
  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-settings').click()
  await page.getByTestId('settings-menu-tips-toggle').check()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('menu-tip')).toBeVisible()

  expect(errors).toEqual([])
})

// 一条提示在挂载时随机取定，停留时不换；换条只发生在回到主菜单（新挂载）与开关由关变开时（`MenuTipDisplay.cs:79`、`MainMenu.cs:395`）。
test('一条提示挂载时取定，停留时不换', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  const tip = page.getByTestId('menu-tip')
  await expect(tip).toBeVisible()
  const first = (await tip.textContent()) ?? ''
  expect(first.length).toBeGreaterThan(0)
  await page.waitForTimeout(7500) // 停留足够久，确认不换条
  expect(await tip.textContent()).toBe(first)
  expect(errors).toEqual([])
})

test('开关由关变开、从选歌页回到主菜单，都会重新随机取一条（多次取到的不全是同一条）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  const tip = page.getByTestId('menu-tip')
  await expect(tip).toBeVisible()
  const setTips = (on: boolean): Promise<void> => page.evaluate((v) => (window as unknown as { __owSetMenuTips: (v: boolean) => void }).__owSetMenuTips(v), on)

  // 开关：关掉卡片卸载，再打开是新卡片、重新取。随机可能抽到同一条，所以多取几次（12 次全相同的概率是 17^-11）。
  const afterToggle = new Set<string>()
  for (let i = 0; i < 12; i += 1) {
    await setTips(false)
    await expect(tip).toHaveCount(0)
    await setTips(true)
    await expect(tip).toBeVisible()
    afterToggle.add((await tip.textContent()) ?? '')
  }
  expect(afterToggle.size, '开关由关变开每次都取同一条').toBeGreaterThan(1)

  // 回主菜单：每次回来都是新挂载的实例（`App.svelte` 的 `{#key menuInstance}`），5 次全相同的概率是 17^-4。
  const afterReturn = new Set<string>([(await tip.textContent()) ?? ''])
  for (let i = 0; i < 4; i += 1) {
    const menu = page.getByTestId('main-menu')
    if ((await menu.getAttribute('data-stage')) === 'initial') await page.getByTestId('menu-logo').click()
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    await page.getByTestId('toolbar-home').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await expect(tip).toBeVisible()
    afterReturn.add((await tip.textContent()) ?? '')
  }
  expect(afterReturn.size, '每次回到主菜单都取同一条').toBeGreaterThan(1)
  expect(errors).toEqual([])
})
