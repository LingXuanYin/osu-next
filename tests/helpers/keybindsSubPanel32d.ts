import { expect, type Page } from '@playwright/test'

/**
 * 32d 2b（D304）：改键界面住进了子面板，设置抽屉打开之后要先点输入分区的「配置」按钮，`keybinds-*` 才可见。
 * 调用前设置抽屉已经打开（`settings-screen` 可见）。返回时子面板已经滑入、改键界面可见。
 * 选择器与出处：`SettingsScreen.svelte` 的 `settings-keybinds-configure`；官方 `BindingSettings.cs:18-28`。
 */
export async function openKeybindsSubPanel(page: Page): Promise<void> {
  await page.getByTestId('settings-keybinds-configure').click()
  await expect(page.getByTestId('keybinds-panel')).toBeVisible()
}
