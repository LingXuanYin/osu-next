// 50f：界面语言为日文时，全站按文节断行（`word-break: auto-phrase`），不再只限四个面板；其它语言不受影响。
//
// 运行：node tools/local/e2e.mjs c-menu 42700 --gpu tests/50f-ja-word-break-global.spec.ts
//
// 日文没有词界，默认按字断行会把「ください」一类词拆到两行。33 段 A / E 只在语言小节、过渡屏上各写了一条局部规则，别处（通知、设置条目说明、选歌页）仍按字断。
// 断行是浏览器载体的排版，不是 parity 的对照对象（`auto-phrase` 需要 Chrome 119+；不支持的浏览器忽略这条声明，退回默认断法）。
//
// 抽查的元素都在那四处之外：一条通知的正文（`NotificationTray`）与设置抽屉里某条目的说明（`settings-frame-limit-note`）。
// 界面语言由浏览器语言决定（`test.use({ locale })`，设置里的语言项是「自动」），`<html lang>` 由 `bindDocumentLanguage` 写（`src/i18n/index.ts`）。
//
// 拔线（先红后绿由本文件满足）：`src/app.css` 里的 `:root:lang(ja) { word-break: auto-phrase }` 删掉 ⇒ ja 一条红（zh / en 本来就是 normal，守「其它语言不受影响」）。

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
