
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'

const CASES = [
  { locale: 'ja-JP', htmlLang: 'ja', wordBreak: 'auto-phrase' },
  { locale: 'zh-CN', htmlLang: 'zh-CN', wordBreak: 'normal' },
  { locale: 'en-US', htmlLang: 'en', wordBreak: 'normal' },
] as const

async function wordBreakOf(page: Page, selector: string): Promise<string> {
  return page.locator(selector).first().evaluate((el) => getComputedStyle(el).wordBreak)
}

for (const c of CASES) {
  test.describe(`50f ${c.locale}`, () => {
    test.use({ locale: c.locale })

    test(`computed word-break：通知正文与设置条目说明都是 ${c.wordBreak}`, async ({ page }) => {
      test.setTimeout(90_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      expect(await page.evaluate(() => document.documentElement.lang), `<html lang> 跟着界面语言`).toBe(c.htmlLang)
      expect(await page.evaluate(() => CSS.supports('word-break', 'auto-phrase')), '前提：这个浏览器认得 auto-phrase（Chrome 119+）').toBe(true)

      await page.evaluate(() => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('50f notification body'))
      await expect(page.locator('[data-testid="notification-item"] p.message').first()).toBeVisible()
      expect(await wordBreakOf(page, '[data-testid="notification-item"] p.message'), '通知正文').toBe(c.wordBreak)

      await page.getByTestId('toolbar-settings').click()
      await expect(page.getByTestId('settings-screen')).toBeVisible()
      await expect(page.getByTestId('settings-frame-limit-note')).toBeAttached()
      expect(await wordBreakOf(page, '[data-testid="settings-frame-limit-note"]'), '设置条目说明').toBe(c.wordBreak)

      expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    })
  })
}
